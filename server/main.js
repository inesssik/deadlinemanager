// Composition root (spec §2): ресурси, сервіс, контекст запиту, глобальний обробник помилок.
import { randomUUID } from 'node:crypto';
import { createMemoryStore, createSqliteStore } from '@deadlinehub/task-store';
import Fastify, { LogController } from 'fastify';
import { als, log, setRootLogger } from './context.js';
import { MIGRATIONS_DIR, migrateSchema, openDb, startBackgroundMigrations } from './db/index.js';
import { IdempotencyRaceError, SourceUnavailableError } from './domain/errors.js';
import healthRoutes from './routes/health.js';
import taskRoutes from './routes/tasks.js';
import versionRoutes from './routes/version.js';
import { EventBus } from './services/events.js';
import { registerHistoryRecorder } from './services/history-recorder.js';
import { defaultStrategies } from './services/strategies/index.js';
import { TaskService } from './services/task-service.js';

const STATUS_BY_CODE = {
  VALIDATION_ERROR: 400,
  INVALID_TRANSITION: 400,
  NOT_FOUND: 404,
  IDEMPOTENCY_CONFLICT: 409,
  SOURCE_UNAVAILABLE: 503,
};

// Єдине місце, де помилки перетворюються на HTTP (spec §5, «Помилки»).
export function toHttpError(err) {
  if (
    err.validation ||
    err.code === 'FST_ERR_CTP_INVALID_JSON_BODY' ||
    err.code === 'FST_ERR_CTP_EMPTY_JSON_BODY'
  ) {
    return { status: 400, code: 'VALIDATION_ERROR', message: err.message };
  }
  const status = STATUS_BY_CODE[err.code];
  if (status) return { status, code: err.code, message: err.message };
  if (err.statusCode >= 400 && err.statusCode < 500) {
    return { status: err.statusCode, code: 'VALIDATION_ERROR', message: err.message };
  }
  return { status: 500, code: 'INTERNAL', message: 'Внутрішня помилка сервера' };
}

// Курси прототипу без БД: ті самі, що в db/seed.sql.
const PROTOTYPE_COURSES = [
  { id: 1, name: 'Програмування' },
  { id: 2, name: 'Бази даних' },
  { id: 3, name: 'Математичний аналіз' },
];

// Єдине місце, де бібліотека сховища отримує реалізації своїх залежностей (spec §9, ADR 0017):
// логер із requestId (ADR 0010), монотонний годинник, доменні помилки й підключення SQLite.
const storeDeps = { logger: log, clock: () => performance.now() };
const storeErrors = {
  sourceUnavailable: (cause) => new SourceUnavailableError(cause),
  idempotencyRace: () => new IdempotencyRaceError(),
};

export const createSqliteRepos = (db) =>
  createSqliteStore({ ...storeDeps, errors: storeErrors, db });
export const createMemoryRepos = ({ tasks } = {}) =>
  createMemoryStore({ ...storeDeps, courses: PROTOTYPE_COURSES, tasks });

export function buildApp({
  repos,
  db,
  version = 'unknown',
  now = () => new Date(),
  strategies = defaultStrategies(),
  logger = { level: process.env.LOG_LEVEL ?? 'info' },
} = {}) {
  const app = Fastify({
    logger,
    requestIdHeader: 'x-request-id',
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    genReqId: () => randomUUID(),
  });
  setRootLogger(app.log);

  const events = new EventBus();
  registerHistoryRecorder(events);
  // Етап 2: з db — SQLite-сховище; без db — in-memory (прототип, unit-тести).
  repos ??= db ? createSqliteRepos(db) : createMemoryRepos();
  const service = new TaskService({ repos, events, strategies, now });

  // Контекст запиту для всіх шарів (ADR 0010).
  app.addHook('onRequest', (req, reply, done) => {
    const userId = req.headers['x-user-id'] || 'anonymous';
    reply.header('x-request-id', req.id);
    als.run({ requestId: req.id, userId, log: req.log.child({ userId }) }, done);
  });

  app.setErrorHandler((err, req, reply) => {
    const { status, code, message } = toHttpError(err);
    if (status >= 500) req.log.error({ err, code }, 'request failed');
    else req.log.warn({ code, message }, 'request rejected');
    return reply.code(status).send({ error: { code, message, requestId: req.id } });
  });

  app.setNotFoundHandler((req, reply) =>
    reply
      .code(404)
      .send({ error: { code: 'NOT_FOUND', message: 'Маршрут не знайдено', requestId: req.id } }),
  );

  if (db) app.addHook('onClose', async () => db.close());
  app.register(healthRoutes);
  app.register(versionRoutes, { version });
  app.register(taskRoutes, { service });
  return app;
}

// Sha коміту: GIT_SHA (CI/деплой) або `git rev-parse` у робочій копії.
export function gitSha() {
  if (process.env.GIT_SHA) return process.env.GIT_SHA;
  try {
    const { stdout, success } = Bun.spawnSync(['git', 'rev-parse', '--short', 'HEAD']);
    return success ? stdout.toString().trim() : 'unknown';
  } catch {
    return 'unknown';
  }
}

// Старт (spec §8): schema-міграції до listen (AC-34), data/indexes — у фоні після (AC-35).
// Seed не виконується (AC-36). background — проміс фонових міграцій, не відхиляється.
export async function start({
  dbPath = process.env.DB_PATH ?? './data/deadlinehub.db',
  port = Number(process.env.PORT ?? 3000),
  host = process.env.HOST ?? 'localhost',
  migrationsDir = MIGRATIONS_DIR,
  version = gitSha(),
  logger,
  pauseMs,
} = {}) {
  const db = openDb(dbPath);
  const app = buildApp({ db, version, logger });
  try {
    migrateSchema(db, { dir: migrationsDir, log: app.log });
    await app.listen({ port, host });
  } catch (err) {
    await app.close();
    throw err;
  }
  const background = startBackgroundMigrations(dbPath, {
    dir: migrationsDir,
    log: app.log,
    pauseMs,
  });
  return { app, background };
}

if (import.meta.main) await start();
