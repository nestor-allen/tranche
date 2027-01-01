import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { type Db, createDb } from './client.ts';

export const runMigrations = (db: Db): Promise<void> =>
  migrate(db, { migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)) });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env['DATABASE_URL'] ?? 'postgres://tranche:tranche@localhost:5433/tranche';
  const { db, pool } = createDb(url);
  try {
    await runMigrations(db);
    console.log('Migrations applied');
  } finally {
    await pool.end();
  }
}
