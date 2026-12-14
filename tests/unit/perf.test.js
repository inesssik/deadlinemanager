// Інструменти виміру (spec §9): сценарій і розрахунки. Самі виміри — make load / profile.
import { expect, test } from 'bun:test';
import { attribute, moduleOf, pickModule } from '../../perf/cpuprofile.js';
import { buildHistory, buildTasks, rankOf, requestOf, typeOf } from '../../perf/scenario.js';
import {
  compareP95,
  counterAt,
  invalidReasons,
  median,
  summarize,
  summarizeRepeat,
} from '../../perf/stats.js';
import { stateOf } from '../../server/domain/states.js';

const tally = (items) =>
  items.reduce((acc, x) => ({ ...acc, [x]: (acc[x] ?? 0) + 1 }), Object.create(null));
const N = 3500; // 70 с × 50 запитів/с

test('сценарій: 200 задач 50/20/30 %, чверть невиконаних прострочена, 5 курсів порівну', () => {
  const tasks = buildTasks();
  expect(tally(tasks.map((t) => t.status))).toMatchObject({ todo: 100, in_progress: 40, done: 60 });
  const overdue = tasks.filter((t) => t.dueAt < '2026');
  expect(overdue).toHaveLength(35);
  expect(overdue.some((t) => t.status === 'done')).toBe(false);
  expect(Object.values(tally(tasks.map((t) => t.courseId)))).toEqual([40, 40, 40, 40, 40]);
});

test('сценарій: 600 записів історії, лише дозволені переходи, останній = статус задачі', () => {
  const tasks = buildTasks();
  const history = buildHistory(tasks);
  expect(history).toHaveLength(600);
  for (const t of tasks) {
    const own = history.filter((h) => h.taskId === t.id);
    expect(own.at(-1).to).toBe(t.status);
    own.forEach((h, i) => {
      if (i === 0) expect([h.from, h.to]).toEqual([null, 'todo']);
      else {
        expect(h.from).toBe(own[i - 1].to);
        expect(stateOf(h.from).canTransitionTo(h.to)).toBe(true);
      }
    });
  }
});

test('мікс: у кожній сотні ітерацій рівно 70/10/5/14/1; rankOf — номер серед свого типу', () => {
  const seen = {};
  for (let n = 0; n < N; n++) {
    const type = typeOf(n);
    expect(rankOf(n)).toBe(seen[type] ?? 0);
    seen[type] = (seen[type] ?? 0) + 1;
  }
  expect(seen).toEqual({ list: 2450, get: 350, history: 175, patch: 490, create: 35 });
});

test('PATCH: кожен перехід за порядком ітерацій дозволений; ключі POST унікальні', () => {
  const status = new Map(buildTasks().map((t) => [t.id, t.status]));
  const keys = new Set();
  for (let n = 0; n < N; n++) {
    const { type, path, body, key } = requestOf(n);
    if (type === 'create') keys.add(key);
    if (type !== 'patch') continue;
    const id = Number(path.split('/')[2]);
    expect(stateOf(status.get(id)).canTransitionTo(body.status)).toBe(true);
    status.set(id, body.status);
  }
  expect(keys.size).toBe(35);
});

const k6 = (extra = {}) => ({
  m_non_2xx: { count: 0 },
  ...Object.fromEntries(
    ['list', 'get', 'history', 'patch', 'create'].map((t) => [`m_${t}`, { count: 1 }]),
  ),
  ...extra,
});

test('AC-41: повтор із не-2xx, dropped_iterations або без якогось типу запиту недійсний', () => {
  expect(invalidReasons(k6())).toEqual([]);
  expect(invalidReasons(k6({ m_non_2xx: { count: 2 } }))).toHaveLength(1);
  expect(invalidReasons(k6({ dropped_iterations: { count: 1 } }))).toHaveLength(1);
  expect(invalidReasons(k6({ m_create: undefined }))).toHaveLength(1);
});

test('counterAt: інтерполяція між семплами; поза ними — помилка', () => {
  const samples = [
    { at: 0, cpuMs: 10 },
    { at: 1000, cpuMs: 30 },
  ];
  expect(counterAt(samples, 'cpuMs', 250)).toBe(15);
  expect(() => counterAt(samples, 'cpuMs', 1001)).toThrow();
  expect(median([3, 1, 2])).toBe(2);
  expect(median([4, 1, 2, 3])).toBe(2.5);
});

