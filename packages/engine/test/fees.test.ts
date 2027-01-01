import { describe, expect, it } from 'vitest';
import { calculateAmountDue, calculateFee, rate } from '../src/index.ts';
import { m } from './helpers.ts';

describe('fees', () => {
  it('charges on top of the commitment', () => {
    const { fee, amountDue } = calculateAmountDue(m('25000'), { type: 'PERCENT', rate: rate('0.02'), years: 1 });
    expect(fee.toFixed(2)).toBe('500.00');
    expect(amountDue.toFixed(2)).toBe('25500.00');
  });
  it('multiplies prepaid years before rounding', () => {
    // 33.33 * 0.0175 = 0.583275/yr; 5 years = 2.916375, not 5 * 0.58 = 2.90
    expect(calculateFee(m('33.33'), { type: 'PERCENT', rate: rate('0.0175'), years: 5 }).toFixed(2)).toBe('2.92');
  });
  it('rounds a half cent up', () => {
    expect(calculateFee(m('0.50'), { type: 'PERCENT', rate: rate('0.01'), years: 1 }).toFixed(2)).toBe('0.01');
  });
  it('supports flat and no fee', () => {
    expect(calculateFee(m('10000'), { type: 'FLAT', amount: m('750') }).toFixed(2)).toBe('750.00');
    expect(calculateFee(m('10000'), { type: 'NONE' }).toFixed(2)).toBe('0.00');
  });
  it('charges nothing on a zero allocation', () => {
    expect(calculateFee(m('0'), { type: 'FLAT', amount: m('750') }).isZero()).toBe(true);
  });
  it('rejects invalid terms', () => {
    expect(() => calculateFee(m('1'), { type: 'PERCENT', rate: rate('0.02'), years: 0 })).toThrow();
    expect(() => calculateFee(m('1'), { type: 'PERCENT', rate: rate('0.02'), years: 1.5 })).toThrow();
    expect(() => calculateFee(m('-1'), { type: 'NONE' })).toThrow();
    expect(() => rate('-0.02')).toThrow();
  });
});
