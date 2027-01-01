import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  Decimal, internalRateOfReturn, isQuarterEnd, previousQuarterEnd, quarterLabel, rate, returnMultiple, runwayMonths, sum, valueHolding,
} from '../src/index.ts';
import { arbMoney, m } from './helpers.ts';

const terms = { prefRate: rate('0.08'), prefMethod: 'SIMPLE' as const, carryRate: rate('0.2'), catchUpRate: rate('0') };
const lps = [
  { commitmentId: 'a', capital: m('50000'), fundedOn: '2025-06-10' },
  { commitmentId: 'b', capital: m('25000'), fundedOn: '2025-06-10' },
];
const irr = (...flows: [on: string, amount: string][]) => internalRateOfReturn(flows.map(([on, amount]) => ({ on, amount: m(amount) })))?.toFixed() ?? null;

describe('valuing a holding', () => {
  it('stays at cost, with no carry, until something prices it', () => {
    const held = valueHolding({ valuation: null, asOf: '2026-06-10', terms, lps });
    expect([held.fairValue.toFixed(2), held.gp.total.toFixed(2), ...held.lps.map((l) => l.total.toFixed(2))]).toEqual(['75000.00', '0.00', '50000.00', '25000.00']);
  });

  it('matches the exit waterfall at the same price', () => {
    const held = valueHolding({ valuation: { companyValue: m('3900000'), ownershipPct: rate('0.05') }, asOf: '2026-06-10', terms, lps });
    // 195,000: capital 75,000 + pref 6,000 + 114,000 split 80/20.
    expect([held.fairValue.toFixed(2), held.gp.total.toFixed(2), ...held.lps.map((l) => l.total.toFixed(2))]).toEqual(['195000.00', '22800.00', '114800.00', '57400.00']);
  });

  it('handles a write-off', () => {
    const held = valueHolding({ valuation: { companyValue: m('0'), ownershipPct: rate('0.05') }, asOf: '2026-06-10', terms, lps });
    expect(held.fairValue.isZero() && held.lps.every((l) => l.total.isZero())).toBe(true);
  });

  it('property: investor values plus carry equal fair value', async () => {
    await fc.assert(fc.property(arbMoney(0n, 10_000_000_000n), fc.integer({ min: 1, max: 1_000_000 }), (companyValue, millionths) => {
      const held = valueHolding({ valuation: { companyValue, ownershipPct: rate(new Decimal(millionths).div(1_000_000)) }, asOf: '2027-01-15', terms, lps });
      expect(sum([...held.lps.map((l) => l.total), held.gp.total]).eq(held.fairValue)).toBe(true);
    }));
  });
});

describe('internal rate of return', () => {
  it('matches returns worked out by hand', () => {
    expect(irr(['2025-01-01', '-100'], ['2026-01-01', '110'])).toBe('0.1');
    expect(irr(['2023-01-01', '-100'], ['2024-12-31', '121'])).toBe('0.1'); // 730 days
    expect(irr(['2025-01-01', '-100'], ['2026-01-01', '50'])).toBe('-0.5');
    expect(irr(['2025-01-01', '-100'], ['2026-01-01', '100'])).toBe('0');
    expect(irr(['2023-01-01', '-100'], ['2024-01-01', '60'], ['2024-12-31', '72'])).toBe('0.2'); // 60/1.2 + 72/1.44 = 100
    expect(irr(['2025-01-01', '-100'], ['2026-01-01', '100000'])).toBe('999');
  });

  it('does not annualize less than a year, and reports a total loss as -100%', () => {
    expect(irr(['2025-01-01', '-100'], ['2025-12-31', '150'])).toBeNull();
    expect(irr(['2025-01-01', '-100'], ['2026-01-01', '0'])).toBe('-1');
    expect(irr(['2025-01-01', '100'], ['2026-06-01', '50'])).toBeNull();
    expect(irr()).toBeNull();
  });

  it('property: discounting at the result brings the flows back to zero', async () => {
    const day = fc.integer({ min: 0, max: 1500 });
    const on = (days: number) => new Date(Date.UTC(2020, 0, 1) + days * 86_400_000).toISOString().slice(0, 10);
    await fc.assert(fc.property(fc.array(fc.tuple(day, arbMoney(100_000n, 100_000_000n)), { minLength: 1, maxLength: 5 }), arbMoney(10_000_000n, 1_000_000_000n), (paid, value) => {
      const flows = [...paid.map(([d, amount]) => ({ days: d, amount: amount.neg() })), { days: 2000, amount: value as Decimal }];
      const result = internalRateOfReturn(flows.map((f) => ({ on: on(f.days), amount: m(f.amount.toFixed(2)) })))!;
      const start = Math.min(...flows.map((f) => f.days));
      const at = (r: Decimal) => flows.reduce((t, f) => t.plus(f.amount.times(r.plus(1).pow(new Decimal(start - f.days).div(365)))), new Decimal(0));
      // The root lies within half a unit of the sixth decimal.
      expect(at(result.minus('0.000001')).gte(0) && at(result.plus('0.000001')).lte(0)).toBe(true);
    }), { numRuns: 60 });
  });
});

it('reports multiples and runway', () => {
  expect(returnMultiple(m('114800'), m('51000'))?.toFixed()).toBe('2.251');
  expect(returnMultiple(m('5'), m('0'))).toBeNull();
  expect(runwayMonths(m('1000000'), m('85000'))).toBe(11);
  expect(runwayMonths(m('1000000'), m('0'))).toBeNull();
});

it('knows quarter ends', () => {
  expect(['2026-03-31', '2026-06-30', '2026-09-30', '2026-12-31'].every(isQuarterEnd)).toBe(true);
  expect(['2026-03-30', '2026-04-30', '2026-12-30'].some(isQuarterEnd)).toBe(false);
  expect(['2027-01-01', '2026-12-31', '2026-04-01', '2026-03-31'].map(previousQuarterEnd)).toEqual(['2026-12-31', '2026-09-30', '2026-03-31', '2025-12-31']);
  expect(quarterLabel('2026-12-31')).toBe('Q4 2026');
});
