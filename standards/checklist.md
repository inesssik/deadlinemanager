# Чекліст перевірок

Кожна перевірка — ціль `Makefile`. Хуки вмикаються автоматично на `bun install` через скрипт `prepare` у `package.json`: `git config core.hooksPath .githooks || true` (`|| true` — щоб встановлення не падало поза git-репозиторієм). CI запускає `make ci`. Prettier, ESLint і dependency-cruiser зафіксовано в `devDependencies` (версії в `bun.lock`); `bunx` запускає локально встановлену версію, тож вони покриті C8 і C9.

| ID  | Перевірка                                                                                      | Команда               | pre-commit | pre-push |   CI   |
| --- | ---------------------------------------------------------------------------------------------- | --------------------- | :--------: | :------: | :----: |
| C1  | Формат (Prettier через `bunx`)                                                                 | `make fmt-check`      |     ✓      |          |   ✓    |
| C2  | Лінт (ESLint через `bunx`)                                                                     | `make lint`           |     ✓      |          |   ✓    |
| C3  | Аудит меж модулів (dependency-cruiser через `bunx`, правила з spec §2)                         | `make boundaries`     |     ✓      |          |   ✓    |
| C4  | Unit- і API-тести                                                                              | `make test`           |            |    ✓     |   ✓    |
| C5  | Кожен AC зі spec із завдання ≤ `TASK` (`Makefile`) має тест `AC-N:`                            | `make ac-check`       |            |    ✓     |   ✓    |
| C6  | Покриття рядків ≥ 80 % (`bun test --coverage`, поріг у `bunfig.toml`)                          | `make coverage`       |            |          |   ✓    |
| C7  | Smoke: сервер стартує на порожній БД, `GET /health` → 200                                      | `make smoke`          |            |    ✓     |   ✓    |
| C8  | Збірка: `bun install --frozen-lockfile` + усі міграції (`server/db/migrations`) на порожній БД | `make build`          |            |          |   ✓    |
| C9  | Аудит залежностей (`bun audit`, high і вище)                                                   | `make audit`          |            |          |   ✓    |
| C10 | Зміни в `server/routes` або `server/db/migrations` супроводжуються зміною `standards/spec.md`  | `make spec-check`     |            |          | ✓ (PR) |
| C11 | `ai/prompts-log.md` оновлено в PR                                                              | `make log-check`      |            |          | ✓ (PR) |
| C12 | Коміти PR — conventional commits (commitlint, `config-conventional`; AC-32)                    | `make commit-check`   |            |          | ✓ (PR) |
| C13 | Образ збирається (`docker build`, `GIT_SHA` — build-arg)                                       | `make image`          |            |          |   ✓    |
| C14 | Workflow-и без `ssh`/`scp` і без секретів, крім `GITHUB_TOKEN` (AC-38)                         | `make workflow-check` |            |          |   ✓    |

Групи: `make check` = C1–C3 (pre-commit), `make prepush` = C4, C5, C7 (pre-push), `make ci` = C1–C14 (job `ci` у `.github/workflows/ci.yml` — обов'язковий статус ruleset-у `main`, spec §8).

Ruleset `main` (AC-31) зберігається як код — `.github/rulesets/main.json`: зміни лише через PR, обов'язковий `ci` зі strict (гілка актуальна з `main`), без bypass, заборона force-push і видалення. Застосовує власник репозиторію (потрібен admin):

```sh
gh repo edit respekttt/deadlinemanager --default-branch main
gh api -X POST repos/respekttt/deadlinemanager/rulesets --input .github/rulesets/main.json
```
