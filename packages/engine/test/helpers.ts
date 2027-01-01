import * as fc from 'fast-check';
import { type Money, money } from '../src/index.ts';

export const m = (value: string): Money => money(value);

/** Arbitrary whole-cent amounts, generated as bigint so no float is ever involved. */
export const arbMoney = (minCents: bigint, maxCents: bigint): fc.Arbitrary<Money> =>
  fc.bigInt({ min: minCents, max: maxCents }).map((cents) => {
    const digits = cents.toString().padStart(3, '0');
    return money(`${digits.slice(0, -2)}.${digits.slice(-2)}`);
  });

export const strings = (values: Iterable<Money>): string[] => [...values].map((v) => v.toFixed(2));
