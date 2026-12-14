// Розбір .cpuprofile (spec §9, «Профіль») — чисті функції (tests/unit/perf.test.js).
export const FRAMEWORK = 'фреймворк';

// file:///app/server/repositories/sqlite/index.js → server/repositories; server/main.js → server/main.js
const OWN = /\/app\/((?:server|packages)\/[^/]+)/;
export const moduleOf = (url) => OWN.exec(url)?.[1] ?? null;

// Семпл належить найближчому до вершини стека нашому кадру; без таких кадрів — «фреймворк».
// Рахуємо семпли, а не timeDeltas: між запитами Bun не семплує, і дельта містить простій.
export function attribute(profile, { fromMs = -Infinity, toMs = Infinity } = {}) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map(profile.nodes.flatMap((n) => (n.children ?? []).map((c) => [c, n.id])));
  const ownerCache = new Map();
  const ownerOf = (leaf) => {
    if (!ownerCache.has(leaf)) {
      let id = leaf;
      while (id !== undefined && !moduleOf(nodes.get(id).callFrame.url)) id = parent.get(id);
      const frame = nodes.get(id)?.callFrame;
      ownerCache.set(leaf, {
        module: frame ? moduleOf(frame.url) : FRAMEWORK,
        fn: frame ? `${frame.functionName || '(анонімна)'}:${frame.lineNumber + 1}` : null,
      });
    }
    return ownerCache.get(leaf);
  };
  const modules = {};
  const functions = {};
  let samples = 0;
  let at = profile.startTime / 1000;
  profile.samples.forEach((leaf, i) => {
    at += profile.timeDeltas[i] / 1000;
    if (at < fromMs || at > toMs) return;
    samples++;
    const { module, fn } = ownerOf(leaf);
    modules[module] = (modules[module] ?? 0) + 1;
    if (!fn) return;
    const key = `${module} › ${fn}`;
    functions[key] = (functions[key] ?? 0) + 1;
  });
  const shares = (counts) =>
    Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, (100 * n) / samples]));
  return { samples, modules: shares(modules), functions: shares(functions) };
}

// Правило §9: найбільша частка зайнятого часу потоку; якщо різниця двох перших менша за розкид — вирішують SQL-запити.
export function pickModule(modules) {
  const [first, second] = Object.entries(modules)
    .filter(([name]) => name !== FRAMEWORK)
    .sort(([, a], [, b]) => b.median - a.median);
  const gap = first[1].median - (second?.[1].median ?? 0);
  const spread = Math.max(...[first, second].filter(Boolean).map(([, s]) => s.max - s.min));
  return { module: first[0], runnerUp: second?.[0] ?? null, gap, spread, decisive: gap >= spread };
}
