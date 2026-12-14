# Профіль CPU: after-extraction

- **Версія** (`GET /version` виміряного сервісу): `5184ea5aa161b083a1eb69d337605c8b09b6fec5`
- **Коли:** 2026-12-14T14:37:05.792Z
- **Де:** AMD Ryzen 7 7800X3D 8-Core Processor; Docker 29.1.3, Docker Desktop, 16 CPU; сервіс — 1 CPU, 512m


`bun --cpu-prof` під навантаженням `make load`, 5 повторів; лише вікно виміру (без старту й розігріву). Семплів: 1943, 1841, 1758, 1717, 1691. Частки — % семплів.

## Модулі (§2)

| Модуль | Медіана, % | Мін. | Макс. |
| --- | --- | --- | --- |
| `packages/task-store` | 50.9 | 49.0 | 55.8 |
| `фреймворк` | 35.4 | 32.0 | 39.7 |
| `server/domain` | 7.9 | 6.2 | 8.1 |
| `server/services` | 2.4 | 2.1 | 3.3 |
| `server/main.js` | 1.8 | 1.6 | 2.0 |
| `server/context.js` | 0.2 | 0.1 | 0.3 |
| `server/routes` | 0.2 | 0.2 | 0.4 |

**Найбільша частка серед модулів §2:** `packages/task-store`; різниця з `server/domain` — 43.0 п. п., більша за розкид між повторами (6.9 п. п.).

## Функції (12 найбільших)

| Модуль › функція:рядок | Медіана, % | Мін. | Макс. |
| --- | --- | --- | --- |
| `packages/task-store › transaction:206` | 32.1 | 27.3 | 35.8 |
| `packages/task-store › (анонімна):133` | 18.4 | 15.9 | 20.6 |
| `server/domain › isOverdue:51` | 3.1 | 2.4 | 3.8 |
| `server/domain › Task:8` | 3.0 | 2.3 | 3.3 |
| `server/main.js › (анонімна):84` | 1.6 | 1.5 | 1.8 |
| `server/domain › toView:55` | 1.3 | 1.2 | 1.5 |
| `server/services › list:37` | 1.2 | 0.7 | 1.4 |
| `packages/task-store › (анонімна):86` | 0.7 | 0.5 | 0.8 |
| `packages/task-store › (анонімна):5` | 0.5 | 0.2 | 0.8 |
| `server/services › (анонімна):16` | 0.5 | 0.2 | 1.0 |
| `packages/task-store › ms:7` | 0.3 | 0.1 | 0.3 |
| `server/context.js › debug:22` | 0.2 | 0.1 | 0.3 |

Семплер Bun рахує час, коли потік зайнятий викликом, тому синхронний `fsync` у COMMIT (`transaction`) теж потрапляє в частку, хоча CPU не витрачає.
