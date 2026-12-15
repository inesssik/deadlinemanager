// Виконується в контейнері (make db-analyze): план, рядки й час кожного SQL із §4 (AC-44).
// Текст SQL не копіюється: його записує обгортка БД, поки працюють справжні репозиторії.
import { URLSearchParams } from 'node:url';
import { migrateBackground, openDb } from '../server/db/index.js';
import { createSqliteRepos } from '../server/main.js';
import { defaultStrategies } from '../server/services/strategies/index.js';
import { TaskService } from '../server/services/task-service.js';
import { INDEX_GAIN_MS, LIST_QUERIES } from './scenario.js';
import { median } from './stats.js';

const RUNS = 1000;
const AT = '2026-01-01T00:00:00.000Z';
const db = openDb(process.env.DB_PATH);
await migrateBackground(db, { pauseMs: 0 }); // індекси — як після старту сервісу

const queries = new Map(); // SQL → { op, sql, method, params }
let op;
const recorder = {
  query(sql) {
    const call = (method) =>
      function (...params) {
        if (!queries.has(sql)) queries.set(sql, { op, sql, method, params });
        return db.query(sql)[method](...params);
      };
    return { all: call('all'), get: call('get'), run: call('run') };
  },
};
const repos = createSqliteRepos(recorder);
const newTask = {
  title: 'Нова задача',
  courseId: 1,
  status: 'todo',
  dueAt: AT,
  createdAt: AT,
  updatedAt: AT,
};
const entry = { taskId: 100, fromStatus: 'todo', toStatus: 'in_progress', changedBy: 'student' };
const key = { key: 'k', requestHash: 'h', taskId: 100, createdAt: AT };
const steps = [
  ['TaskRepository.list', () => repos.tasks.list()],
  ['TaskRepository.findById', () => repos.tasks.findById(100)],
  ['CourseRepository.findById', () => repos.courses.findById(1)],
  ['HistoryRepository.listByTaskId', () => repos.history.listByTaskId(100)],
  ['TaskRepository.save (UPDATE)', () => repos.tasks.save({ ...newTask, id: 100 })],
  ['TaskRepository.save (INSERT)', () => repos.tasks.save(newTask)],
  ['HistoryRepository.append', () => repos.history.append({ ...entry, changedAt: AT })],
  ['IdempotencyRepository.save', () => repos.idempotency.save(key)],
  ['IdempotencyRepository.find', () => repos.idempotency.find('k')],
];
db.run('BEGIN');
for (const [name, fn] of steps) {
  op = name;
  fn();
}
db.run('ROLLBACK'); // далі — рівно дані сценарію

