import { randomUUID } from 'node:crypto';
import { money, sum } from '@tranche/engine';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { expectError, useApi } from './helpers.ts';

const t = useApi();
const requestId = () => randomUUID();
const on = (date: string) => new Date(`${date}T16:00:00Z`);

/** $75,000 of capital plus 2% fees from two investors, funded 2025-06-10 and invested the next day. */
async function holding() {
  const deal = await t.openDeal({ companyName: `Co ${requestId()}` });
  const lps = [await t.signed(deal.id, '50000'), await t.signed(deal.id, '25000')];
  for (const c of lps) await t.api().commitments.recordPayment({ commitmentId: c.id, amount: c.amountDue!, receivedOn: '2025-06-10', requestId: requestId() });
  await t.api().deals.close({ id: deal.id });
  await t.api().exits.deploy({ dealId: deal.id, on: '2025-06-11', requestId: requestId() });
  return { dealId: deal.id, lps };
}
const value = (dealId: string, asOf: string, companyValue: string, now?: Date) =>
  t.api(now).reporting.addValuation({ dealId, asOf, companyValue, ownershipPct: '0.05', basis: 'ESTIMATE', note: 'Test' });
const update = (dealId: string, periodEnd: string, over = {}) =>
  t.api().reporting.addUpdate({ dealId, periodEnd, revenue: '100000', cash: '900000', monthlyBurn: '80000', headcount: 12, highlights: 'Fine', ...over });
const report = (periodEnd: string, now?: Date) => t.api(now).reporting.report({ periodEnd });
/** One investor's line for one deal. */
const line = async (periodEnd: string, investorId: string, dealId: string, now?: Date) =>
  (await report(periodEnd, now)).statements.find((s) => s.investorId === investorId)?.statement.positions.find((p) => p.dealId === dealId);

describe('recording', () => {
  it('accepts reports only for companies still held, within the life of the investment', async () => {
    const open = await t.openDeal();
    await expectError(value(open.id, '2026-06-01', '1'), 'PRECONDITION_FAILED', /Invest the capital/);
    const { dealId } = await holding();
    await expectError(value(dealId, '2025-06-10', '1'), 'BAD_REQUEST', /before the investment/);
    await expectError(value(dealId, '2026-06-16', '1'), 'BAD_REQUEST', /future/);
    await expectError(update(dealId, '2026-05-31'), 'BAD_REQUEST', /last day of a quarter/);
    await expectError(update(dealId, '2026-06-30'), 'BAD_REQUEST', /future/);
  });

  it('keeps corrected entries and uses the newest', async () => {
    const { dealId } = await holding();
    await value(dealId, '2026-03-01', '3000000');
    await value(dealId, '2026-03-01', '4000000');
    await value(dealId, '2025-12-01', '9000000'); // entered late, but older
    await update(dealId, '2026-03-31', { cash: '1' });
    const history = await update(dealId, '2026-03-31', { monthlyBurn: '0' });
    expect(history.valuations.map((v) => [v.companyValue, v.replaced])).toEqual([['4000000.00', false], ['3000000.00', true], ['9000000.00', false]]);
    expect(history.updates.map((u) => [u.cash, u.runwayMonths, u.replaced])).toEqual([['900000.00', null, false], ['1.00', 0, true]]);
    const row = (await t.api().reporting.portfolio()).holdings.find((h) => h.dealId === dealId);
    expect(row).toMatchObject({ capital: '75000.00', value: '200000.00', multiple: '2.6667', valuedOn: '2026-03-01', stale: false });
  });
});

