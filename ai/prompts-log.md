# Журнал промптів

Кожен запис: дата, мета, промпт (дослівно), результат. Оновлення цього файлу в PR перевіряє C11 (`make log-check`).

Повні журнали сесій — у `ai/sessions/`.

# Сесія 1 — стандарти проєкту (`ai/sessions/01_Standards.txt`)

## 2026-10-14 — Стандарти й документація DeadlineHub

**Мета:** створити README.md, `standards/spec.md`, `standards/definition-of-done.md`, `standards/checklist.md`.

**Промпт:**

````text
Створи файли README.md, definition-of-done.md, checklist.md, spec.md для проєкту на тему:

DeadlineHub — REST API для відстеження навчальних дедлайнів.

Основні можливості:

Створення задачі з назвою, курсом і терміном здачі (dueAt).
Перегляд задачі за id та списку задач з фільтром за статусом і курсом.
Зміна статусу задачі лише за дозволеними переходами: todo → in_progress → done (in_progress → todo дозволено, done — кінцевий).
Сортування списку за терміном здачі, позначка прострочених задач (overdue).
Історія змін статусу задачі.
(У наступних завданнях) нагадування про наближення дедлайну.

Без авторизації: один студент, без користувачів і без колаборації. Без UI — лише REST API (JSON).

Обов'язковим є використання патернів state, strategy, observer, command, repository наступним чином:

State (Стан) — у домені:
Кожен статус задачі (todo, in_progress, done) — окремий об'єкт стану, який сам знає, в які статуси можна перейти. Недозволений перехід → помилка валідації (HTTP 400).

Strategy (Стратегія) — у сервісі списку:
Сортування та фільтрація списку задач через стратегії, наприклад ByDueDateStrategy, ByStatusStrategy, OverdueOnlyStrategy. Нову стратегію можна додати без зміни сервісу.

Command (Команда) — для історії змін:
Кожна зміна задачі (створення, зміна статусу) — об'єкт команди, який виконується сервісом і записується в таблицю task_history.

Observer (Спостерігач):
Після зміни статусу сервіс повідомляє підписників: запис в історію і (у наступних завданнях) планувальник нагадувань.

Repository (Репозиторій):
Сервіси працюють з портом сховища (save, findById, list), а не з SQLite напряму. Заміна сховища не торкається бізнес-логіки.

База даних (SQLite):

Створення задачі (tasks):
Коли студент надсилає POST /tasks, бекенд валідує дані (title 3..120 символів після trim, dueAt — майбутня дата, courseId — існуючий курс або null) і створює запис у tasks зі статусом todo.

Зміна статусу та історія (task_history):
Коли студент надсилає PATCH /tasks/:id/status, бекенд знаходить задачу (404, якщо немає), перевіряє перехід через State (400, якщо заборонено), оновлює status і updated_at у tasks і в тій самій транзакції додає рядок у task_history.

Нагадування (reminders) — лише в ER, реалізація в наступних завданнях:
Для задачі можна буде створити нагадування з часом спрацювання; планувальник вибирає ті, що настали і ще не надіслані.

```mermaid
erDiagram
    courses ||--o{ tasks : "містить"
    tasks ||--o{ task_history : "має історію змін"
    tasks ||--o{ reminders : "має нагадування"

    courses {
        INTEGER id PK "AUTOINCREMENT"
        TEXT name
    }

    tasks {
        INTEGER id PK "AUTOINCREMENT"
        INTEGER course_id FK "NULL"
        TEXT title
        TEXT status "todo|in_progress|done"
        DATETIME due_at
        DATETIME created_at
        DATETIME updated_at
    }

    task_history {
        INTEGER id PK "AUTOINCREMENT"
        INTEGER task_id FK
        TEXT from_status
        TEXT to_status
        DATETIME changed_at
    }

    reminders {
        INTEGER id PK "AUTOINCREMENT"
        INTEGER task_id FK
        DATETIME remind_at
        BOOLEAN sent
    }
```

Філософія розробки проєкту: чим менше коду = тим менше помилок можна допустити (стосується як людей, так і ші).

Вимоги до файлів:

spec.md: розбиття на компоненти/модулі та взаємодія (таблиця «модуль — відповідальність — може залежати від»); дані та зв'язки (ER); як дані оновлюються за ключовими сценаріями; критерії прийняття з ID (AC-1, AC-2, …) і командою перевірки для кожного.
definition-of-done.md: пункти з ID (D1, D2, …), кожен перевіряється командою або в CI.
checklist.md: перелік перевірок з унікальними ID (формат, лінт, тести, smoke, збірка, аудит меж модулів) і де вони запускаються (pre-commit, pre-push, CI).
мінімальний і чистий вигляд

Структура проєкту:

/ai/sessions/
/ai/prompts-log.md
/server/domain/
/server/services/
/server/repositories/
/server/routes/
/server/db/
/server/main.js
/standards/adr
/standards/checklist.md, definition-of-done.md, spec.md
/tests/
.githooks/
Makefile
README.md
package.json
...
````

**Результат:**

- README.md: опис, можливості, стек, швидкий старт, приклади `curl`, команди, структура, посилання на стандарти.
- `standards/spec.md`: межі, таблиця модулів і заборонених залежностей, патерни, API, ER, сценарії S1–S4, критерії AC-1…AC-15 із командами перевірки.
- `standards/checklist.md`: перевірки C1–C11 і де вони запускаються (pre-commit, pre-push, CI).
- `standards/definition-of-done.md`: пункти D1–D9, прив'язані до `make`-цілей і перевірок чекліста.
- Самостійні рішення ШІ: стек Node 24 + Express 5 + `node:sqlite` + `node:test`; Command і Observer в одній транзакції (підписник `HistoryRecorder`); курси — із `seed.sql`; створення задачі пишеться в історію як `NULL → todo`; тести іменуються `AC-N:` для `make ac ID=AC-N`.

## 2026-10-14 — Перехід на Bun і Fastify

**Мета:** замінити стек Node.js + Express на Bun + Fastify і вбудовані бібліотеки Bun.

**Промпт:**

```text
Зміни стек на fastify замість express, замість node зроби bun та аналогічно замість бібліотек ноди, де можливо, вліпи бібліотеки bun
```

**Результат:**

- Runtime — Bun ≥ 1.3, HTTP — Fastify 5, БД — `bun:sqlite`, тести — `bun:test` + `app.inject()` (без запуску порту).
- `make ac ID=AC-N` → `bun test -t "AC-N:"`; покриття — `bun test --coverage` з порогом у `bunfig.toml`; збірка — `bun install --frozen-lockfile`; аудит — `bun audit`.
- Prettier, ESLint і dependency-cruiser залишено (запуск через `bunx`), бо вбудованих аналогів у Bun немає.
- Оновлено README.md, `standards/checklist.md`, `standards/spec.md` (зокрема правила меж модулів).
- Запропоновано віддати перевірку типів у запитах JSON Schema Fastify (реалізовано пізніше в ADR 0010).

