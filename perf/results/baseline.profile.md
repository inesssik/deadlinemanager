# Профіль CPU: baseline

- **Версія** (`GET /version` виміряного сервісу): `8f07cce2a438bf07072bc0b150c881b14725aa34`
- **Коли:** 2026-12-14T14:01:52.592Z
- **Де:** AMD Ryzen 7 7800X3D 8-Core Processor; Docker 29.1.3, Docker Desktop, 16 CPU; сервіс — 1 CPU, 512m


`bun --cpu-prof` під навантаженням `make load`, 5 повторів; лише вікно виміру (без старту й розігріву). Семплів: 1738, 1653, 1680, 1696, 1659. Частки — % семплів.

## Модулі (§2)

| Модуль | Медіана, % | Мін. | Макс. |
| --- | --- | --- | --- |
| `server/repositories` | 49.2 | 47.5 | 49.6 |
| `фреймворк` | 38.4 | 36.8 | 39.4 |
| `server/domain` | 7.6 | 7.3 | 8.0 |
| `server/services` | 2.4 | 2.3 | 2.8 |
| `server/main.js` | 2.2 | 1.6 | 2.8 |
| `server/context.js` | 0.3 | 0.2 | 0.4 |
| `server/routes` | 0.2 | 0.1 | 0.6 |

**Найбільша частка серед модулів §2:** `server/repositories`; різниця з `server/domain` — 41.6 п. п., більша за розкид між повторами (2.1 п. п.).

## Функції (12 найбільших)

| Модуль › функція:рядок | Медіана, % | Мін. | Макс. |
| --- | --- | --- | --- |
| `server/repositories › transaction:139` | 28.4 | 27.3 | 28.6 |
| `server/repositories › (анонімна):84` | 18.6 | 17.4 | 18.9 |
| `server/domain › isOverdue:51` | 3.3 | 2.7 | 3.4 |
| `server/domain › Task:8` | 3.2 | 2.3 | 3.5 |
| `server/main.js › (анонімна):64` | 2.0 | 1.4 | 2.7 |
| `server/domain › toView:55` | 1.3 | 1.0 | 1.8 |
| `server/services › list:37` | 1.1 | 0.8 | 1.4 |
| `server/repositories › sql:39` | 0.9 | 0.7 | 1.0 |
| `server/repositories › (анонімна):82` | 0.8 | 0.5 | 1.0 |
| `server/services › (анонімна):16` | 0.5 | 0.4 | 0.7 |
| `server/repositories › ms:41` | 0.4 | 0.2 | 0.5 |
| `server/services › (анонімна):4` | 0.2 | 0.2 | 0.4 |

Семплер Bun рахує час, коли потік зайнятий викликом, тому синхронний `fsync` у COMMIT (`transaction`) теж потрапляє в частку, хоча CPU не витрачає.
