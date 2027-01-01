import { createDb } from '@tranche/db';
import { buildApp } from './app.ts';

const { db, pool } = createDb(process.env['DATABASE_URL'] ?? 'postgres://tranche:tranche@localhost:5433/tranche');
const demoMode = process.env['DEMO_MODE'] === 'true';
const app = buildApp({ db, now: () => new Date() }, { logger: true, demoMode, secureCookies: process.env['NODE_ENV'] === 'production' });
if (demoMode) app.log.warn('Demo mode is on: anyone can sign in as the demo administrator');
app.addHook('onClose', () => pool.end());
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close());

// Loopback only: put a reverse proxy with HTTPS in front to host it.
await app.listen({ host: '127.0.0.1', port: Number(process.env['PORT'] ?? 3001) });
