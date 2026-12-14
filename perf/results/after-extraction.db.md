# SQL: after-extraction

- **Версія** (`GIT_SHA` образу): `5184ea5aa161b083a1eb69d337605c8b09b6fec5`
- **Коли:** 2026-12-14T14:37:13.504Z
- **Де:** AMD Ryzen 7 7800X3D 8-Core Processor; Docker 29.1.3, Docker Desktop, 16 CPU; сервіс — 1 CPU, 512m


Дані сценарію §9 (200 задач, 600 записів історії). `EXPLAIN QUERY PLAN` + медіана 1000 виконань разом із читанням рядків у JS; запити записано зі справжніх репозиторіїв. Прочитані рядки пораховано з плану: SQLite у Bun не віддає `stmt_status`.

| Запит | План | Індекс | Прочитано | Повернуто | Час, мс | SCAN → чи потрібен індекс |
| --- | --- | --- | --- | --- | --- | --- |
| `TaskRepository.list` | `SCAN t`<br>`SEARCH c USING INTEGER PRIMARY KEY (rowid=?) LEFT-JOIN` | INTEGER PRIMARY KEY | 400 | 200 | 0.1552 | **не потрібен**: повертає 200 з 200 рядків (100 %), пропускати нічого; 0.155 мс |
| `TaskRepository.findById` | `SEARCH t USING INTEGER PRIMARY KEY (rowid=?)`<br>`SEARCH c USING INTEGER PRIMARY KEY (rowid=?) LEFT-JOIN` | INTEGER PRIMARY KEY, INTEGER PRIMARY KEY | 2 | 1 | 0.0010 | — |
| `CourseRepository.findById` | `SEARCH courses USING INTEGER PRIMARY KEY (rowid=?)` | INTEGER PRIMARY KEY | 1 | 1 | 0.0004 | — |
| `HistoryRepository.listByTaskId` | `SEARCH task_history USING INDEX idx_task_history_task (task_id=?)` | INDEX idx_task_history_task | 3 | 3 | 0.0017 | — |
| `IdempotencyRepository.find` | `SEARCH idempotency_keys USING INDEX sqlite_autoindex_idempotency_keys_1 (key=?)` | INDEX sqlite_autoindex_idempotency_keys_1 | 1 | 0 | 0.0002 | — |
| `TaskRepository.save (UPDATE)` | `SEARCH tasks USING INTEGER PRIMARY KEY (rowid=?)` | INTEGER PRIMARY KEY | 1 | 0 | 0.0022 | — |
| `TaskRepository.save (INSERT)` | немає (лише запис) | — | 0 | 0 | 0.0022 | — |
| `HistoryRepository.append` | немає (лише запис) | — | 0 | 0 | 0.0014 | — |
| `IdempotencyRepository.save` | немає (лише запис) | — | 0 | 0 | 0.0010 | — |

**Транзакція** (`BEGIN IMMEDIATE` + один `INSERT` + `COMMIT`): 2.449 мс — `COMMIT` чекає `fsync` WAL.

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