## 2026-10-14 — Перевірка скрипту prepare у Bun

**Мета:** з'ясувати, чи вмикаються git-хуки автоматично на `bun install`.

**Промпт:**

```text
Перевырь як Bun запускає скрипт prepare під час bun install
```

**Результат:**

- Bun 1.3.14 запускає `prepare` з `package.json` проєкту на `bun install`, зокрема з `--frozen-lockfile`; з `--ignore-scripts` — ні. Окрема ціль `make hooks` не потрібна.
- Поза git-репозиторієм `git config` падає з кодом 128, тому в `standards/checklist.md` зафіксовано скрипт `git config core.hooksPath .githooks || true`.

# Сесія 2 — ADR (`ai/sessions/02_ADR.txt`)

## 2026-10-14 — ADR для DeadlineHub

**Мета:** задокументувати архітектурні рішення щодо стеку й інструментів у `standards/adr/`.

**Промпт:**

```text
Створи Architecture Decision Records для DeadlineHub у теці standards/adr/.

Формат:
- Шаблон: standards/adr/adr-template-minimal.md. Структуру й заголовки секцій бери з нього, не вигадуй нових.
- Назва файлу: NNNN-<feature>-choice.md. NNNN — чотиризначний порядковий номер, починаючи з 0001. <feature> — kebab-case латиницею (напр. 0001-runtime-choice.md).
- Мова — українська. Назви технологій, пакетів і команд лишай в оригіналі.
- Статус кожного ADR — Accepted, дата — сьогоднішня.
- Кожен ADR має узгоджуватися з README.md, standards/spec.md і standards/checklist.md. Посилайся на конкретні перевірки (C1–C11) і секції spec, де вони стосуються рішення. Якщо знайдеш розбіжність — не виправляй ADR мовчки, а скажи мені.
- Після створення додай у README.md (розділ «Документи») посилання на standards/adr/ і запиши цей промпт в ai/prompts-log.md (перевірка C11).

Рішення (контекст і альтернативи для кожного ADR):

1. Runtime: Bun ≥ 1.3 (ESM) — замість Node.js, щоб мати в одному бінарнику runtime, пакетний менеджер, тест-раннер і SQLite-драйвер. Це менше залежностей і конфігурації, а також відповідає філософії «менше коду — менше помилок».

2. HTTP: Fastify 5 — замість Express, бо в Fastify є вбудована валідація за JSON Schema і app.inject(), що дає API-тести без запуску порту (spec §2, tests). До того ж він має нативну підтримку ESM і async/await та менше ручного boilerplate для обробки помилок.

3. БД: вбудований bun:sqlite — замість сторонніх ORM/драйверів (Sequelize, better-sqlite3), щоб прибрати зовнішні залежності, зменшити ризик supply chain attacks (перевірка C9) і отримати максимальну швидкість «з коробки». Доступ до БД — лише з server/repositories і server/db (межі з spec §2, перевірка C3).

4. Тести: bun:test — замість Jest чи Mocha, щоб не встановлювати важкі зовнішні бібліотеки й запускати тести миттєво без додаткових конфігурацій. Покриття — вбудованим bun test --coverage з порогом у bunfig.toml (C6).

5. Лінтер: ESLint (через bunx) — замість Biome чи JSHint, бо це стандартний, перевірений часом інструмент із найбільшою екосистемою правил і плагінів (C2).

6. Форматер: Prettier (через bunx) — замість ручного форматування чи застарілих форматерів, щоб повністю автоматизувати єдиний стиль коду й не сперечатися на code review про відступи й лапки. Теж перевірений часом інструмент із великою екосистемою (C1).

7. Межі модулів: dependency-cruiser — щоб автоматично перевіряти заборонені залежності між шарами з spec §2 (domain, services, routes, repositories, db) і не покладатися на дисципліну людини чи ШІ (C3).

8. Git-хуки: власна тека .githooks + git config core.hooksPath, яку вмикає скрипт prepare у package.json — замість Husky і замість ручних скриптів у .git/hooks. Хуки поширюються через репозиторій і вмикаються автоматично на bun install, без зайвої залежності (pre-commit = make check, pre-push = make prepush).

9. Точка входу перевірок: Makefile — єдиний інтерфейс команд (make check / prepush / ci) для розробника, хуків і CI, щоб усі запускали ті самі перевірки однаковими командами.

10. Валідація вхідних даних: Ajv (вбудований у Fastify 5) + JSON Schema — замість ручної перевірки полів чи Joi/Zod. Схеми лежать у server/domain як звичайні об'єкти без імпортів (межі spec §2, C3), Fastify перевіряє за ними тіло й параметри запиту. Так немає окремої залежності, а перевірка декларативна й однакова для всіх маршрутів. Правила, які JSON Schema не виражає (довжина title після trim — AC-2, dueAt у майбутньому відносно інжектованого now — AC-3), перевіряє код у server/domain. Помилки Ajv мапляться у 400 VALIDATION_ERROR (spec §3). Альтернатива — окремий пакет ajv + ajv-formats прямо в domain — відхилена як дублювання того, що вже дає Fastify.
```

**Результат:** створено `standards/adr/0001`–`0010` (`*-choice.md`), у README.md додано посилання на `standards/adr/`. Знайдені розбіжності зі spec передано автору для рішення (ADR не змінено мовчки).

## 2026-10-14 — Розв'язання розбіжностей ADR і spec

**Мета:** усунути розбіжності між ADR і spec, знайдені під час створення ADR.

**Промпт:**

```text
Виріши сам, як тобі вважається кращим
```

**Результат:**

- spec §2: `routes` може імпортувати з `domain` лише `errors.js` і `schemas.js`; `bun:sqlite` — лише `db` і `repositories`, а підключення створює `main.js`.
- spec §5 S1: додано крок валідації за JSON Schema у Fastify; перевірку `courseId` перенесено в `CreateTaskCommand` (`services`).
- checklist: Prettier, ESLint і dependency-cruiser фіксуються в `devDependencies`, `bunx` лише їх запускає (C8, C9).
- README: `fastify.inject()` → `app.inject()`.
- Оновлено ADR 0003, 0005, 0006, 0007, 0010.

# Сесія 3 — правки після рев'ю

