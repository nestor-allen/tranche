import { randomUUID } from 'node:crypto';
import { journalEntries, ledgerEntries } from '@tranche/db';
import { money, sum } from '@tranche/engine';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { expectError, useApi } from './helpers.ts';

const t = useApi();
const requestId = () => randomUUID();

/** A closed deal with capital of $75,000 from two investors, funded 2025-06-10. */
async function closedDeal() {
  const deal = await t.openDeal({ companyName: `Co ${requestId()}` });
  const lps = [await t.signed(deal.id, '50000'), await t.signed(deal.id, '25000')];
  for (const c of lps) await t.api().commitments.recordPayment({ commitmentId: c.id, amount: c.amountDue!, receivedOn: '2025-06-10', requestId: requestId() });
  return { deal: await t.api().deals.close({ id: deal.id }), lps };
}
const deploy = (dealId: string, on = '2025-06-11') => t.api().exits.deploy({ dealId, on, requestId: requestId() });
const exit = (dealId: string, over: Partial<Parameters<ReturnType<typeof t.api>['exits']['finalize']>[0]> = {}) =>
  t.api().exits.finalize({ dealId, valuation: '4000000', ownershipPct: '0.05', expenses: '5000', eventDate: '2026-06-10', requestId: requestId(), ...over });
/** Largest investor first, GP last: tests create investors at the same instant, so stored order is arbitrary. */
const ranked = <T extends { capital: string }>(recipients: T[]) => [...recipients].sort((a, b) => money(b.capital).comparedTo(money(a.capital)));
const dealBalances = async (dealId: string) => {
  const rows = await t.db.select({ account: ledgerEntries.account, amount: ledgerEntries.amount }).from(ledgerEntries)
    .innerJoin(journalEntries, eq(journalEntries.id, ledgerEntries.journalEntryId)).where(eq(journalEntries.dealId, dealId));
  return Object.fromEntries([...Map.groupBy(rows, (r) => r.account)].map(([a, l]) => [a, sum(l.map((x) => x.amount)).toFixed(2)]).filter(([, v]) => v !== '0.00'));
};

describe('investing the capital', () => {
  it('moves capital but not fees, once, after closing', async () => {
    const open = await t.openDeal();
    await expectError(deploy(open.id), 'PRECONDITION_FAILED', /Close the deal/);
    const { deal } = await closedDeal();
    await expectError(deploy(deal.id, '2025-06-09'), 'BAD_REQUEST', /cannot be earlier/);
    expect(await deploy(deal.id)).toMatchObject({ deployedOn: '2025-06-11' });
    expect(await dealBalances(deal.id)).toEqual({ CASH: '1500.00', INVESTMENT: '75000.00', LP_CAPITAL: '-75000.00', FEE_INCOME: '-1500.00' });
    await expectError(deploy(deal.id), 'PRECONDITION_FAILED', /already been invested/);
  });
});

describe('exits', () => {
  it('finalizes, pays and closes every account except fees', async () => {
    const { deal, lps } = await closedDeal();
    await expectError(exit(deal.id), 'PRECONDITION_FAILED', /must be invested/);
    await deploy(deal.id);
    const final = await exit(deal.id);
    // Net 195,000: capital 75,000 + pref 6,000 (365 days at 8%) + 114,000 split 80/20.
    expect(final).toMatchObject({ status: 'FINAL', grossProceeds: '200000.00', netProceeds: '195000.00', paidOn: null });
    expect(ranked(final.recipients).map((r) => [r.returnOfCapital, r.preferredReturn, r.residual, r.carriedInterest, r.total])).toEqual([
      ['50000.00', '4000.00', '60800.00', '0.00', '114800.00'],
      ['25000.00', '2000.00', '30400.00', '0.00', '57400.00'],
      ['0.00', '0.00', '0.00', '22800.00', '22800.00'],
    ]);
    expect(await dealBalances(deal.id)).toEqual({ CASH: '196500.00', FEE_INCOME: '-1500.00', DISTRIBUTIONS_PAYABLE: '-195000.00' });
    expect((await t.api().deals.get({ id: deal.id })).status).toBe('EXITED');
    await expectError(exit(deal.id), 'PRECONDITION_FAILED', /already been exited/);

    const pay = (paidOn: string) => t.api().exits.pay({ distributionId: final.id, paidOn, requestId: requestId() });
    await expectError(pay('2026-06-09'), 'BAD_REQUEST', /before the exit/);
    expect(await pay('2026-06-12')).toMatchObject({ status: 'PAID', paidOn: '2026-06-12' });
    expect(await dealBalances(deal.id)).toEqual({ CASH: '1500.00', FEE_INCOME: '-1500.00' });
    await expectError(pay('2026-06-12'), 'PRECONDITION_FAILED', /already been paid/);
    expect((await t.api().treasury.summary()).variance).toBe('0.00');

    // The payout wires then show up on the bank statement.
    const csv = `Date,Description,Amount\n2026-06-13,WIRE OUT ${lps[0]!.paymentReference},-114800.00\n`;
    expect(await t.api().treasury.importStatement({ filename: 'june.csv', csv })).toMatchObject({ duplicates: 1, outgoing: 0 });
  });

  it('pays out once when clicked twice', async () => {
    const { deal } = await closedDeal();
    await deploy(deal.id);
    const { id: distributionId } = await exit(deal.id);
    const results = await Promise.allSettled([1, 2].map(() => t.api().exits.pay({ distributionId, paidOn: '2026-06-12', requestId: requestId() })));
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await dealBalances(deal.id))['DISTRIBUTIONS_PAYABLE']).toBeUndefined();
  });

  it('handles a loss and a total write-off', async () => {
    const [loss, zero] = [await closedDeal(), await closedDeal()];
    await deploy(loss.deal.id);
    await deploy(zero.deal.id);
    const lost = await exit(loss.deal.id, { valuation: '1000000', expenses: '0' }); // 50,000 back on 75,000
    expect(ranked(lost.recipients).map((r) => [r.total, r.t5013.box113, r.t5013.box151])).toEqual([
      ['33333.33', '33333.33', '-16666.67'], ['16666.67', '16666.67', '-8333.33'], ['0.00', '0.00', '0.00'],
    ]);
    const gone = await exit(zero.deal.id, { valuation: '0', expenses: '0' });
    expect(ranked(gone.recipients).map((r) => r.t5013.box151)).toEqual(['-50000.00', '-25000.00', '0.00']);
    expect(await t.api().exits.pay({ distributionId: gone.id, paidOn: '2026-06-12', requestId: requestId() })).toMatchObject({ status: 'PAID' });
    expect(await dealBalances(zero.deal.id)).toEqual({ CASH: '1500.00', FEE_INCOME: '-1500.00' });
  });

  it('rejects impossible exits without changing anything', async () => {
    const { deal } = await closedDeal();
    await deploy(deal.id);
    await expectError(exit(deal.id, { eventDate: '2026-06-16' }), 'BAD_REQUEST', /once it has happened/);
    await expectError(exit(deal.id, { eventDate: '2025-06-10' }), 'BAD_REQUEST', /before the investment/);
    await expectError(exit(deal.id, { expenses: '200000.01' }), 'BAD_REQUEST', /Expenses exceed/);
    await expectError(exit(deal.id, { ownershipPct: '0' }), 'BAD_REQUEST', /greater than zero/);
    expect(await t.api().exits.byDeal({ id: deal.id })).toBeNull();
    expect((await t.api().deals.get({ id: deal.id })).status).toBe('CLOSED');
  });
});

