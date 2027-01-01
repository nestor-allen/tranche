import { type IsoDate, daysBetween } from './dates.ts';
import { Decimal, type Money, ZERO, assertNonNegative, sum } from './money.ts';
import { type LpPosition, type WaterfallResult, type WaterfallTerms, calculateExitProceeds, runWaterfall } from './waterfall.ts';

export interface HoldingInput {
  /** Null holds the investment at cost, which is normal until something prices it. */
  valuation: { companyValue: Money; ownershipPct: Decimal } | null;
  asOf: IsoDate;
  terms: WaterfallTerms;
  lps: readonly LpPosition[];
}

export interface HoldingValue extends WaterfallResult {
  /** The partnership's whole stake, before carry. */
  fairValue: Money;
}

/**
 * Values a holding as if it were sold on the reporting date: the stake goes
 * through the exit waterfall, so each investor's value is already net of the
 * carry the GP would take. Investor values plus carry equal fair value exactly.
 */
export function valueHolding({ valuation, asOf, terms, lps }: HoldingInput): HoldingValue {
  const fairValue = valuation ? calculateExitProceeds(valuation.companyValue, valuation.ownershipPct, ZERO).gross : sum(lps.map((lp) => lp.capital));
  return { fairValue, ...runWaterfall({ netProceeds: fairValue, eventDate: asOf, terms, lps }) };
}

export interface CashFlow {
  on: IsoDate;
  /** Negative when the investor pays in, positive when they get money back or still hold value. */
  amount: Money;
}

// A return is a ratio, not money. 40 digits is far more than the 6 decimals we report.
const Ratio = Decimal.clone({ precision: 40 });
const YEAR = 365;

/**
 * Annualized, money-weighted return (XIRR, Actual/365) to six decimals. Null
 * when it would mislead or cannot be worked out: under a year of history, or
 * nothing paid in. Losing everything is -1.
 */
export function internalRateOfReturn(flows: readonly CashFlow[]): Decimal | null {
  const dated = flows.filter((f) => !f.amount.isZero()).sort((a, b) => a.on.localeCompare(b.on));
  const first = dated[0];
  const end = flows.map((f) => f.on).sort().at(-1);
  if (!first || !end || first.amount.gt(0) || daysBetween(first.on, end) < YEAR) return null;
  if (!dated.some((f) => f.amount.gt(0))) return new Decimal(-1);
  if (dated.at(-1)!.amount.lt(0)) return null;

  // With q as the daily discount factor, present value is a polynomial in q with
  // whole powers. It starts negative at q = 0 and ends positive, so a root is bracketed.
  const terms = dated.map((f) => ({ days: daysBetween(first.on, f.on), amount: f.amount }));
  const presentValue = (q: Decimal) => terms.reduce((total, t) => total.plus(q.pow(t.days).times(t.amount)), new Ratio(0));
  let low = new Ratio(0);
  let high = new Ratio(1);
  for (let step = new Ratio('0.001'); presentValue(high).lt(0); step = step.times(2)) {
    low = high;
    high = high.plus(step);
  }
  for (let i = 0; i < 60; i++) {
    const middle = low.plus(high).div(2);
    if (presentValue(middle).lt(0)) low = middle;
    else high = middle;
  }
  return new Decimal(new Ratio(1).div(high.pow(YEAR)).minus(1).toFixed(6));
}

/** Value per dollar paid in, to four decimals. Null when nothing was paid in. */
export function returnMultiple(returned: Money, paidIn: Money): Decimal | null {
  return paidIn.isZero() ? null : new Decimal(returned).div(paidIn).toDecimalPlaces(4);
}

/** Whole months of cash left, rounded down. Null when the company is not burning cash. */
export function runwayMonths(cash: Money, monthlyBurn: Money): number | null {
  assertNonNegative(cash, 'Cash');
  assertNonNegative(monthlyBurn, 'Monthly burn');
  return monthlyBurn.isZero() ? null : cash.div(monthlyBurn).floor().toNumber();
}
