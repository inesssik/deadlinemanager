// make ramp [NAME=…] (spec §9, AC-52): темп зростає до насичення; БД на диску проти tmpfs.
import { buildImage, environment, runRepeat, withStand } from './docker.js';
import { rampReport, writeResult } from './report.js';
import { RAMP, WARMUP_S } from './scenario.js';
import { diskWait, findLimits, invalidReasons, isSaturated, summarizeStep } from './stats.js';

const name = process.argv[2] || 'latest';
const { image, sha } = buildImage();
const load = (rate) => ({ RATE: rate, MEASURE_S: RAMP.measureS, VUS: RAMP.vus });
const steps = { disk: [], tmpfs: [] };
let version;

async function measure(rate, storage) {
  const raws = [];
  for (let i = 1; i <= RAMP.repeats; i++) {
    const raw = await withStand(image, (stand) => runRepeat(stand, sha, { load: load(rate) }), {
      tmpfs: storage === 'tmpfs',
    });
    const reasons = invalidReasons(raw.k6, { allowDropped: true });
    if (reasons.length) {
      throw new Error(`${storage}, ${rate}/с — ${reasons.join('; ')}\n${raw.k6Log.slice(-2000)}`);
    }
    version = raw.version;
    raws.push(raw);
  }
  return summarizeStep(rate, raws, rate * (WARMUP_S + RAMP.measureS));
}

// Диск і tmpfs — поруч на кожній сходинці: повільний дрейф машини зачіпає обидва однаково.
for (const rate of RAMP.rates) {
  for (const storage of Object.keys(steps)) {
    if (steps[storage].some((s) => isSaturated(s, RAMP.droppedPct))) continue;
    const s = await measure(rate, storage);
    steps[storage].push(s);
    console.log(
      `${storage} ${rate}/с: виконано ${s.achievedRate.median}/с, p95 ${s.p95.median} мс ` +
        `(GET /tasks ${s.listP95.median} мс), пропущено ${s.droppedPct.median} %, CPU ${s.utilizationPct.median} %, тротлінг ${s.throttledMs.median} мс`,
    );
  }
}

const result = {
  name,
  version,
  measuredAt: new Date().toISOString(),
  environment: environment(),
  load: { ...RAMP, warmupS: WARMUP_S },
  limits: Object.fromEntries(Object.entries(steps).map(([k, list]) => [k, findLimits(list, RAMP)])),
  diskWait: diskWait(steps, RAMP.droppedPct),
  steps,
};
await writeResult(`${name}.ramp.json`, JSON.stringify(result, null, 2));
await writeResult(`${name}.ramp.md`, rampReport(result));
for (const [storage, { saturationRate }] of Object.entries(result.limits)) {
  if (saturationRate) continue;
  console.error(`AC-52: ${storage} — насичення не досягнуто, найвищий темп ${RAMP.rates.at(-1)}/с`);
  process.exitCode = 1;
}
