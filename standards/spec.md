# DeadlineHub — специфікація

## 1. Межі

- **У межах:** REST API (JSON) для задач одного студента: створення, перегляд, список, зміна статусу, історія.
- **Ініціатор:** заголовок `X-User-Id` без перевірки (без нього — `anonymous`); пишеться в лог і в `task_history.changed_by`.
- **Поза межами:** авторизація, таблиця користувачів, колаборація, UI, CRUD курсів (курси — із `server/db/seed.sql`), серверні ретраї (повтор робить клієнт, безпечно завдяки `Idempotency-Key`), Docker у тестах (SQLite — файл у процесі; §7). Завдання 4: prod-середовище (лише той самий образ і механізм, §8), керована БД, автомасштабування, rollback БД (міграції лише вперед). Завдання 5: Lighthouse / PageSpeed / web-vitals — фронтенду немає, для JSON API ці метрики не визначені; навантаження staging (VM спільна з іншими сервісами); обсяги понад 200 задач; переведення решти `server/` на TypeScript.
- **Наступні завдання:** нагадування (`reminders`) — зараз лише таблиця в схемі.

## 2. Модулі та взаємодія

| Модуль                | Відповідальність                                                                                                                                                                                                                                                 | Може залежати від                                      |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `server/domain`       | `Task`, стани, валідація (JSON Schema в `domain/schemas.js` + правила в коді), доменні помилки (`domain/errors.js`)                                                                                                                                              | —                                                      |
| `server/services`     | `TaskService`: команди, стратегії, події; порти сховища; бізнес-логи                                                                                                                                                                                             | `domain`, `context`                                    |
| `server/context.js`   | `AsyncLocalStorage`: `{ requestId, userId, log }`, `getContext()`, проксі `log` (ADR 0010)                                                                                                                                                                       | —                                                      |
| `server/db`           | підключення `bun:sqlite`, міграції `migrations/{schema,data,indexes}/` і їх runner, `seed.sql` (§8)                                                                                                                                                              | —                                                      |
| `server/routes`       | HTTP: запит, заголовки, JSON Schema (Ajv), виклик сервісу; без `try/catch`                                                                                                                                                                                       | `services`, `domain` (лише `errors.js` і `schemas.js`) |
| `server/main.js`      | composition root: БД і репозиторії → конструктор `TaskService`; стратегії, підписники; хуки `onRequest`/`onSend`; `setErrorHandler`                                                                                                                              | усі                                                    |
| `packages/task-store` | бібліотека, винесена із `server/repositories` за даними профілю (§9, ADR 0016); **лише тут SQL запитів і транзакції**; збій джерела → `errors.sourceUnavailable`; лог кожного SQL; `createSqliteStore`, `createMemoryStore`. TypeScript, ресурси — лише через DI | —                                                      |
| `tests`               | `unit/`, `integration/`, `e2e/` на `bun:test` (§7)                                                                                                                                                                                                               | усі                                                    |

Заборонені залежності (C3): `domain` → `server/*`, `fastify`, `bun:sqlite`; `services` → `packages/*`, `db`, `routes`, `fastify`, `bun:sqlite`; `routes` → `packages/*`, `db`, `domain/*` крім `errors.js`, `schemas.js`; `bun:sqlite` — лише в `db`; `packages/*` → `server/*`, `fastify`, `bun:sqlite` (§9); у `server/` бібліотеку імпортує лише `main.js`.

**Залежності й логер (ADR 0010):** ресурси передаються один раз через конструктор. Хук `onRequest` кладе в ALS `requestId` (з `X-Request-Id` або `randomUUID()`), `userId` і `request.log.child({ userId })`. Будь-який шар логує через `log` з `context.js`, тому кожен рядок містить `requestId`. Ручного протягування ID немає.

| Патерн         | Де                                          | Контракт                                                                                                                                                                             |
| -------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **State**      | `domain/states.js`                          | `TodoState`, `InProgressState`, `DoneState` з `canTransitionTo(status)`; заборонений перехід → `InvalidTransitionError`.                                                             |
| **Strategy**   | `services/strategies/`                      | `{ apply(tasks, { now }) → tasks }`: `StatusFilter`, `CourseFilter`, `OverdueOnly`, `ByDueDate`; реєстр «параметр → стратегія» з `main.js`.                                          |
| **Command**    | `services/commands/`                        | `CreateTaskCommand`, `ChangeStatusCommand`: `execute({ repos, now }) → event`; `TaskService.run(command)` — у транзакції.                                                            |
| **Observer**   | `services/events.js`                        | `subscribe(type, fn)`, `publish(event)`; `HistoryRecorder` — синхронно в тій самій транзакції.                                                                                       |
| **Repository** | `services/ports.js` → `packages/task-store` | `TaskRepository { save, findById, list }`, `CourseRepository { findById }`, `HistoryRepository { append, listByTaskId }`, `IdempotencyRepository { find, save }`, `transaction(fn)`. |

