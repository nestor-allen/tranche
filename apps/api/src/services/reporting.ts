import {
  type Statement, commitments, companyUpdates, deals, distributionAllocations, distributions, investorStatements, investors, journalEntries, reportPeriods, valuations,
} from '@tranche/db';
import {
  type CashFlow, type IsoDate, type Money, ZERO, add, daysBetween, internalRateOfReturn, neg, previousQuarterEnd, quarterLabel, returnMultiple, runwayMonths, sum,
  toAmountString, valueHolding,
} from '@tranche/engine';
import { and, asc, desc, eq, lte, max, ne } from 'drizzle-orm';
import { type Ctx, businessDate, inTransaction } from '../context.ts';
import { blocked, conflict, invalid, notFound, onDuplicate } from '../errors.ts';
import type { CompanyUpdateInput, ValuationInput } from '../inputs.ts';
import { deploymentsByDeal, lockDeal } from './deals.ts';
import { waterfallTerms } from './exits.ts';

const STALE_DAYS = 365;

// ── Recording ─────────────────────────────────────────────────────────

/** Checks the date against the deal's life, holding its lock. */
async function lockInvested(tx: Ctx, dealId: string, on: IsoDate): Promise<void> {
  const deal = await lockDeal(tx, dealId);
  const deployedOn = (await deploymentsByDeal(tx)).get(dealId);
  if (!deployedOn) throw blocked('Invest the capital before reporting on this company');
  if (deal.status === 'EXITED') throw blocked('This company has been sold, so there is nothing left to report');
  if (on < deployedOn) throw invalid(`The date cannot be before the investment on ${deployedOn}`);
  if (on > businessDate(tx.now())) throw invalid('The date cannot be in the future');
}

export function addValuation(ctx: Ctx, input: ValuationInput) {
  return inTransaction(ctx, async (tx) => {
    await lockInvested(tx, input.dealId, input.asOf);
    await tx.db.insert(valuations).values({ ...input, createdAt: tx.now() });
    return getHistory(tx, input.dealId);
  });
}

export function addCompanyUpdate(ctx: Ctx, input: CompanyUpdateInput) {
  return inTransaction(ctx, async (tx) => {
    await lockInvested(tx, input.dealId, input.periodEnd);
    await tx.db.insert(companyUpdates).values({ ...input, createdAt: tx.now() });
    return getHistory(tx, input.dealId);
  });
}

const updateDto = (u: typeof companyUpdates.$inferSelect) => ({
  periodEnd: u.periodEnd, revenue: toAmountString(u.revenue), cash: toAmountString(u.cash), monthlyBurn: toAmountString(u.monthlyBurn),
  runwayMonths: runwayMonths(u.cash, u.monthlyBurn), headcount: u.headcount, highlights: u.highlights,
});

/** Everything recorded for a company, newest first. Rows that a later correction replaced are marked. */
export async function getHistory(ctx: Ctx, dealId: string) {
  const values = await ctx.db.select().from(valuations).where(eq(valuations.dealId, dealId)).orderBy(desc(valuations.asOf), desc(valuations.id));
  const updates = await ctx.db.select().from(companyUpdates).where(eq(companyUpdates.dealId, dealId)).orderBy(desc(companyUpdates.periodEnd), desc(companyUpdates.id));
  return {
    valuations: values.map((v, i) => ({
      id: String(v.id), asOf: v.asOf, companyValue: toAmountString(v.companyValue), ownershipPct: v.ownershipPct.toFixed(), basis: v.basis, note: v.note,
      replaced: values[i - 1]?.asOf === v.asOf,
    })),
    updates: updates.map((u, i) => ({ id: String(u.id), ...updateDto(u), replaced: updates[i - 1]?.periodEnd === u.periodEnd })),
  };
}

// ── Valuing ───────────────────────────────────────────────────────────

/** Keeps the first row per deal; queries sort the one to use first. */
const firstByDeal = <T extends { dealId: string }>(rows: T[]) => new Map([...rows].reverse().map((row) => [row.dealId, row]));

