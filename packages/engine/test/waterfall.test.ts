import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type WaterfallTerms, accruePreferredReturn, calculateExitProceeds, daysBetween, rate, runWaterfall, sum,
} from '../src/index.ts';
import { arbMoney, m } from './helpers.ts';

const terms = (over: Partial<Record<'prefRate' | 'carryRate' | 'catchUpRate', string>> = {}): WaterfallTerms => ({
  prefRate: rate(over.prefRate ?? '0.08'), prefMethod: 'SIMPLE',
  carryRate: rate(over.carryRate ?? '0.20'), catchUpRate: rate(over.catchUpRate ?? '0'),
});
// Two LPs, $100k total, held exactly 365 days: pref is exactly $8,000.
const lps = [
  { commitmentId: 'a', capital: m('75000'), fundedOn: '2025-01-01' },
  { commitmentId: 'b', capital: m('25000'), fundedOn: '2025-01-01' },
];
const run = (netProceeds: string, t = terms()) =>
  runWaterfall({ netProceeds: m(netProceeds), eventDate: '2026-01-01', terms: t, lps });
const tiers = (r: ReturnType<typeof run>) => Object.values(r.totals).map((v) => v.toFixed(2));

describe('runWaterfall', () => {
  // columns: return of capital, pref, GP catch-up, residual to LPs, carried interest
  it.each([
    ['0',         ['0.00', '0.00', '0.00', '0.00', '0.00']],
    ['60000',     ['60000.00', '0.00', '0.00', '0.00', '0.00']],
    ['100000',    ['100000.00', '0.00', '0.00', '0.00', '0.00']],
    ['104000',    ['100000.00', '4000.00', '0.00', '0.00', '0.00']],
    ['108000',    ['100000.00', '8000.00', '0.00', '0.00', '0.00']],
    ['108000.01', ['100000.00', '8000.00', '0.00', '0.01', '0.00']],
    ['208000',    ['100000.00', '8000.00', '0.00', '80000.00', '20000.00']],
  ])('no catch-up, $%s', (net, expected) => expect(tiers(run(net))).toEqual(expected));

  it.each([
    // 100% catch-up is $2,000: 20% of the $10,000 profit paid so far
    ['109000', '1', ['100000.00', '8000.00', '1000.00', '0.00', '0.00']],
    ['110000', '1', ['100000.00', '8000.00', '2000.00', '0.00', '0.00']],
    ['200000', '1', ['100000.00', '8000.00', '2000.00', '72000.00', '18000.00']],
    // 50% catch-up tier is 0.2*8000/(0.5-0.2) = $5,333.33; GP 2666.67, LPs 2666.66
    ['113333.33', '0.5', ['100000.00', '8000.00', '2666.67', '2666.66', '0.00']],
  ])('with catch-up, $%s at %s', (net, catchUpRate, expected) => {
    expect(tiers(run(net, terms({ catchUpRate })))).toEqual(expected);
  });

  it('a completed catch-up leaves the GP with exactly its carry share of all profit', () => {
    for (const catchUpRate of ['1', '0.5', '0.8']) {
      expect(run('200000', terms({ catchUpRate })).gp.total.minus('20000').abs().lte('0.01')).toBe(true);
    }
  });

  it('pays each LP by capital and reports shortfalls', () => {
    const r = run('208000');
    expect(r.lps.map((p) => p.total.toFixed(2))).toEqual(['141000.00', '47000.00']);
    const loss = run('60000');
    expect(loss.lps.map((p) => p.total.toFixed(2))).toEqual(['45000.00', '15000.00']);
    expect(loss.unreturnedCapital.toFixed(2)).toBe('40000.00');
    expect(loss.unpaidPref.toFixed(2)).toBe('8000.00');
  });

  it('accrues pref from each LP\'s own funding date', () => {
    const r = runWaterfall({
      netProceeds: m('30000'), eventDate: '2026-01-01', terms: terms(),
      lps: [
        { commitmentId: 'early', capital: m('10000'), fundedOn: '2025-01-01' },
        { commitmentId: 'late', capital: m('10000'), fundedOn: '2025-10-20' }, // 73 days
      ],
    });
    expect(r.lps.map((p) => p.preferredReturn.toFixed(2))).toEqual(['800.00', '160.00']);
  });

  it('rejects invalid input', () => {
    expect(() => run('-1')).toThrow();
    expect(() => run('1', terms({ carryRate: '1.1' }))).toThrow(/Carry/);
    expect(() => run('1', terms({ catchUpRate: '0.2' }))).toThrow(/Catch-up/);
    expect(() => runWaterfall({ netProceeds: m('1'), eventDate: '2026-01-01', terms: terms(), lps: [] })).toThrow();
    expect(() => runWaterfall({ netProceeds: m('1'), eventDate: '2024-01-01', terms: terms(), lps })).toThrow(/before/);
  });

  const arbTerms = fc
    .record({
      pref: fc.integer({ min: 0, max: 2000 }), carry: fc.integer({ min: 0, max: 5000 }),
      catchUp: fc.option(fc.integer({ min: 5001, max: 10000 })), compound: fc.boolean(),
    })
    .map(({ pref, carry, catchUp, compound }): WaterfallTerms => {
      const bps = (n: number) => rate(`${Math.floor(n / 10000)}.${String(n % 10000).padStart(4, '0')}`);
      return {
        prefRate: bps(pref), carryRate: bps(carry), catchUpRate: bps(catchUp ?? 0),
        prefMethod: compound ? 'COMPOUND_ANNUAL' : 'SIMPLE',
      };
    });
  const arbLps = fc
    .array(fc.record({ capital: arbMoney(1n, 10n ** 9n), month: fc.integer({ min: 1, max: 12 }) }), { minLength: 1, maxLength: 20 })
    .map((list) => list.map(({ capital, month }, i) => ({
      commitmentId: `c${i}`, capital, fundedOn: `2022-${String(month).padStart(2, '0')}-15`,
    })));

  it('property: pays out exactly the proceeds, in strict tier order', async () => {
    await fc.assert(
      fc.property(arbMoney(0n, 4n * 10n ** 10n), arbTerms, arbLps, (netProceeds, t, positions) => {
        const r = runWaterfall({ netProceeds, eventDate: '2026-06-30', terms: t, lps: positions });

        expect(sum([...r.lps.map((p) => p.total), r.gp.total]).eq(netProceeds)).toBe(true);
        expect(sum(Object.values(r.totals)).eq(netProceeds)).toBe(true);
        for (const [tier, key] of [['returnOfCapital', 'returnOfCapital'], ['preferredReturn', 'preferredReturn'], ['residualLp', 'residual']] as const) {
          expect(sum(r.lps.map((p) => p[key])).eq(r.totals[tier])).toBe(true);
        }
        positions.forEach((lp, i) => {
          const p = r.lps[i]!;
          expect(p.returnOfCapital.lte(lp.capital) && p.preferredReturn.lte(p.prefAccrued)).toBe(true);
          expect([p.returnOfCapital, p.preferredReturn, p.residual].every((v) => v.gte(0))).toBe(true);
        });
        // No tier opens before the one above it is full.
        if (r.unreturnedCapital.gt(0)) expect(r.totals.preferredReturn.isZero()).toBe(true);
        if (r.unpaidPref.gt(0)) expect(r.gp.total.isZero() && r.totals.residualLp.isZero()).toBe(true);
        // GP never gets more than its carry share of profit (1 cent per rounded tier).
        const profit = sum([r.totals.preferredReturn, r.totals.residualLp, r.gp.total]);
        expect(r.gp.total.lte(profit.times(t.carryRate).plus('0.02'))).toBe(true);
      }),
      { numRuns: 500 },
    );
  });

  it('property: one more dollar of proceeds never lowers the LP or GP total', async () => {
    await fc.assert(
      fc.property(arbMoney(0n, 4n * 10n ** 10n), arbTerms, arbLps, (netProceeds, t, positions) => {
        const at = (net: typeof netProceeds) => runWaterfall({ netProceeds: net, eventDate: '2026-06-30', terms: t, lps: positions });
        const low = at(netProceeds);
        const high = at(m(netProceeds.plus(1).toFixed(2)));
        expect(high.gp.total.gte(low.gp.total)).toBe(true);
        expect(sum(high.lps.map((p) => p.total)).gte(sum(low.lps.map((p) => p.total)))).toBe(true);
      }),
    );
  });
});

