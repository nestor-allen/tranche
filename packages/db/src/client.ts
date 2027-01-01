import { type NodePgQueryResultHKT, drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import pg from 'pg';
import * as schema from './schema/index.ts';

export function createDb(connectionString: string, options: Pick<pg.PoolConfig, 'max' | 'idleTimeoutMillis'> = {}) {
  const pool = new pg.Pool({ connectionString, ...options });
  return { db: drizzle(pool, { schema }), pool };
}
export type Db = ReturnType<typeof createDb>['db'];
/** A connection or an open transaction; code written against this nests safely in either. */
export type Executor = PgDatabase<NodePgQueryResultHKT, typeof schema>;