/**
 * Every funded deal on one date, using only what had happened by then. A sale
 * that closed but has not paid out still counts as value: investors are owed it.
 */
async function loadHoldings(ctx: Ctx, asOf: IsoDate) {
  const funded = await ctx.db.select({ deal: deals, commitment: commitments, investorName: investors.legalName }).from(commitments)
    .innerJoin(deals, eq(deals.id, commitments.dealId)).innerJoin(investors, eq(investors.id, commitments.investorId))
    .where(and(eq(commitments.status, 'FUNDED'), lte(commitments.fundedAt, asOf))).orderBy(asc(deals.createdAt), asc(deals.id), asc(commitments.id));
  const marks = firstByDeal(await ctx.db.select().from(valuations).where(lte(valuations.asOf, asOf)).orderBy(desc(valuations.asOf), desc(valuations.id)));
  const updates = firstByDeal(await ctx.db.select().from(companyUpdates).where(lte(companyUpdates.periodEnd, asOf)).orderBy(desc(companyUpdates.periodEnd), desc(companyUpdates.id)));
  const exits = new Map((await ctx.db.select().from(distributions).where(and(ne(distributions.status, 'DRAFT'), lte(distributions.eventDate, asOf)))).map((d) => [d.dealId, d]));
  const allocations = Map.groupBy(await ctx.db.select().from(distributionAllocations), (a) => a.distributionId);
  const payments = new Map((await ctx.db.select({ id: journalEntries.distributionId, on: max(journalEntries.effectiveOn) }).from(journalEntries)
    .where(eq(journalEntries.memo, 'Distribution paid')).groupBy(journalEntries.distributionId)).map((p) => [p.id, p.on]));
  const deployments = await deploymentsByDeal(ctx);

  return [...Map.groupBy(funded, (row) => row.deal.id).values()].map((rows) => {
    const { deal } = rows[0]!;
    const lps = rows.map(({ commitment: c, investorName }) => ({
      commitmentId: c.id, investorId: c.investorId, investorName, capital: c.allocatedAmount!, fee: c.feeAmount!, fundedOn: c.fundedAt!,
    }));
    const deployed = deployments.get(deal.id);
    const exit = exits.get(deal.id);
    const mark = exit ? undefined : marks.get(deal.id);
    const update = updates.get(deal.id);
    const common = {
      deal, capital: sum(lps.map((lp) => lp.capital)), deployedOn: deployed && deployed <= asOf ? deployed : null, mark, update: update ? updateDto(update) : null,
    };
    if (exit) {
      const tiers = allocations.get(exit.id) ?? [];
      const owed = (id: string | null) => sum(tiers.filter((a) => a.commitmentId === id).map((a) => a.amount));
      const paid = payments.get(exit.id);
      const paidOn = paid && paid <= asOf ? paid : null;
      return {
        ...common, status: 'EXITED' as const, paidOn, fairValue: paidOn ? ZERO : exit.netProceeds!, proceeds: exit.netProceeds!, carry: owed(null),
        lps: lps.map((lp) => ({ ...lp, value: paidOn ? ZERO : owed(lp.commitmentId), distributed: paidOn ? owed(lp.commitmentId) : ZERO })),
      };
    }
    const held = valueHolding({ valuation: mark ?? null, asOf, terms: waterfallTerms(deal), lps });
    return {
      ...common, status: 'HELD' as const, paidOn: null, fairValue: held.fairValue, proceeds: ZERO, carry: held.gp.total,
      lps: lps.map((lp, i) => ({ ...lp, value: held.lps[i]!.total, distributed: ZERO })),
    };
  });
}
type Holding = Awaited<ReturnType<typeof loadHoldings>>[number];

const performance = (paidIn: Money, distributed: Money, value: Money) => ({
  paidIn: toAmountString(paidIn), distributed: toAmountString(distributed), value: toAmountString(value),
  multiple: returnMultiple(add(distributed, value), paidIn)?.toFixed() ?? null,
});

