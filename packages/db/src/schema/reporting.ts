import { sql } from 'drizzle-orm';
import { bigint, check, date, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, moneyCad, rateColumn, timestamptz } from '../columns.ts';
import { deals } from './deals.ts';
import { investors } from './investors.ts';

export const valuationBasis = pgEnum('valuation_basis', ['PRICED_ROUND', 'ESTIMATE', 'WRITE_DOWN']);

/** What a company is worth, dated. Append-only: a correction is a newer row for the same date. */
export const valuations = pgTable('valuations', {
  id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
  dealId: uuid('deal_id').notNull().references(() => deals.id),
  asOf: date('as_of').notNull(),
  companyValue: moneyCad('company_value').notNull(),
  /** The partnership's stake on that date, after any dilution. */
  ownershipPct: rateColumn('ownership_pct').notNull(),
  basis: valuationBasis('basis').notNull(),
  /** Why this number. An auditor will ask. */
  note: text('note').notNull(),
  createdAt: createdAt(),
}, (t) => [
  index('valuations_deal_idx').on(t.dealId, t.asOf),
  check('valuations_range', sql`${t.companyValue} >= 0 AND ${t.ownershipPct} > 0 AND ${t.ownershipPct} <= 1`),
]);

/** What a company reported for one quarter. Append-only, like valuations. */
export const companyUpdates = pgTable('company_updates', {
  id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
  dealId: uuid('deal_id').notNull().references(() => deals.id),
  periodEnd: date('period_end').notNull(),
  /** For the quarter. */
  revenue: moneyCad('revenue').notNull(),
  cash: moneyCad('cash').notNull(),
  /** Average per month over the quarter. Zero when the company is not burning cash. */
  monthlyBurn: moneyCad('monthly_burn').notNull(),
  headcount: integer('headcount'),
  highlights: text('highlights').notNull(),
  createdAt: createdAt(),
}, (t) => [
  index('company_updates_deal_idx').on(t.dealId, t.periodEnd),
  check('company_updates_quarter_end', sql`${t.periodEnd} = (date_trunc('quarter', ${t.periodEnd}::timestamp) + interval '3 months - 1 day')::date`),
  check('company_updates_amounts', sql`${t.revenue} >= 0 AND ${t.cash} >= 0 AND ${t.monthlyBurn} >= 0 AND ${t.headcount} >= 0`),
]);

/** One investor's quarter, exactly as published. Amounts are strings because JSON numbers are floats. */
export interface Statement {
  investorName: string;
  totals: Performance & { irr: string | null };
  positions: (Performance & {
    dealId: string;
    dealName: string;
    companyName: string;
    status: 'HELD' | 'EXITED';
    capital: string;
    fee: string;
    /** Null when held at cost. */
    valuedOn: string | null;
    basis: (typeof valuationBasis.enumValues)[number] | null;
    update: { periodEnd: string; revenue: string; cash: string; monthlyBurn: string; runwayMonths: number | null; headcount: number | null; highlights: string } | null;
  })[];
}
export interface Performance { paidIn: string; distributed: string; value: string; multiple: string | null }

export const reportPeriods = pgTable('report_periods', {
  periodEnd: date('period_end').primaryKey(),
  publishedAt: timestamptz('published_at').notNull(),
});

/** Frozen at publication, so a later correction cannot change what an investor was sent. */
export const investorStatements = pgTable('investor_statements', {
  periodEnd: date('period_end').notNull().references(() => reportPeriods.periodEnd),
  investorId: uuid('investor_id').notNull().references(() => investors.id),
  statement: jsonb('statement').$type<Statement>().notNull(),
}, (t) => [primaryKey({ columns: [t.periodEnd, t.investorId] }), index('investor_statements_investor_idx').on(t.investorId)]);
