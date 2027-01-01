import { type IsoDate, addDays, daysBetween } from './dates.ts';
import { Decimal, type Money, sum } from './money.ts';

/**
 * Form 45-106F1, Report of Exempt Distribution, for units sold under the
 * accredited investor exemption. Rules from the form (as reproduced in
 * Newfoundland and Labrador Blanket Order 129 EXT2, July 2026) and CSA Staff
 * Notice 45-308 (July 2018).
 */
export const REPORT_DAYS = 10;
/** Limited partnership units and interests. */
export const SECURITY_CODE = 'LPU';

/** Calendar days. Not extended for weekends or holidays, because we found no rule that says so. */
export const reportDueOn = (distributedOn: IsoDate): IsoDate => addDays(distributedOn, REPORT_DAYS);

export type FilingStatus = 'DUE' | 'OVERDUE' | 'FILED' | 'FILED_LATE';

/** `days` is how long is left, or how late it is. */
export function filingStatus(dueOn: IsoDate, filedOn: IsoDate | null, today: IsoDate): { status: FilingStatus; days: number } {
  const days = Math.abs(daysBetween(filedOn ?? today, dueOn));
  const late = (filedOn ?? today) > dueOn;
  return { status: filedOn ? (late ? 'FILED_LATE' : 'FILED') : late ? 'OVERDUE' : 'DUE', days };
}

/** Ontario puts the accredited investor exemption in its Securities Act rather than in NI 45-106. */
export const exemptionFor = (province: string): string => (province === 'ON' ? 'Securities Act (Ontario) 73.3(2)' : 'NI 45-106 2.3');

export interface Purchaser { investorId: string; province: string; amount: Money }

export interface DistributionSummary {
  /** Where the report must be filed: every purchaser's province, and the issuer's. */
  jurisdictions: string[];
  /** Item 7(f): one line per province and exemption. */
  lines: { province: string; exemption: string; purchasers: number; amount: Money }[];
  totalPurchasers: number;
  totalAmount: Money;
}

export function summarizeDistribution(headOffice: string | null, purchasers: readonly Purchaser[]): DistributionSummary {
  const unique = (rows: readonly Purchaser[]) => new Set(rows.map((p) => p.investorId)).size;
  const byProvince = [...Map.groupBy(purchasers, (p) => p.province)].sort(([a], [b]) => a.localeCompare(b));
  const lines = byProvince.map(([province, rows]) => ({ province, exemption: exemptionFor(province), purchasers: unique(rows), amount: sum(rows.map((p) => p.amount)) }));
  return {
    jurisdictions: [...new Set([...byProvince.map(([province]) => province), ...(headOffice ? [headOffice] : [])])].sort(),
    lines, totalPurchasers: unique(purchasers), totalAmount: sum(lines.map((l) => l.amount)),
  };
}

/** Units bought at a fixed price, or null if the amount does not divide into four decimals. */
export function unitsFor(amount: Money, unitPrice: Money): Decimal | null {
  const units = new Decimal(amount).div(unitPrice);
  return units.decimalPlaces() <= 4 ? units : null;
}
