import { bankImports, bankTransactions, journalEntries, ledgerEntries, reconciliationMatches } from '@tranche/db';
import {
  type IsoDate, type JournalEntry, type LedgerAccount, type Money, ZERO, formatCad, phraseMatcher, postUnappliedRelease, withinDuplicateWindow,
} from '@tranche/engine';
import { and, eq, inArray, isNull, notExists, sql } from 'drizzle-orm';
import { type Ctx, businessDate, inTransaction } from '../context.ts';
import { conflict, invalid, onDuplicate } from '../errors.ts';

export type BankTransactionRow = typeof bankTransactions.$inferSelect;

/**
 * Runs `work` with every other cash movement waiting. Statement imports and
 * hand-recorded payments each check for the other, which only works one at a time.
 * Always taken before a deal lock, so the two can never deadlock.
 */
export const inTreasury = <T>(ctx: Ctx, work: (ctx: Ctx) => Promise<T>): Promise<T> =>
  inTransaction(ctx, async (tx) => {
    await tx.db.execute(sql`select pg_advisory_xact_lock(hashtext('tranche-treasury'))`);
    return work(tx);
  });

interface EntryLinks { dealId: string | null; bankTransactionId?: string; distributionId?: string; reversesId?: string }

export async function postEntries(ctx: Ctx, links: EntryLinks, entries: readonly JournalEntry[]): Promise<void> {
  for (const { effectiveOn, memo, lines } of entries) {
    const [header] = await ctx.db.insert(journalEntries).values({ ...links, effectiveOn, memo }).returning();
    await ctx.db.insert(ledgerEntries).values(lines.map((line) => ({ ...line, journalEntryId: header!.id })));
  }
}

export async function accountTotal(ctx: Ctx, account: LedgerAccount): Promise<Money> {
  const [row] = await ctx.db.select({ total: sql`coalesce(sum(${ledgerEntries.amount}), 0)`.mapWith(ledgerEntries.amount) })
    .from(ledgerEntries).where(eq(ledgerEntries.account, account));
  return row?.total ?? ZERO;
}

export const RESOLVED = { reviewReason: null, suggestedCommitmentIds: null, suggestedDuplicateId: null } as const;

interface CashMovement {
  /** Positive for money in, negative for money out. */
  amount: Money;
  on: IsoDate;
  /** What the bank is likely to print: a payment reference or a name. */
  matchKey: string;
  description: string;
  requestId: string;
  /**
   * What to do when an imported row has the right amount and date but does not
   * mention `matchKey`. Investor payments BLOCK so a person decides whose money it is.
   */
  unlabelled: 'ADOPT' | 'BLOCK';
}

/**
 * Records money moving in or out by hand. If an imported statement already shows
 * it, that row is used instead of adding a second one.
 */
export async function recordCash(ctx: Ctx, movement: CashMovement): Promise<BankTransactionRow> {
  const { amount, on, matchKey, requestId } = movement;
  if (on > businessDate(ctx.now())) throw invalid('The payment date cannot be in the future');

  const open = (await ctx.db.select().from(bankTransactions).where(and(
    eq(bankTransactions.amount, amount),
    isNull(bankTransactions.matchKey),
    inArray(bankTransactions.status, ['UNMATCHED', 'NEEDS_REVIEW', 'IGNORED']),
    notExists(ctx.db.select({ one: sql`1` }).from(reconciliationMatches).where(eq(reconciliationMatches.bankTransactionId, bankTransactions.id))),
  ))).filter((row) => withinDuplicateWindow(row.postedOn, on));
  const isNamed = phraseMatcher(matchKey);
  const found = open.find((row) => isNamed(row.description)) ?? (movement.unlabelled === 'ADOPT' ? open[0] : undefined);
  if (!found && open[0]) {
    throw conflict(`An imported deposit of ${formatCad(amount)} on ${open[0].postedOn} is waiting for review. Assign it in Treasury instead of recording it again.`);
  }
  if (found) {
    await ctx.db.update(bankTransactions).set({ ...RESOLVED, status: 'MATCHED' }).where(eq(bankTransactions.id, found.id));
    if (amount.gt(0)) await postEntries(ctx, { dealId: null, bankTransactionId: found.id }, [postUnappliedRelease(amount, found.postedOn)]);
    return found;
  }

  const [manual] = await onDuplicate(
    'bank_imports_file_sha256_unique', 'This payment has already been recorded',
    ctx.db.insert(bankImports).values({ filename: 'Manual entry', fileSha256: `manual:${requestId}`, importedAt: ctx.now() }).returning(),
  );
  const [row] = await ctx.db.insert(bankTransactions).values({
    importId: manual!.id, fingerprint: `manual:${requestId}`, postedOn: on, amount, matchKey, description: movement.description, status: 'MATCHED',
  }).returning();
  return row!;
}

/** Stops someone recording a payment the last statement import already booked to this commitment. */
export async function assertNotOnStatement(ctx: Ctx, commitmentId: string, amount: Money, on: IsoDate): Promise<void> {
  const rows = await ctx.db.select({ postedOn: bankTransactions.postedOn }).from(reconciliationMatches)
    .innerJoin(bankTransactions, eq(bankTransactions.id, reconciliationMatches.bankTransactionId))
    .where(and(eq(reconciliationMatches.commitmentId, commitmentId), eq(reconciliationMatches.amount, amount), isNull(bankTransactions.matchKey)));
  const booked = rows.find((row) => withinDuplicateWindow(row.postedOn, on));
  if (booked) throw conflict(`${formatCad(amount.abs() as Money)} on ${booked.postedOn} is already booked from an imported statement`);
}
