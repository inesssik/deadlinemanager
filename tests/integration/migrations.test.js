// Міграції на старті сервера (spec §8): schema до listen, data/indexes у фоні, без seed.
import { afterEach, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIGRATIONS_DIR, migrateBackground, migrateSchema, openDb } from '../../server/db/index.js';
import { listMigrations } from '../../server/db/migrations.js';
import { start } from '../../server/main.js';

const ROOT = join(import.meta.dir, '..', '..');
let dir;
let running = [];

afterEach(async () => {
  for (const { app, background } of running) {
    await background;
    await app.close();
  }
  running = [];
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); // Windows: EBUSY
});

async function boot(opts = {}) {
  const logs = [];
  const logger = { level: 'info', stream: { write: (l) => logs.push(JSON.parse(l)) } };
  const server = await start({
    dbPath: join(dir, 'app.db'),
    port: 0,
    host: '127.0.0.1',
    version: 'test',
    logger,
    ...opts,
  });
  running.push(server);
  const { port } = server.app.server.address();
  const health = () => fetch(`http://127.0.0.1:${port}/health`).then((r) => r.status);
  return { ...server, logs, health };
}

const rows = (sql) => {
  const db = openDb(join(dir, 'app.db'));
  try {
    return db.query(sql).all();
  } finally {
    db.close();
  }
};

const msgIndex = (logs, pred) => logs.findIndex(pred);

// Каталог міграцій для тесту: справжні schema/ + додаткові файли.
function migrationsWith(files) {
  const m = join(dir, 'migrations');
  cpSync(join(MIGRATIONS_DIR, 'schema'), join(m, 'schema'), { recursive: true });
  for (const [name, sql] of Object.entries(files)) {
    mkdirSync(join(m, name, '..'), { recursive: true });
    writeFileSync(join(m, name), sql);
  }
  return m;
}

const DEMO_SCHEMA = `CREATE TABLE demo (id INTEGER PRIMARY KEY, done INTEGER NOT NULL DEFAULT 0);
INSERT INTO demo (done)
  WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 100) SELECT 0 FROM n;`;
const DEMO_BATCH =
  'UPDATE demo SET done = 1 WHERE id IN (SELECT id FROM demo WHERE done = 0 LIMIT 1)';

test('AC-34: schema-міграції застосовано до listen рівно один раз; повторний старт нічого не змінює', async () => {
  dir = mkdtempSync(join(tmpdir(), 'deadlinehub-mig-'));
  const first = await boot();
  const applied = msgIndex(
    first.logs,
    (l) => l.msg === 'migration applied' && l.kind === 'schema' && l.migration === '0001-init',
  );
  const listening = msgIndex(first.logs, (l) => /Server listening/.test(l.msg));
  expect(applied).toBeGreaterThanOrEqual(0);
  expect(applied).toBeLessThan(listening);
  expect(await first.health()).toBe(200);
  await first.background;
  await first.app.close();
  running = [];

  const before = rows("SELECT id, kind, applied_at FROM schema_migrations WHERE kind = 'schema'");
  expect(before.map((r) => r.id)).toEqual(['0001-init']);

  const second = await boot();
  expect(second.logs.some((l) => l.msg === 'migration applied' && l.kind === 'schema')).toBe(false);
  expect(rows("SELECT id, kind, applied_at FROM schema_migrations WHERE kind = 'schema'")).toEqual(
    before,
  );
  expect(rows("SELECT name FROM sqlite_master WHERE name = 'tasks'")).toHaveLength(1);
});

test('AC-35: data- та index-міграції йдуть після listen; поки тривають, GET /health → 200', async () => {
  dir = mkdtempSync(join(tmpdir(), 'deadlinehub-mig-'));
  const migrationsDir = migrationsWith({
    'schema/0002-demo.sql': DEMO_SCHEMA,
    'data/0001-demo-done.sql': DEMO_BATCH,
    'indexes/0001-demo-done.sql': 'CREATE INDEX IF NOT EXISTS idx_demo_done ON demo (done);',
  });
  const server = await boot({ migrationsDir, pauseMs: 5 });
  let settled = false;
  server.background.then(() => (settled = true));

  expect(await server.health()).toBe(200);
  expect(settled).toBe(false);

  expect(await server.background).toMatchObject({ ok: true });
  expect(rows('SELECT COUNT(*) AS n FROM demo WHERE done = 0')).toEqual([{ n: 0 }]);
  expect(rows("SELECT name FROM sqlite_master WHERE name = 'idx_demo_done'")).toHaveLength(1);
  expect(
    rows("SELECT kind, id FROM schema_migrations WHERE kind != 'schema' ORDER BY kind"),
  ).toEqual([
    { kind: 'data', id: '0001-demo-done' },
    { kind: 'indexes', id: '0001-demo-done' },
  ]);
  const listening = msgIndex(server.logs, (l) => /Server listening/.test(l.msg));
  const data = msgIndex(server.logs, (l) => l.msg === 'migration applied' && l.kind === 'data');
  expect(server.logs[data]).toMatchObject({ rows: 100 });
  expect(listening).toBeLessThan(data);
});

