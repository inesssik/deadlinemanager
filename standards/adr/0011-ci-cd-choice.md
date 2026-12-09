# CI/CD на GitHub Actions, образи в GHCR

- **Date:** 2026-12-09
- **Status:** accepted

## Context and Problem Statement

Завдання 4 (spec §8): кожен PR перевіряється C1–C14, у `main` потрапляє лише зелений код (AC-30, AC-31), а після мерджу образ з `GIT_SHA` має опинитися в реєстрі, звідки його забере staging (AC-33). Раннер не повинен мати доступу до staging/prod і секретів, крім `GITHUB_TOKEN` (AC-38). Де запускати CI/CD і де зберігати образи?

## Decision Drivers

- Репозиторій і PR уже на GitHub, `ci.yml` з `make ci` існує із завдання 1 (ADR 0008).
- AC-38: жодних секретів, крім `GITHUB_TOKEN`.
- Ruleset `main` має посилатися на обов'язковий статус (AC-31) — його дає job того самого провайдера.
- Обрано без порівняння з іншими CI: знайомий інструмент, безкоштовний для публічного репозиторію. Рішення підлягає перегляду.

## Considered Options

- GitHub Actions + GitHub Container Registry (GHCR)
- GitHub Actions + Docker Hub

### GitHub Actions + GHCR

- Добре, бо `GITHUB_TOKEN` з `permissions: packages: write` пушить образ без жодного додаткового секрету (AC-38).
- Добре, бо образ прив'язано до репозиторію (`org.opencontainers.image.source`), видно поруч із кодом.
- Погано, бо пакет після першого push приватний: видимість треба змінити вручну один раз (або логін на VM).

### GitHub Actions + Docker Hub

- Добре, бо найпоширеніший публічний реєстр, pull без авторизації.
- Погано, бо push потребує токена Docker Hub у секретах репозиторію — порушує AC-38.
- Погано, бо ліміти анонімного pull для VM.

## Decision Outcome

Обраний варіант: «GitHub Actions + GHCR», бо лише він виконує AC-38 без додаткових секретів.

- `.github/workflows/ci.yml` — job `ci`: `make ci` (C1–C14) на PR і push у `main`; у PR `BASE=origin/<base>` для C10–C12.
- `.github/workflows/cd.yml` — на push у `main`: `make image GIT_SHA=${{ github.sha }}`, push `:<sha>` і `:staging`. Далі раннер нічого не робить.

### Consequences

- Добре, бо локально і в CI — та сама команда `make ci` (ADR 0008), а образ збирає та сама `make image` (C13).
- Добре, бо раннер не знає адреси staging: компрометація workflow не дає доступу до серверів чи БД.
- Погано, бо CI і CD запускаються паралельно на push у `main`; CD не чекає CI. Прийнятно, бо в `main` потрапляє лише код із зеленим `ci` на актуальній гілці (ruleset strict, AC-31).
- Погано, бо прив'язка до GitHub: перенесення на інший хостинг потребує переписати workflow-и й ruleset.
