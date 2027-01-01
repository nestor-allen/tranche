import { sql } from 'drizzle-orm';
import { type AnyPgColumn, bigint, check, date, index, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, moneyCad } from '../columns.ts';
import { commitments, deals } from './deals.ts';
import { distributions } from './exits.ts';
import { bankTransactions } from './treasury.ts';

export const ledgerAccount = pgEnum('ledger_account', [
  'CASH', 'SUBSCRIPTION_DEPOSITS', 'LP_CAPITAL', 'FEE_INCOME', 'REFUNDS_PAYABLE', 'UNAPPLIED_CASH',
  'INVESTMENT', 'REALIZED_GAIN', 'DISTRIBUTIONS_PAYABLE', 'EXPENSES',
]);

/** Append-only. Correct a mistake by posting an entry with `reversesId` set. */
export const journalEntries = pgTable('journal_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Null for an unidentified deposit. */
  dealId: uuid('deal_id').references(() => deals.id),
  effectiveOn: date('effective_on').notNull(),
  memo: text('memo').notNull(),
  bankTransactionId: uuid('bank_transaction_id').references(() => bankTransactions.id),
  distributionId: uuid('distribution_id').references(() => distributions.id),
  reversesId: uuid('reverses_id').unique().references((): AnyPgColumn => journalEntries.id),
  createdAt: createdAt(),
}, (t) => [
  index('journal_entries_deal_idx').on(t.dealId),
  index('journal_entries_bank_transaction_idx').on(t.bankTransactionId),
]);

/** Append-only. Debits positive, credits negative; each journal entry sums to zero. */
export const ledgerEntries = pgTable('ledger_entries', {
  id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
  journalEntryId: uuid('journal_entry_id').notNull().references(() => journalEntries.id),
  account: ledgerAccount('account').notNull(),
  commitmentId: uuid('commitment_id').references(() => commitments.id),
  amount: moneyCad('amount').notNull(),
}, (t) => [
  check('ledger_entries_nonzero', sql`${t.amount} <> 0`),
  index('ledger_entries_journal_idx').on(t.journalEntryId),
  index('ledger_entries_commitment_idx').on(t.commitmentId, t.account),
]);
