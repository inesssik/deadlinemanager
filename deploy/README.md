# Staging: VM + pull-агент + blue-green (spec §8, ADR 0012)

Раннер GitHub лише пушить образ `ghcr.io/respekttt/deadlinemanager:<sha>` і `:staging` (`.github/workflows/cd.yml`). Усе інше робить VM сама: systemd-таймер щохвилини запускає `bluegreen.sh`.

| Файл                          | Що робить                                                                   |
| ----------------------------- | --------------------------------------------------------------------------- |
| `compose.yml`                 | Caddy (`:80`/`:443`) + слоти `blue` (`127.0.0.1:3001`) і `green` (`:3002`)  |
| `caddy/Caddyfile`             | вхід; активний слот — у `caddy/upstream.caddy` (створює й перемикає агент)  |
| `bluegreen.sh`                | кроки 1–4 зі spec §8; лог — `journalctl -u deadlinehub-bluegreen` (AC-37)   |
| `probe.sh`                    | безперервний `GET /health` під час деплою, підсумок 2xx / не-2xx (AC-37)    |
| `systemd/deadlinehub-*.timer` | запуск агента щохвилини (`Type=oneshot`: два деплої одночасно не стартують) |

## Встановлення (Ubuntu 24.04, Docker Engine + compose plugin, публічна IP)

```sh
sudo git clone https://github.com/respekttt/deadlinemanager /opt/deadlinehub
cd /opt/deadlinehub/deploy
echo 'SITE_ADDRESS=:80' | sudo tee .env   # або домен, напр. staging.example.com — тоді HTTPS від Caddy
sudo cp systemd/deadlinehub-bluegreen.* /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now deadlinehub-bluegreen.timer
```

- Пакет GHCR після першого CD приватний: _Package settings → Change visibility → Public_ (або `docker login ghcr.io` на VM токеном `read:packages` — він лишається на VM, не в GitHub).
- Курси після першого деплою (AC-36): `docker compose exec <активний слот> bun scripts/seed.js`.
- Брандмауер: відкриті лише 22 (адміністрування), 80, 443; порти слотів слухають лише `127.0.0.1`.

## Перевірка

```sh
curl http://<staging>/version                       # AC-33: SHA останнього коміту main
deploy/probe.sh http://<staging>                    # AC-37: під час деплою, Ctrl+C → «не-2xx=0»
journalctl -u deadlinehub-bluegreen --since today   # AC-37: «трафік переключено» або «ВІДМОВА …»
```

Відмова нового слота записує його digest у `state/failed`: агент не повторює той самий образ щохвилини, наступний push у `main` дає новий digest.
