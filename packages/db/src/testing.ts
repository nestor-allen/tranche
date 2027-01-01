import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { type Db, createDb } from './client.ts';
import { runMigrations } from './migrate.ts';

/** Creates a migrated throwaway database. Append-only tables cannot be cleaned between runs. */
export async function createTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  const baseUrl = process.env['DATABASE_URL'] ?? 'postgres://tranche:tranche@localhost:5433/tranche';
  const name = `tranche_test_${randomUUID().replaceAll('-', '')}`;
  const admin = createDb(baseUrl);
  await admin.db.execute(sql.raw(`CREATE DATABASE ${name}`));
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  const test = createDb(url.href);
  const close = async () => {
    await test.pool.end();
    await admin.db.execute(sql.raw(`DROP DATABASE ${name}`));
    await admin.pool.end();
  };
  try {
    await runMigrations(test.db);
  } catch (error) {
    await close();
    throw error;
  }
  return { db: test.db, close };
}
