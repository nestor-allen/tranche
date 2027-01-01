import { type Allocation, allocateProRata } from './allocate.ts';
import { type IsoDate, daysBetween } from './dates.ts';
import { type Decimal, Decimal as D, type Money, ZERO, add, assertNonNegative, min, roundToCents, sub, sum } from './money.ts';

export type PrefMethod = 'SIMPLE' | 'COMPOUND_ANNUAL';

export interface WaterfallTerms {
  prefRate: Decimal;
  prefMethod: PrefMethod;
  /** GP share of profit, e.g. 0.20. */
  carryRate: Decimal;
  /** GP share of the catch-up tier. 0 = no catch-up; otherwise must exceed carryRate. */
  catchUpRate: Decimal;
}

export interface LpPosition {
  commitmentId: string;
  /** Invested capital, excluding fees. */
  capital: Money;
  /** Starts this investor's preferred return clock. */
  fundedOn: IsoDate;
}

export interface WaterfallInput {
  netProceeds: Money;
  eventDate: IsoDate;
  terms: WaterfallTerms;
  lps: readonly LpPosition[];
}

export interface LpPayout {
  commitmentId: string;
  returnOfCapital: Money;
  preferredReturn: Money;
  residual: Money;
  total: Money;
  /** Preferred return earned, whether or not proceeds covered it. */
  prefAccrued: Money;
}

export interface WaterfallResult {
  netProceeds: Money;
  lps: LpPayout[];
  gp: { catchUp: Money; carriedInterest: Money; total: Money };
  totals: { returnOfCapital: Money; preferredReturn: Money; gpCatchUp: Money; residualLp: Money; carriedInterest: Money };
  unreturnedCapital: Money;
  unpaidPref: Money;
}

export interface ExitProceeds {
  gross: Money;
  net: Money;
}

/** Turns a company-level exit valuation into the partnership's share, after deal expenses. */
export function calculateExitProceeds(valuation: Money, ownershipPct: Decimal, expenses: Money): ExitProceeds {
  assertNonNegative(valuation, 'Exit valuation');
  assertNonNegative(expenses, 'Expenses');
  if (ownershipPct.lte(0) || ownershipPct.gt(1)) throw new RangeError(`Ownership must be in (0, 1]: ${ownershipPct}`);
  const gross = roundToCents(valuation.times(ownershipPct));
  if (expenses.gt(gross)) throw new RangeError('Expenses exceed gross proceeds');
  return { gross, net: sub(gross, expenses) };
}

/**
 * Actual/365 preferred return, rounded to the cent. COMPOUND_ANNUAL compounds
 * each full 365-day year and accrues simple interest over the remaining days.
 */
export function accruePreferredReturn(
  capital: Money, prefRate: Decimal, method: PrefMethod, from: IsoDate, to: IsoDate,
): Money {
  const days = daysBetween(from, to);
  if (days < 0) throw new RangeError(`Exit date ${to} is before funding date ${from}`);
  // Multiply before dividing so whole-cent results are not disturbed by 1/365.
  if (method === 'SIMPLE') return roundToCents(capital.times(prefRate).times(days).div(365));
  const balance = capital.times(prefRate.plus(1).pow(Math.floor(days / 365)));
  const stub = balance.times(prefRate).times(days % 365).div(365);
  return roundToCents(balance.plus(stub).minus(capital));
}

function validateTerms({ prefRate, carryRate, catchUpRate }: WaterfallTerms): void {
  if (prefRate.lt(0)) throw new RangeError('Preferred return rate cannot be negative');
  if (carryRate.lt(0) || carryRate.gt(1)) throw new RangeError('Carry rate must be between 0 and 1');
  if (catchUpRate.gt(1)) throw new RangeError('Catch-up rate cannot exceed 1');
  // At or below the carry rate the GP could never reach its target share.
  if (!catchUpRate.isZero() && catchUpRate.lte(carryRate)) {
    throw new RangeError('Catch-up rate must be 0 or greater than the carry rate');
  }
}

