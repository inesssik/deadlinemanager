import { expect, test } from 'bun:test';
import { buildApp } from '../../server/main.js';
import { setup } from '../helpers.js';

test('непідтримуваний Content-Type → 415 через глобальний обробник', async () => {
  const { app } = setup();
  const res = await app.inject({
    method: 'POST',
    url: '/tasks',
    payload: 'x',
    headers: { 'content-type': 'application/xml' },
  });
  expect(res.statusCode).toBe(415);
  expect(res.json().error.requestId).toBe(res.headers['x-request-id']);
  await app.close();
});

test('buildApp за замовчуванням: in-memory репозиторії й системний годинник', async () => {
  const app = buildApp({ logger: false });
  const res = await app.inject({
    method: 'POST',
    url: '/tasks',
    payload: { title: 'Диплом', dueAt: '2099-01-01T00:00:00.000Z' },
  });
  expect(res.statusCode).toBe(201);
  expect(Date.parse(res.json().createdAt)).toBeLessThanOrEqual(Date.now());
  await app.close();
});
