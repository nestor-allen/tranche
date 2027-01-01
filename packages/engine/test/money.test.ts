import { describe, expect, it } from 'vitest';
import { add, formatCad, money, rate, roundToCents, toAmountString, Decimal } from '../src/index.ts';

describe('money', () => {
  it('avoids binary floating point error', () => {
    expect(add(money('0.10'), money('0.20')).eq('0.30')).toBe(true);
  });
  it('accepts NUMERIC(19,4) strings from Postgres', () => {
    expect(toAmountString(money('25000.0000'))).toBe('25000.00');
  });
  it('rejects JavaScript numbers at runtime', () => {
    expect(() => money(0.1 as never)).toThrow(TypeError);
    expect(() => rate(0.1 as never)).toThrow(TypeError);
  });
  it.each(['', 'abc', '1e5', '1,000.00', ' 1', 'NaN', 'Infinity', '.5'])('rejects %j', (bad) => {
    expect(() => money(bad)).toThrow(RangeError);
  });
  it('rejects fractional cents and out-of-range amounts instead of rounding', () => {
    expect(() => money('1.005')).toThrow(/Fractional/);
    expect(() => money('1000000000000000.00')).toThrow(/range/);
    expect(toAmountString(money('999999999999999.99'))).toBe('999999999999999.99');
  });
  it('rounds half-up, away from zero', () => {
    expect(roundToCents(new Decimal('1.005')).toFixed(2)).toBe('1.01');
    expect(roundToCents(new Decimal('1.00499')).toFixed(2)).toBe('1.00');
    expect(roundToCents(new Decimal('-1.005')).toFixed(2)).toBe('-1.01');
  });
  it('formats CAD', () => {
    expect(formatCad(money('1234567.5'))).toBe('$1,234,567.50');
    expect(formatCad(money('-100'))).toBe('-$100.00');
    expect(formatCad(money('0'))).toBe('$0.00');
  });
});
