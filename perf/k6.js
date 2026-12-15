// k6 (ADR 0015): відкрита модель, сталий темп; запит визначає номер ітерації (scenario.js).
// Темп, тривалість і VU за замовчуванням — make load; make ramp передає свої через змінні.
import { check } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';
import { MEASURE_S, RATE, requestOf, TYPES, WARMUP_S } from './scenario.js';

const measureS = Number(__ENV.MEASURE_S || MEASURE_S);
const vus = Number(__ENV.VUS || 0); // 0 — як у make load: 20 одразу, до 50

export const options = {
  scenarios: {
    student: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE || RATE),
      timeUnit: '1s',
      duration: `${WARMUP_S + measureS}s`,
      preAllocatedVUs: vus || 20,
      maxVUs: vus || 50,
    },
  },
  summaryTrendStats: ['count', 'avg', 'min', 'med', 'p(95)', 'p(99)', 'max'],
};

const total = new Trend('m_total', true);
const byType = Object.fromEntries(Object.keys(TYPES).map((t) => [t, new Trend(`m_${t}`, true)]));
const clock = new Trend('m_clock'); // межі вікна виміру (epoch, мс) — для CPU контейнера
const non2xx = new Counter('m_non_2xx'); // разом із розігрівом

export default function () {
  const n = exec.scenario.iterationInTest;
  const { type, method, path, body, key } = requestOf(n);
  const headers = { 'X-User-Id': 'student' };
  if (body) headers['Content-Type'] = 'application/json';
  if (key) headers['Idempotency-Key'] = key;
  const started = Date.now();
  const res = http.request(method, `${__ENV.BASE_URL}${path}`, body ? JSON.stringify(body) : null, {
    headers,
  });
  const ok = check(res, { '2xx': (r) => r.status >= 200 && r.status < 300 });
  non2xx.add(ok ? 0 : 1);
  if (!ok) console.error(`${method} ${path} → ${res.status} ${res.body}`);
  // За часом, а не за номером ітерації: за пропусків номери відстають від розкладу.
  if (started - exec.scenario.startTime < WARMUP_S * 1000) return;
  clock.add(started);
  clock.add(Date.now());
  total.add(res.timings.duration);
  byType[type].add(res.timings.duration);
}

export function handleSummary({ metrics }) {
  const values = Object.fromEntries(Object.entries(metrics).map(([k, m]) => [k, m.values]));
  return { stdout: JSON.stringify(values) };
}
