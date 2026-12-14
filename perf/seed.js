// Дані сценарію (spec §9) у порожню БД з DB_PATH: виконується в контейнері перед стартом сервісу.
import { migrateSchema, openDb } from '../server/db/index.js';
import { buildHistory, buildTasks, COURSES } from './scenario.js';

export function seedScenario(db) {
  const tasks = buildTasks();
  const course = db.query('INSERT INTO courses (id, name) VALUES (?, ?)');
  const task = db.query(
    `INSERT INTO tasks (id, course_id, title, status, due_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const history = db.query(
    `INSERT INTO task_history (task_id, from_status, to_status, changed_by, changed_at)
     VALUES (?, ?, ?, 'student', ?)`,
  );
  db.transaction(() => {
    for (let id = 1; id <= COURSES; id++) course.run(id, `Курс ${id}`);
    for (const t of tasks) {
      task.run(t.id, t.courseId, t.title, t.status, t.dueAt, t.createdAt, t.updatedAt);
    }
    for (const h of buildHistory(tasks)) history.run(h.taskId, h.from, h.to, h.changedAt);
  })();
}

if (import.meta.main) {
  const db = openDb(process.env.DB_PATH);
  migrateSchema(db);
  seedScenario(db);
  db.close();
}