describe('investor statements', () => {
  it('are net of fees and carry, and add up to fair value', async () => {
    const { dealId, lps } = await holding();
    const before = await line('2025-09-30', lps[0]!.investorId, dealId);
    expect(before).toMatchObject({ capital: '50000.00', fee: '1000.00', paidIn: '51000.00', value: '50000.00', basis: null, multiple: '0.9804' });

    await value(dealId, '2026-06-10', '3900000');
    const [a, b] = [await line('2026-06-30', lps[0]!.investorId, dealId, on('2026-07-01')), await line('2026-06-30', lps[1]!.investorId, dealId, on('2026-07-01'))];
    const row = (await t.api(on('2026-06-30')).reporting.portfolio()).holdings.find((h) => h.dealId === dealId)!;
    expect(sum([a!.value, b!.value, row.carry].map((v) => money(v))).toFixed(2)).toBe('195000.00');
    expect(Number(a!.value) / Number(b!.value)).toBeCloseTo(2, 4);
    // Capital 50,000, pref 4,219.18 (385 days at 8%), and two thirds of the 90,936.98 left for investors.
    expect(a!.value).toBe('114843.83');
  });

  it('show only what had happened by the reporting date', async () => {
    const { dealId, lps } = await holding();
    const investorId = lps[0]!.investorId;
    expect(await line('2025-03-31', investorId, dealId)).toBeUndefined();
    await value(dealId, '2026-05-01', '3900000');
    expect(await line('2026-03-31', investorId, dealId)).toMatchObject({ value: '50000.00', valuedOn: null });

    const exit = await t.api().exits.finalize({ dealId, valuation: '4000000', ownershipPct: '0.05', expenses: '5000', eventDate: '2026-06-10', requestId: requestId() });
    expect(await line('2026-03-31', investorId, dealId)).toMatchObject({ status: 'HELD', value: '50000.00' });
    const july = on('2026-07-10');
    // Sold but not yet paid: still owed, so still value.
    expect(await line('2026-06-30', investorId, dealId, july)).toMatchObject({ status: 'EXITED', value: '114800.00', distributed: '0.00' });
    await t.api(july).exits.pay({ distributionId: exit.id, paidOn: '2026-07-02', requestId: requestId() });
    expect(await line('2026-06-30', investorId, dealId, july)).toMatchObject({ value: '114800.00', distributed: '0.00' });
    const october = (await report('2026-09-30', on('2026-10-01'))).statements.find((s) => s.investorId === investorId)!.statement;
    expect(october.positions[0]).toMatchObject({ value: '0.00', distributed: '114800.00', multiple: '2.251' });
    // 51,000 in, 114,800 back after 387 days: 2.25098^(365/387) - 1.
    expect(Number(october.totals.irr)).toBeCloseTo((114800 / 51000) ** (365 / 387) - 1, 5);
    await expectError(value(dealId, '2026-06-10', '1'), 'PRECONDITION_FAILED', /has been sold/);
  });
});

describe('publishing', () => {
  it('refuses a quarter with nobody in it', async () => {
    const clock = on('2020-01-02');
    await expectError(t.api(clock).reporting.publish({ periodEnd: '2019-12-31' }), 'PRECONDITION_FAILED', /No investor/);
  });

  it('freezes the quarter and shows each investor only their own statement', async () => {
    const { dealId, lps } = await holding();
    const [mine, theirs] = [lps[0]!.investorId, lps[1]!.investorId];
    await expectError(report('2026-06-30'), 'BAD_REQUEST', /not over yet/);
    const draft = await report('2026-03-31');
    expect(draft.publishedAt).toBeNull();
    expect(draft.gaps.some((g) => g.includes('no update for Q1 2026'))).toBe(true);
    expect(await t.as(mine).portal.reports()).toEqual([]); // drafts stay private
    expect((await t.api().reporting.periods())[0]).toMatchObject({ periodEnd: '2026-03-31', publishedAt: null });

    const both = await Promise.allSettled([1, 2].map(() => t.api().reporting.publish({ periodEnd: '2026-03-31' })));
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(both.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'CONFLICT' } });
    await expectError(t.api().reporting.publish({ periodEnd: '2025-12-31' }), 'PRECONDITION_FAILED', /already published/);

    const sent = await t.as(mine).portal.reports();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.statement).toEqual(draft.statements.find((s) => s.investorId === mine)!.statement);
    await value(dealId, '2026-03-01', '3900000'); // a correction inside the published quarter
    expect(await t.as(mine).portal.reports()).toEqual(sent);
    expect((await report('2026-03-31')).statements.find((s) => s.investorId === mine)!.statement).toEqual(sent[0]!.statement);
    expect((await t.api().reporting.portfolio()).holdings.find((h) => h.dealId === dealId)!.value).toBe('195000.00');

    const app = buildApp(t.ctx());
    const get = async (who: string | null, file: string) => app.inject({ url: `/files/reports/${file}`, cookies: await t.cookie(who) });
    const pdf = await get(mine, `2026-03-31/${mine}`);
    expect([pdf.statusCode, pdf.headers['content-type'], pdf.rawPayload.subarray(0, 5).toString()]).toEqual([200, 'application/pdf', '%PDF-']);
    expect((await get(null, `2026-03-31/${mine}`)).statusCode).toBe(200);
    expect((await get(mine, `2026-03-31/${theirs}`)).statusCode).toBe(404);
    expect((await get(mine, `2025-12-31/${mine}`)).statusCode).toBe(404);
    expect((await app.inject({ url: `/files/reports/2026-03-31/${mine}` })).statusCode).toBe(401);
    await app.close();
  });
});

it('marks holdings that nobody has valued for a year', async () => {
  const { dealId } = await holding();
  const stale = async (now: string) => (await t.api(on(now)).reporting.portfolio()).holdings.find((h) => h.dealId === dealId)!.stale;
  expect([await stale('2026-06-11'), await stale('2026-06-12')]).toEqual([false, true]);
});
