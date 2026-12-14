// Зведення у perf/results/: JSON для порівняння, Markdown — для читання.
import { TYPES } from './scenario.js';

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
    ...[r.total.avg, r.cpu.perRequestMs, r.cpu.waitPerRequestMs, r.cpu.utilizationPct],
    ...[r.cpu.throttledMs, r.ramMb.start, r.ramMb.peak, r.ramMb.end],
  ]);
  const resourceMedian = [
    '**медіана**',
    ...[s.total.avg, s.cpu.perRequestMs, s.cpu.waitPerRequestMs, s.cpu.utilizationPct],
    ...[s.cpu.throttledMs, s.ramMb.start, s.ramMb.peak, s.ramMb.end],
  ].map((x) => x.median ?? x);
  const sections = [
    header(`Навантаження: ${result.name}`, result),
    `${load.rate} запитів/с, розігрів ${load.warmupS} с, вимір ${load.measureS} с, ${load.repeats} повторів; усі — \`2xx\`, \`dropped_iterations = 0\`.`,
    '## Латентність, мс — медіана (min–max) між повторами',
    table(['Запит', 'Частка', 'p50', 'p95', 'p99'], latencyRows),
    '## CPU проти очікування, RAM',
    table(
      [
        ...['Повтор', 'Середня латентність, мс', 'CPU на запит, мс', 'Різниця (очікування), мс'],
        ...['Завантаження CPU, %', 'Тротлінг, мс', 'RAM старт, МБ', 'пік, МБ', 'кінець, МБ'],
      ],
      [...resourceRows, resourceMedian],
    ),
    'CPU на запит — увесь CPU-час контейнера (разом із GC, JIT і логом), поділений на кількість запитів; латентність вимірює k6. Від’ємна різниця означає, що частина цього CPU-часу витрачена поза обробкою запитів.',
  ];
  if (compared) {
    sections.push(
      `## Порівняння з базовою лінією (\`${compared.baseline.version}\`), AC-51`,
      table(
        ['Запит', 'p95 базова: медіана', 'p95 базова: максимум', 'p95 зараз: медіана', 'AC-51'],
        compared.comparison.map((c) => [
          ...[`\`${TYPES[c.type].label}\``, c.baseline, c.limit, c.value],
          c.ok ? 'так' : '**ні**',
        ]),
      ),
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

// SCAN: індекс допоміг би лише тоді, коли запит відкидає частину прочитаних рядків.
function verdict({ returned, read, scanned, medianMs }) {
  if (!scanned) return '—';
  const ms = `${medianMs.toFixed(3)} мс`;
  return returned === scanned
    ? `**не потрібен**: повертає ${returned} з ${scanned} рядків (100 %), пропускати нічого; ${ms}`
    : `**потрібен**: читає ${read}, повертає ${returned}; ${ms}`;
}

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
    verdict(q),
  ]);
  return [
    header(`SQL: ${result.name}`, result, '`GIT_SHA` образу'),
    `Дані сценарію §9 (200 задач, 600 записів історії). \`EXPLAIN QUERY PLAN\` + медіана ${result.runs} виконань разом із читанням рядків у JS; запити записано зі справжніх репозиторіїв. Прочитані рядки пораховано з плану: SQLite у Bun не віддає \`stmt_status\`.`,
    table(
      ['Запит', 'План', 'Індекс', 'Прочитано', 'Повернуто', 'Час, мс', 'SCAN → чи потрібен індекс'],
      rows,
    ),
    `**Транзакція** (\`BEGIN IMMEDIATE\` + один \`INSERT\` + \`COMMIT\`): ${result.transactionMs.toFixed(3)} мс — \`COMMIT\` чекає \`fsync\` WAL.`,
    '## SQL',
    result.queries.map((q) => `- \`${q.op}\`: \`${q.sql.replace(/\s+/g, ' ')}\``).join('\n'),
  ].join('\n\n');
}
