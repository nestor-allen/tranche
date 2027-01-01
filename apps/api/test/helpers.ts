import { randomUUID } from 'node:crypto';
import { type Db, commitments, users } from '@tranche/db';
import { createTestDb } from '@tranche/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect } from 'vitest';
import type { RequestCtx } from '../src/context.ts';
import { createCaller } from '../src/router.ts';
import { createSession } from '../src/services/auth.ts';
import type { RouterInputs } from './types.ts';

export const NOW = new Date('2026-06-15T16:00:00Z');

/** One throwaway database per test file; each test makes its own deals and investors. */
export function useApi() {
  let db: Db;
  let close: (() => Promise<void>) | undefined;
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
  }, 30_000);
  afterAll(() => close?.());

  /** Signed in as an administrator unless told otherwise. */
  const ctx = (now = NOW, user: RequestCtx['user'] = { id: randomUUID(), email: 'admin@test.example', role: 'ADMIN', investorId: null }): RequestCtx =>
    ({ db, now: () => now, user, sessionToken: null, setSessionCookie: () => {}, ip: '127.0.0.1', demoMode: true });
  const api = (now = NOW) => createCaller(ctx(now));
  const as = (investorId: string, now = NOW) => createCaller(ctx(now, { id: randomUUID(), email: 'investor@test.example', role: 'INVESTOR', investorId }));
  let n = 0;

  return {
    ctx,
    api,
    /** Calls the API as one investor. */
    as,
    pledge: ({ investorId, ...input }: RouterInputs['portal']['pledge'] & { investorId: string }) => as(investorId).portal.pledge(input),
    certify: ({ investorId, ...input }: RouterInputs['portal']['certify'] & { investorId: string }, now = NOW) => as(investorId, now).portal.certify(input),
    /** Signs as whoever owns the commitment. */
    async sign(input: RouterInputs['portal']['sign'], now = NOW) {
      const [row] = await db.select().from(commitments).where(eq(commitments.id, input.id));
      return as(row!.investorId, now).portal.sign(input);
    },
    /** A real session for HTTP tests: an investor's, or an administrator's when no id is given. */
    async cookie(investorId: string | null = null) {
      const email = `${investorId ?? 'admin'}@login.example`;
      await db.insert(users).values({ email, passwordHash: 'unused', role: investorId ? 'INVESTOR' : 'ADMIN', investorId }).onConflictDoNothing();
      const [user] = await db.select().from(users).where(eq(users.email, email));
      return { tranche_session: await createSession(ctx(), user!.id) };
    },
    get db() { return db; },

    async openDeal(over: Partial<RouterInputs['deals']['create']> = {}) {
      const deal = await api().deals.create({ ...dealTerms, name: `Deal ${++n}`, ...over });
      return api().deals.open({ id: deal.id });
    },
    async newInvestor(over: Partial<RouterInputs['investors']['create']> = {}) {
      const i = ++n;
      return api().investors.create({
        type: 'INDIVIDUAL', legalName: `Investor ${i}`, email: `investor${i}@test.example`, province: 'ON', ...over,
      });
    },
    async readyInvestor() {
      const { id } = await this.newInvestor();
      await api().investors.setKycStatus({ id, status: 'PENDING' });
      await api().investors.setKycStatus({ id, status: 'APPROVED' });
      return this.certify({ investorId: id, category: 'j', riskAckSigned: true, signedName: 'Sig' });
    },
    /** A commitment in the given deal, signed and waiting for money. */
    async signed(dealId: string, amount = '25000') {
      const investor = await this.readyInvestor();
      const { id } = await this.pledge({ dealId, investorId: investor.id, amount });
      await api().commitments.setAllocation({ id, amount });
      return this.sign({ id, signedName: 'Sig' });
    },
    statusInDb: async (id: string) =>
      (await db.select({ status: commitments.status }).from(commitments).where(eq(commitments.id, id)))[0]?.status,
  };
}

export const dealTerms: RouterInputs['deals']['create'] = {
  name: 'Deal', companyName: 'Acme', targetAmount: '100000', minCommitment: '1000', ownershipPct: '0.05',
  fee: { type: 'PERCENT', rate: '0.02', years: 1 }, prefRate: '0.08', prefMethod: 'SIMPLE', carryRate: '0.2', catchUpRate: '0',
};

export async function expectError(call: Promise<unknown>, code: string, message: RegExp): Promise<void> {
  await expect(call).rejects.toMatchObject({ code, message: expect.stringMatching(message) });
}
