// Виконується в контейнері (make db-analyze): план, рядки й час кожного SQL із §4 (AC-44).
// Текст SQL не копіюється: його записує обгортка БД, поки працюють справжні репозиторії.
import { migrateBackground, openDb } from '../server/db/index.js';
import { createSqliteRepos } from '../server/repositories/sqlite/index.js';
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

// Спершу читання, потім записи; усе відкочується — вимір не змінює обсяг даних для читань.
db.run('BEGIN');
const list = [...queries.values()];
const reads = list.filter((q) => q.method !== 'run').map(measure);
const writes = list.filter((q) => q.method === 'run').map(measure);
db.run('ROLLBACK');
db.close();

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
    transactionMs: median(commits),
  }),
);