test('AC-42: CPU — лише за вікно виміру, на запит і проти латентності; RAM — старт, пік, кінець', () => {
  const metric = (avg) => ({ count: 100, avg, med: 1, 'p(95)': 2, 'p(99)': 3, max: 4 });
  const raw = (avg) => ({
    k6: {
      ...Object.fromEntries(Object.keys(k6()).map((key) => [key, metric(1)])),
      m_total: metric(avg),
      m_clock: { min: 1000, max: 3000 },
    },
    // До вікна — 500 мс CPU старту, після — 900 мс: у розрахунок не входять.
    samples: [
      { at: 0, cpuMs: 0, throttledMs: 0, ramMb: 40 },
      { at: 1000, cpuMs: 500, throttledMs: 0, ramMb: 60 },
      { at: 3000, cpuMs: 700, throttledMs: 10, ramMb: 50 },
      { at: 4000, cpuMs: 1600, throttledMs: 10, ramMb: 45 },
    ],
  });
  const first = summarizeRepeat(raw(3));
  expect(first.cpu).toEqual({
    perRequestMs: 2,
    waitPerRequestMs: 1,
    utilizationPct: 10,
    throttledMs: 10,
  });
  expect(first.ramMb).toEqual({ start: 40, peak: 60, end: 45 });
  expect(first.types.list).toEqual({ count: 100, avg: 1, p50: 1, p95: 2, p99: 3, max: 4 });

  const { total, cpu } = summarize([3, 9, 5].map((avg) => summarizeRepeat(raw(avg))));
  expect(total.avg).toEqual({ median: 5, min: 3, max: 9 });
  expect(cpu.waitPerRequestMs).toEqual({ median: 3, min: 1, max: 7 });
});

test('AC-51: медіана p95 порівнюється з максимумом базової лінії, межа включна', () => {
  const summary = (p95) => ({
    types: Object.fromEntries(
      ['list', 'get', 'history', 'patch', 'create'].map((t) => [t, { p95 }]),
    ),
  });
  const base = summary({ median: 1, min: 0.5, max: 2 });
  expect(compareP95(base, summary({ median: 2, min: 1, max: 9 })).every((c) => c.ok)).toBe(true);
  expect(compareP95(base, summary({ median: 2.1, min: 1, max: 9 })).some((c) => c.ok)).toBe(false);
});

const frame = (id, url, children = [], functionName = 'f') => ({
  id,
  callFrame: { url, functionName, lineNumber: 9 },
  children,
});

test('профіль: семпл — найближчому до вершини кадру server/<модуль>, інакше «фреймворк»', () => {
  expect(moduleOf('file:///app/server/repositories/sqlite/index.js')).toBe('server/repositories');
  expect(moduleOf('file:///app/packages/x/src/index.ts')).toBe('packages/x');
  expect(moduleOf('file:///app/node_modules/fastify/fastify.js')).toBeNull();
  const profile = {
    startTime: 0,
    nodes: [
      frame(1, '', [2]),
      frame(2, 'file:///app/node_modules/fastify/fastify.js', [3]),
      frame(3, 'file:///app/server/services/task-service.js', [4]),
      frame(4, 'file:///app/server/repositories/sqlite/index.js', [5], 'list'),
      frame(5, 'bun:sqlite'),
    ],
    samples: [2, 5, 5, 3, 5],
    timeDeltas: [1000, 1000, 1000, 1000, 1000],
  };
  // Вікно 1–4 мс: останній семпл (5 мс) не враховано.
  const { samples, modules, functions } = attribute(profile, { fromMs: 1, toMs: 4 });
  expect(samples).toBe(4);
  expect(modules).toEqual({ фреймворк: 25, 'server/repositories': 50, 'server/services': 25 });
  expect(functions['server/repositories › list:10']).toBe(50);
});

test('вибір модуля: «фреймворк» не рахується; різниця менша за розкид → не вирішує', () => {
  const s = (median, min, max) => ({ median, min, max });
  const modules = { фреймворк: s(60, 59, 61), a: s(20, 19, 21), b: s(15, 14, 16) };
  expect(pickModule(modules)).toMatchObject({ module: 'a', runnerUp: 'b', decisive: true });
  expect(pickModule({ ...modules, b: s(19, 14, 24) }).decisive).toBe(false);
});
