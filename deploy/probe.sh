#!/bin/sh
# AC-37: безперервний /health під час деплою; друкує кожну не-2xx відповідь і підсумок (Ctrl+C).
# Використання: deploy/probe.sh https://<staging>
url="${1:?URL staging}/health"
ok=0 bad=0
trap 'echo "probe: 2xx=$ok, не-2xx=$bad"; exit 0' INT TERM
while :; do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$url")
  case "$code" in
    2??) ok=$((ok + 1)) ;;
    *) bad=$((bad + 1)); echo "$(date -u +%H:%M:%S) $code" ;;
  esac
  sleep 0.2
done
