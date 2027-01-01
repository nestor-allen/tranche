import { type Decimal, type Money, ZERO, add, assertNonNegative, roundToCents } from './money.ts';

export type FeeTerms =
  | { type: 'NONE' }
  /** Fixed participation fee per investor. */
  | { type: 'FLAT'; amount: Money }
  /** Percentage of the allocated amount, prepaid at closing for `years` years. */
  | { type: 'PERCENT'; rate: Decimal; years: number };

export function calculateFee(allocated: Money, terms: FeeTerms): Money {
  assertNonNegative(allocated, 'Allocated amount');
  if (allocated.isZero()) return ZERO; // scaled back to nothing: no participation, no fee
  switch (terms.type) {
    case 'NONE':
      return ZERO;
    case 'FLAT':
      assertNonNegative(terms.amount, 'Flat fee');
      return terms.amount;
    case 'PERCENT':
      if (!Number.isInteger(terms.years) || terms.years < 1) {
        throw new RangeError(`Fee years must be a positive integer: ${terms.years}`);
      }
      if (terms.rate.lt(0)) throw new RangeError('Fee rate cannot be negative');
      return roundToCents(allocated.times(terms.rate).times(terms.years));
  }
}

/** Fees are charged on top of the commitment, so the full allocation gets invested. */
export function calculateAmountDue(allocated: Money, terms: FeeTerms): { fee: Money; amountDue: Money } {
  const fee = calculateFee(allocated, terms);
  return { fee, amountDue: add(allocated, fee) };
}
