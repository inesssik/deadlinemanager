// Розрахунки над сирими вимірами — чисті функції (tests/unit/perf.test.js).
import { TYPES } from './scenario.js';

export const round = (x, digits = 2) => +x.toFixed(digits);

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const spread = (values) => ({
  median: round(median(values), 3),
  min: round(Math.min(...values), 3),
  max: round(Math.max(...values), 3),
});

// AC-41: причини, чому повтор недійсний; порожній масив — дійсний. У make ramp пропущені
// ітерації — шуканий результат (насичення), а не брак.
export function invalidReasons(k6, { allowDropped = false } = {}) {
  const reasons = [];
  const non2xx = k6.m_non_2xx?.count ?? 0;
  const dropped = k6.dropped_iterations?.count ?? 0;
  if (non2xx > 0) reasons.push(`не-2xx відповідей: ${non2xx}`);
  if (dropped > 0 && !allowDropped) reasons.push(`dropped_iterations: ${dropped}`);
  for (const t of Object.keys(TYPES)) {
    if (!k6[`m_${t}`]?.count) reasons.push(`немає запитів типу ${t}`);
  }
  return reasons;
}

const latency = (m) => ({
  count: m.count,
  avg: round(m.avg, 3),
  p50: round(m.med, 3),
  p95: round(m['p(95)'], 3),
  p99: round(m['p(99)'], 3),
  max: round(m.max, 3),
});

// Лічильник контейнера в момент at: лінійна інтерполяція між щосекундними семплами.
export function counterAt(samples, field, at) {
  const next = samples.findIndex((s) => s.at >= at);
  if (next <= 0) throw new Error('вікно виміру не покрите семплами Docker API');
  const [a, b] = [samples[next - 1], samples[next]];
  return a[field] + ((b[field] - a[field]) * (at - a.at)) / (b.at - a.at);
}

// AC-41, AC-42: латентність за типами, CPU-час контейнера на запит, RAM. Очікування диска звідси
// не вивести: у CPU-час входить фон контейнера. Його показує diskWait (make ramp).
export function summarizeRepeat({ k6, samples }) {
  const { min: from, max: to } = k6.m_clock;
  const delta = (field) => counterAt(samples, field, to) - counterAt(samples, field, from);
  const total = latency(k6.m_total);
  const cpuMs = delta('cpuMs');
  const cpuPerRequest = cpuMs / total.count;
  const ram = samples.map((s) => s.ramMb);
  return {
    total,
    types: Object.fromEntries(Object.keys(TYPES).map((t) => [t, latency(k6[`m_${t}`])])),
    cpu: {
      perRequestMs: round(cpuPerRequest, 3),
      utilizationPct: round((100 * cpuMs) / (to - from), 1),
      throttledMs: round(delta('throttledMs'), 1),
    },
    ramMb: {
      start: round(ram[0], 1),
      peak: round(Math.max(...ram), 1),
      end: round(ram.at(-1), 1),
    },
  };
}

const collect = (repeats, pick) => spread(repeats.map(pick));

export function summarize(repeats) {
  const rows = (pick) =>
    Object.fromEntries(
      ['p50', 'p95', 'p99', 'avg'].map((q) => [q, collect(repeats, (r) => pick(r)[q])]),
    );
  return {
    total: rows((r) => r.total),
    types: Object.fromEntries(Object.keys(TYPES).map((t) => [t, rows((r) => r.types[t])])),
    cpu: Object.fromEntries(
      Object.keys(repeats[0].cpu).map((k) => [k, collect(repeats, (r) => r.cpu[k])]),
    ),
    ramMb: Object.fromEntries(
      Object.keys(repeats[0].ramMb).map((k) => [k, collect(repeats, (r) => r.ramMb[k])]),
    ),
  };
}

// AC-51: межа — найгірший повтор старої версії в усіх її прогонах (базова лінія і control), тобто
// разом із шумом між прогонами. p95 з малої кількості запитів — це 1–2 найповільніші, тому там p50.
export const MIN_FOR_P95 = 200;
export function compareLatency(oldRuns, current) {
  return Object.keys(TYPES).map((type) => {
    const counts = [...oldRuns, current].flatMap((run) =>
      run.repeats.map((r) => r.types[type].count),
    );
    const metric = Math.min(...counts) >= MIN_FOR_P95 ? 'p95' : 'p50';
    const old = oldRuns.map((run) => run.summary.types[type][metric]);
    const limit = Math.max(...old.map((s) => s.max));
    const value = current.summary.types[type][metric].median;
    return { type, metric, old: old.map((s) => s.median), limit, value, ok: value <= limit };
  });
}

// AC-42: очікування диска — p95 PATCH на диску мінус на tmpfs за того самого темпу. Лише сходинки,
// які витримали обидва: за насичення різницю визначає черга, а не диск.
export function diskWait({ disk, tmpfs }, droppedPct) {
  return disk.flatMap((d) => {
    const t = tmpfs.find((s) => s.rate === d.rate);
    if (!t || isSaturated(d, droppedPct) || isSaturated(t, droppedPct)) return [];
    const [onDisk, onTmpfs] = [d.patchP95.median, t.patchP95.median];
    return [{ rate: d.rate, disk: onDisk, tmpfs: onTmpfs, waitMs: round(onDisk - onTmpfs, 3) }];
  });
}

// AC-52: одна сходинка темпу — медіани повторів. За насичення виконаний темп нижчий за заданий.
export function summarizeStep(rate, raws, scheduled) {
  const repeats = raws.map((raw) => {
    const { min: from, max: to } = raw.k6.m_clock;
    const r = summarizeRepeat(raw);
    return {
      achievedRate: round((1000 * r.total.count) / (to - from), 1),
      dropped: raw.k6.dropped_iterations?.count ?? 0,
      droppedPct: round((100 * (raw.k6.dropped_iterations?.count ?? 0)) / scheduled, 2),
      p50: r.total.p50,
      p95: r.total.p95,
      p99: r.total.p99,
      listP95: r.types.list.p95,
      patchP95: r.types.patch.p95,
      cpuPerRequestMs: r.cpu.perRequestMs,
      utilizationPct: r.cpu.utilizationPct,
      throttledMs: r.cpu.throttledMs,
    };
  });
  const fields = Object.keys(repeats[0]);
  return { rate, ...Object.fromEntries(fields.map((f) => [f, collect(repeats, (r) => r[f])])) };
}

// Насичення: медіана частки пропущених ітерацій (разом із розігрівом) вища за поріг.
export const isSaturated = (step, droppedPct) => step.droppedPct.median > droppedPct;

// AC-52: де p95 GET /tasks почав рости (понад growth × першої сходинки) і де темп уже не витримано.
// Саме GET /tasks: p95 усіх запитів визначають записи, він коливається разом із COMMIT і без черги.
export function findLimits(steps, { growth, droppedPct }) {
  const threshold = round(growth * steps[0].listP95.median, 3);
  return {
    threshold,
    growthRate: steps.find((s) => s.listP95.median > threshold)?.rate ?? null,
    saturationRate: steps.find((s) => isSaturated(s, droppedPct))?.rate ?? null,
    peakRate: Math.max(...steps.map((s) => s.achievedRate.median)),
  };
}
