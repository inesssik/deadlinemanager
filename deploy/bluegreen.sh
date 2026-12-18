#!/bin/sh
# Pull-агент staging (spec §8, AC-37): systemd-таймер запускає щохвилини на VM.
#   1. digest :staging не змінився → вихід;
#   2. неактивний слот піднімається з новим образом (schema-міграції — на його старті);
#   3. чекаємо /health = 200 і /version = SHA образу (≤ TIMEOUT с, запит ≤ REQUEST_TIMEOUT с), інакше слот зупиняємо;
#   4. перемикаємо upstream Caddy (reload без розриву з'єднань) і зупиняємо старий слот.
set -eu
cd "$(dirname "$0")"

IMAGE=${IMAGE:-ghcr.io/inesssik/deadlinemanager:staging}
TIMEOUT=${TIMEOUT:-120}
REQUEST_TIMEOUT=${REQUEST_TIMEOUT:-5} # без нього завислий запит обходить TIMEOUT
DRAIN=${DRAIN:-5}

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) bluegreen: $*"; }
compose() { docker compose "$@"; }
set_env() { # set_env KEY VALUE у .env (його читає compose.yml)
  grep -v "^$1=" .env > .env.tmp || true
  echo "$1=$2" >> .env.tmp
  mv .env.tmp .env
}

mkdir -p state
[ -f .env ] || : > .env
[ -f caddy/upstream.caddy ] || echo 'reverse_proxy blue:3000' > caddy/upstream.caddy

docker pull -q "$IMAGE" > /dev/null
# Digest саме з репозиторію IMAGE (в образу може бути кілька RepoDigests).
digest=$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$IMAGE" |
  grep -m1 "^${IMAGE%:*}@")
[ "$digest" = "$(cat state/deployed 2>/dev/null || true)" ] && exit 0
[ "$digest" = "$(cat state/failed 2>/dev/null || true)" ] && exit 0

sha=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$IMAGE")
if grep -q 'green:3000' caddy/upstream.caddy; then
  old=green new=blue port=3001
else
  old=blue new=green port=3002
fi
log "новий образ $digest (sha $sha): $old → $new"

compose up -d caddy
set_env "$(echo "$new" | tr a-z A-Z)_IMAGE" "$digest"
compose up -d --no-deps --force-recreate "$new"

deadline=$(($(date +%s) + TIMEOUT))
until curl -fsS --max-time "$REQUEST_TIMEOUT" "http://127.0.0.1:$port/health" > /dev/null 2>&1 &&
  curl -fsS --max-time "$REQUEST_TIMEOUT" "http://127.0.0.1:$port/version" 2> /dev/null | grep -q "\"$sha\""; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    log "ВІДМОВА: $new не відповів /health=200 і /version=$sha за ${TIMEOUT} с; трафік лишається на $old"
    compose logs --tail 50 "$new" || true
    compose stop "$new"
    echo "$digest" > state/failed
    exit 1
  fi
  sleep 2
done

echo "reverse_proxy $new:3000" > caddy/upstream.caddy
if ! compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile; then
  # Файл визначає активний слот: без повернення наступний запуск перестворив би слот із трафіком.
  echo "reverse_proxy $old:3000" > caddy/upstream.caddy
  log "ВІДМОВА: caddy reload не вдався; трафік лишається на $old, повтор — на наступному запуску"
  exit 1
fi
log "трафік переключено на $new"
sleep "$DRAIN" # дати завершитися запитам, що ще йдуть на старий слот
compose stop "$old"
echo "$digest" > state/deployed
rm -f state/failed
log "готово: $new ($sha), $old зупинено"
