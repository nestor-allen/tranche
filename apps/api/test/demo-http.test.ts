import { bankTransactions, ledgerEntries } from '@tranche/db';
import { sum } from '@tranche/engine';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { expectError, useApi } from './helpers.ts';

const t = useApi();

describe('demo syndicate', () => {
  it('loads once, even on a double click', async () => {
    expect(await t.api().demo.isLoaded()).toBe(false);
    const results = await Promise.allSettled([t.api().demo.load(), t.api().demo.load()]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    await expectError(t.api().demo.load(), 'CONFLICT', /already loaded/);
    expect(await t.api().demo.isLoaded()).toBe(true);
  }, 20_000);

  it('covers every stage of the lifecycle', async () => {
    const deals = await t.api().deals.list();
    expect(deals.map((d) => d.status).sort()).toEqual(['CLOSED', 'DRAFT', 'OPEN', 'OPEN']);
    const rows = (await Promise.all(deals.map((d) => t.api().commitments.byDeal({ id: d.id })))).flat();
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(['PLEDGED', 'SIGNED', 'FUNDED']));
    expect(new Set(rows.map((r) => r.paymentStatus))).toEqual(new Set([null, 'UNPAID', 'UNDERPAID', 'PAID']));
    expect(deals.some((d) => Number.parseInt(d.totals.pledged, 10) > Number.parseInt(d.targetAmount, 10))).toBe(true);
    const investors = await t.api().investors.list();
    expect(new Set(investors.map((i) => i.kycStatus))).toEqual(new Set(['NOT_STARTED', 'PENDING', 'APPROVED']));
    expect(investors.filter((i) => i.certification?.expired).map((i) => i.legalName)).toEqual(['Grace Oyelaran']);
  });

  it('has a ledger that ties out to the bank', async () => {
    const bank = sum((await t.db.select().from(bankTransactions)).map((r) => r.amount));
    const cash = sum((await t.db.select().from(ledgerEntries).where(eq(ledgerEntries.account, 'CASH'))).map((r) => r.amount));
    const all = sum((await t.db.select().from(ledgerEntries)).map((r) => r.amount));
    expect(bank.gt(0) && bank.eq(cash) && all.isZero()).toBe(true);
  });
});

describe('over HTTP', () => {
  const call = async (method: 'GET' | 'POST', path: string, input?: unknown, ctx = t.ctx()) => {
    const app = buildApp(ctx);
    const response = await app.inject(method === 'GET'
      ? { method, url: `/trpc/${path}${input ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}` }
      : { method, url: `/trpc/${path}`, payload: input as object });
    await app.close();
    return { status: response.statusCode, text: response.body, body: response.json() };
  };

  it('serves queries with money as strings', async () => {
    const { status, body } = await call('GET', 'deals.list');
    expect(status).toBe(200);
    expect(body.result.data[0].targetAmount).toMatch(/^\d+\.\d{2}$/);
  });

  it('rejects JSON numbers for money and names the field', async () => {
    const investor = (await t.api().investors.list())[0]!;
    const { status, body } = await call('POST', 'commitments.pledge', { dealId: investor.id, investorId: investor.id, amount: 25000.1 });
    expect(status).toBe(400);
    expect(body.error.data.fields).toHaveProperty('amount');
  });

  it('does not leak SQL or stack traces from unexpected errors', async () => {
    const broken = new Proxy(t.ctx().db, { get: () => () => { throw new Error('select secret from investors'); } });
    const { status, text } = await call('GET', 'deals.list', undefined, { ...t.ctx(), db: broken });
    expect(status).toBe(500);
    expect(text).not.toMatch(/secret|stack|\.ts/);
    expect(text).toContain('Something went wrong');
  });
});
