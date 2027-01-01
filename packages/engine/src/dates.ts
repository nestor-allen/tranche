/** Calendar date as "YYYY-MM-DD". Strings sort chronologically and carry no timezone. */
export type IsoDate = string;

const MS_PER_DAY = 86_400_000;

function toUtc(date: IsoDate): number {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  // The round trip rejects dates like 2026-02-30, which Date would roll forward.
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== date) {
    throw new RangeError(`Invalid date: "${date}"`);
  }
  return ms;
}

export function assertIsoDate(date: IsoDate): void {
  toUtc(date);
}

export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((toUtc(to) - toUtc(from)) / MS_PER_DAY);
}

const pad = (n: number): string => String(n).padStart(2, '0');
const lastDayOfQuarter = (year: number, quarter: number): IsoDate => `${year}-${pad(quarter * 3)}-${quarter === 1 || quarter === 4 ? 31 : 30}`;
const quarterOf = (date: IsoDate): [year: number, quarter: number] => {
  assertIsoDate(date);
  return [Number(date.slice(0, 4)), Math.ceil(Number(date.slice(5, 7)) / 3)];
};

export const isQuarterEnd = (date: IsoDate): boolean => lastDayOfQuarter(...quarterOf(date)) === date;

/** The last quarter end strictly before a date. */
export function previousQuarterEnd(date: IsoDate): IsoDate {
  const [year, quarter] = quarterOf(date);
  return quarter === 1 ? lastDayOfQuarter(year - 1, 4) : lastDayOfQuarter(year, quarter - 1);
}

/** "2026-12-31" -> "Q4 2026" */
export function quarterLabel(date: IsoDate): string {
  const [year, quarter] = quarterOf(date);
  return `Q${quarter} ${year}`;
}

export const addDays = (date: IsoDate, days: number): IsoDate => new Date(toUtc(date) + days * MS_PER_DAY).toISOString().slice(0, 10);
