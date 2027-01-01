import { randomUUID } from 'node:crypto';
import { bankTransactions, ledgerEntries } from '@tranche/db';
import { money, sub, sum } from '@tranche/engine';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createCaller } from '../src/router.ts';
import { expectError, useApi } from './helpers.ts';

const t = useApi();
const csv = (...rows: string[]) => ['Date,Description,Amount', ...rows].join('\n');
const load = (text: string) => t.api().treasury.importStatement({ filename: 'bank.csv', csv: text });
const pay = (commitmentId: string, amount: string, receivedOn = '2026-06-10') =>
  t.api().commitments.recordPayment({ commitmentId, amount, receivedOn, requestId: randomUUID() });
const refund = (commitmentId: string, amount: string, paidOn = '2026-06-12') =>
  t.api().commitments.refund({ commitmentId, amount, paidOn, requestId: randomUUID() });
const get = async (c: { id: string; dealId: string }) => (await t.api().commitments.byDeal({ id: c.dealId })).find((x) => x.id === c.id)!;
const find = async (description: string) => (await t.api().treasury.transactions()).find((x) => x.description === description)!;
const balances = async (commitmentId: string) => {
  const rows = await t.db.select().from(ledgerEntries).where(eq(ledgerEntries.commitmentId, commitmentId));
  return Object.fromEntries([...Map.groupBy(rows, (r) => r.account)].map(([a, lines]) => [a, sum(lines.map((l) => l.amount)).toFixed(2)]).filter(([, v]) => v !== '0.00'));
};
let memo = 0;
const unique = (label: string) => `${label} ${++memo}`;

// Whatever a test did, the ledger must still agree with the bank to the cent.
afterEach(async () => {
  expect((await t.api().treasury.summary()).variance).toBe('0.00');
});

describe('importing a statement', () => {
  it('books exact references and funds the commitment on the wire date', async () => {
    const c = await t.signed((await t.openDeal()).id);
    expect(await load(csv(`2026-06-09,WIRE ${c.paymentReference},"$25,500.00"`))).toMatchObject({ matched: 1, duplicates: 0 });
    expect(await get(c)).toMatchObject({ status: 'FUNDED', fundedOn: '2026-06-09', paymentStatus: 'PAID' });
  });

  it('refuses the same file twice', async () => {
    const text = csv(`2026-06-01,${unique('ONCE')},5.00`);
    await load(text);
    await expectError(load(text), 'CONFLICT', /already imported on 2026-06-15/);
  });

  it('skips rows an overlapping statement already had, but keeps identical twins in one file', async () => {
    const d = unique('E-TRANSFER');
    expect(await load(csv(`2026-06-01,${d},5.00`, `2026-06-01,${d},5.00`))).toMatchObject({ unmatched: 2, alreadyImported: 0 });
    expect(await load(csv(`2026-06-01,${d.toLowerCase()},$5.00`, `2026-06-01,${d},5`, `2026-06-02,${d},5.00`))).toMatchObject({ unmatched: 1, alreadyImported: 2 });
  });

  it('skips shared rows even when overlapping statements are imported at the same time', async () => {
    const d = unique('OVERLAP');
    let second: Promise<PromiseSettledResult<unknown>[]> | undefined;
    await t.db.transaction(async (tx) => {
      await createCaller({ ...t.ctx(), db: tx }).treasury.importStatement({ filename: 'a.csv', csv: csv(`2026-06-01,${d},5`) });
      second = Promise.allSettled([load(csv(`2026-06-01,${d},5`, `2026-06-02,${d},6`))]);
      await Promise.race([second, new Promise((resolve) => setTimeout(resolve, 300))]);
    });
    expect((await second)?.[0]).toMatchObject({ status: 'fulfilled', value: { alreadyImported: 1, unmatched: 1 } });
  });

  it('reports unreadable rows with their line numbers and imports the rest', async () => {
    const d = unique('OK');
    const text = `\ufeffAccount 123\r\n\r\nDate,Details,Withdrawals,Deposits\r\n06/01/2026,${d},,5.00\r\n2026-02-30,BAD DATE,,5.00\r\n2026-06-01,BAD AMOUNT,,N/A\r\n2026-06-01,BOTH,1,2\r\n2026-06-16,FUTURE,,5.00\r\n`;
    const result = await load(text);
    expect(result).toMatchObject({ unmatched: 1 });
    expect(result.rejected.map((r) => r.line)).toEqual([5, 6, 7, 8]);
    expect((await find(d)).postedOn).toBe('2026-06-01');
  });

  it('rejects a file with no usable header', async () => {
    await expectError(load('hello,world\n1,2'), 'BAD_REQUEST', /header row/);
  });

  it('writes nothing when it fails part way', async () => {
    const before = (await t.db.select().from(bankTransactions)).length;
    const c = await t.signed((await t.openDeal()).id);
    // The third clock read is the FUNDED audit event, after the wire, match and ledger are written.
    let calls = 0;
    const flaky = { ...t.ctx(), now: () => { if (++calls > 2) throw new Error('clock'); return new Date('2026-06-15T16:00:00Z'); } };
    const { importStatement } = await import('../src/services/treasury.ts');
    await expect(importStatement(flaky, { filename: 'x', csv: csv(`2026-06-09,${c.paymentReference},25500`) })).rejects.toThrow('clock');
    expect(await t.db.select().from(bankTransactions)).toHaveLength(before);
    expect(await get(c)).toMatchObject({ status: 'SIGNED', received: '0.00' });
  });
});

