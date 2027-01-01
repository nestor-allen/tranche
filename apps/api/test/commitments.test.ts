import { bankImports, commitmentEvents, journalEntries, ledgerEntries } from '@tranche/db';
import { ZERO, money, sum } from '@tranche/engine';
import { count, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createCaller } from '../src/router.ts';
import { pledge } from '../src/services/commitments.ts';
import { NOW, dealTerms, expectError, useApi } from './helpers.ts';

const t = useApi();
const pay = (commitmentId: string, amount: string, receivedOn = '2026-06-15', requestId = randomUUID()) =>
  t.api().commitments.recordPayment({ commitmentId, amount, receivedOn, requestId });
const path = async (id: string) => (await t.api().commitments.history({ id })).map((e) => `${e.from ?? ''}>${e.to}`);

/** Ledger balance per account for one commitment. */
async function balances(commitmentId: string): Promise<Record<string, string>> {
  const rows = await t.db.select().from(ledgerEntries).where(eq(ledgerEntries.commitmentId, commitmentId));
  const byAccount = Map.groupBy(rows, (r) => r.account);
  return Object.fromEntries([...byAccount].map(([account, lines]) => [account, sum(lines.map((l) => l.amount)).toFixed(2)]));
}

describe('pledging', () => {
  it('creates a PLEDGED commitment with a unique reference and an audit event', async () => {
    const [deal, investor] = [await t.openDeal(), await t.newInvestor()];
    const c = await t.api().commitments.pledge({ dealId: deal.id, investorId: investor.id, amount: '25000' });
    expect(c).toMatchObject({ status: 'PLEDGED', pledged: '25000.00', allocated: null, amountDue: null, received: '0.00' });
    expect(c.paymentReference).toMatch(/^TR-[2-9A-HJKMNP-TW-Z]{6}$/);
    expect(await path(c.id)).toEqual(['>PLEDGED']);
  });

  it('retries when a generated payment reference is already taken', async () => {
    const deal = await t.openDeal();
    const [a, b] = [await t.newInvestor(), await t.newInvestor()];
    const first = await pledge(t.ctx(), { dealId: deal.id, investorId: a.id, amount: money('1000') });
    const references = [first.paymentReference, 'TR-FRESH2'];
    const second = await pledge(t.ctx(), { dealId: deal.id, investorId: b.id, amount: money('1000') }, () => references.shift()!);
    expect(second.paymentReference).toBe('TR-FRESH2');
  });

  it('enforces the minimum, one live commitment per deal, and an open deal', async () => {
    const [deal, investor] = [await t.openDeal(), await t.newInvestor()];
    const input = { dealId: deal.id, investorId: investor.id, amount: '999.99' };
    await expectError(t.api().commitments.pledge(input), 'BAD_REQUEST', /minimum commitment.*\$1,000\.00/);
    const c = await t.api().commitments.pledge({ ...input, amount: '1000' });
    await expectError(t.api().commitments.pledge({ ...input, amount: '1000' }), 'CONFLICT', /already has a commitment/);
    await t.api().commitments.cancel({ id: c.id, reason: 'Changed mind' });
    await t.api().commitments.pledge({ ...input, amount: '1000' }); // cancelled ones do not count

    const draft = await t.api().deals.create(dealTerms);
    await expectError(t.api().commitments.pledge({ ...input, dealId: draft.id, amount: '1000' }), 'PRECONDITION_FAILED', /not open/);
  });
});

