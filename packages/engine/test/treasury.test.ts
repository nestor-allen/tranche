import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type BankRow, type JournalEntry, type ManualEntry, ZERO, accountBalances, buildT5013Slips, calculateExit, findDuplicates, postDistributionDeclared,
  postDistributionPaid, postExitProceeds, postExpense, postInvestment, postPayment, postRefund, postUnappliedReceipt, postUnappliedRelease, rate, sub, sum,
} from '../src/index.ts';
import { arbMoney, m } from './helpers.ts';

const row = (id: string, amount: string, postedOn: string, description = ''): BankRow => ({ id, amount: m(amount), postedOn, description });
const manual = (id: string, amount: string, postedOn: string, matchKey = 'TR-A'): ManualEntry => ({ id, amount: m(amount), postedOn, matchKey });
const pairs = (map: Map<string, string>) => Object.fromEntries(map);
const nonZero = (entries: JournalEntry[]) =>
  Object.fromEntries([...accountBalances(entries)].filter(([, v]) => !v.isZero()).map(([k, v]) => [k, v.toFixed(2)]));

describe('findDuplicates', () => {
  it('confirms a recorded payment that posts a few days later with mangled punctuation', () => {
    const r = findDuplicates([row('r', '60000', '2026-03-22', 'EFT CEDAR tr a')], [manual('m', '60000', '2026-03-20')]);
    expect(pairs(r.confirmed)).toEqual({ r: 'm' });
  });
  it('treats the window as five days inclusive', () => {
    const check = (date: string) => findDuplicates([row('r', '5', date, 'TR-A')], [manual('m', '5', '2026-03-10')]).confirmed.size;
    expect(['2026-03-05', '2026-03-15', '2026-03-04', '2026-03-16'].map(check)).toEqual([1, 1, 0, 0]);
  });
  it('uses each manual entry once, so a second real wire still counts', () => {
    const r = findDuplicates([row('r1', '5', '2026-03-10', 'TR-A'), row('r2', '5', '2026-03-10', 'TR-A')], [manual('m', '5', '2026-03-10')]);
    expect([pairs(r.confirmed), pairs(r.possible)]).toEqual([{ r1: 'm' }, {}]);
  });
  it('only suggests a duplicate when nothing on the row identifies it', () => {
    const r = findDuplicates([row('r', '5', '2026-03-10', 'WIRE IN')], [manual('m', '5', '2026-03-10')]);
    expect([pairs(r.confirmed), pairs(r.possible)]).toEqual([{}, { r: 'm' }]);
  });
  it('is not fooled by a different reference, amount or direction', () => {
    const rows = [row('ref', '5', '2026-03-10', 'TR-B'), row('cent', '5.01', '2026-03-10', 'TR-A'), row('out', '-5', '2026-03-10', 'TR-A')];
    const r = findDuplicates(rows, [manual('m', '5', '2026-03-10')], ['TR-A', 'TR-B']);
    expect(r.confirmed.size + r.possible.size).toBe(0);
  });
  it('lets a labelled row win over an earlier vague one', () => {
    const r = findDuplicates([row('vague', '5', '2026-03-09', 'WIRE'), row('named', '5', '2026-03-11', 'TR-A')], [manual('m', '5', '2026-03-10')]);
    expect([pairs(r.confirmed), pairs(r.possible)]).toEqual([{ named: 'm' }, {}]);
  });
});

describe('refund and expense postings', () => {
  const on = '2026-03-10';
  const paid = (payment: string) => postPayment({ commitmentId: 'a', allocated: m('25000'), fee: m('500'), receivedBefore: ZERO, payment: m(payment), effectiveOn: on });
  it('returns an overpayment without touching capital', () => {
    const entries = [...paid('25600'), ...postRefund({ commitmentId: 'a', amount: m('100'), from: 'OVERPAYMENT', effectiveOn: on })];
    expect(nonZero(entries)).toEqual({ CASH: '25500.00', LP_CAPITAL: '-25000.00', FEE_INCOME: '-500.00' });
  });
  it('returns a partial deposit, leaving nothing behind', () => {
    const entries = [...paid('10000'), ...postRefund({ commitmentId: 'a', amount: m('10000'), from: 'DEPOSIT', effectiveOn: on })];
    expect(nonZero(entries)).toEqual({});
  });
  it('undoes an unidentified deposit and books a bank fee', () => {
    const entries = [postUnappliedReceipt(m('500'), on), postUnappliedRelease(m('500'), on), postExpense(m('15'), on)];
    expect(nonZero(entries)).toEqual({ EXPENSES: '15.00', CASH: '-15.00' });
  });
});

