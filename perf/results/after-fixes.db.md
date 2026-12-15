# SQL: after-fixes

- **Версія** (`GIT_SHA` образу): `05b7fe0870f0e52d3792e7896fd2b35689398fe8`
- **Коли:** 2026-12-15T17:26:21.205Z
- **Де:** AMD Ryzen 7 7800X3D 8-Core Processor; Docker 29.1.3, Docker Desktop, 16 CPU; сервіс — 1 CPU, 512m


Дані сценарію §9 (200 задач, 600 записів історії). `EXPLAIN QUERY PLAN` + медіана 1000 виконань разом із читанням рядків у JS; запити записано зі справжніх репозиторіїв. Прочитані рядки пораховано з плану: SQLite у Bun не віддає `stmt_status`.

| Запит | План | Індекс | Прочитано | Повернуто | Час, мс | SCAN → чи потрібен індекс |
| --- | --- | --- | --- | --- | --- | --- |
| `TaskRepository.list` | `SCAN t`<br>`SEARCH c USING INTEGER PRIMARY KEY (rowid=?) LEFT-JOIN` | INTEGER PRIMARY KEY | 400 | 200 | 0.2118 | **не потрібен**, див. нижче |
| `TaskRepository.findById` | `SEARCH t USING INTEGER PRIMARY KEY (rowid=?)`<br>`SEARCH c USING INTEGER PRIMARY KEY (rowid=?) LEFT-JOIN` | INTEGER PRIMARY KEY, INTEGER PRIMARY KEY | 2 | 1 | 0.0010 | — |
| `CourseRepository.findById` | `SEARCH courses USING INTEGER PRIMARY KEY (rowid=?)` | INTEGER PRIMARY KEY | 1 | 1 | 0.0007 | — |
| `HistoryRepository.listByTaskId` | `SEARCH task_history USING INDEX idx_task_history_task (task_id=?)` | INDEX idx_task_history_task | 3 | 3 | 0.0030 | — |
| `IdempotencyRepository.find` | `SEARCH idempotency_keys USING INDEX sqlite_autoindex_idempotency_keys_1 (key=?)` | INDEX sqlite_autoindex_idempotency_keys_1 | 1 | 0 | 0.0004 | — |
| `TaskRepository.save (UPDATE)` | `SEARCH tasks USING INTEGER PRIMARY KEY (rowid=?)` | INTEGER PRIMARY KEY | 1 | 0 | 0.0030 | — |
| `TaskRepository.save (INSERT)` | немає (лише запис) | — | 0 | 0 | 0.0036 | — |
| `HistoryRepository.append` | немає (лише запис) | — | 0 | 0 | 0.0025 | — |
| `IdempotencyRepository.save` | немає (лише запис) | — | 0 | 0 | 0.0017 | — |

## `GET /tasks`: скільки рядків отримує клієнт і що дав би індекс

| Фільтр | Прочитано задач | Отримує клієнт | Зараз (без `WHERE`), мс | `WHERE` без індексу, мс | `WHERE` з індексом, мс | Індекс | Висновок |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `sort=dueAt` | 200 | 200 | 0.1180 | — | — | фільтра немає | не потрібен |
| `status=todo&sort=dueAt` | 200 | 100 | 0.1112 | 0.0629 | 0.0654 | `tasks (status)` | не потрібен |
| `courseId=1&sort=dueAt` | 200 | 40 | 0.1158 | 0.0252 | 0.0231 | `tasks (course_id)` | не потрібен |
| `overdue=true&sort=dueAt` | 200 | 35 | 0.1142 | 0.0338 | 0.0241 | `tasks (due_at)` | не потрібен |
| `status=in_progress&sort=dueAt` | 200 | 40 | 0.1127 | 0.0280 | 0.0270 | `tasks (status)` | не потрібен |
| `status=todo&courseId=1&sort=dueAt` | 200 | 20 | 0.1139 | 0.0180 | 0.0124 | `tasks (status, course_id)` | не потрібен |

Зараз SQL читає всі задачі, а фільтрують стратегії в пам'яті (§4). Варіанти з `WHERE` у сервісі не використовуються: їх виміряно лише для висновку. Індекс потрібен, якщо економить понад 0.05 мс проти `WHERE` без нього.

**Транзакція** (`BEGIN IMMEDIATE` + один `INSERT` + `COMMIT`): 4.706 мс — `COMMIT` чекає `fsync` WAL.

## SQL

- `TaskRepository.list`: `SELECT t.id, t.title, t.course_id, c.name AS course_name, t.status, t.due_at, t.created_at, t.updated_at FROM tasks t LEFT JOIN courses c ON c.id = t.course_id`
- `TaskRepository.findById`: `SELECT t.id, t.title, t.course_id, c.name AS course_name, t.status, t.due_at, t.created_at, t.updated_at FROM tasks t LEFT JOIN courses c ON c.id = t.course_id WHERE t.id = ?`
- `CourseRepository.findById`: `SELECT id, name FROM courses WHERE id = ?`
- `HistoryRepository.listByTaskId`: `SELECT * FROM task_history WHERE task_id = ? ORDER BY changed_at, id`
- `IdempotencyRepository.find`: `SELECT key, request_hash, task_id FROM idempotency_keys WHERE key = ?`
- `TaskRepository.save (UPDATE)`: `UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?`
- `TaskRepository.save (INSERT)`: `INSERT INTO tasks (course_id, title, status, due_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
- `HistoryRepository.append`: `INSERT INTO task_history (task_id, from_status, to_status, changed_by, changed_at) VALUES (?, ?, ?, ?, ?)`
- `IdempotencyRepository.save`: `INSERT INTO idempotency_keys (key, request_hash, task_id, created_at) VALUES (?, ?, ?, ?)`
