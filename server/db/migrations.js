// Runner міграцій (spec §8, ADR 0013): лише вперед, облік у schema_migrations (id, kind, applied_at).
//   schema/  — на старті до listen, в одній транзакції BEGIN IMMEDIATE (блокує);
//   data/    — у фоні після listen: файл — один ідемпотентний DML-оператор, що обробляє батч;
//              runner повторює його, доки він змінює рядки (0 змін — міграцію завершено);
//   indexes/ — у фоні після listen: CREATE INDEX IF NOT EXISTS.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url));
export const BACKGROUND_KINDS = ['data', 'indexes'];

export function ensureMigrationsTable(db) {
  db.run(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('schema', 'data', 'indexes')),
    applied_at DATETIME NOT NULL,
    PRIMARY KEY (kind, id)
  )`);
}

// Файли *.sql каталогу kind у лексикографічному порядку (0001-…, 0002-…).
export function listMigrations(dir, kind) {
  let files;
  try {
    files = readdirSync(join(dir, kind));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  return files
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => ({ id: f.slice(0, -4), path: join(dir, kind, f) }));
}

const appliedIds = (db, kind) =>
  new Set(
    db
      .query('SELECT id FROM schema_migrations WHERE kind = ?')
      .all(kind)
      .map((r) => r.id),
  );

const markApplied = (db, kind, id) =>
  db
    .query('INSERT OR IGNORE INTO schema_migrations (id, kind, applied_at) VALUES (?, ?, ?)')
    .run(id, kind, new Date().toISOString());

// AC-34: усі незастосовані schema-міграції — одна транзакція; повторний старт нічого не змінює.
// BEGIN IMMEDIATE серіалізує blue і green, що стартують на одній БД.
export function migrateSchema(db, { dir = MIGRATIONS_DIR, log } = {}) {
  ensureMigrationsTable(db);
  const pending = listMigrations(dir, 'schema');
  const applied = [];
  db.run('BEGIN IMMEDIATE');
  try {
    const done = appliedIds(db, 'schema');
    for (const m of pending) {
      if (done.has(m.id)) continue;
      db.run(readFileSync(m.path, 'utf8'));
      markApplied(db, 'schema', m.id);
      applied.push(m.id);
    }
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  for (const id of applied) log?.info({ migration: id, kind: 'schema' }, 'migration applied');
  return applied;
}

async function runData(db, sql, pauseMs) {
  let rows = 0;
  for (;;) {
    const { changes } = db.run(sql);
    if (changes === 0) return rows;
    rows += changes;
    await Bun.sleep(pauseMs); // віддати блокування запису HTTP-запитам між батчами
  }
}

// AC-35: data, потім indexes. Помилка зупиняє лише фонові міграції (решту — на наступному старті).
export async function migrateBackground(db, { dir = MIGRATIONS_DIR, log, pauseMs = 10 } = {}) {
  ensureMigrationsTable(db);
  const applied = [];
  for (const kind of BACKGROUND_KINDS) {
    const done = appliedIds(db, kind);
    for (const m of listMigrations(dir, kind)) {
      if (done.has(m.id)) continue;
      const started = performance.now();
      const sql = readFileSync(m.path, 'utf8');
      let rows;
      if (kind === 'data') rows = await runData(db, sql, pauseMs);
      else db.run(sql);
      markApplied(db, kind, m.id);
      applied.push(`${kind}/${m.id}`);
      const ms = Math.round(performance.now() - started);
      log?.info({ migration: m.id, kind, rows, ms }, 'migration applied');
    }
  }
  return applied;
}
