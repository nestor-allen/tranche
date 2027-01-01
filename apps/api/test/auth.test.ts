import { randomUUID } from 'node:crypto';
import { investors, sessions } from '@tranche/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { hashPassword, verifyPassword } from '../src/auth/password.ts';
import { appRouter, createCaller } from '../src/router.ts';
import * as auth from '../src/services/auth.ts';
import { NOW, expectError, useApi } from './helpers.ts';

const t = useApi();
const PASSWORD = 'correct horse battery';
const DAY = 86_400_000;
const later = (ms: number) => new Date(NOW.getTime() + ms);
let n = 0;
const person = () => ({ type: 'INDIVIDUAL' as const, legalName: 'Pat', email: `pat${++n}@login.example`, province: 'ON' as const, password: PASSWORD });

/** One browser: keeps its cookie between requests. */
function browser(options: Parameters<typeof buildApp>[1] = {}, clock = { now: NOW }, ip = `10.0.0.${++n}`) {
  const app = buildApp({ db: t.db, now: () => clock.now }, options);
  const cookies: Record<string, string> = {};
  const send = async (method: 'GET' | 'POST', path: string, payload?: object) => {
    const response = await app.inject({ method, url: `/trpc/${path}`, cookies, remoteAddress: ip, ...(payload && { payload }) });
    for (const c of response.cookies) {
      if (c.value) cookies[c.name] = c.value;
      else delete cookies[c.name];
    }
    return { status: response.statusCode, data: response.json().result?.data, message: response.json().error?.message as string | undefined, setCookie: String(response.headers['set-cookie'] ?? '') };
  };
  return { cookies, get: (path: string) => send('GET', path), post: (path: string, payload: object = {}) => send('POST', path, payload) };
}

describe('passwords', () => {
  it('are salted, and only the right one verifies', async () => {
    const [a, b] = await Promise.all([hashPassword(PASSWORD), hashPassword(PASSWORD)]);
    expect(a).not.toBe(b);
    expect(await verifyPassword(PASSWORD, a)).toBe(true);
    expect(await verifyPassword(`${PASSWORD}.`, a)).toBe(false);
    expect(await verifyPassword(PASSWORD, null)).toBe(false);
  });
});

describe('roles', () => {
  const PUBLIC = ['auth.session', 'auth.signIn', 'auth.register', 'auth.acceptLink', 'auth.signOut', 'auth.demoInvestors', 'auth.demoSignIn'];
  const paths = Object.keys(appRouter._def.procedures);
  const call = (caller: ReturnType<typeof createCaller>, path: string) =>
    path.split('.').reduce<any>((at, key) => at[key], caller)({}) as Promise<unknown>;

  it('lists every procedure that works without signing in', async () => {
    const open: string[] = [];
    for (const path of paths) {
      const code = await call(createCaller(t.ctx(NOW, null)), path).then(() => 'OK', (e: { code: string }) => e.code);
      if (code !== 'UNAUTHORIZED') open.push(path);
    }
    // signIn and the others reject the empty input, but they do run.
    expect(open.sort()).toEqual([...PUBLIC].sort());
  });

  it('keeps investors out of the admin side, and administrators out of the portal', async () => {
    const { id } = await t.newInvestor();
    for (const path of paths.filter((p) => !PUBLIC.includes(p))) {
      const wrongRole = path.startsWith('portal.') ? t.api() : t.as(id);
      expect([path, await call(wrongRole, path).then(() => 'OK', (e: { code: string }) => e.code)]).toEqual([path, 'FORBIDDEN']);
    }
  });

  it('shows investors only their own records', async () => {
    const deal = await t.openDeal();
    const [mine, theirs] = [await t.readyInvestor(), await t.readyInvestor()];
    const own = await t.pledge({ dealId: deal.id, investorId: mine.id, amount: '5000' });
    const other = await t.pledge({ dealId: deal.id, investorId: theirs.id, amount: '7000' });
    await t.api().commitments.setAllocation({ id: other.id, amount: '7000' });
    const portal = t.as(mine.id).portal;
    expect((await portal.me()).id).toBe(mine.id);
    expect((await portal.commitments()).map((c) => c.id)).toEqual([own.id]);
    await expectError(portal.sign({ id: other.id, signedName: 'Me' }), 'NOT_FOUND', /Commitment/);
    await expectError(portal.sign({ id: randomUUID(), signedName: 'Me' }), 'NOT_FOUND', /Commitment/);
    expect(await t.statusInDb(other.id)).toBe('PLEDGED');
    const offered = (await portal.openDeals()).find((d) => d.id === deal.id);
    expect(offered).toBeDefined();
    expect(offered).not.toHaveProperty('totals');
  });

  it('does not let investors approve or reopen their own identity check', async () => {
    const { id } = await t.newInvestor();
    expect((await t.as(id).portal.submitKyc()).kycStatus).toBe('PENDING');
    await t.api().investors.setKycStatus({ id, status: 'APPROVED' });
    await expectError(t.as(id).portal.submitKyc(), 'PRECONDITION_FAILED', /already approved/);
  });
});

