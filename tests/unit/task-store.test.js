// AC-49: бібліотека працює лише з переданими залежностями — без сервера, bun:sqlite і файлу БД.
import { describe, expect, test } from 'bun:test';
import { createMemoryStore, createSqliteStore } from '@deadlinehub/task-store';

const AT = '2026-12-01T00:00:00.000Z';
const row = {
  id: 7,
  title: 'Лабораторна 5',
  course_id: 1,
  course_name: 'Бази даних',
  status: 'todo',
  due_at: AT,
  created_at: AT,
  updated_at: AT,
};
const record = {
  id: 7,
  title: 'Лабораторна 5',
  courseId: 1,
  courseName: 'Бази даних',
  status: 'todo',
  dueAt: AT,
  createdAt: AT,
  updatedAt: AT,
};

const spyLogger = () => {
  const lines = [];
  return { lines, debug: (fields, msg) => lines.push({ ...fields, msg }) };
};

// Годинник-лічильник: кожен виклик на 5 мс пізніше, тож тривалість будь-якої операції — 5 мс.
const stepClock = () => {
  let t = 0;
  return () => (t += 5);
};

const errors = {
  sourceUnavailable: (cause) => Object.assign(new Error('unavailable'), { cause }),
  idempotencyRace: () => new Error('race'),
};

// Підставна БД: записує SQL і параметри, відповідає заданим результатом або кидає помилку.
function fakeDb({ all = [], get = null, run = { changes: 1, lastInsertRowid: 7 }, fail } = {}) {
  const calls = [];
  const answer = (value) =>
    function (sql, params) {
      calls.push({ sql: sql.replace(/\s+/g, ' '), params });
      if (fail) throw fail;
      return value;
    };
  return {
    calls,
    query: (sql) => ({
      all: (...params) => answer(all)(sql, params),
      get: (...params) => answer(get)(sql, params),
      run: (...params) => answer(run)(sql, params),
    }),
    transaction: (fn) => ({
      immediate: () => {
        calls.push({ sql: 'BEGIN IMMEDIATE', params: [] });
        return fn();
      },
    }),
  };
}

function sqlite(options) {
  const db = fakeDb(options);
  const logger = spyLogger();
  return { db, logger, store: createSqliteStore({ db, logger, clock: stepClock(), errors }) };
}

const caught = (fn) => {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('очікувалась помилка');
};