describe('allocation', () => {
  it('scales back an oversubscribed deal to the cent', async () => {
    const deal = await t.openDeal({ targetAmount: '100000' });
    for (const amount of ['50000', '50000', '50000']) {
      await t.api().commitments.pledge({ dealId: deal.id, investorId: (await t.newInvestor()).id, amount });
    }
    const rows = await t.api().commitments.allocateDeal({ id: deal.id });
    expect(rows.map((r) => r.allocated).sort()).toEqual(['33333.33', '33333.33', '33333.34']);
    expect((await t.api().deals.get({ id: deal.id })).totals).toMatchObject({ pledged: '150000.00', allocated: '100000.00' });
  });

  it('leaves signed allocations alone and shares only what is left', async () => {
    const deal = await t.openDeal({ targetAmount: '100000' });
    const signed = await t.signed(deal.id, '60000');
    const late = await t.api().commitments.pledge({ dealId: deal.id, investorId: (await t.newInvestor()).id, amount: '80000' });
    const rows = await t.api().commitments.allocateDeal({ id: deal.id });
    expect(Object.fromEntries(rows.map((r) => [r.id, r.allocated]))).toEqual({ [signed.id]: '60000.00', [late.id]: '40000.00' });
    await expectError(t.api().commitments.setAllocation({ id: signed.id, amount: '1' }), 'PRECONDITION_FAILED', /before the investor signs/);
  });

  it('caps manual allocations at the pledge and the remaining target', async () => {
    const deal = await t.openDeal({ targetAmount: '100000' });
    await t.signed(deal.id, '60000');
    const { id } = await t.api().commitments.pledge({ dealId: deal.id, investorId: (await t.newInvestor()).id, amount: '50000' });
    await expectError(t.api().commitments.setAllocation({ id, amount: '50000.01' }), 'BAD_REQUEST', /exceed the amount pledged/);
    await expectError(t.api().commitments.setAllocation({ id, amount: '40000.01' }), 'BAD_REQUEST', /\$40,000\.00 of the target/);
    expect(await t.api().commitments.setAllocation({ id, amount: '40000' })).toMatchObject({ allocated: '40000.00', fee: '800.00', amountDue: '40800.00' });
  });

  it('cannot over-allocate when two admins act at once', async () => {
    const deal = await t.openDeal({ targetAmount: '100000' });
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      ids.push((await t.api().commitments.pledge({ dealId: deal.id, investorId: (await t.newInvestor()).id, amount: '70000' })).id);
    }
    // Hold the first change uncommitted while the second runs, so they always overlap.
    let second: Promise<PromiseSettledResult<unknown>[]> | undefined;
    await t.db.transaction(async (tx) => {
      await createCaller({ ...t.ctx(), db: tx }).commitments.setAllocation({ id: ids[0]!, amount: '70000' });
      second = Promise.allSettled([t.api().commitments.setAllocation({ id: ids[1]!, amount: '70000' })]);
      await Promise.race([second, new Promise((resolve) => setTimeout(resolve, 300))]);
    });
    expect((await second)?.[0]).toMatchObject({ status: 'rejected', reason: { code: 'BAD_REQUEST' } });
    expect((await t.api().deals.get({ id: deal.id })).totals.allocated).toBe('70000.00');
  });
});

describe('signing', () => {
  it('requires KYC, then a current certification, then an allocation', async () => {
    const [deal, { id: investorId }] = [await t.openDeal(), await t.newInvestor()];
    const { id } = await t.api().commitments.pledge({ dealId: deal.id, investorId, amount: '25000' });
    const sign = (now = NOW) => t.api(now).commitments.sign({ id, signedName: 'Sig' });

    await expectError(sign(), 'PRECONDITION_FAILED', /Identity verification/);
    await t.api().investors.setKycStatus({ id: investorId, status: 'PENDING' });
    await expectError(sign(), 'PRECONDITION_FAILED', /Identity verification/);
    await t.api().investors.setKycStatus({ id: investorId, status: 'APPROVED' });
    await expectError(sign(), 'PRECONDITION_FAILED', /certification is required/);
    await t.api().investors.certify({ investorId, category: 'k', riskAckSigned: true, signedName: 'Sig' });
    await expectError(sign(), 'PRECONDITION_FAILED', /no allocation/);
    await t.api().commitments.setAllocation({ id, amount: '20000' });
    await expectError(sign(new Date('2027-06-16T16:00:00Z')), 'PRECONDITION_FAILED', /expired/);

    expect(await path(id)).toEqual(['>PLEDGED']); // failures leave no trace
    expect(await sign()).toMatchObject({
      status: 'SIGNED', allocated: '20000.00', fee: '400.00', amountDue: '20400.00', signedOn: '2026-06-15', paymentStatus: 'UNPAID',
    });
    expect((await t.api().commitments.history({ id }))[1]).toMatchObject({ from: 'PLEDGED', to: 'SIGNED', reason: 'Subscription signed by Sig' });
    await expectError(sign(), 'PRECONDITION_FAILED', /not at a stage/);
  });
});