describe('exit postings and T5013 slips', () => {
  const arbLps = fc.array(arbMoney(1n, 10n ** 9n), { minLength: 1, maxLength: 12 })
    .map((capitals) => capitals.map((capital, i) => ({ commitmentId: `c${i}`, capital, fundedOn: `2024-0${(i % 9) + 1}-15` })));
  const arbTerms = fc.record({
    prefRate: fc.constantFrom('0', '0.08', '0.125'), prefMethod: fc.constantFrom('SIMPLE' as const, 'COMPOUND_ANNUAL' as const),
    carryRate: fc.constantFrom('0', '0.2', '0.333333'), catchUpRate: fc.constantFrom('0', '0.5', '1'),
  }).map((t) => ({ prefMethod: t.prefMethod, prefRate: rate(t.prefRate), carryRate: rate(t.carryRate), catchUpRate: rate(t.catchUpRate) }));

  it('property: gain or loss, the books close to zero and the slips add up to the partnership gain', async () => {
    await fc.assert(
      fc.property(arbMoney(0n, 10n ** 12n), fc.integer({ min: 1, max: 1_000_000 }), fc.integer({ min: 0, max: 100 }), arbTerms, arbLps, (valuation, ppm, expensePct, terms, lps) => {
        const ownershipPct = rate((BigInt(ppm) === 1_000_000n ? '1' : `0.${String(ppm).padStart(6, '0')}`));
        const { grossProceeds: maxGross } = calculateExit({ valuation, ownershipPct, expenses: ZERO, eventDate: '2026-06-30', terms, lps });
        const expenses = m(maxGross.times(expensePct).div(100).toFixed(2, 1)); // rounded down, so never above gross
        const exit = calculateExit({ valuation, ownershipPct, expenses, eventDate: '2026-06-30', terms, lps });
        const capital = sum(lps.map((lp) => lp.capital));
        const on = '2026-06-30';
        const payees = [
          ...exit.lps.map((lp, i) => ({ commitmentId: lp.commitmentId as string | null, capital: lps[i]!.capital, payout: lp.total })),
          { commitmentId: null, capital: ZERO, payout: exit.gp.total },
        ];
        const entries = [
          ...lps.flatMap((lp) => postPayment({ commitmentId: lp.commitmentId, allocated: lp.capital, fee: ZERO, receivedBefore: ZERO, payment: lp.capital, effectiveOn: on })),
          postInvestment(capital, on),
          postExitProceeds(exit.grossProceeds, capital, on),
          ...(expenses.gt(0) ? [postExpense(expenses, on)] : []),
          postDistributionDeclared({ gross: exit.grossProceeds, expenses, payees, effectiveOn: on }),
        ];
        expect((accountBalances(entries).get('DISTRIBUTIONS_PAYABLE') ?? ZERO).negated().eq(exit.netProceeds)).toBe(true);
        const settled = [...entries, ...payees.filter((p) => p.payout.gt(0)).map((p) => postDistributionPaid(p.commitmentId, p.payout, on))];
        expect(nonZero(settled)).toEqual({});

        const slips = buildT5013Slips([
          ...exit.lps.map((lp, i) => ({ commitmentId: lp.commitmentId, capital: lps[i]!.capital, returnOfCapital: lp.returnOfCapital, total: lp.total })),
          { commitmentId: null, capital: ZERO, returnOfCapital: ZERO, total: exit.gp.total },
        ]);
        expect(sum(slips.map((s) => s.box151CapitalGains)).eq(sub(exit.netProceeds, capital))).toBe(true);
        slips.forEach((s, i) => {
          // What a partner received = cost recovered + gain, so their remaining cost base is zero.
          expect(s.box151CapitalGains.plus(payees[i]!.capital).eq(payees[i]!.payout)).toBe(true);
          expect(s.box113NonTaxableDistribution.lte(payees[i]!.capital)).toBe(true);
        });
      }),
      { numRuns: 300 },
    );
  });

  const slipsFor = (total: [string, string], roc: string) => buildT5013Slips([
    { commitmentId: 'a', capital: m('100000'), returnOfCapital: m(roc), total: m(total[0]) },
    { commitmentId: null, capital: ZERO, returnOfCapital: ZERO, total: m(total[1]) },
  ]);
  it('reports preferred return and carry as capital gain', () => {
    const [lp, gp] = slipsFor(['188000', '20000'], '100000');
    expect([lp!.box151CapitalGains.toFixed(2), lp!.box113NonTaxableDistribution.toFixed(2), lp!.box005SharePct, lp!.box002PartnerCode]).toEqual(['88000.00', '100000.00', '81.481481', '0']);
    expect([gp!.box151CapitalGains.toFixed(2), gp!.box005SharePct, gp!.box002PartnerCode]).toEqual(['20000.00', '18.518519', '2']);
  });
  it('reports a loss as negative and handles break-even', () => {
    expect(slipsFor(['60000', '0'], '60000').map((s) => [s.box151CapitalGains.toFixed(2), s.box005SharePct])).toEqual([['-40000.00', '100.000000'], ['0.00', '0.000000']]);
    expect(slipsFor(['100000', '0'], '100000').map((s) => s.box005SharePct)).toEqual(['100.000000', '0.000000']);
  });
});
