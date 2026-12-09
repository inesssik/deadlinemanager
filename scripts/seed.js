// make seed (spec §8, AC-36): schema-міграції (ідемпотентно) + seed.sql у БД з DB_PATH.
import { migrateSchema, openDb, seed } from '../server/db/index.js';

const path = process.env.DB_PATH ?? './data/deadlinehub.db';
const db = openDb(path);
migrateSchema(db);
seed(db);
const { n } = db.query('SELECT COUNT(*) AS n FROM courses').get();
db.close();
console.log(`seed: ${path}, courses = ${n}`);
