// Зведення у perf/results/: JSON для порівняння, Markdown — для читання.
import { TYPES } from './scenario.js';
import { MIN_FOR_P95 } from './stats.js';

const RESULTS = new URL('./results/', import.meta.url);

export async function readResult(file) {
  const f = Bun.file(new URL(file, RESULTS));
  return (await f.exists()) ? f.json() : null;
}

export async function writeResult(file, text) {
  await Bun.write(new URL(file, RESULTS), text.trimEnd() + '\n');
  console.log(`→ perf/results/${file}`);
}

export const table = (head, rows) =>
  [head, head.map(() => '---'), ...rows].map((cells) => `| ${cells.join(' | ')} |`).join('\n');

const range = ({ median, min, max }) => `${median} (${min}–${max})`;

export const header = (
  title,
  { version, measuredAt, environment: e },
  source = '`GET /version` виміряного сервісу',
) => `# ${title}

- **Версія** (${source}): \`${version}\`
- **Коли:** ${measuredAt}
- **Де:** ${e.cpu}; Docker ${e.docker}; сервіс — ${e.limits.cpus} CPU, ${e.limits.memory}
`;

export function loadReport(result, compared) {
  const { summary: s, repeats, load } = result;
  const latencyRows = [
    ...Object.entries(TYPES).map(([t, { label, share }]) => [`\`${label}\``, share, s.types[t]]),
    ['**Усі**', 100, s.total],
  ].map(([label, share, q]) => [label, `${share} %`, range(q.p50), range(q.p95), range(q.p99)]);
  const repeatRows = repeats.flatMap((r, i) =>
    [...Object.keys(TYPES).map((t) => [TYPES[t].label, r.types[t]]), ['Усі', r.total]].map(
      ([label, q]) => [i + 1, label, q.count, q.p50, q.p95, q.p99],
    ),
  );
  const resourceRows = repeats.map((r, i) => [
    i + 1,
    ...[r.total.avg, r.cpu.perRequestMs, r.cpu.utilizationPct],
    ...[r.cpu.throttledMs, r.ramMb.start, r.ramMb.peak, r.ramMb.end],
  ]);
  const resourceMedian = [
    '**медіана**',
    ...[s.total.avg, s.cpu.perRequestMs, s.cpu.utilizationPct],
    ...[s.cpu.throttledMs, s.ramMb.start, s.ramMb.peak, s.ramMb.end],
  ].map((x) => x.median ?? x);
  const sections = [
    header(`Навантаження: ${result.name}`, result),
    `${load.rate} запитів/с, розігрів ${load.warmupS} с, вимір ${load.measureS} с, ${load.repeats} повторів; усі — \`2xx\`, \`dropped_iterations = 0\`.`,
    '## Латентність, мс — медіана (min–max) між повторами',
    table(['Запит', 'Частка', 'p50', 'p95', 'p99'], latencyRows),
    '## CPU контейнера, RAM',
    table(
      [
        ...['Повтор', 'Середня латентність, мс', 'CPU контейнера на запит, мс'],
        ...['Завантаження CPU, %', 'Тротлінг, мс', 'RAM старт, МБ', 'пік, МБ', 'кінець, МБ'],
      ],
      [...resourceRows, resourceMedian],
    ),
    'CPU на запит — увесь CPU-час контейнера (разом із GC, JIT, логом і фоном), поділений на кількість запитів; латентність вимірює k6. Тому різниця між ними — не очікування. Очікування диска вимірює `make ramp` (AC-42).',
  ];
  if (compared) {
    sections.push(
      `## Порівняння з базовою лінією (\`${compared.baseline.version}\`), AC-51`,
      table(
        [
          'Запит',
          'Метрика',
          'Базова: медіана',
          'Control: медіана',
          'Межа',
          'Зараз: медіана',
          'AC-51',
        ],
        compared.comparison.map((c) => [
          ...[`\`${TYPES[c.type].label}\``, c.metric, ...c.old, c.limit, c.value],
          c.ok ? 'так' : '**ні**',
        ]),
      ),
      `Межа — найгірший із повторів старої версії в обох її прогонах (базова лінія і \`control\`). p95 — лише для типів, де в кожному повторі не менше ${MIN_FOR_P95} запитів; для решти — p50. «Так» означає: погіршення, більшого за шум між прогонами, не видно.`,
    );
  }
  sections.push(
    '## Повтори, мс',
    table(['Повтор', 'Запит', 'Запитів', 'p50', 'p95', 'p99'], repeatRows),
  );
  return sections.join('\n\n');
}

