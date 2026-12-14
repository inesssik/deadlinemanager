// AC-27, spec §9: пороги за групами. Загальний `break` у stryker.config.json не показав би, що
// високий score однієї групи перекриває провал іншої.
const REQUIRED = [
  { name: 'server/domain + server/services', files: /^server\/(domain|services)\//, min: 80 },
  { name: 'packages/*', files: /^packages\//, min: 80 },
  { name: 'server/domain/states.js', files: /^server\/domain\/states\.js$/, min: 100 },
];
const DETECTED = new Set(['Killed', 'Timeout']);
const INVALID = new Set(['CompileError', 'RuntimeError', 'Ignored']);

const report = await Bun.file('reports/mutation/mutation.json').json();
let failed = false;
for (const { name, files, min } of REQUIRED) {
  const mutants = Object.entries(report.files)
    .filter(([file]) => files.test(file.replaceAll('\\', '/')))
    .flatMap(([, { mutants }]) => mutants)
    .filter((m) => !INVALID.has(m.status));
  const score = mutants.length
    ? (100 * mutants.filter((m) => DETECTED.has(m.status)).length) / mutants.length
    : 0;
  const ok = score >= min;
  failed ||= !ok;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}: ${score.toFixed(2)} % (поріг ${min} %)`);
}
process.exit(failed ? 1 : 0);
