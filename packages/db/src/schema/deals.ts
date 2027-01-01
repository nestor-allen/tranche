import { sql } from 'drizzle-orm';
import { bigint, char, check, date, index, pgEnum, pgTable, smallint, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, moneyCad, rateColumn, timestamptz } from '../columns.ts';
import { accreditationCertifications, investors } from './investors.ts';

export const dealStatus = pgEnum('deal_status', ['DRAFT', 'OPEN', 'CLOSED', 'EXITED', 'CANCELLED']);
export const feeType = pgEnum('fee_type', ['NONE', 'FLAT', 'PERCENT']);
export const prefMethod = pgEnum('pref_method', ['SIMPLE', 'COMPOUND_ANNUAL']);
export const commitmentStatus = pgEnum('commitment_status', ['PLEDGED', 'SIGNED', 'FUNDED', 'CANCELLED']);

export const deals = pgTable('deals', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  companyName: text('company_name').notNull(),
  status: dealStatus('status').notNull().default('DRAFT'),
  targetAmount: moneyCad('target_amount').notNull(),
  minCommitment: moneyCad('min_commitment').notNull(),
  ownershipPct: rateColumn('ownership_pct'),
  feeType: feeType('fee_type').notNull().default('NONE'),
  feeFlat: moneyCad('fee_flat'),
  feeRate: rateColumn('fee_rate'),
  /** Years of percentage fee prepaid at closing. */
  feeYears: smallint('fee_years').notNull().default(1),
  prefRate: rateColumn('pref_rate').notNull().default(sql`0`),
  prefMethod: prefMethod('pref_method').notNull().default('SIMPLE'),
  carryRate: rateColumn('carry_rate').notNull().default(sql`0.20`),
  catchUpRate: rateColumn('catch_up_rate').notNull().default(sql`0`),
  closingDate: date('closing_date'),
  /** The partnership's home province and price per unit, for the report of exempt distribution. */
  headOffice: char('head_office', { length: 2 }),
  unitPrice: moneyCad('unit_price'),
  createdAt: createdAt(),
}, (t) => [
  check('deals_amounts_positive', sql`${t.targetAmount} > 0 AND ${t.minCommitment} > 0`),
  check('deals_ownership_range', sql`${t.ownershipPct} > 0 AND ${t.ownershipPct} <= 1`),
  check('deals_fee_flat', sql`(${t.feeType} = 'FLAT') = (${t.feeFlat} IS NOT NULL) AND ${t.feeFlat} >= 0`),
  check('deals_fee_rate', sql`(${t.feeType} = 'PERCENT') = (${t.feeRate} IS NOT NULL) AND ${t.feeRate} >= 0`),
  check('deals_unit_price', sql`${t.unitPrice} > 0`),
  check('deals_fee_years', sql`${t.feeYears} >= 1`),
  check('deals_pref_rate', sql`${t.prefRate} >= 0`),
  check('deals_carry_rate', sql`${t.carryRate} BETWEEN 0 AND 1`),
  // Below the carry rate a catch-up could never complete; the engine rejects it too.
  check('deals_catch_up_rate', sql`${t.catchUpRate} = 0 OR (${t.catchUpRate} > ${t.carryRate} AND ${t.catchUpRate} <= 1)`),
]);

export const commitments = pgTable('commitments', {
  id: uuid('id').primaryKey().defaultRandom(),
  dealId: uuid('deal_id').notNull().references(() => deals.id),
  investorId: uuid('investor_id').notNull().references(() => investors.id),
  certificationId: uuid('certification_id').references(() => accreditationCertifications.id),
  status: commitmentStatus('status').notNull().default('PLEDGED'),
  pledgedAmount: moneyCad('pledged_amount').notNull(),
  /** After any oversubscription scale-back. */
  allocatedAmount: moneyCad('allocated_amount'),
  /** Frozen at signing. */
  feeAmount: moneyCad('fee_amount'),
  amountDue: moneyCad('amount_due').generatedAlwaysAs(sql`allocated_amount + fee_amount`),
  paymentReference: text('payment_reference').notNull().unique(),
  signedAt: timestamptz('signed_at'),
  /** Starts the preferred return clock. */
  fundedAt: date('funded_at'),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('one_live_commitment').on(t.dealId, t.investorId).where(sql`${t.status} <> 'CANCELLED'`),
  index('commitments_investor_idx').on(t.investorId),
  check('commitments_amounts', sql`${t.pledgedAmount} > 0 AND ${t.allocatedAmount} >= 0 AND ${t.feeAmount} >= 0`),
  check('commitments_signed_complete', sql`${t.status} NOT IN ('SIGNED', 'FUNDED') OR (${t.signedAt} IS NOT NULL AND ${t.certificationId} IS NOT NULL AND ${t.allocatedAmount} IS NOT NULL AND ${t.feeAmount} IS NOT NULL)`),
  check('commitments_funded_complete', sql`${t.status} <> 'FUNDED' OR ${t.fundedAt} IS NOT NULL`),
]);

/** Append-only audit trail of the commitment state machine. */
export const commitmentEvents = pgTable('commitment_events', {
  id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
  commitmentId: uuid('commitment_id').notNull().references(() => commitments.id),
  fromStatus: commitmentStatus('from_status'),
  toStatus: commitmentStatus('to_status').notNull(),
  reason: text('reason'),
  createdAt: createdAt(),
}, (t) => [index('commitment_events_commitment_idx').on(t.commitmentId)]);