export function profileReport(result) {
  const { modules, functions, pick, samples } = result;
  const pct = (s) => [s.median, s.min, s.max].map((x) => x.toFixed(1));
  const rows = (o) => Object.entries(o).map(([k, s]) => [`\`${k}\``, ...pct(s)]);
  const reason = pick.decisive
    ? `різниця з \`${pick.runnerUp}\` — ${pick.gap.toFixed(1)} п. п., більша за розкид між повторами (${pick.spread.toFixed(1)} п. п.).`
    : `різниця з \`${pick.runnerUp}\` — ${pick.gap.toFixed(1)} п. п., **менша** за розкид (${pick.spread.toFixed(1)} п. п.): вирішує сумарний час SQL (§9).`;
  return [
    header(`Профіль CPU: ${result.name}`, result),
    `\`bun --cpu-prof\` під навантаженням \`make load\`, ${samples.length} повторів; лише вікно виміру (без старту й розігріву). Семплів: ${samples.join(', ')}. Частки — % семплів.`,
    '## Модулі (§2)',
    table(['Модуль', 'Медіана, %', 'Мін.', 'Макс.'], rows(modules)),
    `**Найбільша частка серед модулів §2:** \`${pick.module}\`; ${reason}`,
    '## Функції (12 найбільших)',
    table(['Модуль › функція:рядок', 'Медіана, %', 'Мін.', 'Макс.'], rows(functions)),
    'Семплер Bun рахує час, коли потік зайнятий викликом, тому синхронний `fsync` у COMMIT (`transaction`) теж потрапляє в частку, хоча CPU не витрачає.',
  ].join('\n\n');
}

// Частка повернених рядків нічого не доводить, якщо в SQL немає WHERE (завжди 100 %). Тому для SCAN
// висновок — з таблиці фільтрів: скільки часу зекономив би індекс, якби фільтр був у SQL (AC-44).
const needsIndex = (f, gainMs) => f.whereMs - f.indexMs > gainMs;

function verdict({ scanned }, { filters, indexGainMs }) {
  if (!scanned) return '—';
  const needed = filters.filter((f) => needsIndex(f, indexGainMs)).length;
  return needed ? `**потрібен** для ${needed} фільтрів, див. нижче` : '**не потрібен**, див. нижче';
}

const filterRows = ({ filters, indexGainMs }) =>
  filters.map((f) => [
    `\`${f.query}\``,
    f.read,
    f.client,
    ...[f.allMs, f.whereMs, f.indexMs].map((ms) => ms?.toFixed(4) ?? '—'),
    !f.index
      ? 'фільтра немає'
      : f.indexUsed
        ? `\`${f.index}\``
        : `\`${f.index}\` — SQLite не вибрав`,
    needsIndex(f, indexGainMs) ? '**потрібен**' : 'не потрібен',
  ]);

