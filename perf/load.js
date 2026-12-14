// make load [NAME=…] (spec §9, AC-40…AC-42, AC-45, AC-51): образ → 5 повторів k6 → perf/results/.
import { buildImage, environment, runRepeat, withStand } from './docker.js';
import { loadReport, readResult, writeResult } from './report.js';
import { MEASURE_S, RATE, REPEATS, WARMUP_S } from './scenario.js';
import { compareP95, invalidReasons, summarize, summarizeRepeat } from './stats.js';

const name = process.argv[2] || 'latest';
const { image, sha } = buildImage();
const env = environment();
const repeats = [];
let version;
for (let i = 1; i <= REPEATS; i++) {
  const raw = await withStand(image, (stand) => runRepeat(stand, sha));
  const reasons = invalidReasons(raw.k6);
  if (reasons.length) {
    console.error(`повтор ${i} недійсний — ${reasons.join('; ')}\n${raw.k6Log.slice(-2000)}`);
    process.exit(1);
  }
  version = raw.version;
  const r = summarizeRepeat(raw);
  repeats.push(r);
  console.log(
    `повтор ${i}/${REPEATS}: запитів ${r.total.count}, p50 ${r.total.p50} / p95 ${r.total.p95} / ` +
      `p99 ${r.total.p99} мс, CPU ${r.cpu.perRequestMs} мс/запит, RAM ${r.ramMb.peak} МБ`,
  );
}

const result = {
  name,
  version,
  measuredAt: new Date().toISOString(),
  environment: env,
  load: { rate: RATE, warmupS: WARMUP_S, measureS: MEASURE_S, repeats: REPEATS },
  summary: summarize(repeats),
  repeats,
};
const baseline = name === 'baseline' ? null : await readResult('baseline.load.json');
// Латентність порівнюємо лише на тій самій машині: на іншій базова лінія нічого не означає.
const comparable = baseline?.environment.cpu === env.cpu;
const comparison = comparable ? compareP95(baseline.summary, result.summary) : null;
await writeResult(`${name}.load.json`, JSON.stringify(result, null, 2));
await writeResult(`${name}.load.md`, loadReport(result, comparison && { baseline, comparison }));

if (baseline && !comparable) {
  console.log(`AC-51: базова лінія з іншого CPU (${baseline.environment.cpu}) — не порівнюється`);
}
const worse = comparison?.filter((c) => !c.ok) ?? [];
for (const c of worse) {
  console.error(`AC-51: ${c.type} — медіана p95 ${c.value} мс > максимуму базової ${c.limit} мс`);
}
process.exit(worse.length ? 1 : 0);
