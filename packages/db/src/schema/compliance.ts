import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, timestamptz } from '../columns.ts';
import { deals } from './deals.ts';
import { investors } from './investors.ts';

/** What Schedule 1 of Form 45-106F1 asks about each purchaser, beyond the investor record. */
export const investorDetails = pgTable('investor_details', {
  investorId: uuid('investor_id').primaryKey().references(() => investors.id),
  /** Individuals only. */
  familyName: text('family_name'),
  givenName: text('given_name'),
  otherNames: text('other_names'),
  street: text('street').notNull(),
  municipality: text('municipality').notNull(),
  postalCode: text('postal_code').notNull(),
  phone: text('phone').notNull(),
  isRegistrant: boolean('is_registrant').notNull(),
  isInsider: boolean('is_insider').notNull(),
  updatedAt: timestamptz('updated_at').notNull(),
}, (t) => [check('investor_details_names', sql`(${t.familyName} IS NULL) = (${t.givenName} IS NULL)`)]);

/** The report as filed. Amounts are strings because JSON numbers are floats. */
export interface DistributionReport {
  issuer: string;
  headOffice: string | null;
  distributedOn: string;
  unitPrice: string | null;
  jurisdictions: string[];
  lines: { province: string; exemption: string; purchasers: number; amount: string }[];
  totalPurchasers: number;
  totalAmount: string;
  totalUnits: string | null;
  purchasers: {
    investorId: string; name: string; familyName: string | null; givenName: string | null; otherNames: string | null; entityName: string | null;
    street: string | null; municipality: string | null; province: string; postalCode: string | null; phone: string | null; email: string;
    units: string | null; amount: string; exemption: string; paragraph: string; isRegistrant: boolean | null; isInsider: boolean | null;
  }[];
}

/** A report recorded as filed on SEDAR+. Append-only: a corrected date or number is a newer row. */
export const distributionFilings = pgTable('distribution_filings', {
  id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
  dealId: uuid('deal_id').notNull().references(() => deals.id),
  filedOn: date('filed_on').notNull(),
  /** SEDAR+ submission number. */
  reference: text('reference').notNull(),
  report: jsonb('report').$type<DistributionReport>().notNull(),
  createdAt: createdAt(),
}, (t) => [index('distribution_filings_deal_idx').on(t.dealId)]);
