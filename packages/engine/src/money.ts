import { Decimal as DecimalBase } from 'decimal.js';

/**
 * Engine-local Decimal. 80 significant digits keeps products of two
 * NUMERIC(19,4) values exact, with plenty left over for compounding.
 */
export const Decimal = DecimalBase.clone({
  precision: 80,
  rounding: DecimalBase.ROUND_HALF_UP,
});
export type Decimal = DecimalBase;

declare const moneyBrand: unique symbol;
/** A CAD amount known to be a whole number of cents. Build one with `money()` or `roundToCents()`. */
export type Money = Decimal & { readonly [moneyBrand]: true };

const DECIMAL_STRING = /^-?\d+(\.\d+)?$/;
const MAX_ABS = new Decimal('1e15'); // NUMERIC(19,4) holds 15 integer digits

function parseDecimal(input: string | Decimal): Decimal {
  // Runtime guard as well as a type: JS callers and `any` must not slip a float in.
  if (typeof input === 'number') {
    throw new TypeError('JavaScript numbers are not accepted for money or rates; pass a string');
  }
  if (typeof input === 'string' && !DECIMAL_STRING.test(input)) {
    throw new RangeError(`Invalid decimal string: "${input}"`);
  }
  const value = new Decimal(input);
  if (!value.isFinite()) throw new RangeError(`Invalid decimal: ${value}`);
  return value;
}

/** Parses an exact amount. Throws on fractional cents rather than rounding silently. */
export function money(input: string | Decimal): Money {
  const value = parseDecimal(input);
  if (value.decimalPlaces() > 2) throw new RangeError(`Fractional cents not allowed: ${value}`);
  if (value.abs().gte(MAX_ABS)) throw new RangeError(`Amount out of range: ${value}`);
  return value as Money;
}

/** The only place the engine rounds: half-up to the cent. */
export function roundToCents(value: Decimal): Money {
  return money(value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
}

/** Parses a rate expressed as a fraction, e.g. "0.02" for 2%. */
export function rate(input: string | Decimal): Decimal {
  const value = parseDecimal(input);
  if (value.isNegative() && !value.isZero()) throw new RangeError(`Rate cannot be negative: ${value}`);
  return value;
}

export const ZERO: Money = money('0');

export const add = (a: Money, b: Money): Money => money(a.plus(b));
export const sub = (a: Money, b: Money): Money => money(a.minus(b));
export const neg = (a: Money): Money => sub(ZERO, a);
export const min = (a: Money, b: Money): Money => (a.lte(b) ? a : b);
export const max = (a: Money, b: Money): Money => (a.gte(b) ? a : b);
export const sum = (values: Iterable<Money>): Money => {
  let total = ZERO;
  for (const value of values) total = add(total, value);
  return total;
};

export function assertNonNegative(value: Money, label: string): void {
  if (value.lt(0)) throw new RangeError(`${label} cannot be negative: ${value}`);
}

/** "25500.00" */
export const toAmountString = (value: Money): string => value.toFixed(2);

/** "$25,500.00" / "-$100.00" */
export function formatCad(value: Money): string {
  const [whole = '0', cents = '00'] = value.abs().toFixed(2).split('.');
  return `${value.lt(0) ? '-' : ''}$${whole.replace(/\B(?=(\d{3})+$)/g, ',')}.${cents}`;
}
