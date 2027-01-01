import { createDb } from '@tranche/db';
import { buildApp } from './app.ts';

const { db, pool } = createDb(process.env['DATABASE_URL'] ?? 'postgres://tranche:tranche@localhost:5433/tranche');
const app = buildApp({ db, now: () => new Date() }, { logger: true });
app.addHook('onClose', () => pool.end());
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close());

// Loopback only: there is no login yet.
await app.listen({ host: '127.0.0.1', port: Number(process.env['PORT'] ?? 3001) });
