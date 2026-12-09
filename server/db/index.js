// Підключення, міграції (spec §8) і seed. Схему створюють лише міграції, seed — лише `make seed`.
import { Database } from 'bun:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { MIGRATIONS_DIR, migrateBackground, migrateSchema } from './migrations.js';

export { MIGRATIONS_DIR, migrateBackground, migrateSchema };

const SEED = readFileSync(new URL('./seed.sql', import.meta.url), 'utf8');

// AC-39 (spec §5): чужий запис (фонова міграція, інший слот) чекаємо в SQLite до 2 с, а не
// падаємо одразу; це очікування блокування, не повтор запиту. Довше → SQLITE_BUSY → 503.
export const BUSY_TIMEOUT_MS = 2000;

export function openDb(path = ':memory:', { busyTimeoutMs = BUSY_TIMEOUT_MS } = {}) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { strict: true });
  db.run(`PRAGMA busy_timeout = ${Number(busyTimeoutMs)}`);
  db.run('PRAGMA foreign_keys = ON');
  db.run('PRAGMA journal_mode = WAL');
  return db;
}

// AC-36: INSERT OR IGNORE — повторний запуск не створює дублікатів.
export function seed(db) {
  db.run(SEED);
}

// Тести: schema-міграції + seed тим самим runner-ом (spec §8). Фонові — migrateBackground.
export function prepareDb(path = ':memory:', { withSeed = true, dir } = {}) {
  const db = openDb(path);
  migrateSchema(db, { dir });
  if (withSeed) seed(db);
  return db;
}

// AC-35: data- та index-міграції в окремому воркері з власним підключенням — головний потік
// (HTTP) вільний навіть під час довгого CREATE INDEX. Проміс не відхиляється: помилку логуємо.
export function startBackgroundMigrations(path, { dir = MIGRATIONS_DIR, log, pauseMs } = {}) {
  return new Promise((resolve) => {
    const worker = new Worker(new URL('./migration-worker.js', import.meta.url).href);
    const finish = (result) => {
      worker.terminate();
      resolve(result);
    };
    // Помилка міграції (повідомлення воркера) або збій самого воркера (ErrorEvent).
    const fail = ({ message, code }) => {
      const error = { message, code };
      log?.error({ err: error }, 'background migration failed');
      finish({ ok: false, error });
    };
    worker.onmessage = ({ data }) => {
      if (data.type === 'log') log?.info(data.obj, data.msg);
      else if (data.type === 'done') finish({ ok: true, applied: data.applied });
      else fail(data.error);
    };
    worker.onerror = fail;
    worker.postMessage({ path, dir, pauseMs });
  });
}
