// In-memory сховище: прототип без БД і unit-тести (spec §5, «Етапи»).
import type {
  Course,
  HistoryRecord,
  IdempotencyRecord,
  MemoryStoreOptions,
  StoredTask,
  TaskRecord,
  TaskStore,
} from './contract.ts';
import { createOperation, many, one, oneOrNone } from './operation.ts';

interface State {
  courses: Course[];
  tasks: StoredTask[];
  history: HistoryRecord[];
  keys: IdempotencyRecord[];
  seq: { task: number; history: number };
}

// Записи пласкі, тому поверхневої копії досить: зміни результату не потрапляють у стан.
const copyAll = <T extends object>(rows: readonly T[]): T[] => rows.map((r) => ({ ...r }));
const copy = <T extends object>(row: T | undefined): T | null => (row ? { ...row } : null);

const snapshotOf = (s: State): State => ({
  courses: copyAll(s.courses),
  tasks: copyAll(s.tasks),
  history: copyAll(s.history),
  keys: copyAll(s.keys),
  seq: { ...s.seq },
});

export function createMemoryStore({
  logger,
  clock,
  courses = [],
  tasks = [],
}: MemoryStoreOptions): TaskStore {
  const operation = createOperation(logger, clock, 'memory op');
  let state: State = {
    courses: copyAll(courses),
    tasks: copyAll(tasks),
    history: [],
    keys: [],
    seq: { task: Math.max(0, ...tasks.map((t) => t.id)), history: 0 },
  };

  const withCourse = (t: StoredTask): TaskRecord => ({
    ...t,
    courseName: state.courses.find((c) => c.id === t.courseId)?.name ?? null,
  });
  const stored = (t: Omit<StoredTask, 'id'>, id: number): StoredTask => ({
    id,
    title: t.title,
    courseId: t.courseId,
    status: t.status,
    dueAt: t.dueAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  });

  return {
    tasks: {
      save: (task) =>
        operation(
          'tasks.save',
          () => {
            const record = stored(task, task.id ?? ++state.seq.task);
            if (task.id == null) state.tasks.push(record);
            else state.tasks[state.tasks.findIndex((t) => t.id === task.id)] = record;
            return withCourse(record);
          },
          one,
        ),
      findById: (id) =>
        operation(
          'tasks.findById',
          () => {
            const t = state.tasks.find((x) => x.id === id);
            return t ? withCourse(t) : null;
          },
          oneOrNone,
        ),
      list: () => operation('tasks.list', () => state.tasks.map(withCourse), many),
    },
    courses: {
      findById: (id) =>
        operation(
          'courses.findById',
          () => copy(state.courses.find((c) => c.id === id)),
          oneOrNone,
        ),
    },
    history: {
      append: (entry) => {
        operation(
          'history.append',
          () => state.history.push({ id: ++state.seq.history, ...entry }),
          one,
        );
      },
      listByTaskId: (taskId) =>
        operation(
          'history.listByTaskId',
          () =>
            copyAll(state.history.filter((h) => h.taskId === taskId)).sort(
              (a, b) => a.changedAt.localeCompare(b.changedAt) || a.id - b.id,
            ),
          many,
        ),
    },
    idempotency: {
      find: (key) =>
        operation('idempotency.find', () => copy(state.keys.find((k) => k.key === key)), oneOrNone),
      save: (entry) => {
        operation('idempotency.save', () => state.keys.push({ ...entry }), one);
      },
    },
    // Транзакція: знімок стану й відновлення на виняток (аналог ROLLBACK).
    transaction: (fn) => {
      const snapshot = snapshotOf(state);
      try {
        return fn();
      } catch (err) {
        state = snapshot;
        logger.debug({ op: 'transaction', result: 'rollback' }, 'memory op');
        throw err;
      }
    },
  };
}
