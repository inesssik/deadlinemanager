// Єдина публічна точка входу (spec §9): фабрики сховища й типи контракту.
export { createMemoryStore } from './memory.ts';
export { createSqliteStore } from './sqlite.ts';
export type {
  Clock,
  Course,
  CourseRepository,
  HistoryEntry,
  HistoryRecord,
  HistoryRepository,
  IdempotencyEntry,
  IdempotencyRecord,
  IdempotencyRepository,
  Logger,
  MemoryStoreOptions,
  SqlDatabase,
  SqliteStoreOptions,
  SqlStatement,
  SqlValue,
  StoredTask,
  StoreErrors,
  TaskRecord,
  TaskRepository,
  TaskStatus,
  TaskStore,
} from './contract.ts';
