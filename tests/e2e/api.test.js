// E2E (spec §7): сервер — окремий процес на тимчасовій БД, запити — справжній HTTP.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..', '..');
let proc;
let dir;
let base;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitReady(timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`сервер завершився з кодом ${proc.exitCode}`);
    try {
      if ((await fetch(`${base}/health`)).ok) return;
    } catch {
      // ще не слухає
    }
    await Bun.sleep(50);
  }
  throw new Error('сервер не піднявся вчасно');
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'deadlinehub-e2e-'));
  const port = await freePort();
  base = `http://localhost:${port}`;
  const env = {
    ...process.env,
    DB_PATH: join(dir, 'e2e.db'),
    PORT: String(port),
    LOG_LEVEL: 'warn',
  };
  // Старт сервера seed не виконує (AC-36): курси — тим самим скриптом, що й `make seed`.
  const seeded = Bun.spawnSync([process.execPath, 'scripts/seed.js'], { cwd: ROOT, env });
  if (!seeded.success) throw new Error(`seed: ${seeded.stderr}`);
  proc = Bun.spawn([process.execPath, 'server/main.js'], {
    cwd: ROOT,
    env,
    stdout: 'ignore',
    stderr: 'inherit',
  });
  await waitReady();
});

afterAll(async () => {
  proc?.kill();
  await proc?.exited;
  rmSync(dir, { recursive: true, force: true });
  expect(existsSync(dir)).toBe(false);
});

const http = async (method, path, body, headers = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: body ? { 'content-type': 'application/json', ...headers } : headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
};

test('AC-25: POST → GET /tasks → PATCH → GET …/history через HTTP', async () => {
  const user = { 'x-user-id': 'e2e' };
  const created = await http(
    'POST',
    '/tasks',
    { title: 'Лабораторна 3', dueAt: '2099-01-01T00:00:00.000Z', courseId: 1 },
    user,
  );
  expect(created.status).toBe(201);
  const { id } = created.body;

  const list = await http('GET', '/tasks');
  expect(list.status).toBe(200);
  expect(list.body).toMatchObject([{ id, status: 'todo', courseName: 'Програмування' }]);

  const patched = await http('PATCH', `/tasks/${id}/status`, { status: 'in_progress' }, user);
  expect(patched.status).toBe(200);
  expect(patched.body.status).toBe('in_progress');

  const history = await http('GET', `/tasks/${id}/history`);
  expect(history.status).toBe(200);
  expect(history.body).toMatchObject([
    { fromStatus: null, toStatus: 'todo', changedBy: 'e2e' },
    { fromStatus: 'todo', toStatus: 'in_progress', changedBy: 'e2e' },
  ]);
});