export function dbReport(result) {
  const rows = result.queries.map((q) => [
    `\`${q.op}\``,
    q.plan.map((d) => `\`${d}\``).join('<br>') || 'немає (лише запис)',
    q.plan
      .flatMap((d) => /USING (?:COVERING )?(INDEX \S+|INTEGER PRIMARY KEY)/.exec(d)?.[1] ?? [])
      .join(', ') || '—',
    q.read,
    q.returned,
    q.medianMs.toFixed(4),
    verdict(q, result),
  ]);
  return [
    header(`SQL: ${result.name}`, result, '`GIT_SHA` образу'),
    `Дані сценарію §9 (200 задач, 600 записів історії). \`EXPLAIN QUERY PLAN\` + медіана ${result.runs} виконань разом із читанням рядків у JS; запити записано зі справжніх репозиторіїв. Прочитані рядки пораховано з плану: SQLite у Bun не віддає \`stmt_status\`.`,
    table(
      ['Запит', 'План', 'Індекс', 'Прочитано', 'Повернуто', 'Час, мс', 'SCAN → чи потрібен індекс'],
      rows,
    ),
    '## `GET /tasks`: скільки рядків отримує клієнт і що дав би індекс',
    table(
      [
        ...['Фільтр', 'Прочитано задач', 'Отримує клієнт', 'Зараз (без `WHERE`), мс'],
        ...['`WHERE` без індексу, мс', '`WHERE` з індексом, мс', 'Індекс', 'Висновок'],
      ],
      filterRows(result),
    ),
    `Зараз SQL читає всі задачі, а фільтрують стратегії в пам'яті (§4). Варіанти з \`WHERE\` у сервісі не використовуються: їх виміряно лише для висновку. Індекс потрібен, якщо економить понад ${result.indexGainMs} мс проти \`WHERE\` без нього.`,
    `**Транзакція** (\`BEGIN IMMEDIATE\` + один \`INSERT\` + \`COMMIT\`): ${result.transactionMs.toFixed(3)} мс — \`COMMIT\` чекає \`fsync\` WAL.`,
    '## SQL',
    result.queries.map((q) => `- \`${q.op}\`: \`${q.sql.replace(/\s+/g, ' ')}\``).join('\n'),
  ].join('\n\n');
}

const STORAGE = {
  disk: 'Диск (том Docker, як у `make load`)',
  tmpfs: 'tmpfs (RAM: `fsync` не чекає)',
};

// AC-52. Висновок формулює людина за цифрами; тут — лише виміряне.
export function rampReport(result) {
  const { load, limits, steps } = result;
  const last = (storage) => steps[storage].at(-1);
  const rate = (r) => (r ? `${r}/с` : 'не досягнуто');
  const summary = Object.entries(limits).map(([k, l]) => [
    ...[STORAGE[k], `${rate(l.growthRate)} (поріг ${l.threshold} мс)`, rate(l.saturationRate)],
    ...[`${l.peakRate}/с`, last(k).utilizationPct.median, last(k).throttledMs.median],
  ]);
  const sections = [
    header(`Зростання темпу: ${result.name}`, result),
    `Мікс і дані \`make load\` (200 задач), темп зростає сходинками; кожна — ${load.repeats} повтори на новій БД: розігрів ${load.warmupS} с, вимір ${load.measureS} с, до ${load.vus} одночасних запитів. Усі відповіді — \`2xx\`. p95 «почав рости» — медіана p95 \`GET /tasks\` понад ×${load.growth} від першої сходинки; насичення — пропущено понад ${load.droppedPct} % ітерацій (медіана, разом із розігрівом).`,
    '## Межі',
    table(
      [
        ...['БД', 'p95 `GET /tasks` почав рости', 'Насичення', 'Найвищий виконаний темп'],
        ...['CPU на останній сходинці, %', 'Тротлінг, мс'],
      ],
      summary,
    ),
  ];
  sections.push(
    '## Очікування диска (AC-42)',
    table(
      ['Темп, 1/с', 'p95 `PATCH`: диск, мс', 'p95 `PATCH`: tmpfs, мс', 'Різниця, мс'],
      result.diskWait.map((w) => [w.rate, w.disk, w.tmpfs, w.waitMs]),
    ),
    'Лише сходинки, які витримали обидва варіанти. Різниця містить увесь запис на диск (не тільки `fsync`) і чергу за ним.',
  );
  for (const [storage, list] of Object.entries(steps)) {
    sections.push(
      `## ${STORAGE[storage]} — медіана (min–max) між повторами`,
      table(
        [
          ...['Темп, 1/с', 'Виконано, 1/с', 'Пропущено, %', 'p50, мс', 'p95, мс', 'p99, мс'],
          ...['p95 `GET /tasks`, мс', 'p95 `PATCH`, мс', 'CPU, %', 'CPU на запит, мс'],
        ],
        list.map((s) => [
          ...[s.rate, s.achievedRate.median, range(s.droppedPct), s.p50.median, range(s.p95)],
          ...[s.p99.median, range(s.listP95), s.patchP95.median, s.utilizationPct.median],
          s.cpuPerRequestMs.median,
        ]),
      ),
    );
  }
  return sections.join('\n\n');
}
