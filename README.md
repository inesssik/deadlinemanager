# DeadlineHub

REST API (JSON) для відстеження навчальних дедлайнів. Один студент, без авторизації, без UI.

Філософія: **менше коду — менше помилок** (для людей і для ШІ). Мінімум залежностей, мінімум абстракцій понад обов'язкові патерни.

## Можливості

- Створення задачі: назва, курс (необов'язково), термін здачі `dueAt`.
- Перегляд задачі за `id` і списку з фільтрами за статусом і курсом.
- Зміна статусу лише дозволеними переходами: `todo → in_progress → done`, `in_progress → todo`; `done` — кінцевий.
- Сортування за `dueAt`, позначка `overdue`.
- Історія змін статусу.
- _(Наступні завдання)_ нагадування про наближення дедлайну.

## Стек

| Що      | Чим                                             |
| ------- | ----------------------------------------------- |
| Runtime | Bun ≥ 1.3 (ESM)                                 |
| HTTP    | Fastify 5                                       |
| БД      | SQLite через вбудований `bun:sqlite`            |
| Тести   | `bun:test` + `app.inject()` (без запуску порту) |
| Якість  | Prettier, ESLint, dependency-cruiser, `tsc`     |

## Швидкий старт

```bash
bun install        # також вмикає .githooks (core.hooksPath)
make run           # http://localhost:3000
```

Потрібні Bun ≥ 1.3 і GNU Make. У Windows `make` за замовчуванням немає: `winget install ezwinports.make` (хуки працюють через Git Bash).

Змінні середовища: `PORT` (за замовчуванням `3000`), `DB_PATH` (за замовчуванням `./data/deadlinehub.db`), `GIT_SHA` (версія для `GET /version`; за замовчуванням — `git rev-parse --short HEAD`), `LOG_LEVEL` (за замовчуванням `info`; `debug` показує кожну операцію сховища).

Заголовки запиту: `X-User-Id` (ініціатор, інакше `anonymous`), `X-Request-Id` (ID бізнес-процесу, інакше генерується; завжди повертається у відповіді), `Idempotency-Key` для `POST /tasks`.

> Дані зберігаються в SQLite (`DB_PATH`). Увесь SQL — у бібліотеці `packages/task-store`; її in-memory сховище лишилося для unit-тестів; API-тести проходять на обох сховищах.

```bash
curl -X POST localhost:3000/tasks -H 'Content-Type: application/json' \
  -d '{"title":"Лабораторна 3","courseId":1,"dueAt":"2026-12-01T21:00:00Z"}'
curl -X PATCH localhost:3000/tasks/1/status -H 'Content-Type: application/json' \
  -d '{"status":"in_progress"}'
curl 'localhost:3000/tasks?status=in_progress&sort=dueAt'
curl localhost:3000/tasks/1/history
curl localhost:3000/version   # {"version":"<sha>"}
```

## Команди

| Команда           | Що робить                                     |
| ----------------- | --------------------------------------------- |
| `make run`        | запуск сервера                                |
| `make test`       | усі тести                                     |
| `make ac ID=AC-3` | тести одного критерію прийняття               |
| `make check`      | швидкі перевірки (формат, лінт, межі модулів) |
| `make ci`         | повний набір перевірок, як у CI               |

Виміри (потрібен Docker; без `NAME` результат — `perf/results/latest.*`, у `.gitignore`):

| Команда                    | Що робить                                                   |
| -------------------------- | ----------------------------------------------------------- |
| `make load [NAME=…]`       | 5 повторів навантаження k6, p50/p95/p99, CPU, RAM (≈ 7 хв)  |
| `make ramp [NAME=…]`       | темп зростає до насичення, БД на диску і на tmpfs (≈ 45 хв) |
| `make profile [NAME=…]`    | CPU-профіль під тим самим навантаженням, частки за модулями |
| `make db-analyze [NAME=…]` | плани, індекси, рядки й час SQL-запитів                     |

Повний перелік перевірок — [standards/checklist.md](standards/checklist.md).

## Структура

```
ai/sessions/          журнали сесій з ШІ
ai/prompts-log.md     журнал промптів
server/domain/        Task, стани (State), валідація, доменні помилки
server/services/      TaskService, команди (Command), стратегії (Strategy), події (Observer)
server/routes/        HTTP-маршрути
server/db/            підключення, міграції, seed
server/main.js        composition root
packages/task-store/  бібліотека сховища (Repository): TypeScript, залежності через DI (ADR 0016, 0017)
perf/                 навантаження k6, CPU-профіль, аналіз SQL; results/ — зведення (spec §9)
standards/adr/        архітектурні рішення
standards/            spec.md, definition-of-done.md, checklist.md
tests/                unit/, integration/, e2e/ (spec §7), types/ — типові тести контракту
.githooks/            pre-commit, pre-push
```

## Документи

- DEFENSE: [завдання 1](defense.md), [завдання 2](DEFENSE-task2.md).
- [Специфікація](standards/spec.md) — модулі, дані, сценарії, критерії прийняття.
- [Definition of Done](standards/definition-of-done.md)
- [Чекліст перевірок](standards/checklist.md)
- [Архітектурні рішення (ADR)](standards/adr/) — вибір runtime, фреймворку, БД, інструментів якості й валідації.
