# commitlint для conventional commits

- **Date:** 2026-12-09
- **Status:** accepted

## Context and Problem Statement

Курсовий DoD рекомендує conventional commits; spec §8 робить це перевіркою CI (C12, AC-32): коміт PR з невідповідним повідомленням має зробити `ci` червоним. Чим перевіряти повідомлення комітів `BASE..HEAD`?

## Decision Drivers

- Перевірка в `make ci` (ADR 0008), локально і в CI однаково.
- Повідомлення українською: правила мають стосуватися типу, області й заголовка, а не мови.
- Мінімум власного коду.

## Considered Options

- `@commitlint/cli` + `@commitlint/config-conventional`
- Власний regex у `Makefile`

### commitlint

- Добре, бо стандартні правила `config-conventional` (тип зі списку, непорожній subject, довжина заголовка ≤ 100) і зрозумілі повідомлення про помилку.
- Добре, бо `--from/--to` перевіряє діапазон комітів PR, а merge-коміти ігноруються за замовчуванням.
- Погано, бо дві dev-залежності (~60 пакетів) — більше поверхні для C9.

### Власний regex

- Добре, бо без залежностей: один `grep -E '^(feat|fix|…)(\(.+\))?!?: .+'`.
- Погано, бо regex перевіряє лише заголовок; довжина рядків, порожній рядок перед тілом, footer-и — окремий код.
- Погано, бо merge-коміти, `fixup!`, `Revert` треба обробляти вручну.

## Decision Outcome

Обраний варіант: «commitlint», бо повні правила conventional commits без власного коду; `commitlint.config.js` лише розширює `config-conventional`. `make commit-check BASE=…` (C12) запускається в PR.

### Consequences

- Добре, бо зламаний коміт у PR блокує merge через обов'язковий `ci` (AC-31, AC-32).
- Погано, бо перевіряються лише коміти PR: історію `main` до завдання 4 не перевіряємо (не переписуємо історію — DoD).
- Погано, бо локально помилку видно лише в CI або після `make commit-check BASE=origin/main`; git-хука `commit-msg` не додано.
