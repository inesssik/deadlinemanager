// C3: межі модулів — машинно перевірювана копія spec §2 (standards/spec.md)
const SQLITE = '^bun:sqlite$';
const FASTIFY = '^fastify$';
const PACKAGES = '^packages/';

module.exports = {
  forbidden: [
    {
      name: 'domain-isolated',
      comment: 'domain не залежить від server/, fastify, bun:sqlite',
      severity: 'error',
      from: { path: '^server/domain/' },
      to: { path: ['^server/(?!domain/)', PACKAGES, FASTIFY, SQLITE] },
    },
    {
      name: 'services-no-infra',
      comment: 'services не залежить від packages, db, routes, fastify, bun:sqlite',
      severity: 'error',
      from: { path: '^server/services/' },
      to: { path: ['^server/(db|routes)/', PACKAGES, FASTIFY, SQLITE] },
    },
    {
      name: 'routes-no-storage',
      comment: 'routes не залежить від packages і db',
      severity: 'error',
      from: { path: '^server/routes/' },
      to: { path: ['^server/db/', PACKAGES, SQLITE] },
    },
    {
      name: 'routes-domain-only-errors-schemas',
      comment: 'routes бере з domain лише errors.js і schemas.js',
      severity: 'error',
      from: { path: '^server/routes/' },
      to: { path: '^server/domain/', pathNot: '^server/domain/(errors|schemas)\\.js$' },
    },
    {
      name: 'context-isolated',
      comment: 'context.js не залежить від інших модулів server/, fastify, bun:sqlite (ADR 0010)',
      severity: 'error',
      from: { path: '^server/context\\.js$' },
      to: { path: ['^server/', PACKAGES, FASTIFY, SQLITE] },
    },
    {
      name: 'packages-isolated',
      comment: 'AC-47: бібліотека не знає про сервер, fastify і bun:sqlite — ресурси лише через DI',
      severity: 'error',
      from: { path: PACKAGES },
      to: { path: ['^(server|tests|perf|scripts)/', FASTIFY, SQLITE] },
    },
    {
      name: 'packages-public-entry',
      comment: 'AC-47: server, tests, perf імпортують бібліотеку лише через src/index.ts',
      severity: 'error',
      from: { pathNot: PACKAGES },
      to: { path: PACKAGES, pathNot: '^packages/[^/]+/src/index\\.ts$' },
    },
    {
      name: 'packages-only-from-main',
      comment: 'реалізації залежностей підставляє лише composition root (spec §9)',
      severity: 'error',
      from: { path: '^server/', pathNot: '^server/main\\.js$' },
      to: { path: PACKAGES },
    },
    {
      name: 'sqlite-only-in-db',
      comment: 'bun:sqlite імпортує лише server/db; бібліотека отримує підключення через DI',
      severity: 'error',
      from: { pathNot: '^server/db/' },
      to: { path: SQLITE },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    // Типові імпорти (import type) теж рахуються залежностями.
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'default'] },
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '^(node_modules|coverage|data|reports|\\.stryker-tmp)/' },
  },
};
