// Спільне для make load / profile / db-analyze: образ, контейнер сервісу, один повтор (spec §9).
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';

export const K6_IMAGE = 'grafana/k6:2.4.0';
export const LIMITS = { cpus: 1, memory: '512m' };

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PERF = fileURLToPath(new URL('.', import.meta.url));
// Файли, з яких складається образ: незакомічені зміни в них видно в /version (AC-45).
const IMAGE_INPUTS = ['Dockerfile', 'package.json', 'bun.lock', 'server', 'packages', 'scripts'];

export function run(cmd, { check = true } = {}) {
  const { stdout, stderr, success } = Bun.spawnSync(cmd, { cwd: ROOT });
  if (check && !success) throw new Error(`${cmd.join(' ')}\n${stderr}${stdout}`);
  return stdout.toString().trim();
}
const docker = (...args) => run(['docker', ...args]);

export function buildImage() {
  const dirty = run(['git', 'status', '--porcelain', '--', ...IMAGE_INPUTS]) ? '-dirty' : '';
  const sha = run(['git', 'rev-parse', 'HEAD']) + dirty;
  const image = `deadlinehub:${sha}`;
  console.log(`образ ${image}`);
  docker('build', '-q', '--build-arg', `GIT_SHA=${sha}`, '-t', image, '.');
  return { image, sha };
}

// Ядра Docker навпіл: сервіс — перша половина (з лімітом 1 CPU), k6 і семплер — друга.
function cpuSets() {
  const n = Number(docker('info', '--format', '{{.NCPU}}'));
  if (n < 2) throw new Error('Потрібно щонайменше 2 ядра: сервіс і k6 працюють на різних (§9)');
  const half = Math.floor(n / 2);
  return { service: `0-${half - 1}`, load: `${half}-${n - 1}` };
}

export function environment() {
  return {
    cpu: cpus()[0].model.trim(),
    docker: docker('info', '--format', '{{.ServerVersion}}, {{.OperatingSystem}}, {{.NCPU}} CPU'),
    limits: LIMITS,
    k6: K6_IMAGE,
  };
}

const perfMount = ['-v', `${PERF}:/app/perf:ro`];
const limits = () => [
  ...['--cpus', String(LIMITS.cpus), '--cpuset-cpus', cpuSets().service],
  ...['--memory', LIMITS.memory, '--memory-swap', LIMITS.memory],
];

// Де лежить БД: том Docker чи tmpfs (RAM) — там fsync у COMMIT нічого не чекає (AC-52).
// tmpfs зникає разом із контейнером, тому дані наповнює сам контейнер сервісу перед стартом.
const dataMount = ({ volume, tmpfs }) =>
  tmpfs ? ['--tmpfs', '/data:mode=1777'] : ['-v', `${volume}:/data`];
const SEED_AND_START = ['sh', '-c', 'bun perf/seed.js && exec bun server/main.js'];

// Нова БД, наповнена сценарієм; мережа. Прибирається за будь-якого результату.
export async function withStand(image, fn, { tmpfs = false } = {}) {
  const name = `deadlinehub-perf-${process.pid}`;
  const stand = { name, image, volume: name, network: name, tmpfs };
  const containers = ['', '-sampler', '-k6', '-job'].map((suffix) => name + suffix);
  const cleanup = () => {
    run(['docker', 'rm', '-f', '-v', ...containers], { check: false });
    run(['docker', 'volume', 'rm', '-f', name], { check: false });
    run(['docker', 'network', 'rm', name], { check: false });
  };
  const interrupted = () => {
    cleanup();
    process.exit(130);
  };
  process.once('SIGINT', interrupted);
  process.once('SIGTERM', interrupted);
  try {
    docker('network', 'create', name);
    docker('volume', 'create', name);
    if (!tmpfs) runJob(stand, 'perf/seed.js');
    return await fn(stand);
  } finally {
    cleanup();
    process.off('SIGINT', interrupted);
    process.off('SIGTERM', interrupted);
  }
}

// Разовий скрипт у тому самому образі, з тими самими лімітами й томом.
export function runJob({ name, image, volume }, script) {
  return docker(
    ...['run', '--rm', '--name', `${name}-job`, ...limits()],
    ...['-v', `${volume}:/data`, ...perfMount, image, 'bun', script],
  );
}

async function startService(stand, sha, cmd) {
  const { name, image, network, tmpfs } = stand;
  const command = tmpfs ? SEED_AND_START : cmd;
  docker(
    ...['run', '-d', '--name', name, '--network', network, ...limits()],
    ...['-p', '127.0.0.1::3000', ...dataMount(stand), ...perfMount, image, ...command],
  );
  const base = `http://${docker('port', name, '3000').split('\n')[0]}`;
  const deadline = Date.now() + 30_000;
  for (;;) {
    const ready = await fetch(`${base}/health`).catch(() => null);
    if (ready?.ok) break;
    if (Date.now() > deadline) throw new Error(`сервіс не піднявся:\n${docker('logs', name)}`);
    await Bun.sleep(100);
  }
  const { version } = await (await fetch(`${base}/version`)).json();
  if (version !== sha) throw new Error(`/version = ${version}, а зібрано ${sha} (AC-45)`);
  return version;
}

async function readSamples(stream, samples) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    samples.push(...lines.map((line) => JSON.parse(line)));
  }
}

// Один повтор: сервіс → семплер → k6. afterLoad(stand) — поки контейнер сервісу ще існує.
// load — змінні для k6.js (RATE, MEASURE_S, VUS); без них темп і тривалість make load.
export async function runRepeat(stand, sha, { cmd = [], afterLoad, load: vars = {} } = {}) {
  const { name, image, network } = stand;
  const version = await startService(stand, sha, cmd);
  const load = cpuSets().load;
  const samples = [];
  const sampler = Bun.spawn(
    [
      ...['docker', 'run', '--rm', '--name', `${name}-sampler`, '--cpuset-cpus', load],
      ...['--user', 'root', '-v', '/var/run/docker.sock:/var/run/docker.sock', ...perfMount],
      ...[image, 'bun', 'perf/sampler.js', name],
    ],
    { stdout: 'pipe', stderr: 'inherit' },
  );
  const reading = readSamples(sampler.stdout, samples);
  const deadline = Date.now() + 15_000;
  while (samples.length < 2) {
    if (Date.now() > deadline) throw new Error('семплер Docker API не дає даних');
    await Bun.sleep(100);
  }
  const k6 = Bun.spawn(
    [
      ...['docker', 'run', '--rm', '--name', `${name}-k6`, '--network', network],
      ...['--cpuset-cpus', load, '-v', `${PERF}:/perf:ro`, '-e', `BASE_URL=http://${name}:3000`],
      ...Object.entries(vars).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
      ...[K6_IMAGE, 'run', '--quiet', '--no-usage-report', '/perf/k6.js'],
    ],
    { stdout: 'pipe', stderr: 'pipe' },
  );
  const [out, err, code] = await Promise.all([
    new Response(k6.stdout).text(),
    new Response(k6.stderr).text(),
    k6.exited,
  ]);
  if (code !== 0) throw new Error(`k6 завершився з кодом ${code}\n${err.slice(-4000)}`);
  await Bun.sleep(1500); // ще один семпл після кінця навантаження
  const extra = await afterLoad?.(stand);
  run(['docker', 'rm', '-f', `${name}-sampler`], { check: false });
  await reading;
  return { version, k6: JSON.parse(out), k6Log: err, samples, extra };
}
