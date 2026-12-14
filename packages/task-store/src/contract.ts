// Контракт бібліотеки: потрібні їй ресурси (їх підставляє споживач) і сховище, яке вона повертає.
// Усі часи в записах — ISO 8601 UTC.

// --- Ресурси ---

export type SqlValue = string | number | bigint | boolean | null;

export interface SqlStatement {
  all(...params: SqlValue[]): unknown[];
  get(...params: SqlValue[]): unknown;
  run(...params: SqlValue[]): { changes: number; lastInsertRowid: number | bigint };
}

/** Синхронне підключення SQLite. `query` кешує підготовлені запити за текстом. */
export interface SqlDatabase {
  query(sql: string): SqlStatement;
  /** `immediate()` виконує `fn` у BEGIN IMMEDIATE … COMMIT; виняток → ROLLBACK і повторний кидок. */
  transaction<T>(fn: () => T): { immediate(): T };
}

export interface Logger {
  debug(fields: Record<string, unknown>, message: string): void;
}

/** Монотонний час у мілісекундах — для тривалості операцій у лозі. */
export type Clock = () => number;

/** Помилки, які бачить споживач: бібліотека визначає, коли, а споживач — який клас. */
export interface StoreErrors {
  /** Збій джерела: блокування довше за busy_timeout, I/O, закрите підключення. */
  sourceUnavailable(cause: unknown): Error;
  /** Ключ ідемпотентності зайняв паралельний запит між find і save. */
  idempotencyRace(): Error;
}

export interface SqliteStoreOptions {
  db: SqlDatabase;
  logger: Logger;
  clock: Clock;
  errors: StoreErrors;
}

export interface MemoryStoreOptions {
  logger: Logger;
  clock: Clock;
  courses?: readonly Course[];
  tasks?: readonly StoredTask[];
}

// --- Записи ---

export type TaskStatus = 'todo' | 'in_progress' | 'done';

export interface StoredTask {
  id: number;
  title: string;
  courseId: number | null;
  status: TaskStatus;
  dueAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskRecord extends StoredTask {
  courseName: string | null;
}

export interface Course {
  id: number;
  name: string;
}

export interface HistoryEntry {
  taskId: number;
  fromStatus: TaskStatus | null;
  toStatus: TaskStatus;
  changedBy: string;
  changedAt: string;
}

export interface HistoryRecord extends HistoryEntry {
  id: number;
}

export interface IdempotencyRecord {
  key: string;
  requestHash: string;
  taskId: number;
}

export interface IdempotencyEntry extends IdempotencyRecord {
  createdAt: string;
}

// --- Сховище ---

export interface TaskRepository {
  /** Без `id` — INSERT, з `id` — UPDATE статусу й `updatedAt`. */
  save(task: Omit<StoredTask, 'id'> & { id?: number | null }): TaskRecord;
  findById(id: number): TaskRecord | null;
  /** Одним запитом разом із `courseName` (без N+1). */
  list(): TaskRecord[];
}

export interface CourseRepository {
  findById(id: number): Course | null;
}

export interface HistoryRepository {
  append(entry: HistoryEntry): void;
  /** За `changedAt`, потім `id`. */
  listByTaskId(taskId: number): HistoryRecord[];
}

export interface IdempotencyRepository {
  find(key: string): IdempotencyRecord | null;
  save(entry: IdempotencyEntry): void;
}

export interface TaskStore {
  tasks: TaskRepository;
  courses: CourseRepository;
  history: HistoryRepository;
  idempotency: IdempotencyRepository;
  /** Відкочує всі записи `fn` на виняток. */
  transaction<T>(fn: () => T): T;
}
