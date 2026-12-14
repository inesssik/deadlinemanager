// make db-analyze [NAME=…] (spec §9, AC-44): плани й час SQL на даних сценарію в образі сервісу.
import { buildImage, environment, runJob, withStand } from './docker.js';
import { dbReport, writeResult } from './report.js';

const name = process.argv[2] || 'latest';
const { image } = buildImage();
const measured = JSON.parse(
  await withStand(image, async (stand) => runJob(stand, 'perf/db-queries.js')),
);
const result = {
  name,
  measuredAt: new Date().toISOString(),
  environment: environment(),
  ...measured,
};
await writeResult(`${name}.db.json`, JSON.stringify(result, null, 2));
await writeResult(`${name}.db.md`, dbReport(result));