describe('createSqliteStore', () => {
  test('AC-49: list — один запит до переданої БД, лог у переданий логер із часом годинника', () => {
    const { db, logger, store } = sqlite({ all: [row, { ...row, id: 8 }] });
    expect(store.tasks.list()).toEqual([record, { ...record, id: 8 }]);
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0].sql).toContain('LEFT JOIN courses c ON c.id = t.course_id');
    expect(logger.lines).toEqual([{ op: 'tasks.list', rows: 2, ms: 5, msg: 'sql' }]);
  });

  test('AC-49: findById — запис або null, id іде параметром', () => {
    const found = sqlite({ get: row });
    expect(found.store.tasks.findById(7)).toEqual(record);
    expect(found.db.calls[0].params).toEqual([7]);
    expect(found.db.calls[0].sql).toEndWith('WHERE t.id = ?');
    expect(found.logger.lines[0]).toMatchObject({ op: 'tasks.findById', rows: 1 });

    const missing = sqlite({ get: null });
    expect(missing.store.tasks.findById(1)).toBeNull();
    expect(missing.logger.lines[0]).toMatchObject({ rows: 0 });
  });

  test('AC-49: save без id — INSERT, з id — UPDATE; обидва повертають прочитаний запис', () => {
    const { db, logger, store } = sqlite({ get: row });
    const { id, courseName, ...fresh } = record;
    expect(store.tasks.save(fresh)).toEqual(record);
    expect(db.calls[0].sql).toStartWith('INSERT INTO tasks');
    expect(db.calls[0].params).toEqual([1, 'Лабораторна 5', 'todo', AT, AT, AT]);
    expect(db.calls[1].params).toEqual([id]); // lastInsertRowid підставної БД

    expect(store.tasks.save({ ...record, status: 'done' })).toMatchObject({ courseName });
    expect(db.calls[2].sql).toStartWith('UPDATE tasks SET status = ?');
    expect(db.calls[2].params).toEqual(['done', AT, 7]);
    expect(logger.lines.map((l) => l.op)).toEqual([
      'tasks.insert',
      'tasks.findById',
      'tasks.update',
      'tasks.findById',
    ]);
    expect(logger.lines[0].rows).toBe(1);
  });

  test('AC-49: курси, історія й ключі відображають рядки БД у записи контракту', () => {
    const course = { id: 1, name: 'Бази даних' };
    expect(sqlite({ get: course }).store.courses.findById(1)).toEqual(course);

    const entry = {
      taskId: 7,
      fromStatus: null,
      toStatus: 'todo',
      changedBy: 'student',
      changedAt: AT,
    };
    const history = sqlite({
      all: [
        {
          id: 1,
          task_id: 7,
          from_status: null,
          to_status: 'todo',
          changed_by: 'student',
          changed_at: AT,
        },
      ],
    });
    expect(history.store.history.append(entry)).toBeUndefined();
    expect(history.db.calls[0].params).toEqual([7, null, 'todo', 'student', AT]);
    expect(history.store.history.listByTaskId(7)).toEqual([{ id: 1, ...entry }]);
    expect(history.db.calls[1].sql).toContain('ORDER BY changed_at, id');

    const key = { key: 'k', requestHash: 'h', taskId: 7 };
    const keys = sqlite({ get: { key: 'k', request_hash: 'h', task_id: 7 } });
    expect(keys.store.idempotency.find('k')).toEqual(key);
    keys.store.idempotency.save({ ...key, createdAt: AT });
    expect(keys.db.calls[1].params).toEqual(['k', 'h', 7, AT]);
    expect(sqlite().store.idempotency.find('k')).toBeNull();
    expect(keys.logger.lines.map((l) => l.op)).toEqual(['idempotency.find', 'idempotency.insert']);
    expect(history.logger.lines.map((l) => [l.op, l.rows])).toEqual([
      ['history.insert', 1],
      ['history.listByTaskId', 1],
    ]);
  });

  test('AC-49: збій джерела → errors.sourceUnavailable із причиною; код помилки — у лозі', () => {
    const cause = Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
    const { logger, store } = sqlite({ fail: cause });
    const err = caught(() => store.tasks.list());
    expect(err.message).toBe('unavailable');
    expect(err.cause).toBe(cause);
    expect(logger.lines).toEqual([
      { op: 'tasks.list', error: 'SQLITE_BUSY', ms: 5, msg: 'sql failed' },
    ]);
  });

  test('AC-49: зайнятий ключ → errors.idempotencyRace; інші помилки — без змін', () => {
    const entry = { key: 'k', requestHash: 'h', taskId: 7, createdAt: AT };
    const taken = Object.assign(new Error('UNIQUE'), { code: 'SQLITE_CONSTRAINT_PRIMARYKEY' });
    expect(caught(() => sqlite({ fail: taken }).store.idempotency.save(entry)).message).toBe(
      'race',
    );
    const other = Object.assign(new Error('FK'), { code: 'SQLITE_CONSTRAINT_FOREIGNKEY' });
    expect(caught(() => sqlite({ fail: other }).store.idempotency.save(entry))).toBe(other);
  });

  test('AC-49: transaction — BEGIN IMMEDIATE, результат fn; помилка fn проходить без змін', () => {
    const { db, logger, store } = sqlite();
    expect(store.transaction(() => 42)).toBe(42);
    expect(db.calls).toEqual([{ sql: 'BEGIN IMMEDIATE', params: [] }]);
    const boom = new TypeError('boom');
    const fails = () => {
      throw boom;
    };
    expect(caught(() => store.transaction(fails))).toBe(boom);
    expect(logger.lines).toEqual([
      { op: 'transaction', result: 'commit', msg: 'sql' },
      { op: 'transaction', result: 'rollback', error: 'TypeError', msg: 'sql' },
    ]);
    const busy = Object.assign(new Error('locked'), { code: 'SQLITE_BUSY' });
    const locked = () => {
      throw busy;
    };
    expect(caught(() => store.transaction(locked)).cause).toBe(busy);
  });
});

