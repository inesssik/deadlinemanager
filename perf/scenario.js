// Сценарій навантаження (spec §9): один студент, 5 курсів, 200 задач, 50 запитів/с.
// Чистий ES-модуль без залежностей: його імпортують і Bun (seed, звіти), і k6.
export const RATE = 50; // запитів/с
export const WARMUP_S = 10; // не враховується
export const MEASURE_S = 60;
export const REPEATS = 5;

// Зростання темпу (spec §9, AC-52): сходинки до насичення, кожна — на новій БД.
export const RAMP = {
  rates: [50, 200, 400, 600, 800, 1000, 1200, 1600, 2000, 2400, 2800, 3200],
  measureS: 20,
  repeats: 3,
  vus: 100, // стільки запитів у черзі терпимо; далі k6 рахує dropped_iterations
  growth: 2, // p95 GET /tasks «почав рости»: понад удвічі вищий, ніж на першій сходинці
  droppedPct: 1, // насичення: пропущено понад 1 % ітерацій; менше — короткі сплески
};

// AC-44: індекс потрібен, якщо економить понад стільки проти WHERE без нього (≈ 5 % p95 GET /tasks).
export const INDEX_GAIN_MS = 0.05;

export const COURSES = 5;
export const TASKS = 200;

// Типи запитів (§9) і їх частка, %.
export const TYPES = {
  list: { label: 'GET /tasks', share: 70 },
  get: { label: 'GET /tasks/:id', share: 10 },
  history: { label: 'GET /tasks/:id/history', share: 5 },
  patch: { label: 'PATCH /tasks/:id/status', share: 14 },
  create: { label: 'POST /tasks', share: 1 },
};

const range = (n) => Array.from({ length: n }, (_, i) => i);
const day = (from, i) => new Date(Date.parse(from) + i * 86_400_000).toISOString();

// Кожні 10 задач: 5 todo, 2 in_progress, 3 done; курс змінюється раз на 10 задач, тому
// розподіл статусів у кожному курсі однаковий.
const statusOf = (i) => (i % 10 < 5 ? 'todo' : i % 10 < 7 ? 'in_progress' : 'done');

// Дати фіксовані (2025 і 2090 роки): дані однакові в кожному повторі й у будь-який день запуску.
export function buildTasks() {
  let unfinished = 0;
  return range(TASKS).map((i) => {
    const status = statusOf(i);
    const overdue = status !== 'done' && unfinished++ % 4 === 0;
    const createdAt = day('2024-09-01T08:00:00.000Z', i);
    return {
      id: i + 1,
      title: `Лабораторна робота ${i + 1}`,
      courseId: (Math.floor(i / 10) % COURSES) + 1,
      status,
      dueAt: day(overdue ? '2025-01-01T21:00:00.000Z' : '2090-01-01T21:00:00.000Z', i),
      createdAt,
      updatedAt: createdAt,
    };
  });
}

// Історія лише з дозволених переходів (State, §2). Парність: у todo і done ведуть рівно 3 записи,
// в in_progress — лише парна кількість, тому там 2 і 4 по черзі. Середнє — 3 на задачу.
const PATHS = {
  todo: [['todo', 'in_progress', 'todo']],
  done: [['todo', 'in_progress', 'done']],
  in_progress: [
    ['todo', 'in_progress'],
    ['todo', 'in_progress', 'todo', 'in_progress'],
  ],
};

export function buildHistory(tasks) {
  const seen = {};
  return tasks.flatMap(({ id, status, createdAt }) => {
    const variants = PATHS[status];
    seen[status] = (seen[status] ?? -1) + 1;
    const path = variants[seen[status] % variants.length];
    return path.map((to, k) => ({
      taskId: id,
      from: k === 0 ? null : path[k - 1],
      to,
      changedAt: new Date(Date.parse(createdAt) + k * 3_600_000).toISOString(),
    }));
  });
}

// Мікс визначає номер ітерації, а не випадковість: n → перестановка 0..99 → тип.
const SLOT_STEP = 37; // взаємно просте зі 100: кожна сотня ітерацій має точний мікс
export function typeOf(n) {
  let slot = (n * SLOT_STEP) % 100;
  for (const [type, { share }] of Object.entries(TYPES)) {
    if (slot < share) return type;
    slot -= share;
  }
  throw new Error('сума часток має бути 100');
}

// Порядковий номер ітерації n серед запитів свого типу.
const BLOCK = range(100).map(typeOf);
const RANK = BLOCK.map((type, i) => BLOCK.slice(0, i).filter((t) => t === type).length);
export const rankOf = (n) => Math.floor(n / 100) * TYPES[typeOf(n)].share + RANK[n % 100];

export const LIST_QUERIES = [
  () => 'sort=dueAt',
  () => 'status=todo&sort=dueAt',
  (course) => `courseId=${course}&sort=dueAt`,
  () => 'overdue=true&sort=dueAt',
  () => 'status=in_progress&sort=dueAt',
  (course) => `status=todo&courseId=${course}&sort=dueAt`,
];

// PATCH: по черзі todo → in_progress і назад на 40 + 40 задачах. Та сама задача повторюється
// раз на 80 PATCH (≈ 11 с), тому паралельні запити не роблять перехід забороненим.
const TOGGLE = 40;
const IDS = buildTasks().reduce((acc, t) => {
  (acc[t.status] ??= []).push(t.id);
  return acc;
}, {});

const CREATED = (RATE * (WARMUP_S + MEASURE_S) * TYPES.create.share) / 100;

export function requestOf(n) {
  const type = typeOf(n);
  const k = rankOf(n);
  const id = ((k * 7) % TASKS) + 1;
  if (type === 'list') {
    const query = LIST_QUERIES[k % LIST_QUERIES.length];
    const course = (Math.floor(k / LIST_QUERIES.length) % COURSES) + 1;
    return { type, method: 'GET', path: `/tasks?${query(course)}` };
  }
  if (type === 'get') return { type, method: 'GET', path: `/tasks/${id}` };
  if (type === 'history') return { type, method: 'GET', path: `/tasks/${id}/history` };
  if (type === 'patch') {
    const [start, other] = k % 2 ? ['in_progress', 'todo'] : ['todo', 'in_progress'];
    const index = Math.floor(k / 2);
    const round = Math.floor(index / TOGGLE);
    return {
      type,
      method: 'PATCH',
      path: `/tasks/${IDS[start][index % TOGGLE]}/status`,
      body: { status: round % 2 ? start : other },
    };
  }
  // Нових задач не більше, ніж у make load (35): далі ключ повторюється і сервіс повертає ту саму
  // задачу (AC-17). Інакше за високого темпу список ріс би, і темп змішався б з обсягом даних.
  const created = k % CREATED;
  return {
    type,
    method: 'POST',
    path: '/tasks',
    body: {
      title: `Нова задача ${created}`,
      dueAt: '2090-12-01T21:00:00.000Z',
      courseId: (created % 5) + 1,
    },
    key: `perf-${created}`,
  };
}
