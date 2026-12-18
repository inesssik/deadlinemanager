// Інструменти виміру (spec §9): сценарій і розрахунки. Самі виміри — make load / profile.
import { expect, test } from 'bun:test';
import { attribute, moduleOf, pickModule } from '../../perf/cpuprofile.js';
import { buildHistory, buildTasks, rankOf, requestOf, typeOf } from '../../perf/scenario.js';
import {
  compareLatency,
  counterAt,
  diskWait,
  findLimits,
  invalidReasons,
  isSaturated,
  median,
  summarize,
  summarizeRepeat,
  summarizeStep,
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

test('AC-42: CPU — лише за вікно виміру, на запит; RAM — старт, пік, кінець', () => {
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
    utilizationPct: 10,
    throttledMs: 10,
  });
  expect(first.ramMb).toEqual({ start: 40, peak: 60, end: 45 });
  expect(first.types.list).toEqual({ count: 100, avg: 1, p50: 1, p95: 2, p99: 3, max: 4 });

  const { total } = summarize([3, 9, 5].map((avg) => summarizeRepeat(raw(avg))));
  expect(total.avg).toEqual({ median: 5, min: 3, max: 9 });
});

test('AC-42: очікування диска — різниця p95 PATCH на тому самому темпі, без сходинок насичення', () => {
  const step = (rate, p95, dropped = 0) => ({
    rate,
    patchP95: { median: p95 },
    droppedPct: { median: dropped },
  });
  const steps = {
    disk: [step(50, 7), step(100, 8), step(200, 90, 11)],
    tmpfs: [step(50, 0.5), step(100, 1, 5), step(200, 1), step(400, 2)],
  };
  expect(diskWait(steps, 1)).toEqual([{ rate: 50, disk: 7, tmpfs: 0.5, waitMs: 6.5 }]);
});

test('AC-51: межа — найгірший повтор старої версії в обох прогонах, включно; мало запитів → p50', () => {
  const TYPE_NAMES = ['list', 'get', 'history', 'patch', 'create'];
  const each = (value) => Object.fromEntries(TYPE_NAMES.map((t) => [t, value(t)]));
  const run = (median, max) => ({
    summary: {
      types: each(() => ({ p50: { median: median / 10, max: max / 10 }, p95: { median, max } })),
    },
    repeats: [1, 2].map(() => ({
      types: each((t) => ({ count: { history: 199, create: 30, get: 200 }[t] ?? 300 })),
    })),
  });
  const old = [run(10, 20), run(11, 30)];
  const atLimit = compareLatency(old, run(30, 90));
  expect(atLimit.every((c) => c.ok)).toBe(true);
  expect(Object.fromEntries(atLimit.map((c) => [c.type, c.metric]))).toEqual({
    ...{ list: 'p95', get: 'p95', patch: 'p95' },
    ...{ history: 'p50', create: 'p50' },
  });
  expect(atLimit[0]).toMatchObject({ old: [10, 11], limit: 30, value: 30 });
  expect(compareLatency(old, run(31, 90)).some((c) => c.ok)).toBe(false);
});

test('AC-52: нових задач не більше 35 за будь-якого темпу, той самий ключ — те саме тіло', () => {
  const bodies = new Map();
  for (let n = 0; n < 100_000; n++) {
    const { type, key, body } = requestOf(n);
    if (type !== 'create') continue;
    if (bodies.has(key)) expect(body).toEqual(bodies.get(key));
    bodies.set(key, body);
  }
  expect(bodies.size).toBe(35);
});

test('AC-52: сходинка — виконаний темп за вікно виміру, частка пропущених, медіани повторів', () => {
  const raw = (dropped) => {
    const metric = { count: 100, avg: 1, med: 1, 'p(95)': 2, 'p(99)': 3, max: 4 };
    return {
      k6: {
        ...Object.fromEntries(Object.keys(k6()).map((key) => [key, metric])),
        m_total: metric,
        m_clock: { min: 1000, max: 3000 },
        ...(dropped && { dropped_iterations: { count: dropped } }),
      },
      samples: [
        { at: 0, cpuMs: 0, throttledMs: 0, ramMb: 40 },
        { at: 4000, cpuMs: 2000, throttledMs: 0, ramMb: 40 },
      ],
    };
  };
  const step = summarizeStep(100, [raw(0), raw(4), raw(90)], 200);
  expect(step.rate).toBe(100);
  expect(step.achievedRate.median).toBe(50);
  expect(step.droppedPct).toEqual({ median: 2, min: 0, max: 45 });
  expect(step.utilizationPct.median).toBe(50);
  expect(isSaturated(step, 1)).toBe(true);
  expect(isSaturated(step, 2)).toBe(false); // «понад», межа не входить
  expect(invalidReasons(k6({ dropped_iterations: { count: 1 } }), { allowDropped: true })).toEqual(
    [],
  );
});

test('AC-52: p95 GET /tasks почав рости — понад growth від першої сходинки; не досягнуто → null', () => {
  // p95 усіх запитів росте вже на 100/с (повільний COMMIT) — на межу він не впливає.
  const step = (rate, listP95, droppedPct) => ({
    rate,
    p95: { median: rate === 50 ? 1 : 100 },
    listP95: { median: listP95 },
    droppedPct: { median: droppedPct },
    achievedRate: { median: rate * (1 - droppedPct / 100) },
  });
  const options = { growth: 2, droppedPct: 1 };
  const steps = [step(50, 3, 0), step(100, 6, 0), step(200, 7, 1), step(400, 90, 50)];
  expect(findLimits(steps, options)).toEqual({
    threshold: 6,
    growthRate: 200,
    saturationRate: 400,
    peakRate: 200,
  });
  expect(findLimits(steps.slice(0, 2), options)).toMatchObject({
    growthRate: null,
    saturationRate: null,
  });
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
