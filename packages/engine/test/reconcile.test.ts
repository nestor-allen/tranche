import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type BankRow, type JournalEntry, type ReconcilableCommitment,
  accountBalances, add, money, parseBankAmount, parseBankRow, postPayment, postUnappliedReceipt, postUnappliedRelease, reconcile, sub, sum, ZERO,
} from '../src/index.ts';
import { arbMoney, m } from './helpers.ts';

const commitment = (id: string, over: Partial<ReconcilableCommitment> = {}): ReconcilableCommitment => ({
  id, investorName: `Investor ${id}`, paymentReference: `TR-${id}`, status: 'SIGNED',
  amountDue: m('25500'), alreadyReceived: ZERO, ...over,
});
const row = (id: string, amount: string, description: string, postedOn = '2026-03-02'): BankRow => ({
  id, amount: m(amount), description, postedOn,
});

describe('parsing bank rows', () => {
  it.each([
    ['25500.00', '25500.00'], ['$25,500.00', '25500.00'], ['-40', '-40.00'], ['(1,040.5)', '-1040.50'], [' 7 ', '7.00'],
  ])('%j -> %s', (raw, expected) => expect(parseBankAmount(raw).toFixed(2)).toBe(expected));
  it.each(['', '25,50', '1.234', '12,34.00', '(-5)', '1e3', 'USD 5'])('rejects %j', (raw) => {
    expect(() => parseBankAmount(raw)).toThrow(RangeError);
  });
  it('rejects impossible dates', () => {
    expect(() => parseBankRow({ id: '1', date: '2026-02-30', amount: '1', description: '' })).toThrow(/date/);
  });
});

