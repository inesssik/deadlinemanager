# Єдина точка входу перевірок (ADR 0008). ID перевірок — standards/checklist.md.
SHELL := sh
BASE ?=
# Поточне завдання курсу: C5 вимагає тести лише для AC із колонкою «Завдання» ≤ TASK (spec §6).
TASK ?= 5
# C13: тег образу; CD передає GIT_SHA=${{ github.sha }} (spec §8).
GIT_SHA ?= $(shell git rev-parse HEAD 2>/dev/null || echo unknown)
IMAGE ?= deadlinehub
NAME ?=

.PHONY: run seed fmt fmt-check lint boundaries test ac ac-check coverage smoke mutation load ramp profile \
	db-analyze build audit spec-check log-check commit-check image workflow-check typecheck check prepush ci

run:
	bun server/main.js

seed: # AC-36: курси з seed.sql у БД з DB_PATH; старт сервера seed не виконує
	bun scripts/seed.js

fmt:
	bunx prettier --write .

fmt-check: # C1
	bunx prettier --check .

lint: # C2
	bunx eslint --max-warnings=0 .

boundaries: # C3, AC-15, AC-47
	bunx depcruise server tests perf packages --config .dependency-cruiser.cjs
	@if grep -rnE 'process\.env|Bun\.env|import\.meta\.env' packages/*/src; then \
	  echo "C3: бібліотека читає змінні середовища (AC-47)"; exit 1; fi

test: # C4, AC-26: unit + integration + e2e (spec §7)
	bun test

ac: # make ac ID=AC-N
	@test -n "$(ID)" || { echo "Використання: make ac ID=AC-N"; exit 1; }
	bun test -t "$(ID):"

ac-check: # C5
	@missing=0; \
	for id in $$(awk -F'|' -v t=$(TASK) '$$2 ~ /AC-[0-9]+/ && $$3+0 <= t && $$(NF-1) ~ /make ac ID=/ { gsub(/ /, "", $$2); print $$2 }' standards/spec.md); do \
	  grep -rqF "$$id:" tests || { echo "C5: немає тесту $$id:"; missing=1; }; \
	done; \
	exit $$missing

coverage: # C6, поріг у bunfig.toml
	bun test --coverage

smoke: # C7
	bun test tests/integration/smoke.test.js

mutation: # AC-27, spec §7; звіт — reports/mutation/
	bunx stryker run
	bun scripts/mutation-check.js

# Виміри (spec §9): потрібен Docker; NAME — ім'я файлів у perf/results/ (без нього — latest, у .gitignore).
load: # AC-40…AC-42, AC-45, AC-51
	bun perf/load.js $(NAME)

ramp: # AC-42, AC-52: темп до насичення, БД на диску проти tmpfs
	bun perf/ramp.js $(NAME)

profile: # AC-43
	bun perf/profile.js $(NAME)

db-analyze: # AC-44
	bun perf/db-analyze.js $(NAME)

build: # C8: залежності + усі міграції на порожній БД
	bun install --frozen-lockfile
	bun scripts/build-check.js

audit: # C9
	bun audit --audit-level=high

spec-check: # C10, лише в PR: make spec-check BASE=origin/main
	@if [ -z "$(BASE)" ]; then echo "C10: BASE не задано, пропуск"; exit 0; fi; \
	changed=$$(git diff --name-only $(BASE)...HEAD); \
	if echo "$$changed" | grep -qE '^server/routes/|^server/db/migrations/'; then \
	  echo "$$changed" | grep -qx 'standards/spec.md' || { echo "C10: змінено routes/migrations без standards/spec.md"; exit 1; }; \
	fi

log-check: # C11, лише в PR: make log-check BASE=origin/main
	@if [ -z "$(BASE)" ]; then echo "C11: BASE не задано, пропуск"; exit 0; fi; \
	git diff --name-only $(BASE)...HEAD | grep -qx 'ai/prompts-log.md' || { echo "C11: ai/prompts-log.md не оновлено"; exit 1; }

commit-check: # C12, AC-32, лише в PR: make commit-check BASE=origin/main
	@if [ -z "$(BASE)" ]; then echo "C12: BASE не задано, пропуск"; exit 0; fi; \
	bunx commitlint --from $(BASE) --to HEAD --verbose

image: # C13: make image [IMAGE=…] [GIT_SHA=…]
	docker build --build-arg GIT_SHA=$(GIT_SHA) -t $(IMAGE):$(GIT_SHA) .

workflow-check: # C14, AC-38: без ssh/scp і без секретів, крім GITHUB_TOKEN
	@bad=0; \
	if grep -nwE 'ssh|scp' .github/workflows/*.yml; then echo "C14: ssh/scp у workflow"; bad=1; fi; \
	if grep -noE 'secrets\.[A-Za-z0-9_]+' .github/workflows/*.yml | grep -v 'secrets\.GITHUB_TOKEN$$'; then \
	  echo "C14: секрет, крім GITHUB_TOKEN"; bad=1; fi; \
	exit $$bad

typecheck: # C15, AC-48: бібліотеки (без типів Bun і Node) і типові тести контракту
	for p in packages/*/; do bunx tsc -p $$p || exit 1; done
	bunx tsc -p .

check: fmt-check lint boundaries # pre-commit

prepush: test ac-check smoke # pre-push

ci: check typecheck prepush coverage build audit spec-check log-check commit-check image workflow-check # C1–C15
