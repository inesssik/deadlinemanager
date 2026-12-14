// Сервіс під `--cpu-prof`: Bun пише профіль лише на звичайному виході, а server/main.js
// SIGTERM не обробляє. Код сервісу той самий — змінюється тільки завершення процесу.
import { start } from '../server/main.js';

process.on('SIGTERM', () => process.exit(0));
await start();