## 2026-10-14 — ADR без статусу, один ADR для лінтингу й форматування, чистка логів

**Мета:** виправити зауваження до ADR і прибрати шум із журналів сесій.

**Промпт:**

```text
1) adr без статусу відхилено (комбінувати все про лінтинг/форматування в один файл, тобто аля eslint prettier biome все має бути в одному файлі описано як переваги недоліки розглянуті аналоги)
2) підчистить логи аі (повидаляти Read Read Read...)

Зроби це все
```

**Результат:**

- З усіх ADR і шаблону `adr-template-minimal.md` прибрано поле `Status`.
- ADR 0005 (ESLint) і 0006 (Prettier) об'єднано в `0005-lint-format-choice.md`: ESLint + Prettier, розглянуті Biome, JSHint + ручне форматування, ESLint зі стилістичними правилами — з перевагами й недоліками кожного.
- Наступні ADR перенумеровано: 0007→0006 (межі модулів), 0008→0007 (git-хуки), 0009→0008 (Makefile), 0010→0009 (валідація); посилання оновлено. Номери ADR у записах вище — історичні.
- З `ai/sessions/*.txt` прибрано виклики інструментів (Read, Write, Update, Bash…), їхній вивід і дифи, службові рядки (`ctrl+o to expand`, `/clear`, `/bug`, recap). Лишилися промпти й відповіді.

# Сесія 4 — smoke-тест (`ai/sessions/04_Smoke.txt`)

## 2026-10-14 — Мінімальний smoke-тест

**Мета:** додати мінімальну smoke-перевірку C7 (`GET /health` → 200) і зберегти сесію в `ai/`.

**Промпт:**

```text
Зроби мінімальний смок тест, та потім імпортуй цю ж сесію в folder ai
```

**Результат:**

- `package.json` (ESM, `fastify@5`, скрипт `prepare`), `bun.lock`, `.gitignore`.
- `server/routes/health.js` — `GET /health` → `200 { "status": "ok" }`; `server/main.js` — `buildApp()` і запуск на `PORT`.
- `tests/smoke.test.js` — `bun:test` + `app.inject()`; `Makefile` — цілі `run` і `smoke`.
- БД ще немає, тож «старт на порожній БД» з C7 буде покрито, коли з'явиться `server/db`.

# Сесія 5 — коміт і PR (`ai/sessions/04_PR.txt`)

## 2026-10-14 — Коміт усього та pull request

**Мета:** закомітити весь доробок Task 1 і відкрити PR `task1 → main`.

**Промпт:**

```text
Зроби пул реквест, та закоміть це все
```

**Результат:**

- Встановлено GNU Make 4.4.1 (winget `ezwinports.make`).
- Pre-commit/pre-push хуки падають: у `Makefile` немає таргетів `check` і `prepush`. За рішенням користувача коміт і пуш зроблено з `--no-verify`.
- Коміт `ed7d8ec` «Task 1: стандарти, ADR, каркас сервера та smoke-тест», гілку `task1` запушено.
- На remote створено `main` з `13aeda6` («init branch»).
- `gh` не встановлено, тож PR треба відкрити вручну: https://github.com/respekttt/deadlinemanager/compare/main...task1?expand=1

# Сесія 6 — аудит структури й залежностей (`ai/sessions/05_Audit.txt`)

## 2026-10-14 — Аудит за spec і виправлення

**Мета:** перевірити, чи структура відповідає `standards/spec.md`, знайти зайві/неправильні залежності й виправити.

**Промпти:**

```text
Зроби Аудит: чи структура відповідає spec; топ-3 зайві/неправильні залежності.
```

```text
Виправи це все сам
```

**Результат:**

- Аудит: межі модулів не порушено, але бракувало `server/db`, конфігів інструментів, таргетів `Makefile` і CI; хуки викликали неіснуючі таргети.
- Топ-3 залежності: ESLint/Prettier/dependency-cruiser не були в `devDependencies` (`bunx` тягнув latest); `fastify: "5"` без фіксації; `make` як неописана системна залежність.
- Виправлено: точні версії в `package.json` + `engines.bun`; `eslint.config.js`, `.prettierrc.json`, `.prettierignore`, `.dependency-cruiser.cjs` (правила spec §2), `bunfig.toml` (поріг 80 %); усі таргети C1–C11 у `Makefile`; `.github/workflows/ci.yml`; `server/db` (`schema.sql`, `seed.sql`, `openDb`); smoke на порожній БД; `.gitattributes` з `eol=lf`; Markdown відформатовано Prettier.
- `make check` зелений; `make ac-check` (C5) падає, доки не реалізовано AC-1…AC-14.
- Коміт `4f88bf8`, push `task1` з `--no-verify` (за рішенням користувача; C5 блокує pre-push).

# Сесія 7 — DEFENSE і C5 за завданнями

## 2026-10-14 — DEFENSE.md і прив'язка AC до завдань

**Мета:** заповнити DEFENSE за шаблоном на основі журналів сесій; зробити C5 зеленою на етапі фундаменту, не обходячи перевірку.

**Промпти:**

```text
На основі всіх минулих сесій по промпт логам зроби defense.md по цьому шаблону: …
```

```text
нам треба make ac-check робити?
```

```text
дєлай 3
```

```text
Зроби [виправ sha в DEFENSE і додай /version], а також мене смущає [опис PR із «Відомими проблемами»] … якщо це треба змінювати, бо ми проблеми пофіксили, то зміни
```

**Результат:**

- `defense.md`: що реалізовано, топ-3 виправлень проти spec, ключове рішення (ADR 0001), результати `make smoke` / `make check` / `make ac-check`, посилання на PR #1.
- spec §6: колонка «Завдання» в таблиці AC (AC-1…AC-14 → 2, AC-15 → 1).
- `Makefile`: `TASK ?= 1`; `ac-check` (C5) бере з spec лише AC завдань ≤ `TASK`. Оновлено checklist (C5) і DoD (D3).
- Відхилено: заглушки `test.todo` (формально зелено, по суті обхід C5) і вимкнення C5.
- `GET /version` → `{ "version": "<sha>" }`: `server/routes/version.js` отримує sha від `main.js` (`GIT_SHA` або `git rev-parse --short HEAD`, інакше `unknown`). spec §3 і AC-16 (завдання 1), README, `tests/version.test.js`. `gitSha()` експортовано й покрито unit-тестом, бо поріг покриття Bun діє для кожного файлу окремо.
- Опис PR #1 оновлено: «Відомі проблеми» про хуки й незафіксовані інструменти прибрано, бо їх виправлено в сесіях 6–7.

# Сесія 8 — spec для завдання 2

