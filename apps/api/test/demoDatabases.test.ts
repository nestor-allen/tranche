import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb } from '@tranche/db';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VISITOR_COOKIE, buildDemoApp } from '../src/demoApp.ts';
import { DemoDatabases } from '../src/demoDatabases.ts';

const serverUrl = process.env['DATABASE_URL'] ?? 'postgres://tranche:tranche@localhost:5433/tranche';
const prefix = `tranche_demotest_${randomBytes(4).toString('hex')}_`;
const server = createDb(serverUrl);
const names = async () => (await server.db.execute<{ datname: string }>(sql`select datname from pg_database where starts_with(datname, ${prefix})`)).rows.map((r) => r.datname);

let clock = new Date('2026-06-15T16:00:00Z').getTime();
const minutes = (n: number) => { clock += n * 60_000; };
const now = () => new Date(clock);
let databases: DemoDatabases;
let app: FastifyInstance;
let webRoot: string;

beforeAll(async () => {
  webRoot = await mkdtemp(join(tmpdir(), 'tranche-web-'));
  await writeFile(join(webRoot, 'index.html'), '<title>Tranche</title>');
  await server.db.execute(sql.raw(`CREATE DATABASE ${prefix}leftover`));
  databases = new DemoDatabases({ serverUrl, prefix, maxVisitors: 2, idleMs: 30 * 60_000, now });
  await databases.start();
  app = buildDemoApp(databases, now, { webRoot });
}, 60_000);
afterAll(async () => {
  await app.close();
  await databases.close();
  expect(await names()).toEqual([]);
  await server.pool.end();
  await rm(webRoot, { recursive: true });
}, 30_000);

type Cookies = Record<string, string>;
const get = (path: string, cookies: Cookies = {}) => app.inject({ url: `/trpc/${path}`, cookies });
const post = (path: string, input: unknown, cookies: Cookies = {}) => app.inject({ method: 'POST', url: `/trpc/${path}`, payload: input as object, cookies });
const enter = async () => {
  const res = await post('auth.demoSignIn', { investorId: null });
  return { status: res.statusCode, body: res.body, cookies: Object.fromEntries(res.cookies.map((c) => [c.name, c.value])) as Cookies };
};
const dealNames = async (cookies: Cookies) => ((await get('deals.list', cookies)).json().result.data as { name: string }[]).map((d) => d.name);

describe('the public demo', () => {
  it('drops leftovers, and gives no database to people who only look', async () => {
    const before = await names();
    expect(before).toHaveLength(2); // template and lobby
    expect((await get('auth.demoInvestors')).json().result.data.length).toBeGreaterThan(5);
    expect((await get('deals.list')).statusCode).toBe(401);
    expect((await get('auth.session', { [VISITOR_COOKIE]: 'made-up' })).json().result.data.user).toBeNull();
    expect(await names()).toEqual(before);
  });

  it('keeps visitors apart, limits them, and clears up after them', async () => {
    const [a, b] = await Promise.all([enter(), enter()]);
    expect(a!.cookies[VISITOR_COOKIE]).not.toBe(b!.cookies[VISITOR_COOKIE]);
    const original = await dealNames(a!.cookies);
    expect(original.length).toBeGreaterThan(3);
    const { id } = (await get('deals.list', a!.cookies)).json().result.data[0];
    const investor = { type: 'INDIVIDUAL', legalName: 'Only In A', email: 'a@x.example', province: 'AB' };
    expect((await post('investors.create', investor, a!.cookies)).statusCode).toBe(200);
    expect((await get('investors.list', a!.cookies)).body).toContain('Only In A');
    expect((await get('investors.list', b!.cookies)).body).not.toContain('Only In A');
    expect(id).toBeTruthy();
    // One visitor's session is worth nothing in another's database.
    expect((await get('deals.list', { ...a!.cookies, [VISITOR_COOKIE]: b!.cookies[VISITOR_COOKIE]! })).statusCode).toBe(401);

    const turnedAway = await enter();
    expect(turnedAway.status).toBe(429);
    expect(turnedAway.body).toContain('The demo is full right now');

    minutes(4);
    await get('deals.list', a!.cookies);
    minutes(2); // b has now been away for six minutes, a for two
    const c = await enter();
    expect(c.status).toBe(200);
    expect((await get('deals.list', a!.cookies)).statusCode).toBe(200);
    expect((await get('deals.list', b!.cookies)).statusCode).toBe(401);
    expect(await dealNames(c.cookies)).toEqual(original);

    minutes(31);
    await databases.sweep();
    expect(await names()).toHaveLength(2);
    expect((await get('deals.list', a!.cookies)).statusCode).toBe(401);
  }, 30_000);

  it('prepares fresh data each day without disturbing anyone', async () => {
    const visitor = await enter();
    const before = new Set(await names());
    for (let i = 0; i < 49; i++) { minutes(29); await get('auth.session', visitor.cookies); }
    await databases.sweep();
    await databases.sweep();
    const after = await names();
    expect(after).toHaveLength(3);
    expect(after.filter((n) => before.has(n))).toHaveLength(1); // only the visitor's own
    expect((await get('deals.list', visitor.cookies)).statusCode).toBe(200);
    expect((await get('auth.demoInvestors')).statusCode).toBe(200);
  }, 30_000);

  it('serves the frontend for page addresses and nothing else', async () => {
    const page = await app.inject({ url: '/deals/some-id' });
    expect([page.statusCode, page.body, page.headers['x-frame-options']]).toEqual([200, '<title>Tranche</title>', 'DENY']);
    expect((await app.inject({ url: '/files/nope' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/assets/nope.js' })).statusCode).toBe(404);
  });
});
