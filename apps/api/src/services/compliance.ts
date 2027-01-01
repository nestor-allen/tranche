import { type DistributionReport, accreditationCertifications, commitments, deals, distributionFilings, investorDetails, investors } from '@tranche/db';
import {
  type FilingStatus, type IsoDate, exemptionFor, filingStatus, reportDueOn, summarizeDistribution, toAmountString, unitsFor,
} from '@tranche/engine';
import { asc, desc, eq, inArray } from 'drizzle-orm';
import { type Ctx, businessDate, inTransaction } from '../context.ts';
import { blocked, invalid, notFound } from '../errors.ts';
import type { DetailsInput, FilingInput, IssuerInput } from '../inputs.ts';
import { type DealRow, lockDeal } from './deals.ts';
import { getInvestor } from './investors.ts';

// ── Purchaser details ─────────────────────────────────────────────────

export async function getDetails(ctx: Ctx, investorId: string) {
  const [row] = await ctx.db.select().from(investorDetails).where(eq(investorDetails.investorId, investorId));
  if (!row) return null;
  const { investorId: _investorId, updatedAt: _updatedAt, ...details } = row;
  return details;
}

export async function saveDetails(ctx: Ctx, investorId: string, input: DetailsInput) {
  const investor = await getInvestor(ctx, investorId);
  const individual = investor.type === 'INDIVIDUAL';
  if (individual && !(input.familyName && input.givenName)) throw invalid('Enter your family name and first given name');
  const values = { ...input, ...(!individual && { familyName: null, givenName: null, otherNames: null }), updatedAt: ctx.now() };
  await ctx.db.insert(investorDetails).values({ investorId, ...values }).onConflictDoUpdate({ target: investorDetails.investorId, set: values });
  return getDetails(ctx, investorId);
}

// ── Reports of exempt distribution ────────────────────────────────────

/** Units are treated as issued to everyone when the deal closes, so that is the distribution date. */
const closedOn = (deal: DealRow): IsoDate => {
  if (!deal.closingDate || (deal.status !== 'CLOSED' && deal.status !== 'EXITED')) throw blocked('A report is due once the deal has closed');
  return deal.closingDate;
};

const filingsFor = (ctx: Ctx, dealIds: string[]) =>
  ctx.db.select().from(distributionFilings).where(inArray(distributionFilings.dealId, dealIds)).orderBy(asc(distributionFilings.id));

/** Builds the report from today's records, and lists what still stops it being filed. */
async function draftReport(ctx: Ctx, deal: DealRow): Promise<{ report: DistributionReport; gaps: string[]; warnings: string[]; missing: { id: string; name: string }[] }> {
  const distributedOn = closedOn(deal);
  const rows = await ctx.db.select({ commitment: commitments, investor: investors, details: investorDetails, certification: accreditationCertifications }).from(commitments)
    .innerJoin(investors, eq(investors.id, commitments.investorId))
    .innerJoin(accreditationCertifications, eq(accreditationCertifications.id, commitments.certificationId))
    .leftJoin(investorDetails, eq(investorDetails.investorId, commitments.investorId))
    .where(eq(commitments.dealId, deal.id)).orderBy(asc(investors.legalName), asc(investors.id));
  const sold = rows.filter((r) => r.commitment.status === 'FUNDED');
  const summary = summarizeDistribution(deal.headOffice, sold.map((r) => ({ investorId: r.investor.id, province: r.investor.province, amount: r.commitment.allocatedAmount! })));
  const units = (amount: typeof summary.totalAmount) => (deal.unitPrice ? (unitsFor(amount, deal.unitPrice)?.toFixed() ?? null) : null);
  const missing = sold.filter((r) => !r.details).map((r) => ({ id: r.investor.id, name: r.investor.legalName }));
  const purchasers = sold.map(({ commitment: c, investor: i, details: d, certification }) => ({
    investorId: i.id, name: i.legalName, familyName: d?.familyName ?? null, givenName: d?.givenName ?? null, otherNames: d?.otherNames ?? null,
    entityName: i.type === 'INDIVIDUAL' ? null : i.legalName, street: d?.street ?? null, municipality: d?.municipality ?? null, province: i.province,
    postalCode: d?.postalCode ?? null, phone: d?.phone ?? null, email: i.email, units: units(c.allocatedAmount!), amount: toAmountString(c.allocatedAmount!),
    exemption: exemptionFor(i.province), paragraph: certification.category, isRegistrant: d?.isRegistrant ?? null, isInsider: d?.isInsider ?? null,
  }));
  const uneven = deal.unitPrice && purchasers.some((p) => p.units === null);
  return {
    report: {
      issuer: deal.name, headOffice: deal.headOffice, distributedOn, unitPrice: deal.unitPrice ? toAmountString(deal.unitPrice) : null, jurisdictions: summary.jurisdictions,
      lines: summary.lines.map((l) => ({ ...l, amount: toAmountString(l.amount) })), totalPurchasers: summary.totalPurchasers, totalAmount: toAmountString(summary.totalAmount),
      totalUnits: units(summary.totalAmount), purchasers,
    },
    gaps: [
      ...(deal.headOffice && deal.unitPrice ? [] : ['The partnership’s home province and unit price are not set']),
      ...(uneven ? ['The unit price does not divide evenly into every investment'] : []),
      ...missing.map((i) => `${i.name} has no contact details`),
    ],
    warnings: sold.filter((r) => businessDate(r.certification.expiresAt) < distributedOn)
      .map((r) => `${r.investor.legalName}’s accreditation expired after signing and before closing`),
    missing,
  };
}

