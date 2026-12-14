// SQLite-сховище: увесь SQL і транзакції застосунку (spec §2, §4).
import type {
  Course,
  HistoryRecord,
  SqliteStoreOptions,
  TaskRecord,
  TaskRepository,
  TaskStatus,
  TaskStore,
} from './contract.ts';
import { createOperation, errorCode, errorMessage, many, oneOrNone } from './operation.ts';

// Збої джерела → sourceUnavailable без ретраїв (spec §5, «Помилки»).
const UNAVAILABLE = /^SQLITE_(BUSY|LOCKED|IOERR|CANTOPEN|FULL|READONLY)/;

const isSourceFailure = (err: unknown) =>
  UNAVAILABLE.test(errorCode(err) ?? '') || /closed database/i.test(errorMessage(err) ?? '');

const TASK_SELECT = `SELECT t.id, t.title, t.course_id, c.name AS course_name, t.status,
  t.due_at, t.created_at, t.updated_at
  FROM tasks t LEFT JOIN courses c ON c.id = t.course_id`;

interface TaskRow {
  id: number;
  title: string;
  course_id: number | null;
  course_name: string | null;
  status: TaskStatus;
  due_at: string;
  created_at: string;
  updated_at: string;
}

interface HistoryRow {
  id: number;
  task_id: number;
  from_status: TaskStatus | null;
  to_status: TaskStatus;
  changed_by: string;
  changed_at: string;
}

interface KeyRow {
  key: string;
  request_hash: string;
  task_id: number;
}

const toTask = (r: TaskRow): TaskRecord => ({
  id: r.id,
  title: r.title,
  courseId: r.course_id,
  courseName: r.course_name,
  status: r.status,
  dueAt: r.due_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toHistory = (r: HistoryRow): HistoryRecord => ({
  id: r.id,
  taskId: r.task_id,
  fromStatus: r.from_status,
  toStatus: r.to_status,
  changedBy: r.changed_by,
  changedAt: r.changed_at,
});

export function createSqliteStore({ db, logger, clock, errors }: SqliteStoreOptions): TaskStore {
  const operation = createOperation(logger, clock, 'sql');
  const toStoreError = (err: unknown) =>
    isSourceFailure(err) ? errors.sourceUnavailable(err) : err;

  const sql = <T>(op: string, fn: () => T, rowsOf: (result: T) => number): T => {
    try {
      return operation(op, fn, rowsOf);
    } catch (err) {
      throw toStoreError(err);
    }
  };
  const changes = (result: { changes: number }) => result.changes;

  const findTask = (id: number): TaskRecord | null =>
    sql(
      'tasks.findById',
      () => {
        const row = db.query(`${TASK_SELECT} WHERE t.id = ?`).get(id) as TaskRow | null;
        return row && toTask(row);
      },
      oneOrNone,
    );

  // Щойно записаний рядок у тій самій транзакції існує завжди.
  const savedTask = (id: number) => findTask(id) as TaskRecord;

  const tasks: TaskRepository = {
    save: (task) => {
      const { id } = task;
      if (id == null) {
        const { lastInsertRowid } = sql(
          'tasks.insert',
          () =>
            db
              .query(
                `INSERT INTO tasks (course_id, title, status, due_at, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?)`,
              )
              .run(
                task.courseId,
                task.title,
                task.status,
                task.dueAt,
                task.createdAt,
                task.updatedAt,
              ),
          changes,
        );
        return savedTask(Number(lastInsertRowid));
      }
      sql(
        'tasks.update',
        () =>
          db
            .query('UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?')
            .run(task.status, task.updatedAt, id),
        changes,
      );
      return savedTask(id);
    },
    findById: findTask,
    // Один запит із JOIN замість findById курсу на кожну задачу (N+1, AC-22).
    list: () =>
      sql('tasks.list', () => (db.query(TASK_SELECT).all() as TaskRow[]).map(toTask), many),
  };

  return {
    tasks,
    courses: {
      findById: (id) =>
        sql(
          'courses.findById',
          () => db.query('SELECT id, name FROM courses WHERE id = ?').get(id) as Course | null,
          oneOrNone,
        ),
    },
    history: {
      append: (e) => {
        sql(
          'history.insert',
          () =>
            db
              .query(
                `INSERT INTO task_history (task_id, from_status, to_status, changed_by, changed_at)
                 VALUES (?, ?, ?, ?, ?)`,
              )
              .run(e.taskId, e.fromStatus, e.toStatus, e.changedBy, e.changedAt),
          changes,
        );
      },
      listByTaskId: (taskId) =>
        sql(
          'history.listByTaskId',
          () =>
            (
              db
                .query('SELECT * FROM task_history WHERE task_id = ? ORDER BY changed_at, id')
                .all(taskId) as HistoryRow[]
            ).map(toHistory),
          many,
        ),
    },
    idempotency: {
      find: (key) =>
        sql(
          'idempotency.find',
          () => {
            const r = db
              .query('SELECT key, request_hash, task_id FROM idempotency_keys WHERE key = ?')
              .get(key) as KeyRow | null;
            return r && { key: r.key, requestHash: r.request_hash, taskId: r.task_id };
          },
          oneOrNone,
        ),
      save: (e) => {
        try {
          sql(
            'idempotency.insert',
            () =>
              db
                .query(
                  'INSERT INTO idempotency_keys (key, request_hash, task_id, created_at) VALUES (?, ?, ?, ?)',
                )
                .run(e.key, e.requestHash, e.taskId, e.createdAt),
            changes,
          );
        } catch (err) {
          // Ключ між find і save зайняв паралельний запит: сервіс повторить команду (spec §5, S1).
          if (errorCode(err) === 'SQLITE_CONSTRAINT_PRIMARYKEY') throw errors.idempotencyRace();
          throw err;
        }
      },
    },
    // BEGIN IMMEDIATE … COMMIT; виняток усередині fn → ROLLBACK і повторний кидок.
    // IMMEDIATE (AC-39): блокування запису береться на старті й чекає busy_timeout; відкладена
    // транзакція при «читання → запис» після чужого коміту отримує SQLITE_BUSY без очікування.
    transaction: (fn) => {
      try {
        const result = db.transaction(fn).immediate();
        logger.debug({ op: 'transaction', result: 'commit' }, 'sql');
        return result;
      } catch (err) {
        logger.debug({ op: 'transaction', result: 'rollback', error: errorCode(err) }, 'sql');
        throw toStoreError(err);
      }
    },
  };
}