## 2026-11-20 — доповнення spec.md вимогами лаби 2

**Мета:** внести у `standards/spec.md` вимоги лаби 2 (прототип, інтеграція БД, межі шарів, контекст і логер із business-process ID, глобальний обробник помилок, ідемпотентність, збої джерела, N+1). Формулювання взято з відповідей користувача на уточнювальні питання.

**Промпт (дослівно):**

```text
Доповни spec.md за вимогами лаби
• spec.md: сценарії та очікувана поведінка; схема БД, запити, сценарії помилок.
• Прототип на статичних даних (без БД): основні сценарії через зовнішній інтерфейс — HTTP API (або UI-виклики). API покриває ВСІ основні сценарії, а не один GET; схема БД без API прототипом не вважається.
• Інтеграція БД: замінити статику реальною БД; транзакції, валідація, обробка збоїв джерела, ідемпотентність/ретраї.
• Рівні декомпозиції: роути знають про HTTP; сервіси — про бізнес-операції й доступи; SQL і транзакції — лише в репозиторіях/DAO. SQL чи транзакції в роутах — порушення меж.
• Керування залежностями: без протягування 10–15 параметрів. Щонайменше: ініціалізовані ресурси (БД), користувач-ініціатор, business-process ID. Варіанти: DI, context-реєстр, AsyncLocalStorage / contextvars, Effect тощо — вибір в ADR.
• Логер, прив'язаний до business-process ID (обов'язково): кожен рядок логу з будь-якого рівня, включно з операціями з БД та їхнім результатом, містить ID … Робота без цього не приймається.
• Обробка помилок: один глобальний обробник, а не try/catch на все тіло кожної функції.
• Аудит: топ-3 зрізані кути / крайові випадки; N+1 (де виникла і як виправлено); поведінка на збоях.
• DEFENSE.md (окремий для цього завдання й легко знаходимий) + adr/ на вибір БД/ORM і керування залежностями.
```

**Уточнювальні питання AI → відповіді користувача:**

| Питання                                     | Відповідь                                                |
| ------------------------------------------- | -------------------------------------------------------- |
| Як передавати БД, ініціатора й ID запиту?   | AsyncLocalStorage                                        |
| Звідки ініціатор (користувачі поза межами)? | Заголовок `X-User-Id`, без нього — `anonymous`           |
| Що ідемпотентне?                            | `Idempotency-Key` на `POST /tasks`                       |
| Поведінка на збоях БД?                      | Без ретраїв, одразу `503`                                |
| Де N+1?                                     | Назва курсу в списку задач (`courseName`), фікс — `JOIN` |
| Як оформити прототип?                       | In-memory репозиторії з тими самими портами              |
| spec уже >1 стор. — куди писати?            | Стисло в `spec.md`                                       |

**Результат:**

- spec §1: ініціатор через `X-User-Id`; серверні ретраї поза межами.
- spec §2: `server/context.js` (ALS), `repositories/memory/`, «Залежності, контекст і логування», без `try/catch` у роутах, посилання на ADR 0010 (ще не написаний).
- spec §3: `courseName`, заголовки, коди `409`/`503`/`500`, `requestId` у тілі помилки.
- spec §4: `task_history.changed_by`, таблиця `idempotency_keys`, таблиця SQL-запитів за портами.
- spec §5: ідемпотентність у S1, N+1 у S3, таблиця сценаріїв помилок, етапи «прототип → БД».
- spec §6: AC-17…AC-23 (завдання 2).

## 2026-11-20 — ADR 0010 і виправлення spec

**Промпти (дослівно):**

```text
Гілку я вже створив, закоміть
```

```text
Напиши ADR 10 і виправ spec
```

**Відповідь користувача на питання AI:** pre-commit падав через незакомічений DoD → «Додати в .prettierignore».

**Результат:**

- `standards/adr/0010-dependency-context-choice.md`: AsyncLocalStorage для контексту й логера, ресурси через конструктор. Варіанти — ті три, що пропонувалися користувачу (ALS, явний `ctx`, `awilix`), з плюсами й мінусами. У Decision Drivers прямо записано, що варіант запропонував AI, а обрав користувач.
- spec виправлено (AI знайшов розбіжності):
  - логер: замість pino `mixin` в ALS кладеться `request.log.child({ userId })`, бо `services` не можуть імпортувати `fastify`;
  - помилки драйвера в `repositories` мапляться на `SourceUnavailableError`;
  - невалідний запит не займає `Idempotency-Key` (AC-18);
  - `IdempotencyRepository` додано в порти, `context` — у залежності `services` і `repositories`;
  - AC-23: заборону SQL у роутах перевіряє C3 (імпорти), а не ESLint.
- spec стиснуто з 204 до 138 рядків: ER-діаграма лише зі зв'язками + таблиця колонок, деталі контексту винесено в ADR 0010, запити — списком.

## 2026-11-20 — схема, правила перевірок і прототип на in-memory репозиторіях

**Промпт (дослівно):**

```text
Роби
```

(відповідь на пропозицію AI: «оновити `schema.sql` … і правила в `.dependency-cruiser.cjs` та `eslint.config.js`. Після цього можна братися за прототип на in-memory репозиторіях».)

**Результат:**

- `schema.sql`: `task_history.changed_by`, таблиця `idempotency_keys`; `openDb` вмикає `journal_mode = WAL`.
- C3: правила `context-isolated` і `repositories-no-upper-layers`. C2: `no-restricted-syntax` забороняє `try/catch` у `server/routes` (AC-23).
- Прототип (spec §5, «Етапи», крок 1): `domain` (Task, State, схеми, помилки), `services` (TaskService, команди, стратегії, EventBus, HistoryRecorder), `context.js` (ALS), `repositories/memory`, `routes/tasks.js`, `main.js` (хук `onRequest`, `setErrorHandler`, `setNotFoundHandler`).
- Тести на прототипі: AC-1…AC-14, AC-17…AC-20. AC-21 і AC-22 — на етапі БД. `TASK` у `Makefile` лишається `1`, доки їх немає.
- Знахідки AI під час перевірки:
  - Bun без явного `functions` у `coverageThreshold` перевіряє і покриття функцій, а неявний конструктор класу рахує непокритою функцією. Стани переписано на об'єкти, `EventBus` отримав явний конструктор; поріг не послаблювали.
  - `requestIdLogLabel` у Fastify 5 застарів, замінено на `LogController`.

## 2026-11-20 — інтеграція БД (етап 2)

**Промпт (дослівно):**

```text
Зроби
 інтеграція БД:
- SQLite-репозиторії з тими самими портами;
- перетворення помилок драйвера на 503;
- тести AC-21 і AC-22;
- після цього — TASK = 2 у Makefile.
```

