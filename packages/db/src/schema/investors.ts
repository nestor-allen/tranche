import { boolean, char, index, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, timestamptz } from '../columns.ts';

export const investorType = pgEnum('investor_type', ['INDIVIDUAL', 'CORPORATION', 'TRUST']);
export const kycStatus = pgEnum('kyc_status', ['NOT_STARTED', 'PENDING', 'APPROVED', 'REJECTED']);

export const investors = pgTable('investors', {
  id: uuid('id').primaryKey().defaultRandom(),
  type: investorType('type').notNull(),
  legalName: text('legal_name').notNull(),
  email: text('email').notNull().unique(),
  province: char('province', { length: 2 }).notNull(),
  kycStatus: kycStatus('kyc_status').notNull().default('NOT_STARTED'),
  kycUpdatedAt: timestamptz('kyc_updated_at'),
  createdAt: createdAt(),
});

/** Append-only history of NI 45-106 accredited investor self-certifications. */
export const accreditationCertifications = pgTable('accreditation_certifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  investorId: uuid('investor_id').notNull().references(() => investors.id),
  /** NI 45-106 paragraph, e.g. "j", "j.1", "k", "l", "m". */
  category: text('category').notNull(),
  /** Form 45-106F9 risk acknowledgement. */
  riskAckSigned: boolean('risk_ack_signed').notNull(),
  signedName: text('signed_name').notNull(),
  certifiedAt: timestamptz('certified_at').notNull(),
  expiresAt: timestamptz('expires_at').notNull(),
}, (t) => [index('certifications_investor_idx').on(t.investorId)]);