describe('payments', () => {
  it('holds partial payments, then funds on the payment that completes it', async () => {
    const c = await t.signed((await t.openDeal()).id);
    expect(await pay(c.id, '25499.99', '2026-06-10')).toMatchObject({ status: 'SIGNED', paymentStatus: 'UNDERPAID', variance: '-0.01', fundedOn: null });
    expect(await balances(c.id)).toEqual({ CASH: '25499.99', SUBSCRIPTION_DEPOSITS: '-25499.99' });

    expect(await pay(c.id, '0.01', '2026-06-12')).toMatchObject({ status: 'FUNDED', paymentStatus: 'PAID', variance: '0.00', fundedOn: '2026-06-12' });
    expect(await balances(c.id)).toEqual({ CASH: '25500.00', SUBSCRIPTION_DEPOSITS: '0.00', LP_CAPITAL: '-25000.00', FEE_INCOME: '-500.00' });
    expect(await path(c.id)).toEqual(['>PLEDGED', 'PLEDGED>SIGNED', 'SIGNED>FUNDED']);
  });

  it('owes back an overpayment, including a second wire after funding', async () => {
    const c = await t.signed((await t.openDeal()).id);
    expect(await pay(c.id, '25600')).toMatchObject({ status: 'FUNDED', paymentStatus: 'OVERPAID', variance: '100.00' });
    await pay(c.id, '50');
    expect((await balances(c.id))['REFUNDS_PAYABLE']).toBe('-150.00');
    expect(await path(c.id)).toHaveLength(3);
  });

  it('dates funding correctly when payments are entered out of order', async () => {
    const c = await t.signed((await t.openDeal()).id);
    await pay(c.id, '20000', '2026-06-14');
    expect(await pay(c.id, '5500', '2026-06-01')).toMatchObject({ status: 'FUNDED', fundedOn: '2026-06-14' });
    const posted = await t.db.selectDistinct({ memo: journalEntries.memo, on: journalEntries.effectiveOn }).from(journalEntries)
      .innerJoin(ledgerEntries, eq(ledgerEntries.journalEntryId, journalEntries.id)).where(eq(ledgerEntries.commitmentId, c.id));
    expect(posted.find((p) => p.memo === 'Commitment fully funded')?.on).toBe('2026-06-14');
  });

  it('books a double-clicked payment once', async () => {
    const c = await t.signed((await t.openDeal()).id);
    const requestId = randomUUID();
    const results = await Promise.allSettled([1, 2].map(() => pay(c.id, '10000', '2026-06-15', requestId)));
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    await expectError(pay(c.id, '10000', '2026-06-15', requestId), 'CONFLICT', /already been recorded/);
    expect((await balances(c.id))['CASH']).toBe('10000.00');
  });

  it('funds once when two completing payments race', async () => {
    const c = await t.signed((await t.openDeal()).id);
    await Promise.all([pay(c.id, '25500'), pay(c.id, '25500')]);
    expect(await path(c.id)).toEqual(['>PLEDGED', 'PLEDGED>SIGNED', 'SIGNED>FUNDED']);
    expect(await balances(c.id)).toMatchObject({ LP_CAPITAL: '-25000.00', REFUNDS_PAYABLE: '-25500.00' });
  });

  it('rejects unsigned commitments and future dates without writing anything', async () => {
    const deal = await t.openDeal();
    const { id } = await t.api().commitments.pledge({ dealId: deal.id, investorId: (await t.newInvestor()).id, amount: '5000' });
    const signed = await t.signed(deal.id);
    const imports = async () => (await t.db.select({ n: count() }).from(bankImports))[0]!.n;
    const before = await imports();
    await expectError(pay(id, '5000'), 'PRECONDITION_FAILED', /signed commitment/);
    await expectError(pay(signed.id, '5000', '2026-06-16'), 'BAD_REQUEST', /future/);
    expect(await imports()).toBe(before);
  });
});

describe('cancelling', () => {
  it('works from PLEDGED and SIGNED, recording the reason', async () => {
    const deal = await t.openDeal();
    const c = await t.signed(deal.id);
    expect(await t.api().commitments.cancel({ id: c.id, reason: 'Withdrew' })).toMatchObject({ status: 'CANCELLED' });
    expect((await t.api().commitments.history({ id: c.id })).at(-1)).toMatchObject({ from: 'SIGNED', to: 'CANCELLED', reason: 'Withdrew' });
    expect((await t.api().deals.get({ id: deal.id })).totals).toMatchObject({ allocated: '0.00', investors: 0 });
  });

  it('is refused while holding money, after funding, or twice', async () => {
    const deal = await t.openDeal();
    const c = await t.signed(deal.id);
    await pay(c.id, '1');
    await expectError(t.api().commitments.cancel({ id: c.id, reason: 'x' }), 'PRECONDITION_FAILED', /refunded/);
    await pay(c.id, '25499');
    await expectError(t.api().commitments.cancel({ id: c.id, reason: 'x' }), 'PRECONDITION_FAILED', /not at a stage/);
    const other = await t.signed(deal.id);
    await t.api().commitments.cancel({ id: other.id, reason: 'x' });
    await expectError(t.api().commitments.cancel({ id: other.id, reason: 'x' }), 'PRECONDITION_FAILED', /not at a stage/);
    expect(await t.statusInDb(c.id)).toBe('FUNDED');
  });
});

it('every status in the database has a matching final audit event', async () => {
  const events = await t.db.select().from(commitmentEvents).orderBy(commitmentEvents.id);
  const last = new Map(events.map((e) => [e.commitmentId, e.toStatus]));
  expect(last.size).toBeGreaterThan(10);
  for (const [id, status] of last) expect(await t.statusInDb(id)).toBe(status);
  const lines = await t.db.select().from(ledgerEntries);
  expect(sum(lines.map((l) => l.amount)).eq(ZERO)).toBe(true);
});
