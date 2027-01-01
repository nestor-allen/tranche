import { fileURLToPath } from 'node:url';
import { buildDemoApp } from './demoApp.ts';
import { DemoDatabases } from './demoDatabases.ts';

/** Entry point of the public demo container. It creates and drops databases, so never aim it at a server with real data. */
const serverUrl = process.env['DEMO_SERVER_URL'];
if (!serverUrl) throw new Error('Set DEMO_SERVER_URL');

const now = () => new Date();
const databases = new DemoDatabases({ serverUrl, prefix: 'tranche_live_', maxVisitors: 20, idleMs: 30 * 60_000, now });
await databases.start();
const app = buildDemoApp(databases, now, {
  logger: true, secureCookies: true, webRoot: fileURLToPath(new URL('../../web/dist', import.meta.url)),
});

let sweeping = false;
setInterval(async () => {
  if (sweeping) return;
  sweeping = true;
  try {
    await databases.sweep();
  } catch (error) {
    // The host starts a fresh container, which is the whole recovery plan: nothing here is worth keeping.
    app.log.fatal(error, 'Demo databases are unavailable');
    process.exit(1);
  }
  sweeping = false;
}, 60_000).unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close().then(() => process.exit(0)));
await app.listen({ host: '0.0.0.0', port: Number(process.env['PORT'] ?? 10000) });