describe('preferred return accrual', () => {
  const accrue = (method: 'SIMPLE' | 'COMPOUND_ANNUAL', to: string) =>
    accruePreferredReturn(m('100000'), rate('0.08'), method, '2025-01-01', to).toFixed(2);
  it('is zero on day zero', () => expect(accrue('SIMPLE', '2025-01-01')).toBe('0.00'));
  it('simple: two 365-day years', () => expect(accrue('SIMPLE', '2027-01-01')).toBe('16000.00'));
  it('compound: two 365-day years', () => expect(accrue('COMPOUND_ANNUAL', '2027-01-01')).toBe('16640.00'));
  it('compound: simple interest over the part-year', () => {
    // 108000 * 0.08 * 73/365 = 1728
    expect(accrue('COMPOUND_ANNUAL', '2026-03-15')).toBe('9728.00');
  });
  it('counts the leap day', () => expect(daysBetween('2024-02-28', '2024-03-01')).toBe(2));
});

describe('calculateExitProceeds', () => {
  it('takes the ownership share, rounds to the cent, then deducts expenses', () => {
    const { gross, net } = calculateExitProceeds(m('10000000.10'), rate('0.033333'), m('5000'));
    expect(gross.toFixed(2)).toBe('333330.00');
    expect(net.toFixed(2)).toBe('328330.00');
  });
  it('rejects impossible ownership and expenses above proceeds', () => {
    expect(() => calculateExitProceeds(m('1'), rate('1.01'), m('0'))).toThrow(/Ownership/);
    expect(() => calculateExitProceeds(m('1'), rate('0'), m('0'))).toThrow(/Ownership/);
    expect(() => calculateExitProceeds(m('100'), rate('0.1'), m('10.01'))).toThrow(/Expenses/);
  });
});
