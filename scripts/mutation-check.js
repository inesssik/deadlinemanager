// AC-27: окремий поріг 100 % для domain/states.js (загальний поріг 80 % — `break` у stryker.config.json).
const REQUIRED = { 'server/domain/states.js': 100 };
const DETECTED = new Set(['Killed', 'Timeout']);
const INVALID = new Set(['CompileError', 'RuntimeError', 'Ignored']);

const report = await Bun.file('reports/mutation/mutation.json').json();
let failed = false;
for (const [file, min] of Object.entries(REQUIRED)) {
  const mutants = (report.files[file]?.mutants ?? []).filter((m) => !INVALID.has(m.status));
  const score = mutants.length
    ? (100 * mutants.filter((m) => DETECTED.has(m.status)).length) / mutants.length
    : 0;
  const ok = score >= min;
  failed ||= !ok;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${file}: ${score.toFixed(2)} % (поріг ${min} %)`);
}
process.exit(failed ? 1 : 0);