describe('reconcile', () => {
  it('reconciles a simulated statement with exact, short, over, and unknown deposits', () => {
    const csv = [
      '2026-03-02,"$25,500.00",WIRE IN TR-AAA1 ADA',
      '2026-03-02,24000.00,EFT CREDIT TR AAA2',
      '2026-03-03,25600.00,tr-aaa3 thanks',
      '2026-03-03,500.00,CASH DEPOSIT',
      '2026-03-03,(15.00),WIRE FEE',
    ].map((text, i) => {
      const [, date = '', quoted, plain, description = ''] = /^([^,]+),(?:"([^"]+)"|([^,]+)),(.*)$/.exec(text)!;
      return parseBankRow({ id: `r${i}`, date, amount: quoted ?? plain ?? '', description });
    });
    const report = reconcile(csv, ['AAA1', 'AAA2', 'AAA3', 'AAA4'].map((id) => commitment(id)));

    expect(report.rows.map((r) => r.status)).toEqual(['MATCHED', 'MATCHED', 'MATCHED', 'UNMATCHED', 'IGNORED']);
    expect(report.commitments.map((c) => [c.status, c.variance.toFixed(2), c.fundedOn])).toEqual([
      ['PAID', '0.00', '2026-03-02'],
      ['UNDERPAID', '-1500.00', null],
      ['OVERPAID', '100.00', '2026-03-03'],
      ['UNPAID', '-25500.00', null],
    ]);
    expect(report.totals.incoming.toFixed(2)).toBe('75600.00');
    expect(report.totals.matched.toFixed(2)).toBe('75100.00');
    expect(report.totals.unmatched.toFixed(2)).toBe('500.00');
  });

  it('flags a one-cent variance either way', () => {
    const status = (amount: string) => reconcile([row('r', amount, 'TR-A')], [commitment('A')]).commitments[0]!.status;
    expect([status('25499.99'), status('25500.00'), status('25500.01')]).toEqual(['UNDERPAID', 'PAID', 'OVERPAID']);
  });

  it('adds up partial wires, dating funding by the payment that completed it', () => {
    const rows = [row('late', '5500', 'TR-A', '2026-03-09'), row('early', '10000', 'TR-A', '2026-03-01')]; // newest first
    const report = reconcile(rows, [commitment('A', { alreadyReceived: m('10000') })]);
    expect(report.commitments[0]).toMatchObject({ status: 'PAID', fundedOn: '2026-03-09' });
  });

  it('does not confuse a reference with a longer one', () => {
    const report = reconcile([row('r', '25500', 'WIRE TR-101')], [commitment('10'), commitment('101')]);
    expect(report.rows[0]).toMatchObject({ matches: [{ commitmentId: '101' }] });
  });

  it('splits one wire over several commitments only when it settles them exactly', () => {
    const both = [commitment('A'), commitment('B', { amountDue: m('10000') })];
    const exact = reconcile([row('r', '35500', 'TR-A TR-B')], both);
    expect(exact.commitments.map((c) => c.status)).toEqual(['PAID', 'PAID']);
    const short = reconcile([row('r', '35499.99', 'TR-A TR-B')], both);
    expect(short.rows[0]).toMatchObject({ status: 'NEEDS_REVIEW', reason: 'AMBIGUOUS_SPLIT', candidateIds: ['A', 'B'] });
    expect(short.commitments.every((c) => c.received.isZero())).toBe(true);
  });

  it('never auto-matches on name', () => {
    const investors = [commitment('A', { investorName: 'Zoë Tremblay' }), commitment('B', { investorName: 'Raj Patel' })];
    const report = reconcile([row('1', '25500', 'EFT ZOE TREMBLAY'), row('2', '99', 'EFT RAJ PATEL')], investors);
    expect(report.rows).toMatchObject([
      { status: 'NEEDS_REVIEW', reason: 'NAME_AND_AMOUNT', candidateIds: ['A'] },
      { status: 'NEEDS_REVIEW', reason: 'NAME_ONLY', candidateIds: ['B'] },
    ]);
    expect(report.totals.needsReview.toFixed(2)).toBe('25599.00');
  });

  it.each(['PLEDGED', 'CANCELLED'] as const)('holds a payment referencing a %s commitment', (status) => {
    const report = reconcile([row('r', '25500', 'TR-A')], [commitment('A', { status })]);
    expect(report.rows[0]).toMatchObject({ status: 'NEEDS_REVIEW', reason: 'COMMITMENT_NOT_PAYABLE' });
  });

  it('treats a second wire on a funded commitment as an overpayment', () => {
    const report = reconcile([row('r', '25500', 'TR-A')], [commitment('A', { status: 'FUNDED', alreadyReceived: m('25500') })]);
    expect(report.commitments[0]).toMatchObject({ status: 'OVERPAID', fundedOn: null });
  });

  it('rejects duplicate row ids and references', () => {
    expect(() => reconcile([row('r', '1', ''), row('r', '1', '')], [])).toThrow(/Duplicate/);
    expect(() => reconcile([], [commitment('A'), commitment('B', { paymentReference: 'tr a' })])).toThrow(/Duplicate/);
  });
});