## 3. API

| Метод і шлях              | Вхід                                               | Успіх                                                      | Помилки      |
| ------------------------- | -------------------------------------------------- | ---------------------------------------------------------- | ------------ |
| `POST /tasks`             | `{ title, dueAt, courseId? }`, `Idempotency-Key?`  | `201` задача                                               | `400`, `409` |
| `GET /tasks/:id`          | —                                                  | `200` задача                                               | `404`        |
| `GET /tasks`              | `status`, `courseId`, `overdue=true`, `sort=dueAt` | `200` масив                                                | `400`        |
| `PATCH /tasks/:id/status` | `{ status }`                                       | `200` задача                                               | `400`, `404` |
| `GET /tasks/:id/history`  | —                                                  | `200` масив за `changedAt`                                 | `404`        |
| `GET /health`             | —                                                  | `200 { "status": "ok" }`                                   | —            |
| `GET /version`            | —                                                  | `200 { "version": "<sha>" }` (`GIT_SHA` / git / `unknown`) | —            |

`GET /health` відповідає лише після блокуючих міграцій (§8), тому є й readiness-перевіркою для blue-green. В образі `GIT_SHA` задається build-arg із SHA коміту.

Задача: `{ id, title, courseId, courseName, status, dueAt, createdAt, updatedAt, overdue }`, де `courseName = null` при `courseId = null`, а `overdue = status ≠ done && dueAt < now` обчислюється. Усі запити й відповіді можуть мати `503`/`500`.

- Заголовки: `X-User-Id?`, `X-Request-Id?`, `Idempotency-Key?` (1..64 символи); відповідь завжди має `X-Request-Id`.
- Помилка: `{ "error": { "code", "message", "requestId" } }`; для `500` `message` загальний, стек і SQL — лише в лозі.
- Часи — ISO 8601 UTC; `now` інжектується в сервіс.

## 4. Дані

```mermaid
erDiagram
 courses ||--o{ tasks : ""
 tasks ||--o{ task_history : ""
 tasks ||--o{ reminders : ""
 tasks ||--o| idempotency_keys : ""
```

| Таблиця            | Колонки й обмеження                                                                                                                           |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `courses`          | `id` PK, `name` NOT NULL                                                                                                                      |
| `tasks`            | `id` PK, `course_id` FK NULL, `title`, `status` `CHECK IN ('todo','in_progress','done') DEFAULT 'todo'`, `due_at`, `created_at`, `updated_at` |
| `task_history`     | `id` PK, `task_id` FK, `from_status` (NULL для створення), `to_status`, `changed_by` NOT NULL, `changed_at`                                   |
| `idempotency_keys` | `key` PK, `request_hash` (SHA-256 тіла), `task_id` FK, `created_at`                                                                           |
| `reminders`        | `id` PK, `task_id` FK, `remind_at`, `sent` `DEFAULT 0`                                                                                        |

`PRAGMA foreign_keys = ON`, `journal_mode = WAL`.

**Запити (лише в `packages/task-store`):**

- `TaskRepository.list` / `findById` — `SELECT t.*, c.name AS course_name FROM tasks t LEFT JOIN courses c ON c.id = t.course_id [WHERE t.id = ?]`, один запит. Фільтри й сортування — стратегіями в пам'яті.
- `TaskRepository.save` — `INSERT INTO tasks …` / `UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?`.
- `HistoryRepository` — `INSERT INTO task_history …`; `SELECT … WHERE task_id = ? ORDER BY changed_at, id`.
- `IdempotencyRepository` — `SELECT … WHERE key = ?`; `INSERT INTO idempotency_keys …`.
- `transaction(fn)` — `db.transaction(fn)` (ROLLBACK на виняток).

## 5. Сценарії

**S1. `POST /tasks`**

1. JSON Schema (`domain/schemas.js`) → порушення `400 VALIDATION_ERROR`, сервіс не викликається.
2. `TaskService.run(new CreateTaskCommand(input, idempotencyKey))`.
3. Ключ уже є: хеш тіла збігається → `201` з тією самою задачею, без записів; не збігається → `409 IDEMPOTENCY_CONFLICT`.
4. `title` 3..120 після `trim`, `dueAt > now`, `courseId` відсутній/`null` або існує → інакше `400`, нічого не записано (ключ не зберігається).
5. Транзакція: `INSERT tasks` (`todo`, `created_at = updated_at = now`) → `INSERT idempotency_keys` → `task.created` → `HistoryRecorder`: `NULL → todo`, `changed_by`. Дубль PK ключа від паралельного запиту → як у кроці 3.
6. `201` + задача.

