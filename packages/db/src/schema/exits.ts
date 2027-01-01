import { sql } from 'drizzle-orm';
import { check, date, index, jsonb, pgEnum, pgTable, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, moneyCad, rateColumn } from '../columns.ts';
import { commitments, deals } from './deals.ts';

export const distributionStatus = pgEnum('distribution_status', ['DRAFT', 'FINAL', 'PAID']);
export const waterfallTier = pgEnum('waterfall_tier', [
  'RETURN_OF_CAPITAL', 'PREFERRED_RETURN', 'GP_CATCH_UP', 'RESIDUAL_LP', 'CARRIED_INTEREST',
]);

/** Waterfall terms as used. Rates are strings because JSON numbers are floats. */
export interface TermsSnapshot {
  prefRate: string;
  prefMethod: 'SIMPLE' | 'COMPOUND_ANNUAL';
  carryRate: string;
  catchUpRate: string;
}

export const distributions = pgTable('distributions', {
  id: uuid('id').primaryKey().defaultRandom(),
  dealId: uuid('deal_id').notNull().references(() => deals.id),
  status: distributionStatus('status').notNull().default('DRAFT'),
  eventDate: date('event_date').notNull(),
  exitValuation: moneyCad('exit_valuation').notNull(),
  /** At exit, after dilution. */
  ownershipPct: rateColumn('ownership_pct').notNull(),
  grossProceeds: moneyCad('gross_proceeds').notNull(),
  expenses: moneyCad('expenses').notNull().default(sql`0`),
  netProceeds: moneyCad('net_proceeds').generatedAlwaysAs(sql`gross_proceeds - expenses`),
  termsSnapshot: jsonb('terms_snapshot').$type<TermsSnapshot>().notNull(),
  createdAt: createdAt(),
}, (t) => [
  index('distributions_deal_idx').on(t.dealId),
  // v1 models a single exit per deal.
  uniqueIndex('one_exit_per_deal').on(t.dealId).where(sql`${t.status} <> 'DRAFT'`),
  check('distributions_ownership_range', sql`${t.ownershipPct} > 0 AND ${t.ownershipPct} <= 1`),
  check('distributions_amounts', sql`${t.exitValuation} >= 0 AND ${t.expenses} >= 0 AND ${t.expenses} <= ${t.grossProceeds}`),
]);

/** One row per recipient per tier. A null commitment is the GP. */
export const distributionAllocations = pgTable('distribution_allocations', {
  id: uuid('id').primaryKey().defaultRandom(),
  distributionId: uuid('distribution_id').notNull().references(() => distributions.id),
  commitmentId: uuid('commitment_id').references(() => commitments.id),
  tier: waterfallTier('tier').notNull(),
  amount: moneyCad('amount').notNull(),
}, (t) => [
  unique('one_allocation_per_tier').on(t.distributionId, t.commitmentId, t.tier).nullsNotDistinct(),
  check('distribution_allocations_nonnegative', sql`${t.amount} >= 0`),
  check('distribution_allocations_gp_tiers', sql`(${t.commitmentId} IS NULL) = (${t.tier} IN ('GP_CATCH_UP', 'CARRIED_INTEREST'))`),
]);
