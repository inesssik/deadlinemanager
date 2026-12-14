// make profile [NAME=…] (spec §9, AC-43): те саме навантаження під `bun --cpu-prof` → частки CPU.
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attribute, pickModule } from './cpuprofile.js';
import { buildImage, environment, run, runRepeat, withStand } from './docker.js';
import { profileReport, writeResult } from './report.js';
import { REPEATS } from './scenario.js';
import { invalidReasons, spread } from './stats.js';

const name = process.argv[2] || 'latest';
const RAW = fileURLToPath(new URL('./raw/', import.meta.url)); // у .gitignore
const DIR = '/data/prof';
const cmd = ['bun', '--cpu-prof', `--cpu-prof-dir=${DIR}`, 'perf/profile-entry.js'];

const { image, sha } = buildImage();
const env = environment();
const repeats = [];
let version;
for (let i = 1; i <= REPEATS; i++) {
  const out = join(RAW, `${name}-${i}`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(RAW, { recursive: true });
  // SIGTERM → Bun дописує профіль на виході; забираємо його, поки контейнер існує.
  const afterLoad = (stand) => {
    run(['docker', 'stop', stand.name]);
    run(['docker', 'cp', `${stand.name}:${DIR}`, out]);
  };
  const raw = await withStand(image, (stand) => runRepeat(stand, sha, { cmd, afterLoad }));
  const reasons = invalidReasons(raw.k6);
  if (reasons.length) throw new Error(`повтор ${i} недійсний — ${reasons.join('; ')}`);
  version = raw.version;
  const profile = await Bun.file(join(out, readdirSync(out)[0])).json();
  const { min: fromMs, max: toMs } = raw.k6.m_clock;
  const shares = attribute(profile, { fromMs, toMs });
  repeats.push(shares);
  console.log(`повтор ${i}/${REPEATS}: ${shares.samples} семплів`);
}

// Модуля чи функції без семплів у повторі — частка 0.
const merge = (key) => {
  const names = new Set(repeats.flatMap((r) => Object.keys(r[key])));
  return Object.fromEntries(
    [...names]
      .map((n) => [n, spread(repeats.map((r) => r[key][n] ?? 0))])
      .sort(([, a], [, b]) => b.median - a.median),
  );
};
const modules = merge('modules');
const result = {
  name,
  version,
  measuredAt: new Date().toISOString(),
  environment: env,
  samples: repeats.map((r) => r.samples),
  modules,
  functions: Object.fromEntries(Object.entries(merge('functions')).slice(0, 12)),
  pick: pickModule(modules),
};
await writeResult(`${name}.profile.json`, JSON.stringify(result, null, 2));
await writeResult(`${name}.profile.md`, profileReport(result));