**S2. `PATCH /tasks/:id/status`** — `findById` → немає `404`; State → заборонено `400`; транзакція `UPDATE tasks` → `task.status_changed` → `HistoryRecorder` (`from → to`, `changed_by`); збій будь-якого кроку — відкат обох; `200` + задача.

**S3. `GET /tasks`** — `TaskRepository.list()` одним запитом із `JOIN` (`CourseRepository.findById` на кожну задачу — N+1, заборонено) → стратегії за параметрами → `overdue`.

**S4. `GET /tasks/:id/history`** — `404`, якщо задачі немає; інакше `listByTaskId`.

**Помилки** — один `setErrorHandler` мапить доменні помилки:

| Ситуація                                                                                                                                     | Відповідь                                     | БД                   |
| -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | -------------------- |
| Невалідний вхід / бізнес-правило / заборонений перехід                                                                                       | `400 VALIDATION_ERROR` / `INVALID_TRANSITION` | без змін             |
| Задачі немає                                                                                                                                 | `404 NOT_FOUND`                               | без змін             |
| `Idempotency-Key` з іншим тілом                                                                                                              | `409 IDEMPOTENCY_CONFLICT`                    | без змін             |
| БД закрита, `SQLITE_BUSY`/`LOCKED` після очікування блокування `busy_timeout` 2 с (очікування в SQLite, не повтор запиту), I/O (без ретраїв) | `503 SOURCE_UNAVAILABLE`                      | транзакцію відкочено |
| Інше                                                                                                                                         | `500 INTERNAL`                                | транзакцію відкочено |

**Етапи:** (1) прототип — S1–S4 через HTTP API на in-memory сховищі, окремий коміт; (2) інтеграція БД — `main.js` підключає SQLite-репозиторії, роути й сервіс без змін.

## 6. Критерії прийняття

Назва тесту починається з `AC-N:`. C5 (`make ac-check`) вимагає тести для AC із «Завдання» ≤ `TASK` у `Makefile`; один критерій — `make ac ID=AC-N`.