describe('bank to ledger reconciliation', () => {
  const credit = (entries: JournalEntry[], account: Parameters<Map<string, unknown>['get']>[0]) =>
    sub(ZERO, accountBalances(entries).get(account as never) ?? ZERO).toFixed(2);

  it('holds partial payments as deposits, then releases them to capital and fees', () => {
    const base = { commitmentId: 'A', allocated: m('25000'), fee: m('500'), effectiveOn: '2026-03-02' };
    const first = postPayment({ ...base, receivedBefore: ZERO, payment: m('10000') });
    expect(credit(first, 'SUBSCRIPTION_DEPOSITS')).toBe('10000.00');
    expect(credit(first, 'LP_CAPITAL')).toBe('0.00');

    const all = [...first, ...postPayment({ ...base, receivedBefore: m('10000'), payment: m('15600') })];
    expect(credit(all, 'SUBSCRIPTION_DEPOSITS')).toBe('0.00');
    expect(credit(all, 'LP_CAPITAL')).toBe('25000.00');
    expect(credit(all, 'FEE_INCOME')).toBe('500.00');
    expect(credit(all, 'REFUNDS_PAYABLE')).toBe('100.00');
    expect(accountBalances(all).get('CASH')!.toFixed(2)).toBe('25600.00');
  });

  it('moves an unidentified deposit without counting the cash twice', () => {
    const entries = [
      postUnappliedReceipt(m('25500'), '2026-03-02'),
      postUnappliedRelease(m('25500'), '2026-03-04'),
      ...postPayment({
        commitmentId: 'A', allocated: m('25000'), fee: m('500'), receivedBefore: ZERO, payment: m('25500'),
        effectiveOn: '2026-03-04',
      }),
    ];
    expect(accountBalances(entries).get('CASH')!.toFixed(2)).toBe('25500.00');
    expect(credit(entries, 'UNAPPLIED_CASH')).toBe('0.00');
    expect(credit(entries, 'LP_CAPITAL')).toBe('25000.00');
  });

  it('rejects non-positive payments', () => {
    expect(() => postUnappliedReceipt(ZERO, '2026-03-02')).toThrow();
  });

  it('property: for any statement, bank = ledger cash and every investor ties out to $0.00', async () => {
    const arbInvestor = fc.record({ allocated: arbMoney(1n, 10n ** 9n), fee: arbMoney(0n, 10n ** 7n) });
    const arbDeposit = fc.record({
      // 0-7 picks a commitment (or an unknown reference); mixes partials, overpayments and strays
      target: fc.nat(7), amount: arbMoney(1n, 2n * 10n ** 9n), day: fc.integer({ min: 1, max: 28 }),
    });
    await fc.assert(
      fc.property(fc.array(arbInvestor, { minLength: 1, maxLength: 6 }), fc.array(arbDeposit, { maxLength: 25 }), (investors, deposits) => {
        const commitments = investors.map((c, i) => commitment(`K${i}`, { amountDue: add(c.allocated, c.fee) }));
        const rows = deposits.map((d, i) => ({
          id: `r${i}`, amount: d.amount, description: `WIRE TR-K${d.target}`,
          postedOn: `2026-03-${String(d.day).padStart(2, '0')}`,
        }));
        const report = reconcile(rows, commitments);

        const received = new Map(commitments.map((c) => [c.id, ZERO]));
        const entries = report.rows.flatMap((result, i): JournalEntry[] => {
          const { amount, postedOn } = rows[i]!;
          if (result.status !== 'MATCHED') return [postUnappliedReceipt(amount, postedOn)];
          return result.matches.flatMap((match) => {
            const terms = investors[commitments.findIndex((c) => c.id === match.commitmentId)]!;
            const before = received.get(match.commitmentId)!;
            received.set(match.commitmentId, add(before, match.amount));
            return postPayment({ ...terms, commitmentId: match.commitmentId, receivedBefore: before, payment: match.amount, effectiveOn: postedOn });
          });
        });

        const balances = accountBalances(entries);
        expect(sum(balances.values()).isZero()).toBe(true);
        expect((balances.get('CASH') ?? ZERO).eq(sum(deposits.map((d) => d.amount)))).toBe(true);
        report.commitments.forEach((c, i) => {
          const own = entries.flatMap((e) => e.lines).filter((l) => l.commitmentId === c.commitmentId);
          const balance = (account: string) => money(sum(own.filter((l) => l.account === account).map((l) => l.amount)).negated());
          const paid = c.received.gte(c.amountDue);
          expect(balance('LP_CAPITAL').eq(paid ? investors[i]!.allocated : 0)).toBe(true);
          expect(balance('FEE_INCOME').eq(paid ? investors[i]!.fee : 0)).toBe(true);
          expect(balance('SUBSCRIPTION_DEPOSITS').eq(paid ? 0 : c.received)).toBe(true);
          expect(balance('REFUNDS_PAYABLE').eq(paid ? c.variance : 0)).toBe(true);
          expect(c.fundedOn !== null).toBe(paid);
        });
      }),
    );
  });
});