**Питання AI → відповідь користувача:**

| Питання                                                                                                                                       | Відповідь               |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Гонка за `Idempotency-Key` між `find` і `insert` (лише з кількома процесами на одній БД): лишити `409` і змінити spec чи робити як у spec S1? | «Реалізувати як у spec» |

**Результат:**

- `server/repositories/sqlite`: порти на `bun:sqlite`; `TaskRepository.list` — один `SELECT … LEFT JOIN courses` (без N+1); кожен SQL-виклик логується (`op`, `rows`, `ms` або код помилки); `transaction` логує commit/rollback.
- `isSourceFailure`: `SQLITE_BUSY|LOCKED|IOERR|CANTOPEN|FULL|READONLY` і закрите підключення → `SourceUnavailableError` (`503`), без ретраїв; інші помилки драйвера → `500`.
- Гонка ключа: дубль PK → внутрішня `IdempotencyRaceError` → `TaskService` один раз перезапускає команду → replay (`201` з тією самою задачею або `409`).
- `main.js`: з `db` — SQLite-репозиторії, без `db` — in-memory.
- Тести: API-набір (AC-1…AC-20) проходить на обох сховищах; `tests/db.test.js` — AC-21 (закрите підключення, `SQLITE_BUSY` через друге підключення з `BEGIN IMMEDIATE`, `DROP TABLE` → `500`), AC-22 (один SQL-запит на 5 задач), гонка ключа.
- `TASK ?= 2` у `Makefile`; `make ci` зелений (84 тести).
- Під час перевірки виявлено: форму помилок `bun:sqlite` (`SQLiteError.code`, `RangeError` для закритої БД) з'ясовано пробним скриптом перед реалізацією.

# Сесія 9 — завдання 3: тестування

## 2026-11-25 — рівні тестів, E2E, мутаційне тестування за spec

**Промпт (дослівно):**

```text
Зроби за spec.md весь diff який там є, не забудь логувати в промптс лог
```

(diff spec — вимоги, написані користувачем: Docker поза межами, `tests/{unit,integration,e2e}`, AC-24…AC-29, §7 «Тестування».)

**Результат:**

- `e1ede30` — spec користувача закомічено як є; Prettier лише вирівняв таблиці (C1).
- `23d1d9a` — базовий коміт:
  - тести рознесено на `tests/unit` (domain, services на `memory/`, AC-24 — повна матриця `stateOf × canTransitionTo`), `tests/integration` (`buildApp` + файлова SQLite у тимчасовому каталозі, видаляється в `onClose`) і `tests/e2e` (AC-25: `bun server/main.js` окремим процесом, вільний порт, тимчасова `DB_PATH`, після тесту процес зупинено, каталог видалено);
  - `make mutation`: StrykerJS (`stryker.config.json`), `mutate` — `server/domain` + `server/services`, `break` 80 %; `scripts/mutation-check.js` перевіряє 100 % для `domain/states.js`; звіт — `reports/mutation/` (у `.gitignore`, `.prettierignore`, ESLint і depcruise exclude);
  - `TASK = 3`, smoke перенесено в `tests/integration`.
- Підсилення тестів (AC-29, «до» — `23d1d9a`, мутант виживає; «після» — коміт, мутант убитий):
  - `be1249a` — межі `title` 3..120 і `overdue` при `dueAt = now` (`domain/task.js:24`, `:52`);
  - `92ea406` — сервер не повторює збій джерела, гонка ключа — рівно один повтор (`services/task-service.js:27`, `:29`); старий AC-21 був зеленим, бо повтор `SQLITE_BUSY` теж падав;
  - `c4c2823` — JSON Schema перевіряється до сервісу (`domain/schemas.js`): POST без `title` давав `500`, `dueAt` без часу приймався, `Idempotency-Key` на 65 символів приймався, у PATCH невідомий статус давав `INVALID_TRANSITION` замість `VALIDATION_ERROR` (AC-10 перевіряв лише `400`).
- Mutation score: 84.01 % (43 вижилих) → 90.71 % (25 вижилих). Класифікацію вижилих (AC-28) і `DEFENSE-task3.md` пише користувач; AI запропонував варіанти класифікації у відповіді.
- Знахідки AI:
  - пакета `@stryker-mutator/command-runner`, названого в spec §7, у npm немає (404): command runner вбудований у `@stryker-mutator/core` (`testRunner: "command"`). Використано його; формулювання spec має виправити користувач;
  - з 11 паралельними процесами (типова `concurrency`) 219 мутантів хибно отримали `Timeout` і score показував 97.77 %. Після `concurrency: 4`, `timeoutMS: 20000` — реальні 84.01 %. Таймаут Stryker зараховує як «виявлений», тому завищений score перевірки не провалював.

## 2026-12-06 — `make audit` (C9): уразливість `cross-spawn`

**Промпт (дослівно):**

```text
Продовжи, але не коміть
```

```text
закоміть запуш
```

**Результат:**

- `make ci` падав на C9: `cross-spawn >=7.0.0 <7.1.0` (1 critical, 2 high — ін'єкція команд/аргументів на Windows; advisory з'явились після завдання 2). Пакет приходить транзитивно через `eslint` і `@stryker-mutator/core › execa`, тобто не через зміни завдання 3.
- `package.json`: `overrides: { "cross-spawn": "7.1.2" }` (виправлена гілка 7.x, без мажорного 8.0.0); `bun.lock` оновлено.
- Перевірено: `make audit` і `make ci BASE=main` — код 0 (124 pass); Stryker з новим `cross-spawn` працює (`states.js` — 100 %).
- Коміт `chore(deps)` разом із правками користувача в `DEFENSE-task3.md` і `ai/prompts-log.md`; гілку `task3` запушено.

# Сесія 10 — завдання 4: CI/CD

## 2026-12-09 — CI C1–C14, CD у GHCR, міграції, blue-green staging за spec

**Промпт (дослівно):**

```text
Зроби завдання по spec.md, подивись що треба робити через diff
```

(diff spec — вимоги, написані користувачем: §8 «CI/CD», AC-30…AC-38, міграції `schema/data/indexes`, seed лише `make seed`, ADR 0011–0014.)

**Питання AI → відповідь користувача:**

| Питання                                                                                                                                           | Відповідь            |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `bun:sqlite` синхронний: index-міграція «у фоні після listen» у головному потоці блокує event loop на час побудови індексу. Як виконувати фонові? | «Worker»             |
| Default-гілка `main` і ruleset (AC-31) — зміни налаштувань публічного репозиторію. Хто застосовує?                                                | «Застосуй через gh»  |
| Staging-VM створити AI не може. Що підготувати в `deploy/`?                                                                                       | «Файли + інструкція» |
| `data/` та `indexes/` порожні — додати реальну index-міграцію, щоб механізм було видно на staging?                                                | «Так, 0001-indexes»  |

