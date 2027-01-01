import { sql } from 'drizzle-orm';
import { check, date, index, pgEnum, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { createdAt, moneyCad, timestamptz } from '../columns.ts';
import { commitments } from './deals.ts';

export const reconStatus = pgEnum('recon_status', ['UNMATCHED', 'NEEDS_REVIEW', 'MATCHED', 'IGNORED']);

export const bankImports = pgTable('bank_imports', {
  id: uuid('id').primaryKey().defaultRandom(),
  filename: text('filename').notNull(),
  /** Stops the same file being imported twice. */
  fileSha256: text('file_sha256').notNull().unique(),
  importedAt: timestamptz('imported_at').notNull().defaultNow(),
});

export const bankTransactions = pgTable('bank_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  importId: uuid('import_id').notNull().references(() => bankImports.id),
  /** Stops overlapping statements importing the same row twice. */
  fingerprint: text('fingerprint').notNull().unique(),
  postedOn: date('posted_on').notNull(),
  amount: moneyCad('amount').notNull(),
  description: text('description').notNull(),
  status: reconStatus('status').notNull().default('UNMATCHED'),
}, (t) => [
  check('bank_transactions_nonzero', sql`${t.amount} <> 0`),
  index('bank_transactions_import_idx').on(t.importId),
]);

export const reconciliationMatches = pgTable('reconciliation_matches', {
  id: uuid('id').primaryKey().defaultRandom(),
  bankTransactionId: uuid('bank_transaction_id').notNull().references(() => bankTransactions.id),
  commitmentId: uuid('commitment_id').notNull().references(() => commitments.id),
  amount: moneyCad('amount').notNull(),
  matchedBy: text('matched_by', { enum: ['REFERENCE', 'NAME_AMOUNT', 'MANUAL'] }).notNull(),
  createdAt: createdAt(),
}, (t) => [
  unique('one_match_per_commitment').on(t.bankTransactionId, t.commitmentId),
  index('reconciliation_matches_commitment_idx').on(t.commitmentId),
  check('reconciliation_matches_positive', sql`${t.amount} > 0`),
  check('reconciliation_matches_matched_by', sql`${t.matchedBy} IN ('REFERENCE', 'NAME_AMOUNT', 'MANUAL')`),
]);
