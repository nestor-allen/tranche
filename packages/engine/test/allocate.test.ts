import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Decimal, allocateDeal, allocateProRata, sum } from '../src/index.ts';
import { arbMoney, m, strings } from './helpers.ts';

const shares = (...weights: string[]) => weights.map((w, i) => ({ id: `c${i}`, weight: new Decimal(w) }));

describe('allocateProRata', () => {
  it('splits $100 three ways without losing a cent', () => {
    expect(strings(allocateProRata(m('100'), shares('1', '1', '1')).values())).toEqual(['33.34', '33.33', '33.33']);
  });
  it('gives the spare cent to the largest remainder, not the first investor', () => {
    // exact shares: 1.4286 / 8.5714
    expect(strings(allocateProRata(m('10'), shares('1', '6')).values())).toEqual(['1.43', '8.57']);
    // exact shares of 1 cent: 0.2 / 0.3 / 0.5
    expect(strings(allocateProRata(m('0.01'), shares('2', '3', '5')).values())).toEqual(['0.00', '0.00', '0.01']);
  });
  it('breaks exact ties by id whatever the input order', () => {
    const tied = shares('1', '1', '1');
    for (const order of [tied, [...tied].reverse(), [tied[1]!, tied[2]!, tied[0]!]]) {
      const result = allocateProRata(m('100'), order);
      expect(['c0', 'c1', 'c2'].map((id) => result.get(id)!.toFixed(2))).toEqual(['33.34', '33.33', '33.33']);
    }
  });
  it('handles zero totals and zero weights', () => {
    expect(strings(allocateProRata(m('0'), shares('0', '0')).values())).toEqual(['0.00', '0.00']);
    expect(strings(allocateProRata(m('5'), shares('0', '1')).values())).toEqual(['0.00', '5.00']);
    expect(() => allocateProRata(m('5'), shares('0'))).toThrow(/zero weight/);
    expect(() => allocateProRata(m('5'), [])).toThrow(/zero weight/);
  });
  it('rejects negative inputs and duplicate ids', () => {
    expect(() => allocateProRata(m('-1'), shares('1'))).toThrow();
    expect(() => allocateProRata(m('1'), shares('-1', '3'))).toThrow();
    expect(() => allocateProRata(m('1'), [...shares('1'), ...shares('1')])).toThrow(/Duplicate/);
  });

  const arbShares = fc
    .array(arbMoney(1n, 10n ** 16n), { minLength: 1, maxLength: 40 })
    .map((weights) => weights.map((weight, i) => ({ id: `c${i}`, weight })));

  it('property: parts sum exactly and each is within one cent of its exact share', async () => {
    await fc.assert(
      fc.property(arbMoney(0n, 10n ** 16n), arbShares, (total, parties) => {
        const result = allocateProRata(total, parties);
        expect(sum(result.values()).eq(total)).toBe(true);
        const weight = sum(parties.map((p) => p.weight));
        for (const p of parties) {
          const exact = total.times(p.weight).div(weight);
          expect(result.get(p.id)!.minus(exact).abs().lt('0.01')).toBe(true);
        }
      }),
    );
  });
  it('property: result does not depend on input order', async () => {
    await fc.assert(
      fc.property(arbMoney(0n, 10n ** 12n), arbShares, (total, parties) => {
        const forward = allocateProRata(total, parties);
        const backward = allocateProRata(total, [...parties].reverse());
        for (const p of parties) expect(backward.get(p.id)!.eq(forward.get(p.id)!)).toBe(true);
      }),
    );
  });
});

describe('allocateDeal', () => {
  const pledges = [{ id: 'a', amount: m('50000') }, { id: 'b', amount: m('25000') }, { id: 'c', amount: m('75000') }];
  it('accepts everyone in full when under target', () => {
    expect(strings(allocateDeal(m('200000'), pledges).values())).toEqual(['50000.00', '25000.00', '75000.00']);
  });
  it('scales back pro-rata when oversubscribed', () => {
    expect(strings(allocateDeal(m('100000'), pledges).values())).toEqual(['33333.33', '16666.67', '50000.00']);
  });
  it('property: fills min(target, pledged) and never exceeds a pledge', async () => {
    await fc.assert(
      fc.property(arbMoney(1n, 10n ** 9n), fc.array(arbMoney(1n, 10n ** 9n), { minLength: 1, maxLength: 30 }), (target, amounts) => {
        const list = amounts.map((amount, i) => ({ id: `p${i}`, amount }));
        const result = allocateDeal(target, list);
        const pledged = sum(amounts);
        expect(sum(result.values()).eq(pledged.lt(target) ? pledged : target)).toBe(true);
        for (const p of list) expect(result.get(p.id)!.lte(p.amount)).toBe(true);
      }),
    );
  });
});
