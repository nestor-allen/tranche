import { commitments, deals, journalEntries, ledgerEntries } from '@tranche/db';
import { type FeeTerms, type IsoDate, type Money, ZERO, sum, toAmountString } from '@tranche/engine';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { type Ctx, businessDate, inTransaction } from '../context.ts';
import { blocked, notFound } from '../errors.ts';
import type { DealInput } from '../inputs.ts';

export type DealRow = typeof deals.$inferSelect;

export function feeTerms(deal: DealRow): FeeTerms {
  switch (deal.feeType) {
    case 'NONE': return { type: 'NONE' };
    // A check constraint guarantees the matching column is set.
    case 'FLAT': return { type: 'FLAT', amount: deal.feeFlat! };
    case 'PERCENT': return { type: 'PERCENT', rate: deal.feeRate!, years: deal.feeYears };
  }
}

interface Totals { pledged: Money; allocated: Money; signed: Money; funded: Money; investors: number }

/** Pledged and allocated cover live commitments; signed includes those already funded. */
async function totalsByDeal(ctx: Ctx): Promise<Map<string, Totals>> {
  const rows = await ctx.db
    .select({
      dealId: commitments.dealId,
      status: commitments.status,
      pledged: sql`sum(${commitments.pledgedAmount})`.mapWith(commitments.pledgedAmount),
      allocated: sql`coalesce(sum(${commitments.allocatedAmount}), 0)`.mapWith(commitments.pledgedAmount),
      investors: sql<number>`count(*)::int`,
    })
    .from(commitments)
    .where(sql`${commitments.status} <> 'CANCELLED'`)
    .groupBy(commitments.dealId, commitments.status);
  const byDeal = Map.groupBy(rows, (r) => r.dealId);
  return new Map([...byDeal].map(([dealId, groups]) => [dealId, {
    pledged: sum(groups.map((g) => g.pledged)),
    allocated: sum(groups.map((g) => g.allocated)),
    signed: sum(groups.filter((g) => g.status !== 'PLEDGED').map((g) => g.allocated)),
    funded: sum(groups.filter((g) => g.status === 'FUNDED').map((g) => g.allocated)),
    investors: groups.reduce((n, g) => n + g.investors, 0),
  }]));
}

/** When each deal's capital was wired to the company, read from the ledger. */
export async function deploymentsByDeal(ctx: Ctx): Promise<Map<string, IsoDate>> {
  const rows = await ctx.db.select({ dealId: journalEntries.dealId, on: journalEntries.effectiveOn }).from(ledgerEntries)
    .innerJoin(journalEntries, eq(journalEntries.id, ledgerEntries.journalEntryId))
    .where(and(eq(ledgerEntries.account, 'INVESTMENT'), gt(ledgerEntries.amount, ZERO)));
  return new Map(rows.flatMap((row) => (row.dealId ? [[row.dealId, row.on]] : [])));
}

function toDto(deal: DealRow, deployedOn: IsoDate | null = null, totals: Totals = { pledged: ZERO, allocated: ZERO, signed: ZERO, funded: ZERO, investors: 0 }) {
  const fee = feeTerms(deal);
  return {
    id: deal.id,
    name: deal.name,
    companyName: deal.companyName,
    status: deal.status,
    targetAmount: toAmountString(deal.targetAmount),
    minCommitment: toAmountString(deal.minCommitment),
    ownershipPct: deal.ownershipPct?.toFixed() ?? null,
    fee: fee.type === 'PERCENT' ? { type: fee.type, rate: fee.rate.toFixed(), years: fee.years }
      : fee.type === 'FLAT' ? { type: fee.type, amount: toAmountString(fee.amount) }
      : { type: fee.type },
    prefRate: deal.prefRate.toFixed(),
    prefMethod: deal.prefMethod,
    carryRate: deal.carryRate.toFixed(),
    catchUpRate: deal.catchUpRate.toFixed(),
    closingDate: deal.closingDate,
    deployedOn,
    totals: {
      pledged: toAmountString(totals.pledged),
      allocated: toAmountString(totals.allocated),
      signed: toAmountString(totals.signed),
      funded: toAmountString(totals.funded),
      investors: totals.investors,
    },
  };
}
export type DealDto = ReturnType<typeof toDto>;

export async function listDeals(ctx: Ctx): Promise<DealDto[]> {
  const rows = await ctx.db.select().from(deals).orderBy(desc(deals.createdAt), deals.name);
  const [totals, deployments] = [await totalsByDeal(ctx), await deploymentsByDeal(ctx)];
  return rows.map((row) => toDto(row, deployments.get(row.id), totals.get(row.id)));
}