const count = (table) => db.query(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const ALIASES = { t: 'tasks', c: 'courses' };

// Прочитані рядки — з плану: SCAN — уся таблиця; SEARCH за унікальним ключем — 1 на кожен рядок
// зовнішнього циклу; SEARCH за неунікальним індексом — стільки, скільки повернуто.
function rowsRead(plan, returned) {
  let outer = 1;
  let total = 0;
  for (const detail of plan) {
    const [, kind, alias] = /^(SCAN|SEARCH) (\w+)/.exec(detail) ?? [];
    if (!kind) continue;
    if (kind === 'SCAN') outer *= count(ALIASES[alias] ?? alias);
    else if (!/PRIMARY KEY|autoindex/.test(detail)) outer *= returned;
    total += outer;
  }
  return total;
}

function measure({ op, sql, method, params }) {
  const stmt = db.query(sql);
  const plan = db
    .query(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...params)
    .map((r) => r.detail);
  const times = [];
  let result;
  for (let i = 0; i < RUNS; i++) {
    // Ключ ідемпотентності унікальний: у кожного INSERT — свій.
    const args = sql.startsWith('INSERT INTO idempotency') ? [`r${i}`, ...params.slice(1)] : params;
    const started = performance.now();
    result = stmt[method](...args);
    times.push(performance.now() - started);
  }
  const returned = method === 'all' ? result.length : method === 'get' ? Number(!!result) : 0;
  const scan = plan.map((d) => /^SCAN (\w+)/.exec(d)?.[1]).find(Boolean);
  return {
    op,
    sql,
    plan,
    returned,
    read: rowsRead(plan, returned),
    scanned: scan ? count(ALIASES[scan] ?? scan) : 0,
    medianMs: median(times),
  };
}

// GET /tasks (AC-44): скільки рядків отримує клієнт після стратегій і що дав би індекс, якби
// фільтр був у SQL. Індекс живе лише в транзакції, яку буде відкочено.
const CONDITIONS = {
  status: { sql: 't.status = ?', column: 'status' },
  courseId: { sql: 't.course_id = ?', column: 'course_id' },
  overdue: { sql: `t.status <> 'done' AND t.due_at < ?`, column: 'due_at', param: () => AT },
};
const parse = (query) => {
  const { courseId, overdue, ...rest } = Object.fromEntries(new URLSearchParams(query));
  return {
    ...rest,
    ...(courseId && { courseId: Number(courseId) }),
    ...(overdue && { overdue: overdue === 'true' }),
  };
};

function timeAll(conn, sql, params) {
  const stmt = conn.prepare(sql);
  const times = [];
  let rows;
  for (let i = 0; i < RUNS; i++) {
    const started = performance.now();
    rows = stmt.all(...params);
    times.push(performance.now() - started);
  }
  stmt.finalize();
  return { ms: median(times), rows: rows.length };
}

function measureFilter(conn, query) {
  const service = new TaskService({
    ...{ repos: createSqliteRepos(conn), strategies: defaultStrategies() },
    now: () => new Date(AT),
  });
  const filter = parse(query);
  const client = service.list(filter).length;
  const { sql } = list.find((q) => q.op === 'TaskRepository.list');
  const used = Object.entries(CONDITIONS).filter(([name]) => filter[name] !== undefined);
  const all = timeAll(conn, sql, []);
  if (!used.length) return { query, read: all.rows, client, allMs: all.ms };

  const where = `${sql} WHERE ${used.map(([, c]) => c.sql).join(' AND ')}`;
  const params = used.map(([name, c]) => c.param?.() ?? filter[name]);
  const plain = timeAll(conn, where, params);
  if (plain.rows !== client) throw new Error(`${query}: WHERE дає ${plain.rows}, API — ${client}`);
  const index = `tasks (${used.map(([, c]) => c.column).join(', ')})`;
  conn.run(`CREATE INDEX perf_candidate ON ${index}`);
  const indexed = timeAll(conn, where, params);
  const explain = conn.prepare(`EXPLAIN QUERY PLAN ${where}`);
  const plan = explain.all(...params);
  explain.finalize();
  conn.run('DROP INDEX perf_candidate');
  return {
    ...{ query, read: all.rows, client, allMs: all.ms, whereMs: plain.ms, indexMs: indexed.ms },
    ...{ index, indexUsed: plan.some((p) => p.detail.includes('perf_candidate')) },
  };
}

// Спершу читання, потім записи; усе відкочується — вимір не змінює обсяг даних для читань.
db.run('BEGIN');
const list = [...queries.values()];
const reads = list.filter((q) => q.method !== 'run').map(measure);
const writes = list.filter((q) => q.method === 'run').map(measure);
db.run('ROLLBACK');
db.close();

// Окреме з'єднання: відкриті запити попереднього не дали б видалити індекс.
const filterDb = openDb(process.env.DB_PATH);
filterDb.run('BEGIN');
const filters = LIST_QUERIES.map((query) => measureFilter(filterDb, query(1)));
filterDb.run('ROLLBACK');
filterDb.close();

// transaction(fn): ціна BEGIN IMMEDIATE + COMMIT (fsync WAL) навколо одного INSERT.
const txDb = openDb(process.env.DB_PATH);
const append = txDb.query(
  `INSERT INTO task_history (task_id, to_status, changed_by, changed_at) VALUES (1, 'todo', 'x', '')`,
);
const commits = [];
const tx = txDb.transaction(() => append.run());
for (let i = 0; i < RUNS; i++) {
  const started = performance.now();
  tx.immediate();
  commits.push(performance.now() - started);
}
txDb.close();
console.log(
  JSON.stringify({
    version: process.env.GIT_SHA,
    runs: RUNS,
    queries: [...reads, ...writes],
    filters,
    indexGainMs: INDEX_GAIN_MS,
    transactionMs: median(commits),
  }),
);
