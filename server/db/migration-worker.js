// Воркер фонових міграцій (spec §8, AC-35): власне підключення до того ж файлу БД.
// busy_timeout — лише тут: воркер чекає на блокування запису, HTTP-запити — ні (503 без ретраїв).
import { migrateBackground, openDb } from './index.js';

self.onmessage = async ({ data: { path, dir, pauseMs } }) => {
  const log = { info: (obj, msg) => postMessage({ type: 'log', obj, msg }) };
  let db;
  let result;
  try {
    db = openDb(path);
    db.run('PRAGMA busy_timeout = 5000');
    result = { type: 'done', applied: await migrateBackground(db, { dir, log, pauseMs }) };
  } catch (err) {
    result = { type: 'error', error: { message: err.message, code: err.code } };
  } finally {
    db?.close();
  }
  // Після close: головний потік завершує воркер, підключення вже звільнене.
  postMessage(result);
};