**Результат:**

- Міграції (`server/db/migrations.js`, ADR 0013): `schema.sql` → `schema/0001-init.sql`; `migrateSchema` — одна транзакція `BEGIN IMMEDIATE` до `listen`; `data/` (один DML-оператор, повтор батчами до 0 змін) та `indexes/` — у Worker (`migration-worker.js`) з власним підключенням і `busy_timeout`; облік — `schema_migrations (id, kind, applied_at)`. `indexes/0001-task-history-task.sql` — під запит історії.
- `server/main.js`: `start()` — schema → `listen` → фонові міграції; seed не виконується. `make seed` (`scripts/seed.js`); E2E і інтеграційні тести застосовують міграції + seed тим самим runner-ом. Тести AC-34…AC-36 (`tests/integration/migrations.test.js`).
- `Makefile`: `TASK = 4`; C8 — усі міграції на порожній БД; C10 — `server/db/migrations/`; C12 `make commit-check` (commitlint, `config-conventional`); C13 `make image` (`Dockerfile`, `GIT_SHA` — build-arg і label `org.opencontainers.image.revision`); C14 `make workflow-check`.
- `.github/workflows/cd.yml`: `:<sha>` і `:staging` у GHCR лише з `GITHUB_TOKEN`.
- `deploy/`: `compose.yml` (Caddy + `blue`/`green` на томі SQLite), `bluegreen.sh` (кроки 1–4 spec §8), systemd-таймер, `probe.sh`, `README.md` з установкою на VM.
- ADR 0011–0014.
- Перевірено локально: образ стартує, `/version` = build-arg; симуляція blue-green з локальним registry — перший деплой, повторний запуск (digest не змінився → вихід), оновлення під `probe.sh` (160 × `2xx`, 0 не-2xx), зламаний образ (exit 1) → «ВІДМОВА», трафік на старому слоті.
- Знахідки AI:
  - `RepoDigests[0]` образу може належати іншому репозиторію (локальний тег) — digest береться фільтром за репозиторієм `IMAGE`;
  - Bun без явного `functions` у `coverageThreshold` перевіряє функції з порогом ~0.9 по файлу: непокритий `worker.onerror` валив C6 при 131 зеленому тесті. Поріг не змінювали — обробку помилок воркера зведено в одну функцію;
  - на Windows видалення тимчасової БД одразу після `terminate()` воркера давало `EBUSY`: воркер тепер закриває підключення до повідомлення `done`.
  - C12 спрацював на коміті самого AI: `ci: C1–C14 — …` — `subject-case` вважає заголовок, що починається з великої літери, sentence-case. Повідомлення виправлено до push (`ci: перевірки C1–C14 — …`; наступна спроба впала на `header-max-length` 101 > 100 — скорочено); правило `config-conventional` не змінювали.

## 2026-12-09 — ruleset, зламані PR, мердж

**Промпт (дослівно):**

```text
респект мені репозиторій віддав, пробуй робити перше, А також зроби сам все інше
```

**Результат:**

- Репозиторій тепер `inesssik/deadlinemanager`: remote і посилання (образ `ghcr.io/inesssik/deadlinemanager`) оновлено.
- Default-гілка — `main`; ruleset `main` створено з `.github/rulesets/main.json`. Перевірка AC-31: прямий push у `main` → `push declined due to repository rule violations` («Required status check "ci" is expected»).
- ADR 0011: прибрано варіант «Docker Hub» — його додав AI, у spec він не розглядався (DoD: лише справді розглянуті варіанти).
- PR #4 змерджено (`c42ff4b`); CD [48280757837](https://github.com/inesssik/deadlinemanager/actions/runs/48280757837) — успішно; `ghcr.io/inesssik/deadlinemanager:staging` тягнеться без логіну, `GET /version` контейнера → `c42ff4bef294cae0e5d0903d9e3b28d6d597f1d5`.
- Навмисно зламані PR (AC-30), у кожному падає саме своя перевірка, merge — `BLOCKED` (AC-31); у кожен доданий рядок журналу, щоб раніше не впала C11:

  | PR  | Що зламано                     | Впала              | Прогін                                                                              |
  | --- | ------------------------------ | ------------------ | ----------------------------------------------------------------------------------- |
  | #5  | зайві пробіли в `health.js`    | C1 `fmt-check`     | [48280916444](https://github.com/inesssik/deadlinemanager/actions/runs/48280916444) |
  | #6  | невикористана змінна           | C2 `lint`          | [48280951058](https://github.com/inesssik/deadlinemanager/actions/runs/48280951058) |
  | #7  | `/health` → `status: 'down'`   | C4 `test` (smoke)  | [48280984377](https://github.com/inesssik/deadlinemanager/actions/runs/48280984377) |
  | #8  | `COPY server-missing` у образі | C13 `image`        | [48281021781](https://github.com/inesssik/deadlinemanager/actions/runs/48281021781) |
  | #9  | коміт `Оновив журнал промптів` | C12 `commit-check` | [48281053968](https://github.com/inesssik/deadlinemanager/actions/runs/48281053968) |

- Staging-VM AI створити не може (немає доступу до хмари) — AC-33 (`/version` з інтернету) і AC-37 лишаються за студентом (`deploy/README.md`).

## 2026-12-09 — staging на VM

**Промпт (дослівно):**

```text
у мене є докер з убунту, ssh root@<адреса>, ось так підключатись, ssh ключ вже є
```

**Результат:**

- Встановлено за `deploy/README.md` у `/opt/deadlinehub` (`SITE_ADDRESS=:80`, systemd-таймер); сервер спільний з іншими контейнерами — зайнято лише 80/443 і `127.0.0.1:3001/3002`.
- Перший деплой агентом: `blue → green` за ~11 с; `make seed` — `docker compose exec green bun scripts/seed.js`.

## 2026-12-09 — гонка: фонова index-міграція → `503` на запис (AC-39)

**Промпт (дослівно):**

```text
запуш закоміть
```

(CI PR з DEFENSE упав на AC-25: `PATCH` → `503`.)

**Питання AI → відповідь користувача:**

| Питання                                                                                                                                            | Відповідь              |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Поки Worker будує індекс (§8), запис з HTTP отримує `SQLITE_BUSY` → `503` (§5: без ретраїв); AC-25 у CI падає періодично. Як виправити через spec? | «busy_timeout на HTTP» |