/** One statement per investor. Returns are net: fees count as paid in, and values are after carry. */
function buildStatements(holdings: Holding[], asOf: IsoDate): { investorId: string; statement: Statement }[] {
  const lines = holdings.flatMap((holding) => holding.lps.map((lp) => ({ holding, lp, paidIn: add(lp.capital, lp.fee) })));
  return [...Map.groupBy(lines, (line) => line.lp.investorId)].map(([investorId, own]) => {
    const value = sum(own.map((l) => l.lp.value));
    const flows: CashFlow[] = [
      ...own.map((l) => ({ on: l.lp.fundedOn, amount: neg(l.paidIn) })),
      ...own.flatMap((l) => (l.holding.paidOn ? [{ on: l.holding.paidOn, amount: l.lp.distributed }] : [])),
      { on: asOf, amount: value },
    ];
    return {
      investorId,
      statement: {
        investorName: own[0]!.lp.investorName,
        totals: { ...performance(sum(own.map((l) => l.paidIn)), sum(own.map((l) => l.lp.distributed)), value), irr: internalRateOfReturn(flows)?.toFixed() ?? null },
        positions: own.map(({ holding: h, lp, paidIn }) => ({
          dealId: h.deal.id, dealName: h.deal.name, companyName: h.deal.companyName, status: h.status, capital: toAmountString(lp.capital), fee: toAmountString(lp.fee),
          ...performance(paidIn, lp.distributed, lp.value), valuedOn: h.mark?.asOf ?? null, basis: h.mark?.basis ?? null, update: h.update,
        })),
      },
    };
  }).sort((a, b) => a.statement.investorName.localeCompare(b.statement.investorName));
}

/** Companies the syndicate has invested in, as they stand today. Gross of carry, unlike investor statements. */
export async function getPortfolio(ctx: Ctx) {
  const today = businessDate(ctx.now());
  const invested = (await loadHoldings(ctx, today)).filter((h) => h.deployedOn);
  const row = (h: Holding) => ({
    dealId: h.deal.id, dealName: h.deal.name, companyName: h.deal.companyName, status: h.status, deployedOn: h.deployedOn!,
    investors: h.lps.length, capital: toAmountString(h.capital), value: toAmountString(h.status === 'EXITED' ? h.proceeds : h.fairValue), carry: toAmountString(h.carry),
    multiple: returnMultiple(h.status === 'EXITED' ? h.proceeds : h.fairValue, h.capital)?.toFixed() ?? null,
    ownershipPct: (h.mark?.ownershipPct ?? h.deal.ownershipPct)?.toFixed() ?? null,
    valuedOn: h.mark?.asOf ?? null, basis: h.mark?.basis ?? null,
    stale: h.status === 'HELD' && isStale(h, today), update: h.update,
  });
  const held = invested.filter((h) => h.status === 'HELD');
  const exited = invested.filter((h) => h.status === 'EXITED');
  const capital = sum(invested.map((h) => h.capital));
  const [heldValue, proceeds] = [sum(held.map((h) => h.fairValue)), sum(exited.map((h) => h.proceeds))];
  return {
    asOf: today, holdings: invested.map(row),
    totals: {
      companies: invested.length, capital: toAmountString(capital), heldValue: toAmountString(heldValue), proceeds: toAmountString(proceeds),
      multiple: returnMultiple(add(heldValue, proceeds), capital)?.toFixed() ?? null,
    },
  };
}

const isStale = (h: Holding, asOf: IsoDate) => daysBetween(h.mark?.asOf ?? h.deployedOn!, asOf) > STALE_DAYS;

// ── Quarterly reports ─────────────────────────────────────────────────

/** Published quarters, plus the last finished one if it is still to do. */
export async function listPeriods(ctx: Ctx) {
  const published = await ctx.db.select().from(reportPeriods).orderBy(desc(reportPeriods.periodEnd));
  const due = previousQuarterEnd(businessDate(ctx.now()));
  const rows = published.map((p) => ({ periodEnd: p.periodEnd, label: quarterLabel(p.periodEnd), publishedAt: p.publishedAt.toISOString() as string | null }));
  return rows.some((p) => p.periodEnd >= due) ? rows : [{ periodEnd: due, label: quarterLabel(due), publishedAt: null }, ...rows];
}