describe('createMemoryStore', () => {
  const memory = (options) => {
    const logger = spyLogger();
    return { logger, store: createMemoryStore({ logger, clock: stepClock(), ...options }) };
  };
  const courses = [{ id: 1, name: 'Бази даних' }];
  const { courseName, ...stored } = record;

  test('AC-49: без курсів і задач — порожнє сховище; лог у переданий логер', () => {
    const { logger, store } = memory();
    expect(store.tasks.list()).toEqual([]);
    expect(store.courses.findById(1)).toBeNull();
    expect(store.tasks.findById(1)).toBeNull();
    expect(store.idempotency.find('k')).toBeNull();
    expect(logger.lines).toEqual(
      ['tasks.list', 'courses.findById', 'tasks.findById', 'idempotency.find'].map((op) => ({
        op,
        rows: 0,
        ms: 5,
        msg: 'memory op',
      })),
    );
  });

  test('AC-49: id продовжує найбільший наявний; записи — копії, а не посилання на стан', () => {
    const { store } = memory({ courses, tasks: [stored] });
    expect(store.tasks.findById(7)).toEqual(record);
    const created = store.tasks.save({ ...stored, id: null, courseId: null });
    expect(created).toMatchObject({ id: 8, courseName: null });
    created.title = 'змінено ззовні';
    store.courses.findById(1).name = 'змінено ззовні';
    expect(store.tasks.findById(8).title).toBe(stored.title);
    expect(store.tasks.findById(7).courseName).toBe(courseName);
  });

  test('AC-49: виняток у transaction відкочує всі записи', () => {
    const { logger, store } = memory({ courses, tasks: [stored] });
    const key = { key: 'k', requestHash: 'h', taskId: 7, createdAt: AT };
    const entry = { taskId: 7, fromStatus: 'todo', toStatus: 'done', changedBy: 'u' };
    const boom = new Error('boom');
    const fails = () => {
      store.tasks.save({ ...stored, status: 'done' });
      store.history.append({ ...entry, changedAt: AT });
      store.idempotency.save(key);
      throw boom;
    };
    expect(caught(() => store.transaction(fails))).toBe(boom);
    expect(store.tasks.list()).toEqual([record]);
    expect(store.history.listByTaskId(7)).toEqual([]);
    expect(store.idempotency.find('k')).toBeNull();
    expect(logger.lines).toContainEqual({
      op: 'transaction',
      result: 'rollback',
      msg: 'memory op',
    });
    expect(store.transaction(() => 'ok')).toBe('ok');
  });

  // Мутанти memory.ts виживали: лічильник id, пошук задачі в UPDATE і ключа в find.
  test('AC-49: відкат повертає лічильник id; save і find вибирають саме свій запис', () => {
    const { store } = memory({ courses, tasks: [stored, { ...stored, id: 9 }] });
    const fails = () => {
      store.tasks.save({ ...stored, id: null });
      throw new Error('boom');
    };
    expect(caught(() => store.transaction(fails)).message).toBe('boom');
    expect(store.tasks.save({ ...stored, id: null }).id).toBe(10);

    store.tasks.save({ ...stored, id: 9, status: 'done' });
    expect(store.tasks.list().map((t) => [t.id, t.status])).toEqual([
      [7, 'todo'],
      [9, 'done'],
      [10, 'todo'],
    ]);

    store.idempotency.save({ key: 'a', requestHash: 'h', taskId: 7, createdAt: AT });
    expect(store.idempotency.find('b')).toBeNull();
  });

  test('AC-49: історія — лише своєї задачі, за changedAt, потім за id', () => {
    const { store } = memory();
    const add = (taskId, changedAt, changedBy) =>
      store.history.append({ taskId, fromStatus: null, toStatus: 'todo', changedBy, changedAt });
    add(1, '2026-12-02', 'a');
    add(2, '2026-12-01', 'b');
    add(1, '2026-12-01', 'c');
    add(1, '2026-12-01', 'd');
    expect(store.history.listByTaskId(1).map((h) => h.changedBy)).toEqual(['c', 'd', 'a']);
  });
});