**Результат:**

- Spec §5: `SQLITE_BUSY` → `503` лише після очікування блокування `busy_timeout` 2 с (очікування в SQLite, не повтор запиту); новий AC-39.
- `openDb`: `PRAGMA busy_timeout = 2000` (воркер — 5000).
- Знахідка AI: самого `busy_timeout` замало — новий тест AC-39 (блокування тримає окремий процес 500 мс) усе одно давав `503` одразу. `db.transaction(fn)` у Bun — `BEGIN DEFERRED`: транзакція «читання → запис» після чужого коміту отримує `SQLITE_BUSY` без виклику busy handler (застарілий знімок WAL). Транзакції запису тепер `.immediate()`.
- AC-21 (`SQLITE_BUSY` довше 2 с → `503`) лишився зеленим, тест чекає 2 с.

## 2026-12-09 — DEFENSE-task4

**Промпт (дослівно):**

```text
Зроби defense за мене але, не коміть
```

```text
запуш закоміть
```

**Результат:**

- Перший прогін CI цього PR упав на C12 (`docs: DEFENSE-task4 …` — sentence-case), другий — на AC-25 (гонка, див. запис про AC-39 вище); гілку перебудовано від `main` після виправлення.
- `DEFENSE-task4.md` — чернетку за шаблоном §4 написав AI на прохання користувача (DoD §4 вимагає писати DEFENSE власноруч — AI про це попередив). Цифри й посилання — з прогонів цієї сесії: AC-33 — новий `/version` на staging через 52 с після мерджу PR #11; AC-37 — `probe.sh` 297 × `2xx`, 0 не-2xx під час `green → blue`.

## 2026-12-09 — журнал у `task4`

**Промпт (дослівно):**

```text
Запуш закоміть нговий prompts log в таск4 і змержи
```

**Результат:**

