import js from '@eslint/js';

export default [
  { ignores: ['node_modules/', 'coverage/', 'data/', 'reports/', '.stryker-tmp/', 'perf/raw/'] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        Bun: 'readonly',
        process: 'readonly',
        console: 'readonly',
        URL: 'readonly',
        structuredClone: 'readonly',
        performance: 'readonly',
        fetch: 'readonly',
        Worker: 'readonly',
        Buffer: 'readonly',
        Response: 'readonly',
        TextDecoder: 'readonly',
      },
    },
  },
  {
    // AC-23: помилки ловить лише глобальний setErrorHandler (spec §5)
    files: ['server/routes/**/*.js'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'TryStatement',
          message: 'try/catch у routes заборонено: помилки обробляє setErrorHandler (AC-23).',
        },
      ],
    },
  },
  {
    // Воркер фонових міграцій (spec §8)
    files: ['server/db/migration-worker.js'],
    languageOptions: { globals: { self: 'readonly', postMessage: 'readonly' } },
  },
  {
    // Скрипт виконує k6, а не Bun (spec §9)
    files: ['perf/k6.js'],
    languageOptions: { globals: { __ENV: 'readonly' } },
  },
  {
    files: ['.dependency-cruiser.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { module: 'writable' } },
  },
];