function timing(deal: DealRow, filedOn: IsoDate | null, today: IsoDate): { distributedOn: IsoDate; dueOn: IsoDate; status: FilingStatus; days: number } {
  const distributedOn = closedOn(deal);
  const dueOn = reportDueOn(distributedOn);
  return { distributedOn, dueOn, ...filingStatus(dueOn, filedOn, today) };
}

/** One report per closed deal, most recent closing first. */
export async function listFilings(ctx: Ctx) {
  const closed = await ctx.db.select().from(deals).where(inArray(deals.status, ['CLOSED', 'EXITED'])).orderBy(desc(deals.closingDate), asc(deals.name));
  const filings = new Map((await filingsFor(ctx, closed.map((d) => d.id))).map((f) => [f.dealId, f])); // newest wins
  const today = businessDate(ctx.now());
  return closed.map((deal) => {
    const filedOn = filings.get(deal.id)?.filedOn ?? null;
    return { dealId: deal.id, dealName: deal.name, filedOn, ...timing(deal, filedOn, today) };
  });
}

/** The report as filed, or a draft until then. */
export async function getFiling(ctx: Ctx, dealId: string) {
  const [deal] = await ctx.db.select().from(deals).where(eq(deals.id, dealId));
  if (!deal) throw notFound('Deal');
  const filing = (await filingsFor(ctx, [dealId])).at(-1);
  const draft = filing ? { report: filing.report, gaps: [], warnings: [], missing: [] } : await draftReport(ctx, deal);
  return {
    dealId, dealName: deal.name, ...draft, ...timing(deal, filing?.filedOn ?? null, businessDate(ctx.now())),
    filing: filing ? { filedOn: filing.filedOn, reference: filing.reference } : null,
  };
}

export function saveIssuer(ctx: Ctx, { dealId, ...issuer }: IssuerInput) {
  return inTransaction(ctx, async (tx) => {
    await lockDeal(tx, dealId);
    if ((await filingsFor(tx, [dealId])).length > 0) throw blocked('This report has already been filed');
    await tx.db.update(deals).set(issuer).where(eq(deals.id, dealId));
    return getFiling(tx, dealId);
  });
}

/** Keeps a copy of the report as filed. Recording it again corrects the date or number, not the report. */
export function recordFiling(ctx: Ctx, input: FilingInput) {
  return inTransaction(ctx, async (tx) => {
    const deal = await lockDeal(tx, input.dealId);
    if (input.filedOn < closedOn(deal)) throw invalid(`The report cannot be filed before the closing on ${deal.closingDate}`);
    if (input.filedOn > businessDate(tx.now())) throw invalid('The filing date cannot be in the future');
    const previous = (await filingsFor(tx, [deal.id])).at(-1);
    const draft = previous ? null : await draftReport(tx, deal);
    if (draft && draft.gaps.length > 0) throw blocked(`The report is not complete: ${draft.gaps[0]}`);
    await tx.db.insert(distributionFilings).values({ ...input, report: previous?.report ?? draft!.report, createdAt: tx.now() });
    return getFiling(tx, deal.id);
  });
}