- `task4` підтягнуто до `main` (fast-forward після PR #12, #13); журнал доповнено цим записом і змерджено через PR (прямий push у `main` заборонено ruleset-ом, AC-31).
- Підсумок завдання 4 у `main`: PR #4 (реалізація), #10–#11 (слід CD і staging), #13 (AC-39), #12 (DEFENSE); зламані PR #5–#9 відкриті для рев'ю AC-30/AC-31. Staging: `http://148.222.185.154/version`.

# Сесія 11 — виправлення завдання 4 за відгуком

## 2026-12-14 — розбір відгуку, повернення видалених записів

**Промпти (дослівно):**

```text
[вставлено текст відгуку до завдання 4: «не пройдено»]
поясни шо не так
```

```text
Треба нову гілку?
```

```text
роби
```

**Результат:**

- AI звірив відгук із репозиторієм: `DEFENSE-task4.md` (`26c0278`) написав AI; запис про це видалено з журналу в `eb4e9b1`.
- Гілка `task4-fixes` від `main`; видалені в `eb4e9b1` записи («DEFENSE-task4» і «журнал у `task4`») повернуто дослівно окремим комітом.
- Уточнення до топ-3 у тій версії DEFENSE: усі три розбіжності знайшов AI. Рішення в пунктах 1 («Worker») і 3 («busy_timeout на HTTP») — відповіді користувача на питання AI. У пункті 2 («Docker Hub») варіант додав і прибрав сам AI; цитати «прибери», на яку посилається DEFENSE, у журналі немає.
- Лишається за користувачем: новий `DEFENSE-task4.md` власноруч і формулювання про Worker для spec §8.

# Сесія 12 — завдання 5: продуктивність і бібліотека з DI

## 2026-12-14 — навантаження, профіль, винесення `server/repositories` за spec §9

**Промпт (дослівно):**

```text
Подивись diff спеки, зроби завдання за спекою, це все в нову гілку task5
```

(diff spec — вимоги §9 «Продуктивність і бібліотека», AC-40…AC-51, ADR 0015–0017; закомічено окремо, `65c03c8`. Уточнювальних питань AI не ставив; місця, де spec довелося тлумачити, — нижче.)

**Результат:**

- `perf/`: `make load` (k6 у Docker, 5 повторів, CPU і RAM із Docker API), `make profile` (`bun --cpu-prof`, частки за модулями), `make db-analyze` (плани, рядки, час). Сценарій — `perf/scenario.js`, тести розрахунків — `tests/unit/perf.test.js`.
- Базова лінія (`8f07cce`, коміт `a46aa4f` — до винесення): p95 `GET /tasks` 0.99 мс, `PATCH` 3.93 мс; `server/repositories` — 49.2 % семплів, `server/domain` — 7.6 %.
- Винесення (`67b27a9`): `packages/task-store`, TypeScript, БД / логер / годинник / помилки — через фабрику; C15 `make typecheck`. ADR 0015–0017.
- Після винесення (`5184ea5`): AC-51 виконано для всіх п'яти типів; найменший запас — історія (0.580 проти 0.584 мс).
- Мутації: `domain` + `services` — 90.71 % (як до винесення), `packages/task-store` — 92.38 %; після прогону додано тест на три прогалини в `memory.ts`.

**Знахідки AI:**

- Перший `make load` після винесення **не пройшов**: повтор 4 — `dropped_iterations: 53`, прогін зупинено, нічого не збережено. Щоб відрізнити машину від коду, одразу після повторного прогону виміряно код базової лінії `8f07cce` (`perf/results/control.load.*`): цифри збіглися з новими в межах розкиду. Профіль `after-extraction` знято в той самий неспокійний період, тому його розкид більший (6.9 проти 2.1 п. п.).
- `bun --cpu-prof` рахує й час очікування `fsync` у `COMMIT`: 28.4 % із 49.2 % — це `transaction`. Без нього `repositories` (≈ 20.8 %) усе одно перші.
- Stryker підставляє `node_modules` символічним посиланням, і тести імпортували б немутовану бібліотеку; тому `symlinkNodeModules: false` + `bun install` у копії.
- C6 впала на `perf/stats.js` (42 % рядків): додано тест, поріг не змінювали.

**Де spec довелося тлумачити (рішення за користувачем):**

- §9 «по 3 записи історії на задачу»: для `in_progress` це неможливо — дозволені переходи ведуть туди лише за парну кількість записів. Узято 2 і 4 по черзі: середнє 3, разом 600.
- §9 «`bun:sqlite` синхронний, тому обчислення в SQL — це CPU, а не очікування»: правильно для запитів, але не для `COMMIT`, який чекає диск (2.43 мс на транзакцію).
- §9 «найбільша частка CPU» — фактично частка зайнятого часу потоку (див. `fsync` вище).
- §2, §4, §5, AC-23: після винесення назву `server/repositories` замінено на `packages/task-store` окремим комітом (`b05c907`); вимоги не змінено.

**Лишається за користувачем:** `DEFENSE-task5.md` власноруч; рішення за пунктами вище.

## 2026-12-14 — PR і злиття `task4-fixes`

**Промпт (дослівно):**

```text
зроби pr і змержи task4-fixed
```

**Результат:**

- PR #15 (`task4-fixes` → `main`) змерджено після зеленого `ci`; `main` підтягнуто в `task5` merge-комітом, бо на SHA вимірів посилаються результати й ADR. Конфлікт був лише в цьому журналі: збережено обидві сесії, 11 і 12.
- PR для `task5` відкрито, не змерджено.

## 2026-12-14 — уточнення spec §9

**Промпти (дослівно):**

```text
які питання?
```

```text
так
```

**Питання AI → відповідь користувача:**

| Питання                                                                                                                                      | Відповідь |
| -------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| §9 «по 3 записи історії на задачу» неможливо для `in_progress` (парність переходів). Записати «у середньому 3, для `in_progress` — 2 або 4»? | «так»     |
| §9 «частка CPU» включає очікування `fsync` у `COMMIT`. Записати «частка зайнятого часу потоку» і виняток для `COMMIT`?                       | «так»     |

**Результат:**

- Обидві неточності знайшов і сформулював AI, користувач погодив. Змінено spec §9 і AC-43, узгоджено ADR 0016. Сценарій і виміри вже відповідали уточненому тексту, перемірювати не потрібно.

## 2026-12-14 — DEFENSE-task5 і злиття PR #16

**Промпт (дослівно):**

```text
Закоміть запуш, змержи pr
```

**Результат:**

- `DEFENSE-task5.md` закомічено без змін тексту; перед комітом AI звірив, що всі згадані в ньому SHA є в гілці.
- PR #16 (`task5` → `main`) зливається merge-комітом після зеленого `ci`, щоб SHA вимірів лишилися в історії.

# Сесія 13 — виправлення завдання 5 за відгуком

## 2026-12-15 — навантаження до насичення (AC-52), закриття зламаних PR

**Промпт (дослівно; вставлено текст відгуку):**

```text
Що потрібно виправити.
• Навантаження, яке справді навантажує. За 50 запитів/с сервіс зайнятий лише на 5,6 % CPU, а p95 — від 0,5 до 4 мс. Такий вимір показує поведінку сервісу в спокої, а не його вузьке місце. Для історії запас критерію мінімальний, тобто різниця лежить у межах шуму. Додайте сценарій, у якому темп або обсяг даних (зараз 200 задач) зростає, доки p95 не почне рости або не з'являться пропущені ітерації. Тоді буде видно, чи COMMIT з fsync справді вузьке місце.
• Власні знахідки в топ-3. Усі три розбіжності знайшов AI, а ваша участь — відповідь «так». Перевірте звіт агента самі й додайте хоча б одну розбіжність, яку знайшли ви.
• Здача і рев'ю. У Classroom немає посилання на репозиторій чи PR (DoD §8), є лише файл DEFENSE. PR #16 злито без рев'ю.
• Дрібне. Зламані PR #5–#9 із Завдання 4 досі відкриті, їх можна закрити.
```

**Результат:**

- `make ramp` (`perf/ramp.js`): темп 50 → 3200 запитів/с, 3 повтори на сходинку, БД на диску і контрольно на tmpfs. Зведення — `perf/results/after-extraction.ramp.*`, версія `05b7fe0` (прогін запущено з `NAME=ramp`, назву у файлах потім змінено, цифри — ні).
- Диск: 1000/с витримано, на 1200/с насичення (виконано 1062/с, пропущено 11.4 %) за CPU 40 %. tmpfs: насичення на 2800/с за CPU 98 %. Отже, на диску межу задає `COMMIT`, а не CPU. Доповнено ADR 0016.
- PR #5–#9 закрито без злиття; гілки `broken/*` лишено як доказ AC-30.

- сценарій у §9 і AC-52; пороги «p95 почав рости» (понад ×2 від першої сходинки) і «насичення» (понад 1 % пропущених ітерацій); контрольний прогін на tmpfs; зростає лише темп, обсяг лишається 200 задач (§1).

**Обмеження виміру:**

- На диску p95 усіх запитів за 50/с — 6.1 мс проти 3.4 мс у базовій лінії: того дня `COMMIT` був повільнішим. Тому поріг «×2» для диска завищений, і зростання p95 збіглося з насиченням. `GET /tasks` окремо росте раніше: 3.7 мс уже на 400/с.
- tmpfs прибирає весь запис на диск, не лише `fsync`. Окремо `fsync` (`synchronous = OFF`) не міряли: це потребує зміни сервера.

**Лишається за користувачем:** власна розбіжність у топ-3 і новий текст `DEFENSE-task5.md`; підтвердження порогів; рев'ю PR; посилання на PR у Classroom.

## 2026-12-15 — коміти і PR #17

**Промпт (дослівно):**

```text
Зроби новий pr, закоміть запуш
```

**Результат:**

- `make ci` зелений локально; гілку `task5-fixes` запушено, відкрито PR #17 у `main`.
- У `DEFENSE-task5.md` AI лише підставив SHA коміту зі spec (`f706c0a`) і посилання на PR замість заглушок та вирівняв таблицю через prettier; текст не змінено.

## 2026-12-18 — уточнення AC-52: p95 за `GET /tasks`

**Промпт (дослівно; AC-52 і пороги в §9 уже змінено у `spec.md`):**

```text
Сформулював AC-52, зроби
```

**Результат:**

- Розбіжність коду зі spec була одна: `findLimits` (`perf/stats.js`) шукав зростання за p95 усіх запитів, а AC-52 вимагає p95 `GET /tasks`. Виправлено разом із тестом AC-52. Поріг насичення і помилка без насичення вже відповідали spec.
- У звіті `make ramp` p95 `GET /tasks` тепер із min–max між повторами.
- `perf/results/after-extraction.ramp.*`: межі перераховано зі збережених сходинок, нового прогону не було; самі виміри ті самі (2026-12-15, `05b7fe0`). p95 почав рости: диск — 400/с (було 1200/с), tmpfs — 2400/с (без змін). Насичення не змінилося: 1200/с і 2800/с. Доповнено ADR 0016.

**Обмеження:** на диску за 400/с повтори розходяться: p95 `GET /tasks` 1.295–3.81 мс за порогу 2.07 мс, тобто принаймні один повтор нижчий за поріг. На 600/с усі три повтори вищі за поріг.