/** What a reviewer should look at before publishing. None of it blocks. */
function findGaps(holdings: Holding[], periodEnd: IsoDate): string[] {
  return holdings.filter((h) => h.status === 'HELD' && h.deployedOn).flatMap((h) => [
    ...(h.update?.periodEnd === periodEnd ? [] : [`${h.deal.companyName} has no update for ${quarterLabel(periodEnd)}`]),
    ...(isStale(h, periodEnd) ? [`${h.deal.companyName} has not been revalued for more than a year`] : []),
  ]);
}

/** A published quarter as it was sent, or a draft worked out from today's records. */
export async function getReport(ctx: Ctx, periodEnd: IsoDate) {
  const label = quarterLabel(periodEnd);
  const [period] = await ctx.db.select().from(reportPeriods).where(eq(reportPeriods.periodEnd, periodEnd));
  if (period) {
    const rows = await ctx.db.select({ investorId: investorStatements.investorId, statement: investorStatements.statement }).from(investorStatements)
      .where(eq(investorStatements.periodEnd, periodEnd));
    rows.sort((a, b) => a.statement.investorName.localeCompare(b.statement.investorName));
    return { periodEnd, label, publishedAt: period.publishedAt.toISOString() as string | null, gaps: [] as string[], statements: rows };
  }
  if (periodEnd >= businessDate(ctx.now())) throw invalid(`${label} is not over yet`);
  const holdings = await loadHoldings(ctx, periodEnd);
  return { periodEnd, label, publishedAt: null, gaps: findGaps(holdings, periodEnd), statements: buildStatements(holdings, periodEnd) };
}

/** Freezes every investor's statement and shows it to them. Cannot be undone. */
export function publishReport(ctx: Ctx, periodEnd: IsoDate) {
  // One snapshot for every read, so all statements describe the same moment.
  return ctx.db.transaction(async (db) => {
    const tx = { ...ctx, db };
    const [newest] = await tx.db.select({ periodEnd: max(reportPeriods.periodEnd) }).from(reportPeriods);
    if (newest?.periodEnd === periodEnd) throw conflict(`${quarterLabel(periodEnd)} has already been published`);
    if (newest?.periodEnd && newest.periodEnd > periodEnd) throw blocked(`${quarterLabel(newest.periodEnd)} is already published, so an earlier quarter cannot be added`);
    const { statements } = await getReport(tx, periodEnd);
    if (statements.length === 0) throw blocked('No investor had put money in by the end of this quarter');
    await onDuplicate('report_periods_pkey', `${quarterLabel(periodEnd)} has already been published`,
      tx.db.insert(reportPeriods).values({ periodEnd, publishedAt: tx.now() }));
    await tx.db.insert(investorStatements).values(statements.map((s) => ({ periodEnd, ...s })));
    return getReport(tx, periodEnd);
  }, { isolationLevel: 'repeatable read' });
}

export async function listInvestorReports(ctx: Ctx, investorId: string) {
  const rows = await ctx.db.select({ period: reportPeriods, statement: investorStatements.statement }).from(investorStatements)
    .innerJoin(reportPeriods, eq(reportPeriods.periodEnd, investorStatements.periodEnd))
    .where(eq(investorStatements.investorId, investorId)).orderBy(desc(reportPeriods.periodEnd));
  return rows.map(({ period, statement }) => ({ investorId, periodEnd: period.periodEnd, label: quarterLabel(period.periodEnd), publishedAt: period.publishedAt.toISOString(), statement }));
}

export async function getPublishedStatement(ctx: Ctx, periodEnd: IsoDate, investorId: string) {
  const found = (await listInvestorReports(ctx, investorId)).find((r) => r.periodEnd === periodEnd);
  if (!found) throw notFound('Report');
  return found;
}
