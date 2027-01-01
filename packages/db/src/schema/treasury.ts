import { sql } from 'drizzle-orm';
import { type AnyPgColumn, check, date, index, jsonb, pgEnum, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { createdAt, moneyCad, timestamptz } from '../columns.ts';
import { commitments } from './deals.ts';

export const reconStatus = pgEnum('recon_status', ['UNMATCHED', 'NEEDS_REVIEW', 'MATCHED', 'IGNORED', 'DUPLICATE']);

/** What happened to each row of a statement, kept so the result survives a reload. */
export interface ImportSummary {
  matched: number;
  needsReview: number;
  unmatched: number;
  outgoing: number;
  duplicates: number;
  /** Rows skipped because an earlier statement already had them. */
  alreadyImported: number;
  rejected: { line: number; reason: string }[];
}

export const bankImports = pgTable('bank_imports', {
  id: uuid('id').primaryKey().defaultRandom(),
  filename: text('filename').notNull(),
  /** Stops the same file being imported twice. */
  fileSha256: text('file_sha256').notNull().unique(),
  importedAt: timestamptz('imported_at').notNull().defaultNow(),
  /** Null for movements recorded by hand. */
  summary: jsonb('summary').$type<ImportSummary>(),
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
  /** Set only on movements recorded by hand: text that identifies them on a statement. */
  matchKey: text('match_key'),
  /** The manual movement this statement row confirms. Its money is already booked. */
  duplicateOfId: uuid('duplicate_of_id').unique().references((): AnyPgColumn => bankTransactions.id),
  reviewReason: text('review_reason'),
  /** What a reviewer should look at first. */
  suggestedCommitmentIds: uuid('suggested_commitment_ids').array(),
  suggestedDuplicateId: uuid('suggested_duplicate_id').references((): AnyPgColumn => bankTransactions.id),
}, (t) => [
  // Compared as text because an enum value cannot be used in the transaction that adds it.
  check('bank_transactions_duplicate', sql`(${t.status}::text = 'DUPLICATE') = (${t.duplicateOfId} IS NOT NULL)`),
  check('bank_transactions_duplicate_source', sql`${t.duplicateOfId} IS NULL OR ${t.matchKey} IS NULL`),
  check('bank_transactions_nonzero', sql`${t.amount} <> 0`),
  index('bank_transactions_import_idx').on(t.importId),
]);

/** Append-only. Signed like the wire: positive for money in, negative for a refund. */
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
  check('reconciliation_matches_nonzero', sql`${t.amount} <> 0`),
  check('reconciliation_matches_matched_by', sql`${t.matchedBy} IN ('REFERENCE', 'NAME_AMOUNT', 'MANUAL')`),
]);
