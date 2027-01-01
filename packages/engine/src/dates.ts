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
