// AC-48: типові перевірки контракту. Файл не запускається — його компілює `make typecheck`:
// директива очікуваної помилки, після якої помилки немає, — сама помилка tsc.
import {
  createMemoryStore,
  createSqliteStore,
  type SqliteStoreOptions,
  type TaskStore,
} from '@deadlinehub/task-store';
import type { log } from '../../server/context.js';
import type { openDb } from '../../server/db/index.js';

declare const deps: SqliteStoreOptions;
const { db, logger, clock, errors } = deps;

// Повний набір залежностей приймається; справжні БД і логер сервера підходять до контракту.
const store: TaskStore = createSqliteStore({ db, logger, clock, errors });
declare const serverDb: ReturnType<typeof openDb>;
declare const serverLog: typeof log;
createSqliteStore({ db: serverDb, logger: serverLog, clock: () => performance.now(), errors });
createMemoryStore({ logger, clock });

// Без обов'язкової залежності.
// @ts-expect-error — немає db
createSqliteStore({ logger, clock, errors });
// @ts-expect-error — немає logger
createSqliteStore({ db, clock, errors });
// @ts-expect-error — немає clock
createSqliteStore({ db, logger, errors });
// @ts-expect-error — немає errors
createSqliteStore({ db, logger, clock });
// @ts-expect-error — немає logger
createMemoryStore({ clock });

// Несумісна залежність.
// @ts-expect-error — БД без transaction
createSqliteStore({ ...deps, db: { query: db.query } });
// @ts-expect-error — асинхронна БД: query повертає Promise
createSqliteStore({ ...deps, db: { ...db, query: async (sql: string) => db.query(sql) } });
// @ts-expect-error — логер без debug
createSqliteStore({ ...deps, logger: { info: () => {} } });
// @ts-expect-error — годинник повертає Date, а не мілісекунди
createSqliteStore({ ...deps, clock: () => new Date() });
// @ts-expect-error — errors без idempotencyRace
createSqliteStore({ ...deps, errors: { sourceUnavailable: () => new Error() } });

// Записи теж типізовано.
// @ts-expect-error — невідомий статус
store.history.append({ taskId: 1, fromStatus: null, toStatus: 'x', changedBy: '', changedAt: '' });
// @ts-expect-error — findById може повернути null
export const title: string = store.tasks.findById(1).title;