describe('signing in', () => {
  it('registers, signs out, and signs back in', async () => {
    const b = browser({ secureCookies: true });
    const input = person();
    const registered = await b.post('auth.register', input);
    expect(registered.status).toBe(200);
    for (const flag of ['HttpOnly', 'SameSite=Lax', 'Secure', 'Path=/']) expect(registered.setCookie).toContain(flag);
    expect((await b.get('auth.session')).data).toEqual({ user: { email: input.email, role: 'INVESTOR' }, demoMode: false });
    expect((await b.get('portal.me')).data.legalName).toBe('Pat');

    const stolen = { ...b.cookies };
    await b.post('auth.signOut');
    expect(b.cookies).toEqual({});
    Object.assign(b.cookies, stolen); // the token is dead on the server, not just forgotten by the browser
    expect((await b.get('portal.me')).status).toBe(401);

    expect((await b.post('auth.signIn', { email: input.email.toUpperCase(), password: PASSWORD })).status).toBe(200);
    expect((await b.get('portal.me')).status).toBe(200);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const b = browser();
    const input = person();
    await b.post('auth.register', input);
    const wrong = await b.post('auth.signIn', { email: input.email, password: 'not the password' });
    const unknown = await b.post('auth.signIn', { email: 'nobody@login.example', password: PASSWORD });
    expect(wrong).toMatchObject({ status: 401, setCookie: '' });
    expect(unknown).toEqual(wrong);
  });

  it('stores only a hash of the session token', async () => {
    const b = browser();
    await b.post('auth.register', person());
    const stored = (await t.db.select().from(sessions)).map((s) => s.tokenHash);
    expect(stored).not.toContain(b.cookies['tranche_session']);
  });

  it('ends sessions after seven days', async () => {
    const clock = { now: NOW };
    const b = browser({}, clock);
    await b.post('auth.register', person());
    clock.now = later(7 * DAY - 1000);
    expect((await b.get('portal.me')).status).toBe(200);
    clock.now = later(7 * DAY);
    expect((await b.get('portal.me')).status).toBe(401);
  });

  it('blocks guessing, even once the guess is right, until the window passes', async () => {
    const clock = { now: NOW };
    const input = person();
    const b = browser({}, clock);
    await b.post('auth.register', input);
    const guesses = await Promise.all(Array.from({ length: 11 }, () => b.post('auth.signIn', { email: input.email, password: 'guess' })));
    expect(guesses.map((g) => g.status).sort()).toEqual([...Array(10).fill(401), 429]);
    expect((await b.post('auth.signIn', { email: input.email, password: PASSWORD })).status).toBe(429);
    expect((await browser({}, clock).post('auth.signIn', { email: input.email, password: PASSWORD })).status).toBe(200); // another address
    clock.now = later(15 * 60_000);
    expect((await b.post('auth.signIn', { email: input.email, password: PASSWORD })).status).toBe(200);
  });
});

