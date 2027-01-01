import { type Decimal, Decimal as D, type Money, assertNonNegative, min, money, sum } from './money.ts';

export interface Share {
  id: string;
  weight: Decimal;
}

export type Allocation = Map<string, Money>;

/**
 * Splits `total` in proportion to weights so the parts sum to it exactly.
 *
 * Largest-remainder method: everyone gets their share floored to the cent, then
 * leftover cents go to the largest discarded fractions. Ties break on id, so the
 * result never depends on input order.
 */
export function allocateProRata(total: Money, shares: readonly Share[]): Allocation {
  assertNonNegative(total, 'Total');
  if (new Set(shares.map((s) => s.id)).size !== shares.length) {
    throw new Error('Duplicate id in allocation');
  }
  for (const s of shares) {
    if (!s.weight.isFinite() || s.weight.lt(0)) throw new RangeError(`Invalid weight for ${s.id}`);
  }

  const totalWeight = shares.reduce((acc, s) => acc.plus(s.weight), new D(0));
  if (totalWeight.isZero()) {
    if (!total.isZero()) throw new RangeError('Cannot allocate a positive amount across zero weight');
    return new Map(shares.map((s) => [s.id, total]));
  }

  const totalCents = total.times(100);
  const parts = shares.map((s) => {
    const numerator = totalCents.times(s.weight);
    const cents = numerator.divToInt(totalWeight);
    // Integer quotient and remainder avoid comparing truncated decimal expansions.
    return { id: s.id, cents, remainder: numerator.minus(cents.times(totalWeight)) };
  });

  const assigned = parts.reduce((acc, p) => acc.plus(p.cents), new D(0));
  const leftover = totalCents.minus(assigned).toNumber(); // a count of cents, always < shares.length
  const winners = new Set(
    [...parts]
      .sort((a, b) => b.remainder.comparedTo(a.remainder) || (a.id < b.id ? -1 : 1))
      .slice(0, leftover)
      .map((p) => p.id),
  );

  return new Map(
    parts.map((p) => [p.id, money((winners.has(p.id) ? p.cents.plus(1) : p.cents).div(100))]),
  );
}

export interface Pledge {
  id: string;
  amount: Money;
}

/** Accepts pledges in full up to the deal target; scales everyone back pro-rata when oversubscribed. */
export function allocateDeal(target: Money, pledges: readonly Pledge[]): Allocation {
  return allocateProRata(
    min(target, sum(pledges.map((p) => p.amount))),
    pledges.map((p) => ({ id: p.id, weight: p.amount })),
  );
}