describe('T5013 downloads', () => {
  const download = async (path: string, cookies?: Record<string, string>) => {
    const app = buildApp(t.ctx());
    const response = await app.inject({ url: `/files/${path}`, cookies: cookies ?? (await t.cookie()) });
    await app.close();
    return response;
  };

  it('serves a slip per partner and a CSV that adds up', async () => {
    const { deal, lps } = await closedDeal();
    await deploy(deal.id);
    const final = await exit(deal.id);
    expect(ranked(final.recipients)[0]!.t5013).toEqual({
      box002: '0', box003: 'CAN', box004: '1', box005: '54.000000', box030: '64800.00', box113: '50000.00', box151: '64800.00',
    });
    expect(sum(final.recipients.map((r) => money(r.t5013.box151))).toFixed(2)).toBe('120000.00'); // 195,000 net - 75,000 cost

    for (const recipient of [lps[0]!.id, 'gp']) {
      const pdf = await download(`t5013/${final.id}/${recipient}`);
      expect([pdf.statusCode, pdf.headers['content-type'], pdf.rawPayload.subarray(0, 5).toString()]).toEqual([200, 'application/pdf', '%PDF-']);
    }
    const all = await download(`t5013/${final.id}/all.csv`);
    expect(all.body.trim().split('\r\n')).toHaveLength(4);
    expect(all.body).toContain('"64800.00"');

    const payouts = await t.api().exits.byInvestor({ id: lps[0]!.investorId });
    expect(payouts).toMatchObject([{ commitmentId: lps[0]!.id, total: '114800.00', status: 'FINAL' }]);
    expect(JSON.stringify(payouts)).not.toContain(lps[1]!.investorName);
  });

  it('gives investors their own slip and nothing else', async () => {
    const { deal, lps } = await closedDeal();
    await deploy(deal.id);
    const final = await exit(deal.id);
    const mine = await t.cookie(lps[0]!.investorId);
    const status = async (file: string, cookies = mine) => (await download(file.startsWith('/') ? file.slice(1) : `t5013/${final.id}/${file}`, cookies)).statusCode;
    expect(await status(lps[0]!.id)).toBe(200);
    for (const other of [lps[1]!.id, 'gp', 'all.csv', '/sample-statement.csv']) expect([other, await status(other)]).toEqual([other, 404]);
    for (const file of [lps[0]!.id, 'all.csv', '/sample-statement.csv']) expect([file, await status(file, {} as typeof mine)]).toEqual([file, 401]);
  });

  it('neutralizes spreadsheet formulas in names', async () => {
    const { renderT5013Csv } = await import('../src/tax.ts');
    const { deal } = await closedDeal();
    await deploy(deal.id);
    const final = await exit(deal.id);
    expect(renderT5013Csv({ ...final, recipients: [{ ...final.recipients[0]!, name: '=HYPERLINK("x")' }] })).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('returns 404 for anything unknown', async () => {
    expect((await download(`t5013/${randomUUID()}/gp`)).statusCode).toBe(404);
    expect((await download('t5013/nope/gp')).statusCode).toBe(404);
  });
});