| ID    | Завдання | Критерій                                                                                                                                                                                                                                                                                                                                                                   | Перевірка             |
| ----- | :------: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| AC-1  |    2     | `POST /tasks` з валідними даними → `201`, `status = todo`, у `task_history` один запис `NULL → todo`.                                                                                                                                                                                                                                                                      | `make ac ID=AC-1`     |
| AC-2  |    2     | `title` коротший за 3 або довший за 120 символів після `trim` → `400 VALIDATION_ERROR`, у БД нічого не записано.                                                                                                                                                                                                                                                           | `make ac ID=AC-2`     |
| AC-3  |    2     | `dueAt` відсутній, некоректний або не в майбутньому → `400 VALIDATION_ERROR`.                                                                                                                                                                                                                                                                                              | `make ac ID=AC-3`     |
| AC-4  |    2     | Неіснуючий `courseId` → `400`; `courseId` відсутній або `null` → `201` з `courseId: null`.                                                                                                                                                                                                                                                                                 | `make ac ID=AC-4`     |
| AC-5  |    2     | `GET /tasks/:id` → `200` для існуючої задачі, `404 NOT_FOUND` для неіснуючої.                                                                                                                                                                                                                                                                                              | `make ac ID=AC-5`     |
| AC-6  |    2     | `GET /tasks?status=…&courseId=…` повертає лише задачі, що відповідають усім фільтрам; невідоме значення `status` → `400`.                                                                                                                                                                                                                                                  | `make ac ID=AC-6`     |
| AC-7  |    2     | Список відсортовано за `dueAt` за зростанням; `overdue = true` лише для невиконаних задач із `dueAt < now`.                                                                                                                                                                                                                                                                | `make ac ID=AC-7`     |
| AC-8  |    2     | `GET /tasks?overdue=true` повертає лише прострочені задачі.                                                                                                                                                                                                                                                                                                                | `make ac ID=AC-8`     |
| AC-9  |    2     | Переходи `todo→in_progress`, `in_progress→done`, `in_progress→todo` → `200`, `updatedAt` оновлено.                                                                                                                                                                                                                                                                         | `make ac ID=AC-9`     |
| AC-10 |    2     | `todo→done`, будь-який перехід із `done`, перехід у той самий або невідомий статус → `400`, `tasks` і `task_history` без змін.                                                                                                                                                                                                                                             | `make ac ID=AC-10`    |
| AC-11 |    2     | `PATCH /tasks/:id/status` для неіснуючої задачі → `404`.                                                                                                                                                                                                                                                                                                                   | `make ac ID=AC-11`    |
| AC-12 |    2     | Якщо запис в історію падає, статус задачі не змінюється (одна транзакція).                                                                                                                                                                                                                                                                                                 | `make ac ID=AC-12`    |
| AC-13 |    2     | `GET /tasks/:id/history` повертає всі зміни в хронологічному порядку; `404` для неіснуючої задачі.                                                                                                                                                                                                                                                                         | `make ac ID=AC-13`    |
| AC-14 |    2     | Нова стратегія, зареєстрована в тесті, застосовується без зміни `TaskService`.                                                                                                                                                                                                                                                                                             | `make ac ID=AC-14`    |
| AC-15 |    1     | Межі модулів із розділу 2 не порушено.                                                                                                                                                                                                                                                                                                                                     | `make boundaries`     |
| AC-16 |    1     | `GET /version` → `200 { "version" }` із sha, переданим у `buildApp`.                                                                                                                                                                                                                                                                                                       | `make ac ID=AC-16`    |
| AC-17 |    2     | Повторний `POST /tasks` з тим самим `Idempotency-Key` і тілом → `201` з тим самим `id`; у `tasks` і `task_history` по одному запису.                                                                                                                                                                                                                                       | `make ac ID=AC-17`    |
| AC-18 |    2     | Той самий `Idempotency-Key` з іншим тілом → `409 IDEMPOTENCY_CONFLICT`, у БД нічого не додано; невалідний запит ключ не займає.                                                                                                                                                                                                                                            | `make ac ID=AC-18`    |
| AC-19 |    2     | Усі рядки логу одного запиту (сервіс, SQL-операції репозиторію з результатом, обробник помилок) містять `requestId`, що дорівнює `X-Request-Id` відповіді.                                                                                                                                                                                                                 | `make ac ID=AC-19`    |
| AC-20 |    2     | `X-User-Id` потрапляє в `task_history.changed_by` і в лог; без заголовка — `anonymous`.                                                                                                                                                                                                                                                                                    | `make ac ID=AC-20`    |
| AC-21 |    2     | Збій БД (закрите підключення / `SQLITE_BUSY`) → `503 SOURCE_UNAVAILABLE`; непередбачена помилка → `500 INTERNAL` без стека в тілі; обидва з `requestId`.                                                                                                                                                                                                                   | `make ac ID=AC-21`    |
| AC-22 |    2     | `GET /tasks` виконує рівно один SQL-запит незалежно від кількості задач; `courseName` заповнено.                                                                                                                                                                                                                                                                           | `make ac ID=AC-22`    |
| AC-23 |    2     | У `server/routes` немає `try/catch` (ESLint `no-restricted-syntax`) і доступу до SQL (routes не імпортують `db`/`packages/*`/`bun:sqlite`, C3).                                                                                                                                                                                                                            | `make check`          |
| AC-24 |    3     | `stateOf` × `canTransitionTo` перевірено для всіх пар `{todo, in_progress, done} × {todo, in_progress, done, невідомий}`; `stateOf('x')` → `undefined`.                                                                                                                                                                                                                    | `make ac ID=AC-24`    |
| AC-25 |    3     | E2E: сервер як окремий процес на тимчасовій БД; `POST` → `GET /tasks` → `PATCH` → `GET …/history` через HTTP; після тесту процес зупинено, файл БД видалено.                                                                                                                                                                                                               | `make ac ID=AC-25`    |
| AC-26 |    3     | `make test` на чистому клоні (після `bun install`) запускає unit, інтеграційні й E2E без ручних кроків і завершується з кодом 0.                                                                                                                                                                                                                                           | `make test`           |
| AC-27 |    3     | `make mutation` відтворює звіт; mutation score `server/domain` + `server/services` ≥ 80 %, для `domain/states.js` — 100 %.                                                                                                                                                                                                                                                 | `make mutation`       |
| AC-28 |    3     | Кожен вижилий мутант класифіковано (прогалина / еквівалентний / прийнятний); для кожної «прогалини» є тест, що вбиває мутанта.                                                                                                                                                                                                                                             | `DEFENSE-task3.md`    |
| AC-29 |    3     | Топ-3 слабкі тести підсилено: на коміті до підсилення мутант виживає, після — убитий (SHA в DEFENSE).                                                                                                                                                                                                                                                                      | `make mutation`       |
| AC-30 |    4     | CI на PR запускає C1–C14; порушення будь-якої перевірки (формат, лінт, тест, збірка образу, коміт) → job `ci` червоний. Навмисно зламані PR — у DEFENSE.                                                                                                                                                                                                                   | `DEFENSE-task4.md`    |
| AC-31 |    4     | У `main` неможливо змерджити PR без зеленого `ci` чи гілки, що відстала від `main`; прямий push у `main` відхиляється.                                                                                                                                                                                                                                                     | ruleset `main`        |
| AC-32 |    4     | Коміт PR не за conventional commits → C12 падає; коректні повідомлення проходять.                                                                                                                                                                                                                                                                                          | `make commit-check`   |
| AC-33 |    4     | Push у `main` → образ `:<sha>` у GHCR; ≤ 10 хв після цього `GET <staging>/version` з інтернету повертає той самий `<sha>`.                                                                                                                                                                                                                                                 | `curl …/version`      |
| AC-34 |    4     | Schema-міграції застосовуються на старті до `listen` рівно один раз (запис у `schema_migrations`); повторний старт нічого не змінює.                                                                                                                                                                                                                                       | `make ac ID=AC-34`    |
| AC-35 |    4     | Data- та index-міграції виконуються після `listen`: поки вони тривають, `GET /health` → `200`; помилка фонової міграції логується й не зупиняє процес.                                                                                                                                                                                                                     | `make ac ID=AC-35`    |
| AC-36 |    4     | Старт сервера (міграції) не виконує seed; `make seed` заповнює `courses` і повторний запуск не створює дублікатів.                                                                                                                                                                                                                                                         | `make ac ID=AC-36`    |
| AC-37 |    4     | Blue-green: нова версія, що не відповіла `200` на `/health` з очікуваним `/version` за 120 с (кожен запит ≤ 5 с), трафіку не отримує, працює стара; під час успішного деплою безперервний `curl /health` не має не-`2xx`.                                                                                                                                                  | `deploy/` лог         |
| AC-38 |    4     | Workflow-и не містять `ssh`/`scp` і не використовують секретів, крім `GITHUB_TOKEN`; раннер не має доступу до БД staging/prod.                                                                                                                                                                                                                                             | `make workflow-check` |
| AC-39 |    4     | Запис під час чужого блокування запису (фонова міграція, інший слот) чекає до 2 с (`busy_timeout`) і виконується; блокування довше 2 с → `503 SOURCE_UNAVAILABLE`.                                                                                                                                                                                                         | `make ac ID=AC-39`    |
| AC-40 |    5     | `make load` на чистому клоні (потрібен лише Docker і `bun install`) однією командою збирає образ, піднімає сервіс, наповнює БД, виконує всі повтори, зберігає результат і прибирає контейнери й том.                                                                                                                                                                       | `make load`           |
| AC-41 |    5     | Результат містить p50/p95/p99 для кожного типу запиту й загалом у кожному з 5 повторів, медіану й розкид (min–max) між повторами. Повтор із не-`2xx` або `dropped_iterations > 0` недійсний → `make load` завершується з помилкою.                                                                                                                                         | `make load`           |
| AC-42 |    5     | Результат містить CPU-час контейнера на запит, середню латентність і RAM: на старті, пікову, наприкінці. Очікування диска — різниця p95 `PATCH` з БД на диску й на tmpfs за того самого темпу, для сходинок без насичення.                                                                                                                                                 | `make load`           |
| AC-43 |    5     | `make profile` під тим самим навантаженням створює CPU-профіль і таблицю часток зайнятого часу потоку за модулями §2.                                                                                                                                                                                                                                                      | `make profile`        |
| AC-44 |    5     | Для кожного запиту §4 зафіксовано план, використаний індекс, кількість прочитаних і повернених рядків, час; для кожного `SCAN` — висновок «індекс потрібен / не потрібен» із цифрою. Для `GET /tasks` — скільки рядків отримує клієнт за кожним фільтром сценарію і час того самого фільтра у `WHERE` без індексу та з ним; індекс потрібен, якщо економить понад 0.05 мс. | `make db-analyze`     |
| AC-45 |    5     | SHA у файлах результату дорівнює відповіді `GET /version` сервісу, який вимірювали.                                                                                                                                                                                                                                                                                        | `make load`           |
| AC-46 |    5     | Модуль для винесення обрано за правилом §9; цифри базової лінії, на яких стоїть вибір, наведено в ADR 0016. Коміт із базовою лінією передує коміту з винесенням.                                                                                                                                                                                                           | ADR 0016, `git log`   |
| AC-47 |    5     | Бібліотека не імпортує `server/*`, `fastify`, `bun:sqlite` і не читає `process.env`; `server/` і `tests/` імпортують її лише через публічну точку входу.                                                                                                                                                                                                                   | `make boundaries`     |
| AC-48 |    5     | Публічний контракт типізовано (`strict`, без `any`): виклик без обов'язкової залежності або з несумісною — помилка `tsc`.                                                                                                                                                                                                                                                  | `make typecheck`      |
| AC-49 |    5     | Бібліотека працює з підставними залежностями, переданими через DI: тести не піднімають сервер і не відкривають файл БД.                                                                                                                                                                                                                                                    | `make ac ID=AC-49`    |
| AC-50 |    5     | Після винесення API і поведінка незмінні: тести AC-1…AC-39 зелені без зміни очікувань.                                                                                                                                                                                                                                                                                     | `make ci`             |
| AC-51 |    5     | Повторний `make load` після винесення: медіана кожного типу запиту не вища за найгірший повтор старої версії у двох її прогонах — базовій лінії та `control`. Метрика — p95, якщо в кожному повторі ≥ 200 запитів цього типу, інакше p50.                                                                                                                                  | `make load`           |
| AC-52 |    5     | `make ramp` підвищує темп сходинками до насичення, з БД на диску і на tmpfs. Для кожної сходинки є виконаний темп, частка пропущених ітерацій, p50/p95/p99, p95 `GET /tasks` і CPU; для кожної БД — темп, де p95 `GET /tasks` почав рости, і темп насичення (пороги — §9). Без насичення — помилка.                                                                        | `make ramp`           |

