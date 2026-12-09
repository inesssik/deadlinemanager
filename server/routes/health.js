export default async function healthRoutes(app) {
  const unused = 1;
  app.get('/health', async () => ({ status: 'ok' }));
}