/**
 * Whole-of-deal waterfall for a single exit:
 *   1. Return of capital    - LPs, pro-rata to capital
 *   2. Preferred return     - LPs, pro-rata to what each has accrued
 *   3. GP catch-up (if any) - until the GP holds carryRate of all profit paid
 *   4. Residual split       - carryRate to the GP, the rest to LPs by capital
 */
export function runWaterfall({ netProceeds, eventDate, terms, lps }: WaterfallInput): WaterfallResult {
  assertNonNegative(netProceeds, 'Net proceeds');
  validateTerms(terms);
  if (lps.length === 0) throw new Error('Waterfall needs at least one LP');
  for (const lp of lps) if (lp.capital.lte(0)) throw new RangeError(`Capital must be positive: ${lp.commitmentId}`);

  const byCapital = lps.map((lp) => ({ id: lp.commitmentId, weight: lp.capital }));
  let remaining = netProceeds;
  const take = (amount: Money): Money => {
    const taken = min(remaining, amount);
    remaining = sub(remaining, taken);
    return taken;
  };

  const totalCapital = sum(lps.map((lp) => lp.capital));
  const rocTotal = take(totalCapital);
  const roc = allocateProRata(rocTotal, byCapital);

  const accrued = new Map(
    lps.map((lp) => [
      lp.commitmentId,
      accruePreferredReturn(lp.capital, terms.prefRate, terms.prefMethod, lp.fundedOn, eventDate),
    ]),
  );
  const totalAccrued = sum(accrued.values());
  const prefTotal = take(totalAccrued);
  const pref = allocateProRata(prefTotal, [...accrued].map(([id, weight]) => ({ id, weight })));

  // Tier size T solves: catchUp * T = carry * (pref + T)
  const catchUpTier = terms.catchUpRate.isZero()
    ? ZERO
    : take(roundToCents(terms.carryRate.times(prefTotal).div(terms.catchUpRate.minus(terms.carryRate))));
  const gpCatchUp = roundToCents(catchUpTier.times(terms.catchUpRate));

  // The GP's side is rounded and LPs take the difference, so each split is exact.
  const carriedInterest = roundToCents(new D(remaining).times(terms.carryRate));
  const residualLp = add(sub(catchUpTier, gpCatchUp), sub(remaining, carriedInterest));
  const residual = allocateProRata(residualLp, byCapital);

  const amountOf = (allocation: Allocation, id: string): Money => allocation.get(id) ?? ZERO;
  const payouts = lps.map(({ commitmentId: id }): LpPayout => {
    const parts = {
      returnOfCapital: amountOf(roc, id),
      preferredReturn: amountOf(pref, id),
      residual: amountOf(residual, id),
    };
    return { commitmentId: id, ...parts, total: sum(Object.values(parts)), prefAccrued: amountOf(accrued, id) };
  });
  const gpTotal = add(gpCatchUp, carriedInterest);

  const paid = add(sum(payouts.map((p) => p.total)), gpTotal);
  if (!paid.eq(netProceeds)) throw new Error(`Waterfall variance: ${sub(netProceeds, paid)}`);

  return {
    netProceeds,
    lps: payouts,
    gp: { catchUp: gpCatchUp, carriedInterest, total: gpTotal },
    totals: { returnOfCapital: rocTotal, preferredReturn: prefTotal, gpCatchUp, residualLp, carriedInterest },
    unreturnedCapital: sub(totalCapital, rocTotal),
    unpaidPref: sub(totalAccrued, prefTotal),
  };
}

export interface ExitInput extends Omit<WaterfallInput, 'netProceeds'> {
  valuation: Money;
  ownershipPct: Decimal;
  expenses: Money;
}

export interface ExitResult extends WaterfallResult {
  grossProceeds: Money;
}

/** Valuation to payouts. The browser simulator and the API both call this, so they cannot disagree. */
export function calculateExit({ valuation, ownershipPct, expenses, ...waterfall }: ExitInput): ExitResult {
  const { gross, net } = calculateExitProceeds(valuation, ownershipPct, expenses);
  return { grossProceeds: gross, ...runWaterfall({ ...waterfall, netProceeds: net }) };
}