## 7. Тестування (завдання 3)

| Рівень        | Каталог              | Що підіймається                                                                                                        |
| ------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Unit          | `tests/unit/`        | нічого; модуль `domain/states.js` покрито повністю, також `services` на `memory/`                                      |
| Інтеграційний | `tests/integration/` | `buildApp` + файлова SQLite у тимчасовому каталозі (`schema.sql`, `seed.sql`), запити через `app.inject()`             |
| E2E           | `tests/e2e/`         | окремий процес `bun server/main.js` (`DB_PATH` — тимчасовий файл, `PORT` — вільний порт), справжній HTTP через `fetch` |

- `make test` однією командою запускає всі три рівні; E2E сам підіймає й зупиняє сервіс і прибирає БД. Ручних кроків немає, крім `bun install`.
- **Гілки:** `bun test --coverage` рахує лише рядки (поріг C6 лишається). Покриття гілок критичної логіки (`server/domain`, `server/services`) підтверджує mutation score, бо мутанти умов (`<`→`<=`, `&&`→`||`, `===`→`!==`, `true`/`false`) — це саме перевірка гілок.
- **Мутації:** `make mutation` запускає StrykerJS (`@stryker-mutator/core`) із вбудованим command runner (`testRunner: "command"`; окремого пакета немає), команда — `bun test tests/unit tests/integration`. `mutate` охоплює `server/domain/**/*.js` і `server/services/**/*.js`, поріг `break` — 80 %. HTML-звіт іде в `reports/mutation/` (у `.gitignore`).
- **Звіт і аудит** (`DEFENSE-task3.md`, пише студент): кожного вижилого мутанта віднесено до однієї з категорій — _реальна прогалина_ (додано тест), _еквівалентний_ (поведінку не змінює, пояснено чому) або _прийнятний_ (свідомо не тестуємо, з причиною). Окремо — топ-3 місця, де «зелені» тести не ловили реальний баг: мутант, тест-підсилення, коміт.