describe('creating accounts', () => {
  it('will not hand an existing investor record to whoever types its email', async () => {
    const existing = await t.newInvestor();
    const b = browser();
    expect((await b.post('auth.register', { ...person(), email: existing.email })).status).toBe(409);
    expect(b.cookies).toEqual({});
  });

  it('rejects short passwords and demo addresses', async () => {
    const b = browser();
    expect((await b.post('auth.register', { ...person(), password: 'short' })).status).toBe(400);
    expect((await b.post('auth.register', { ...person(), email: 'x@demo.example' })).status).toBe(400);
  });

  it('uses a sign-in link once, and signs other devices out', async () => {
    const investor = await t.newInvestor();
    const link = () => t.api().investors.createSignInLink({ id: investor.id });
    const [laptop, phone] = [browser(), browser()];
    const replaced = await link();
    const { token } = await link();
    expect((await laptop.post('auth.acceptLink', { token: replaced.token, password: PASSWORD })).status).toBe(401);
    const both = await Promise.all([laptop, phone].map((b) => b.post('auth.acceptLink', { token, password: PASSWORD })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 401]);
    const winner = both[0]!.status === 200 ? laptop : phone;
    expect((await winner.get('portal.me')).data.id).toBe(investor.id);

    const reset = await link();
    const other = browser();
    expect((await other.post('auth.acceptLink', { token: reset.token, password: 'a different password' })).status).toBe(200);
    expect((await winner.get('portal.me')).status).toBe(401);
    expect((await winner.post('auth.signIn', { email: investor.email, password: PASSWORD })).status).toBe(401);
  });

  it('expires sign-in links after seven days', async () => {
    const { id } = await t.newInvestor();
    const { token } = await t.api().investors.createSignInLink({ id });
    expect((await browser({}, { now: later(7 * DAY) }).post('auth.acceptLink', { token, password: PASSWORD })).status).toBe(401);
  });

  it('sets up administrators from the command line only, and never converts an investor', async () => {
    const email = 'boss@login.example';
    await auth.setAdminPassword(t.ctx(), email, PASSWORD);
    const b = browser();
    await b.post('auth.signIn', { email, password: PASSWORD });
    expect((await b.get('deals.list')).status).toBe(200);
    await auth.setAdminPassword(t.ctx(), email, 'a replacement password');
    expect((await b.get('deals.list')).status).toBe(401);

    const input = person();
    await browser().post('auth.register', input);
    await expectError(auth.setAdminPassword(t.ctx(), input.email, PASSWORD), 'CONFLICT', /investor account/);
  });
});

describe('demo mode', () => {
  it('opens only demo accounts, and closes them when it is turned off', async () => {
    await t.api().demo.load();
    const demo = browser({ demoMode: true });
    const listed = (await demo.get('auth.demoInvestors')).data as { id: string }[];
    expect(listed).toHaveLength(8);
    await demo.post('auth.demoSignIn', { investorId: listed[0]!.id });
    expect((await demo.get('portal.me')).data.id).toBe(listed[0]!.id);
    const real = await t.newInvestor();
    expect((await demo.post('auth.demoSignIn', { investorId: real.id })).status).toBe(404);
    await demo.post('auth.demoSignIn', { investorId: null });
    expect((await demo.get('deals.list')).status).toBe(200);

    const live = browser({ demoMode: false });
    Object.assign(live.cookies, demo.cookies);
    expect((await live.get('deals.list')).status).toBe(401);
    expect((await live.post('auth.demoSignIn', { investorId: null })).status).toBe(404);
    expect((await live.get('auth.demoInvestors')).status).toBe(404);
    const [row] = await t.db.select().from(investors).where(eq(investors.id, listed[0]!.id));
    expect((await live.post('auth.signIn', { email: row!.email, password: 'anything' })).status).toBe(401);
  }, 20_000);
});