describe('payments recorded by hand and the statement', () => {
  it('links the statement row instead of counting the wire twice', async () => {
    const c = await t.signed((await t.openDeal()).id);
    await pay(c.id, '25500', '2026-06-08');
    const row = `EFT ${c.paymentReference.replace('-', ' ').toLowerCase()}`;
    expect(await load(csv(`2026-06-10,${row},25500`))).toMatchObject({ duplicates: 1, matched: 0 });
    expect(await get(c)).toMatchObject({ received: '25500.00', paymentStatus: 'PAID', fundedOn: '2026-06-08' });
    expect((await find(row)).status).toBe('DUPLICATE');
  });

  it('still counts a second real wire for the same amount', async () => {
    const c = await t.signed((await t.openDeal()).id);
    await pay(c.id, '10000', '2026-06-08');
    expect(await load(csv(`2026-06-08,${c.paymentReference},10000`, `2026-06-09,${c.paymentReference},10000`))).toMatchObject({ duplicates: 1, matched: 1 });
    expect((await get(c)).received).toBe('20000.00');
  });

  it('asks when the row has no reference, then removes it once confirmed', async () => {
    const c = await t.signed((await t.openDeal()).id);
    await pay(c.id, '12345.67', '2026-06-08');
    const d = unique('WIRE IN');
    await load(csv(`2026-06-09,${d},12345.67`));
    const flagged = await find(d);
    expect(flagged).toMatchObject({ status: 'NEEDS_REVIEW', reviewReason: 'POSSIBLE_DUPLICATE' });
    const before = await t.api().treasury.summary();
    await t.api().treasury.confirmDuplicate({ transactionId: flagged.id });
    expect((await find(d)).status).toBe('DUPLICATE');
    expect(sub(money(before.bank), money((await t.api().treasury.summary()).bank)).toFixed(2)).toBe('12345.67');
    await expectError(t.api().treasury.confirmDuplicate({ transactionId: flagged.id }), 'PRECONDITION_FAILED', /already been dealt with/);
  });

  it('works in the other order: recording after the import is refused', async () => {
    const c = await t.signed((await t.openDeal()).id);
    await load(csv(`2026-06-09,${c.paymentReference},10000`));
    await expectError(pay(c.id, '10000'), 'CONFLICT', /already booked from an imported statement/);
    const d = unique('NO REFERENCE');
    await load(csv(`2026-06-09,${d},777.77`));
    await expectError(pay(c.id, '777.77'), 'CONFLICT', /waiting for review/);
    expect((await get(c)).received).toBe('10000.00');
  });

  it('never double-counts when the import and the manual entry race', async () => {
    const c = await t.signed((await t.openDeal()).id);
    await Promise.allSettled([load(csv(`2026-06-09,${c.paymentReference},25500`)), pay(c.id, '25500', '2026-06-09')]);
    expect(await get(c)).toMatchObject({ status: 'FUNDED', received: '25500.00', variance: '0.00' });
  });
});