## 8. CI/CD (завдання 4)

**CI** — `.github/workflows/ci.yml`, job `ci` на кожен PR і push у `main`: `make ci` = C1–C14.

| Що                   | Перевірки                                                                                                               |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Стиль, лінт          | C1 Prettier, C2 ESLint, C3 межі модулів                                                                                 |
| Тести                | C4 unit + integration + e2e, C5 AC-покриття, C6 покриття, C7 smoke                                                      |
| Білд                 | C8 `bun install --frozen-lockfile` + міграції на порожній БД, C13 `make image` (`docker build`)                         |
| Безпека, процес      | C9 `bun audit`, C10 spec змінено разом із `routes`/`migrations`, C11 журнал промптів, C14 `make workflow-check` (AC-38) |
| Conventional commits | C12 `make commit-check BASE=…` — commitlint (`config-conventional`) на коміти `BASE..HEAD`                              |

**Політика мерджа:** ruleset на `main` — зміни лише через PR, обов'язковий статус `ci` (strict: гілка актуальна з `main`), без bypass; default-гілка репозиторію — `main`.

**CD** — `.github/workflows/cd.yml` на push у `main` (після мерджу): збирає образ з `GIT_SHA=${{ github.sha }}`, пушить у GHCR як `:<sha>` і `:staging` (лише `GITHUB_TOKEN`). Далі раннер нічого не робить: без SSH, без секретів і мережевого доступу до staging/prod.

**Staging** — VM з публічною адресою, Docker Compose: Caddy (вхід, HTTP(S)) + два слоти `blue`/`green` одного образу на спільному томі з SQLite (WAL). Pull-агент `deploy/bluegreen.sh` (systemd-таймер, щохвилини) на VM:

