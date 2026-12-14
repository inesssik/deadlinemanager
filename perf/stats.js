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

// AC-41: причини, чому повтор недійсний; порожній масив — дійсний.
export function invalidReasons(k6) {
  const reasons = [];
  const non2xx = k6.m_non_2xx?.count ?? 0;
  const dropped = k6.dropped_iterations?.count ?? 0;
  if (non2xx > 0) reasons.push(`не-2xx відповідей: ${non2xx}`);
  if (dropped > 0) reasons.push(`dropped_iterations: ${dropped}`);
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

// AC-41, AC-42: латентність за типами, CPU-час на запит проти середньої латентності, RAM.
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
      waitPerRequestMs: round(total.avg - cpuPerRequest, 3),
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

// AC-51: медіана p95 кожного типу не вища за максимум p95 базової лінії.
export function compareP95(baseline, current) {
  return Object.keys(TYPES).map((type) => {
    const limit = baseline.types[type].p95.max;
    const value = current.types[type].p95.median;
    return { type, baseline: baseline.types[type].p95.median, limit, value, ok: value <= limit };
  });
}
