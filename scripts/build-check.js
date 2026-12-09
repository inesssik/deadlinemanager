// C8 (spec §8): усі міграції (schema, data, indexes) на порожній БД без seed.
import { migrateBackground, migrateSchema, openDb } from '../server/db/index.js';

const db = openDb(':memory:');
const schema = migrateSchema(db);
const background = await migrateBackground(db, { pauseMs: 0 });
db.close();
console.log(
  `C8: міграції застосовано — schema: ${schema.join(', ')}; фонові: ${background.join(', ') || '—'}`,
);