1. Digest `:staging` не змінився → вихід.
2. Підняти неактивний слот із новим образом; на старті він сам виконує schema-міграції (той самий механізм, що й на prod).
3. Чекати `GET /health` = `200` і `GET /version` = SHA образу (≤ 120 с; кожен запит — не довше 5 с, без відповіді — невдала спроба). Не дочекався → зупинити новий слот, трафік лишається на старому (AC-37).
4. Перемкнути upstream Caddy на новий слот (`caddy reload`, без розриву з'єднань), зупинити старий. Після невдалого reload - повторити на наступному запуску

**Міграції** — `server/db/migrations/`, таблиця `schema_migrations (id, kind, applied_at)`, лише вперед:

| Крок      | Каталог    | Коли                                               | Правило                                                                                       |
| --------- | ---------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Структура | `schema/`  | на старті, до `listen`, `BEGIN IMMEDIATE`, блокує  | лише сумісні з попередньою версією зміни (expand/contract): blue і green працюють на одній БД |
| Дані      | `data/`    | у Worker після `listen`, батчами                   | ідемпотентні оновлення                                                                        |
| Індекси   | `indexes/` | у Worker після `listen`, без таймауту старту       | `CREATE INDEX IF NOT EXISTS`; довгий індекс не спричиняє циклу «таймаут → падіння → рестарт»  |
| Seed      | `seed.sql` | лише `make seed` (вручну / у тестах), не на старті | `INSERT OR IGNORE`                                                                            |

«У Worker» — окремий потік із власним підключенням до БД. `bun:sqlite` синхронний, тому довгий `CREATE INDEX` у головному потоці й після `listen` зупинив би HTTP разом із `/health` (AC-35). Запис з HTTP, поки Worker тримає блокування, чекає за AC-39.

Поточний `schema.sql` стає `schema/0001-init.sql`. Тести застосовують міграції + seed тим самим runner-ом.

**Аудит** (`DEFENSE-task4.md`, пише студент): по одному навмисно зламаному PR на формат, лінт, тест, збірку й conventional commit — посилання на червоні прогони й заблоковану кнопку merge; посилання на успішний прогін CD і відповідь `/version` staging. `/version` знадобиться в завданні 5.

**ADR:** 0011 — CI/CD на GitHub Actions + GHCR; 0012 — staging: VM + pull-агент + blue-green на Caddy (проти Fly.io/Render: blue-green там несумісний із томом SQLite); 0013 — власний runner міграцій (проти dbmate); 0014 — commitlint (проти власного regex).

## 9. Продуктивність і бібліотека (завдання 5)

**Мета:** знайти вузьке місце за вимірами реально запущеного сервісу й винести найвразливіший модуль в окрему бібліотеку з DI. Порядок: базова лінія (коміт) → вибір модуля → винесення → повторний вимір.

**Сценарій — типова робота одного студента:** 5 курсів, 200 задач (`todo` / `in_progress` / `done` = 50 / 20 / 30 %, чверть невиконаних прострочена), у середньому 3 записи історії на задачу (для `in_progress` — 2 або 4: за дозволеними переходами рівно 3 неможливі). Дані детерміновані; кожен повтор стартує з нової БД.

| Запит                                                  | Частка | Що імітує                                  |
| ------------------------------------------------------ | :----: | ------------------------------------------ |
| `GET /tasks` (`sort`, `status`, `courseId`, `overdue`) |  70 %  | перегляд списку з різними фільтрами        |
| `GET /tasks/:id`                                       |  10 %  | відкриття задачі                           |
| `GET /tasks/:id/history`                               |  5 %   | перегляд історії                           |
| `PATCH /tasks/:id/status`                              |  14 %  | дозволені переходи `todo ↔ in_progress`    |
| `POST /tasks`                                          |  1 %   | нова задача; мало, щоб обсяг лишався ≈ 200 |

**Умови виміру** (`make load`):

- Сервіс — образ із `Dockerfile` у локальному Docker: 1 CPU, 512 МБ, БД на томі Docker, `LOG_LEVEL` як у staging. k6 — окремий контейнер на інших ядрах.
- Сталий темп 50 запитів/с (відкрита модель, `constant-arrival-rate`): 10 с розігріву, який не враховується, і 60 с виміру; 5 повторів. Мікс визначається номером ітерації, а не випадково.
- CPU vs очікування: CPU-час рахується для всього контейнера, разом із фоном, тому різниця з латентністю — не очікування. Очікування диска показує `make ramp`: p95 `PATCH` на диску мінус на tmpfs (AC-42). `bun:sqlite` синхронний, тому обчислення в SQL — це CPU, а не очікування; виняток — `COMMIT`: він чекає `fsync`, і це очікування, хоча потік зайнятий.
- Порівняння до і після (AC-51): стару версію міряємо двічі — до винесення (`baseline`) і одразу після виміру нової (`control`), бо та сама версія між прогонами теж дає різні цифри. «Виконано» означає лише «погіршення, більшого за цей шум, не видно».
- Зведення зберігаються в `perf/results/` і комітяться; сирі профілі — в `.gitignore`. У `make ci` виміри не входять: раннер спільний, цифри нестабільні.

**Зростання темпу** (`make ramp`): 50 запитів/с — це поведінка в спокої, вузького місця вони не показують. Тому ті самі мікс і 200 задач навантажуються дедалі вищим темпом, доки сервіс не насититься:

- Сходинка — 3 повтори на новій БД: 10 с розігріву, 20 с виміру, до 100 одночасних запитів. Зростає лише темп: після 35 нових задач `POST` повторює `Idempotency-Key`, тому список не довшає.
- **p95 почав рости** — перша сходинка, де медіана p95 `GET /tasks` понад удвічі вища, ніж за 50 запитів/с з тим самим варіантом БД. Саме `GET /tasks`, бо він нічого не пише на диск і сповільнюється лише в черзі до єдиного потоку. p95 усіх запитів визначають записи (15 % міксу), тому він коливається разом із `COMMIT` і без черги: 3.4–6.1 мс за тих самих 50/с. Саме ×2, бо тоді чекання в черзі вже не менше за саме виконання; без черги p95 `GET /tasks` зростає не більш ніж у 1.2 раза.
- **Насичення** — перша сходинка, де медіана частки пропущених ітерацій (разом із розігрівом) понад 1 %; далі темп для цього варіанта БД не підвищується. k6 пропускає ітерацію, коли всі 100 одночасних запитів зайняті. Саме 1 %, бо пропущений запит не має латентності: якщо таких понад 1 %, p99 уже не описує заданий темп. Менша частка — короткі сплески.
- Чи `COMMIT` з `fsync` — вузьке місце, перевіряє контрольний прогін: той самий образ і темпи, але БД на tmpfs, де `fsync` нічого не чекає. Якщо так, то на диску насичення настає за незавантаженого CPU, а на tmpfs — за вищого темпу. Якщо межі однакові, вузьке місце — CPU.

**Профіль** (`make profile`): Bun `--cpu-prof` у тих самих умовах. Семпл належить найближчому до вершини стека кадру із `server/<модуль>`; семпли без таких кадрів — «фреймворк». Частка модуля — це частка зайнятого часу потоку (семплів профілю), тобто CPU разом з очікуванням `fsync`. Латентність під профайлером у базову лінію не йде.

**БД** (`make db-analyze`): SQLite не має `EXPLAIN ANALYZE`, тому `EXPLAIN QUERY PLAN` + виміряний час (медіана 1000 виконань) + кількість рядків на тих самих даних. Повернені SQL рядки без `WHERE` нічого не кажуть про індекс (завжди 100 %), тому для `GET /tasks` рахуємо рядки після стратегій (AC-44).

**Вибір модуля:** найвразливіший — модуль §2 з найбільшою часткою зайнятого часу потоку в профілі. Якщо різниця двох перших менша за розкид між повторами — той, чиї SQL-запити сумарно довші. «Фреймворк» винести не можна, його частка лише фіксується. Висновок «індекс не потрібен» або «вузьке місце не в нашому коді» прийнятний, якщо спирається на цифри.

**Бібліотека** — Bun workspace `packages/<name>` (`@deadlinehub/<name>`), TypeScript без кроку збірки:

- Одна публічна точка входу (`exports` → `src/index.ts`): фабрика або клас і типи контракту; решта файлів недоступна ззовні.
- Бібліотека сама описує інтерфейси потрібних ресурсів (БД, логер, годинник) і отримує їх через конструктор; про реалізації не знає. Реалізації підставляє лише `server/main.js`.
- Код переноситься, а не копіюється: у `server/` старого модуля не лишається. Покриття (C6) і мутації (AC-27) охоплюють бібліотеку з тими самими порогами, `Dockerfile` копіює `packages/`.
- Нова перевірка C15 `make typecheck` (`tsc --noEmit`) входить у `make ci`.

**Аудит** (`DEFENSE-task5.md`, пише студент): топ-3 висновки AI про вузькі місця проти реальних цифр — твердження, вимір, що виправлено; перевірка, що бібліотека не знає про реалізації; `/version` виміряного сервісу.

**ADR:** 0015 — k6 у Docker (проти autocannon і власного скрипта на Bun); 0016 — межа модуля: що винесено і за якими цифрами; 0017 — дизайн DI і типізований контракт: Bun workspace на TypeScript (проти TypeScript для всього сервера й окремого репозиторію).