/** What investors see: terms only, not how much others have put in. */
export async function listOpenDeals(ctx: Ctx): Promise<Omit<DealDto, 'totals' | 'deployedOn'>[]> {
  const rows = await ctx.db.select().from(deals).where(eq(deals.status, 'OPEN')).orderBy(desc(deals.createdAt), deals.name);
  return rows.map((row) => {
    const { totals: _totals, deployedOn: _deployedOn, ...terms } = toDto(row);
    return terms;
  });
}

export async function getDeal(ctx: Ctx, id: string): Promise<DealDto> {
  const [row] = await ctx.db.select().from(deals).where(eq(deals.id, id));
  if (!row) throw notFound('Deal');
  return toDto(row, (await deploymentsByDeal(ctx)).get(id), (await totalsByDeal(ctx)).get(id));
}

/**
 * Every change to a deal or its commitments takes this lock first, so
 * allocation totals and status checks cannot race each other.
 */
export async function lockDeal(ctx: Ctx, id: string): Promise<DealRow> {
  const [row] = await ctx.db.select().from(deals).where(eq(deals.id, id)).for('update');
  if (!row) throw notFound('Deal');
  return row;
}

const toColumns = ({ fee, ...rest }: DealInput) => ({
  ...rest,
  feeType: fee.type,
  feeFlat: fee.type === 'FLAT' ? fee.amount : null,
  feeRate: fee.type === 'PERCENT' ? fee.rate : null,
  feeYears: fee.type === 'PERCENT' ? fee.years : 1,
});

export async function createDeal(ctx: Ctx, input: DealInput): Promise<DealDto> {
  const [row] = await ctx.db.insert(deals).values({ ...toColumns(input), createdAt: ctx.now() }).returning();
  return toDto(row!);
}

/** Terms are fixed once investors can pledge against them. */
export function updateDeal(ctx: Ctx, id: string, input: DealInput): Promise<DealDto> {
  return inTransaction(ctx, async (tx) => {
    const deal = await lockDeal(tx, id);
    if (deal.status !== 'DRAFT') throw blocked('Terms can only be edited while the deal is a draft');
    await tx.db.update(deals).set(toColumns(input)).where(eq(deals.id, id));
    return getDeal(tx, id);
  });
}

export function openDeal(ctx: Ctx, id: string): Promise<DealDto> {
  return inTransaction(ctx, async (tx) => {
    const deal = await lockDeal(tx, id);
    if (deal.status !== 'DRAFT') throw blocked('Only a draft deal can be opened');
    await tx.db.update(deals).set({ status: 'OPEN' }).where(eq(deals.id, id));
    return getDeal(tx, id);
  });
}

async function countByStatus(ctx: Ctx, dealId: string) {
  const rows = await ctx.db
    .select({ status: commitments.status, count: sql<number>`count(*)::int` })
    .from(commitments).where(eq(commitments.dealId, dealId)).groupBy(commitments.status);
  const count = (status: string) => rows.find((r) => r.status === status)?.count ?? 0;
  return { unfunded: count('PLEDGED') + count('SIGNED'), funded: count('FUNDED') };
}

export function closeDeal(ctx: Ctx, id: string): Promise<DealDto> {
  return inTransaction(ctx, async (tx) => {
    const deal = await lockDeal(tx, id);
    if (deal.status !== 'OPEN') throw blocked('Only an open deal can be closed');
    const { unfunded, funded } = await countByStatus(tx, id);
    if (unfunded > 0) throw blocked(`Fund or cancel the remaining ${unfunded} commitment(s) before closing`);
    if (funded === 0) throw blocked('A deal needs at least one funded commitment to close');
    await tx.db.update(deals).set({ status: 'CLOSED', closingDate: businessDate(tx.now()) }).where(eq(deals.id, id));
    return getDeal(tx, id);
  });
}

export function cancelDeal(ctx: Ctx, id: string): Promise<DealDto> {
  return inTransaction(ctx, async (tx) => {
    const deal = await lockDeal(tx, id);
    if (deal.status !== 'DRAFT' && deal.status !== 'OPEN') throw blocked('Only a draft or open deal can be cancelled');
    const { unfunded, funded } = await countByStatus(tx, id);
    if (unfunded + funded > 0) throw blocked('Cancel every commitment before cancelling the deal');
    await tx.db.update(deals).set({ status: 'CANCELLED' }).where(eq(deals.id, id));
    return getDeal(tx, id);
  });
}
