import { readFile } from 'node:fs/promises';
import { commitments, deals, investors } from '@tranche/db';
import { type IsoDate, daysBetween } from '@tranche/engine';
import { and, eq } from 'drizzle-orm';
import { type Ctx, businessDate } from '../context.ts';
import { blocked } from '../errors.ts';

export const SAMPLE_FILENAME = 'sample-bank-statement.csv';
const SOURCE = new URL('../../samples/dirty-bank-statement.csv', import.meta.url);
/** The date in the file that stands for the day the demo was loaded. */
const STATEMENT_END = '2026-03-31';
const DEMO_LAST_DEAL = { name: 'Prairie Protein SPV LP', createdDaysBeforeLoad: 2 };
const REFERENCES = { 'TR-HB2AME': 'amelie', 'TR-HB2CED': 'cedar', 'TR-HB2MAC': 'macleod', 'TR-HB2GRA': 'grace' };

const shift = (date: IsoDate, days: number): IsoDate => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const isReal = (date: IsoDate) => !Number.isNaN(Date.parse(date)) && shift(date, 0) === date;

/**
 * The repo's messy statement, moved to this demo's dates and references. Anchored
 * to when the demo was loaded, so it is the same file however late it is requested.
 */
export async function buildSampleStatement(ctx: Ctx): Promise<string> {
  const [anchor] = await ctx.db.select({ createdAt: deals.createdAt }).from(deals).where(eq(deals.name, DEMO_LAST_DEAL.name)).limit(1);
  const harbourline = await ctx.db.select({ email: investors.email, reference: commitments.paymentReference }).from(commitments)
    .innerJoin(investors, eq(investors.id, commitments.investorId))
    .innerJoin(deals, and(eq(deals.id, commitments.dealId), eq(deals.name, 'Harbourline Health SPV LP')));
  if (!anchor || harbourline.length === 0) throw blocked('Load the demo syndicate first. The sample statement pays its investors.');

  const loadedOn = shift(businessDate(anchor.createdAt), DEMO_LAST_DEAL.createdDaysBeforeLoad);
  const days = daysBetween(STATEMENT_END, loadedOn);
  let csv = (await readFile(SOURCE, 'utf8'))
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) => (isReal(date) ? shift(date, days) : date))
    .replace(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g, (_, month: string, day: string, year: string) => {
      const [y, m, d] = shift(`${year}-${month}-${day}`, days).split('-');
      return `${m}/${d}/${y}`;
    });
  for (const [placeholder, slug] of Object.entries(REFERENCES)) {
    const reference = harbourline.find((c) => c.email.startsWith(`${slug}@`))?.reference;
    // The file mangles references the way banks do, so swap the code and leave the rest alone.
    if (reference) csv = csv.replace(new RegExp(placeholder.slice(3), 'gi'), reference.slice(3));
  }
  return csv;
}