describe('review queue', () => {
  it('assigns an unidentified deposit, in parts if needed', async () => {
    const deal = await t.openDeal();
    const [a, b] = [await t.signed(deal.id), await t.signed(deal.id)];
    const d = unique('COMBINED WIRE');
    await load(csv(`2026-06-09,${d},51000`));
    const { id: transactionId } = await find(d);
    await t.api().treasury.assign({ transactionId, commitmentId: a.id, amount: '25500' });
    expect(await find(d)).toMatchObject({ status: 'NEEDS_REVIEW', remaining: '25500.00' });
    await expectError(t.api().treasury.assign({ transactionId, commitmentId: b.id, amount: '25500.01' }), 'BAD_REQUEST', /Only 25500\.00/);
    await t.api().treasury.assign({ transactionId, commitmentId: b.id });
    expect(await find(d)).toMatchObject({ status: 'MATCHED', remaining: '0.00' });
    expect([(await get(a)).status, (await get(b)).status]).toEqual(['FUNDED', 'FUNDED']);
  });

  it('holds a payment for an unsigned pledge and refuses to assign it early', async () => {
    const deal = await t.openDeal();
    const c = await t.api().commitments.pledge({ dealId: deal.id, investorId: (await t.newInvestor()).id, amount: '5000' });
    await load(csv(`2026-06-09,${c.paymentReference},5100`));
    const held = await find(c.paymentReference);
    expect(held).toMatchObject({ reviewReason: 'COMMITMENT_NOT_PAYABLE', suggestedCommitmentIds: [c.id] });
    await expectError(t.api().treasury.assign({ transactionId: held.id, commitmentId: c.id }), 'PRECONDITION_FAILED', /signed commitment/);
    expect((await find(c.paymentReference)).status).toBe('NEEDS_REVIEW');
  });

  it('books a bank fee, and only money out', async () => {
    const [fee, deposit] = [unique('WIRE FEE'), unique('DEPOSIT')];
    await load(csv(`2026-06-09,${fee},(15.00)`, `2026-06-09,${deposit},3`));
    expect((await t.api().treasury.summary()).unbookedOut).toBe('-15.00');
    await t.api().treasury.bookExpense({ transactionId: (await find(fee)).id });
    expect((await t.api().treasury.summary()).unbookedOut).toBe('0.00');
    await expectError(t.api().treasury.bookExpense({ transactionId: (await find(deposit)).id }), 'PRECONDITION_FAILED', /money out/);
  });
});

describe('refunds', () => {
  it('pays back an overpayment and no more', async () => {
    const c = await t.signed((await t.openDeal()).id);
    expect(await pay(c.id, '25600')).toMatchObject({ refundable: '100.00' });
    await expectError(refund(c.id, '100.01'), 'BAD_REQUEST', /At most \$100\.00/);
    expect(await refund(c.id, '100')).toMatchObject({ status: 'FUNDED', paymentStatus: 'PAID', refundable: '0.00', received: '25500.00' });
    expect(await balances(c.id)).toEqual({ CASH: '25500.00', LP_CAPITAL: '-25000.00', FEE_INCOME: '-500.00' });
    await expectError(refund(c.id, '1'), 'BAD_REQUEST', /nothing to refund/);
  });

  it('lets a part-paid commitment be cancelled once its deposit is returned', async () => {
    const c = await t.signed((await t.openDeal()).id);
    await pay(c.id, '10000');
    const cancel = () => t.api().commitments.cancel({ id: c.id, reason: 'Withdrew' });
    await expectError(cancel(), 'PRECONDITION_FAILED', /refunded/);
    await refund(c.id, '9999.99');
    await expectError(cancel(), 'PRECONDITION_FAILED', /refunded/);
    await refund(c.id, '0.01');
    expect(await cancel()).toMatchObject({ status: 'CANCELLED', received: '0.00' });
    expect(await balances(c.id)).toEqual({});
  });

  it('can still be funded after a refund, dated by the payment that stuck', async () => {
    const c = await t.signed((await t.openDeal()).id);
    await pay(c.id, '10000', '2026-06-01');
    await refund(c.id, '10000', '2026-06-03');
    expect(await pay(c.id, '25500', '2026-06-05')).toMatchObject({ status: 'FUNDED', fundedOn: '2026-06-05' });
  });

  it('recognizes the refund on the next statement, and uses one already imported', async () => {
    const c = await t.signed((await t.openDeal()).id);
    await pay(c.id, '25600', '2026-06-01');
    await refund(c.id, '60', '2026-06-08');
    expect(await load(csv(`2026-06-09,REFUND ${c.paymentReference},-60`))).toMatchObject({ duplicates: 1 });
    const d = `OUT ${c.paymentReference}`;
    await load(csv(`2026-06-10,${d},-40`));
    expect((await find(d)).status).toBe('IGNORED');
    const count = (await t.api().treasury.transactions()).length;
    expect(await refund(c.id, '40', '2026-06-10')).toMatchObject({ refundable: '0.00' });
    expect((await find(d)).status).toBe('MATCHED');
    expect(await t.api().treasury.transactions()).toHaveLength(count);
  });
});