test('AC-35: помилка фонової міграції логується й не зупиняє процес', async () => {
  dir = mkdtempSync(join(tmpdir(), 'deadlinehub-mig-'));
  const migrationsDir = migrationsWith({
    'indexes/0001-broken.sql': 'CREATE INDEX IF NOT EXISTS idx_broken ON no_such_table (x);',
  });
  const server = await boot({ migrationsDir });

  const result = await server.background;
  expect(result).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining('no_such_table') },
  });
  expect(server.logs.some((l) => l.level === 50 && l.msg === 'background migration failed')).toBe(
    true,
  );
  expect(await server.health()).toBe(200);
  expect(rows("SELECT id FROM schema_migrations WHERE kind = 'indexes'")).toEqual([]);
});

test('AC-36: старт сервера не виконує seed; make seed заповнює courses без дублікатів', async () => {
  dir = mkdtempSync(join(tmpdir(), 'deadlinehub-mig-'));
  const server = await boot();
  await server.background;
  await server.app.close();
  running = [];
  expect(rows('SELECT COUNT(*) AS n FROM courses')).toEqual([{ n: 0 }]);

  const seed = () =>
    Bun.spawnSync([process.execPath, 'scripts/seed.js'], {
      cwd: ROOT,
      env: { ...process.env, DB_PATH: join(dir, 'app.db') },
    });
  expect(seed().success).toBe(true);
  expect(seed().success).toBe(true);
  expect(rows('SELECT id, name FROM courses ORDER BY id')).toEqual([
    { id: 1, name: 'Програмування' },
    { id: 2, name: 'Бази даних' },
    { id: 3, name: 'Математичний аналіз' },
  ]);
});

// Runner напряму (у сервері data/indexes виконує Worker, покриття якого не рахується).
test('migrateBackground: data батчами до 0 змін, indexes; повторний запуск нічого не робить', async () => {
  dir = mkdtempSync(join(tmpdir(), 'deadlinehub-mig-'));
  const migrationsDir = migrationsWith({
    'schema/0002-demo.sql': DEMO_SCHEMA,
    'data/0001-demo-done.sql': DEMO_BATCH,
    'indexes/0001-demo-done.sql': 'CREATE INDEX IF NOT EXISTS idx_demo_done ON demo (done);',
  });
  const db = openDb(':memory:');
  expect(migrateSchema(db, { dir: migrationsDir })).toEqual(['0001-init', '0002-demo']);
  const logs = [];
  const log = { info: (obj, msg) => logs.push({ ...obj, msg }) };
  expect(await migrateBackground(db, { dir: migrationsDir, log, pauseMs: 0 })).toEqual([
    'data/0001-demo-done',
    'indexes/0001-demo-done',
  ]);
  expect(logs[0]).toMatchObject({ kind: 'data', migration: '0001-demo-done', rows: 100 });
  expect(db.query('SELECT COUNT(*) AS n FROM demo WHERE done = 0').get().n).toBe(0);
  expect(await migrateBackground(db, { dir: migrationsDir, pauseMs: 0 })).toEqual([]);
  expect(migrateSchema(db, { dir: migrationsDir })).toEqual([]);
  db.close();
});

test('migrateSchema: помилка в будь-якому файлі → ROLLBACK усіх, schema_migrations порожня', () => {
  dir = mkdtempSync(join(tmpdir(), 'deadlinehub-mig-'));
  const migrationsDir = migrationsWith({ 'schema/0002-broken.sql': 'CREATE TABLE oops (;' });
  const db = openDb(':memory:');
  expect(() => migrateSchema(db, { dir: migrationsDir })).toThrow();
  expect(db.query("SELECT name FROM sqlite_master WHERE name IN ('tasks', 'oops')").all()).toEqual(
    [],
  );
  expect(db.query('SELECT COUNT(*) AS n FROM schema_migrations').get().n).toBe(0);
  db.close();
});

test('listMigrations: відсутній каталог → [], лише *.sql за порядком імен', () => {
  dir = mkdtempSync(join(tmpdir(), 'deadlinehub-mig-'));
  const migrationsDir = migrationsWith({
    'data/0002-b.sql': 'SELECT 1',
    'data/0001-a.sql': 'SELECT 1',
    'data/README.md': '-',
  });
  expect(listMigrations(migrationsDir, 'indexes')).toEqual([]);
  expect(listMigrations(migrationsDir, 'data').map((m) => m.id)).toEqual(['0001-a', '0002-b']);
  expect(() => listMigrations(join(migrationsDir, 'data'), '0001-a.sql')).toThrow(); // ENOTDIR
});
