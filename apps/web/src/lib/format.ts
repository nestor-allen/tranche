import { Decimal, formatCad, money, sub } from '@tranche/engine';

export const cad = (amount: string): string => formatCad(money(amount));

/** "0.02" -> "2%" */
export const percent = (fraction: string): string => `${new Decimal(fraction).times(100).toFixed()}%`;
export const toPercentInput = (fraction: string): string => new Decimal(fraction).times(100).toFixed();

/** What someone typed ("$25,000") -> what the API takes ("25000"). Anything odd is left for the server to reject. */
export const cleanMoney = (typed: string): string => typed.replace(/[$,\s]/g, '');

/** "2" (percent) -> "0.02" */
export function toFraction(typed: string): string {
  const text = typed.replace(/[%\s]/g, '');
  return /^\d+(\.\d+)?$/.test(text) ? new Decimal(text).div(100).toFixed() : text;
}

export const outstanding = (due: string, received: string): string => {
  const left = sub(money(due), money(received));
  return left.gt(0) ? left.toFixed(2) : '0.00';
};

/** Share of a total as a CSS width, capped at 100%. */
export function widthOf(part: string, whole: string): string {
  return `${Decimal.min(new Decimal(part).div(whole).times(100), 100).toFixed(2)}%`;
}

const dayFormat = new Intl.DateTimeFormat('en-CA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const day = (isoDate: string): string => dayFormat.format(new Date(`${isoDate}T00:00:00Z`));

const momentFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto' });
export const moment = (iso: string): string => momentFormat.format(new Date(iso));

/** Today in Eastern time, matching the server's business date. */
export const today = (): string => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Toronto' }).format(new Date());

/** "23.4%" of a total, or a dash when there is nothing to share. */
export function shareOf(part: string, whole: string): string {
  return money(whole).isZero() ? '—' : `${new Decimal(part).div(whole).times(100).toFixed(1)}%`;
}

/** Money back per dollar invested, e.g. "2.30x". */
export const multiple = (total: string, capital: string): string => `${new Decimal(total).div(capital).toFixed(2)}x`;

/** "2.25x" from a ratio the server worked out, or a dash. */
export const times = (ratio: string | null): string => (ratio === null ? '—' : `${new Decimal(ratio).toFixed(2)}x`);

/** "34.5%" from a fraction, to one decimal. */
export const percent1 = (fraction: string): string => `${new Decimal(fraction).times(100).toFixed(1)}%`;

export const runway = (months: number | null): string => (months === null ? 'Not burning cash' : `${months} ${months === 1 ? 'month' : 'months'}`);

export const BASIS = { PRICED_ROUND: 'Priced round', ESTIMATE: 'Syndicate estimate', WRITE_DOWN: 'Write-down' };
