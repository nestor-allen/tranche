import { createHash } from 'node:crypto';
import { type ImportSummary, bankImports, bankTransactions, commitments, deals, investors, journalEntries, reconciliationMatches } from '@tranche/db';
import {
  type BankRow, type ManualEntry, type Money, type RowResult, ZERO, findDuplicates, min, neg, postExpense, postUnappliedReceipt, postUnappliedRelease,
  reconcile, sub, sum, toAmountString,
} from '@tranche/engine';
import { and, asc, desc, eq, inArray, isNotNull, isNull, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { type Ctx, businessDate } from '../context.ts';
import { parseStatement } from '../csv/parseStatement.ts';
import { blocked, conflict, invalid, notFound } from '../errors.ts';
import { applyCash, changeCommitment, reconcilableCommitments } from './commitments.ts';
import { type BankTransactionRow, RESOLVED, accountTotal, inTreasury, postEntries } from './ledger.ts';

const MAX_ROWS = 5_000;
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const OPEN = ['UNMATCHED', 'NEEDS_REVIEW', 'IGNORED'] as const;
const isOpen = (row: BankTransactionRow) => (OPEN as readonly string[]).includes(row.status);

/**
 * Identifies a row across overlapping statements. Identical rows in one file are
 * separate payments, so each also carries its position among its twins.
 */
function withFingerprints<T extends Omit<BankRow, 'id'>>(rows: readonly T[]): (T & { fingerprint: string })[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const key = [row.postedOn, toAmountString(row.amount), row.description.toUpperCase().replace(/\s+/g, ' ')].join('|');
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    return { ...row, fingerprint: sha256(`${key}|${nth}`) };
  });
}

/** Manual movements that no statement row has confirmed yet. */
async function unconfirmedManualEntries(ctx: Ctx): Promise<ManualEntry[]> {
  const confirmation = alias(bankTransactions, 'confirmation');
  const rows = await ctx.db.select().from(bankTransactions).where(and(
    isNotNull(bankTransactions.matchKey),
    notExists(ctx.db.select({ one: sql`1` }).from(confirmation).where(eq(confirmation.duplicateOfId, bankTransactions.id))),
  ));
  return rows.map((row) => ({ id: row.id, postedOn: row.postedOn, amount: row.amount, matchKey: row.matchKey! }));
}

/**
 * Imports a statement: skips rows seen before, links rows already recorded by
 * hand, books exact reference matches, and queues the rest for a person. Every
 * deposit reaches the ledger either way, so cash always equals the bank.
 */
export function importStatement(ctx: Ctx, { filename, csv }: { filename: string; csv: string }): Promise<ImportSummary> {
  return inTreasury(ctx, async (tx) => {
    const fileSha256 = sha256(csv);
    const [same] = await tx.db.select().from(bankImports).where(eq(bankImports.fileSha256, fileSha256));
    if (same) throw conflict(`This file was already imported on ${businessDate(same.importedAt)}`);

    let parsed;
    try {
      parsed = parseStatement(csv);
    } catch (error) {
      throw invalid((error as Error).message);
    }
    if (parsed.rows.length > MAX_ROWS) throw invalid(`A statement can have at most ${MAX_ROWS} rows`);
    const today = businessDate(tx.now());
    const rejected = [
      ...parsed.rejected,
      ...parsed.rows.filter((r) => r.postedOn > today).map((r) => ({ line: r.line, reason: 'Date is in the future' })),
    ].sort((a, b) => a.line - b.line);
    const candidates = withFingerprints(parsed.rows.filter((r) => r.postedOn <= today));
    if (candidates.length === 0 && rejected.length === 0) throw invalid('The file has no transactions');

    const known = candidates.length === 0 ? [] : await tx.db.select({ fingerprint: bankTransactions.fingerprint }).from(bankTransactions)
      .where(inArray(bankTransactions.fingerprint, candidates.map((r) => r.fingerprint)));
    const knownSet = new Set(known.map((k) => k.fingerprint));
    const fresh = candidates.filter((r) => !knownSet.has(r.fingerprint)).map((r) => ({ ...r, id: r.fingerprint }));

    // Hold every deal, in a fixed order, while matches are decided and booked.
    await tx.db.select({ id: deals.id }).from(deals).orderBy(asc(deals.id)).for('update');
    const targets = await reconcilableCommitments(tx);
    const duplicates = findDuplicates(fresh, await unconfirmedManualEntries(tx), targets.map((t) => t.paymentReference));
    const toMatch = fresh.filter((r) => !duplicates.confirmed.has(r.id) && !duplicates.possible.has(r.id));
    const results = new Map(reconcile(toMatch, targets).rows.map((r) => [r.rowId, r]));

    const [statement] = await tx.db.insert(bankImports).values({ filename, fileSha256, importedAt: tx.now() }).returning();
    const summary: ImportSummary = {
      matched: 0, needsReview: 0, unmatched: 0, outgoing: 0, duplicates: 0, alreadyImported: candidates.length - fresh.length, rejected,
    };
    // Oldest first, the same order the engine matched in.
    for (const row of [...fresh].sort((a, b) => (a.postedOn < b.postedOn ? -1 : a.postedOn > b.postedOn ? 1 : 0))) {
      const base = {
        importId: statement!.id, fingerprint: row.fingerprint, postedOn: row.postedOn, amount: row.amount, description: row.description,
      };
      const duplicateOfId = duplicates.confirmed.get(row.id);
      if (duplicateOfId) {
        await tx.db.insert(bankTransactions).values({ ...base, status: 'DUPLICATE', duplicateOfId });
        summary.duplicates++;
        continue;
      }
      const suggestedDuplicateId = duplicates.possible.get(row.id);
      const result: RowResult = results.get(row.id) ?? { rowId: row.id, status: 'NEEDS_REVIEW', reason: 'NAME_ONLY', candidateIds: [] };
      const [wire] = await tx.db.insert(bankTransactions).values({
        ...base,
        status: result.status,
        ...(suggestedDuplicateId ? { reviewReason: 'POSSIBLE_DUPLICATE', suggestedDuplicateId }
          : result.status === 'NEEDS_REVIEW' ? { reviewReason: result.reason, suggestedCommitmentIds: result.candidateIds } : {}),
      }).returning();
      if (result.status === 'MATCHED') {
        for (const match of result.matches) {
          await changeCommitment(tx, match.commitmentId, (locked) => applyCash(locked, wire!, match.amount, match.matchedBy));
        }
      } else if (row.amount.gt(0)) {
        await postEntries(tx, { dealId: null, bankTransactionId: wire!.id }, [postUnappliedReceipt(row.amount, row.postedOn)]);
      }
      summary[({ MATCHED: 'matched', NEEDS_REVIEW: 'needsReview', UNMATCHED: 'unmatched', IGNORED: 'outgoing' } as const)[result.status]]++;
    }
    await tx.db.update(bankImports).set({ summary }).where(eq(bankImports.id, statement!.id));
    return summary;
  });
}

// ── Review queue ──────────────────────────────────────────────────────

async function lockOpenTransaction(ctx: Ctx, id: string) {
  const [wire] = await ctx.db.select().from(bankTransactions).where(eq(bankTransactions.id, id)).for('update');
  if (!wire) throw notFound('Bank transaction');
  if (!isOpen(wire)) throw blocked('This transaction has already been dealt with');
  const matches = await ctx.db.select({ amount: reconciliationMatches.amount }).from(reconciliationMatches).where(eq(reconciliationMatches.bankTransactionId, id));
  return { wire, remaining: sub(wire.amount, sum(matches.map((m) => m.amount))) };
}

/** Assigns some or all of a wire to a commitment. Money out is treated as a refund. */
export function assignTransaction(ctx: Ctx, input: { transactionId: string; commitmentId: string; amount?: Money | undefined }): Promise<void> {
  return inTreasury(ctx, async (tx) => {
    const { wire, remaining } = await lockOpenTransaction(tx, input.transactionId);
    const incoming = wire.amount.gt(0);
    const left = incoming ? remaining : neg(remaining);
    const amount = input.amount ?? left;
    if (amount.gt(left)) throw invalid(`Only ${toAmountString(left)} of this transaction is still unassigned`);
    if (incoming) await postEntries(tx, { dealId: null, bankTransactionId: wire.id }, [postUnappliedRelease(amount, wire.postedOn)]);
    await changeCommitment(tx, input.commitmentId, (locked) => applyCash(locked, wire, incoming ? amount : neg(amount), 'MANUAL'));
    await tx.db.update(bankTransactions).set(amount.eq(left) ? { ...RESOLVED, status: 'MATCHED' } : { status: 'NEEDS_REVIEW' })
      .where(eq(bankTransactions.id, wire.id));
  });
}

/** Confirms that a flagged row is a payment someone already recorded, and takes it back out of cash. */
export function confirmDuplicate(ctx: Ctx, transactionId: string): Promise<void> {
  return inTreasury(ctx, async (tx) => {
    const { wire, remaining } = await lockOpenTransaction(tx, transactionId);
    const original = wire.suggestedDuplicateId;
    if (!original || !remaining.eq(wire.amount)) throw blocked('This transaction does not look like one that was already recorded');
    if (!(await unconfirmedManualEntries(tx)).some((entry) => entry.id === original)) {
      throw blocked('Another statement row already confirmed that payment');
    }
    await tx.db.update(bankTransactions).set({ ...RESOLVED, status: 'DUPLICATE', duplicateOfId: original }).where(eq(bankTransactions.id, wire.id));
    if (wire.amount.gt(0)) {
      const [receipt] = await tx.db.select({ id: journalEntries.id }).from(journalEntries).where(eq(journalEntries.bankTransactionId, wire.id));
      await postEntries(tx, { dealId: null, bankTransactionId: wire.id, reversesId: receipt!.id },
        [postUnappliedRelease(wire.amount, wire.postedOn, 'Duplicate of a recorded payment')]);
    }
  });
}

/** Books money out, such as a bank fee, as a cost. */
export function bookExpense(ctx: Ctx, transactionId: string): Promise<void> {
  return inTreasury(ctx, async (tx) => {
    const { wire, remaining } = await lockOpenTransaction(tx, transactionId);
    if (wire.amount.gt(0) || !remaining.eq(wire.amount)) throw blocked('Only unassigned money out can be booked as an expense');
    await tx.db.update(bankTransactions).set({ ...RESOLVED, status: 'MATCHED' }).where(eq(bankTransactions.id, wire.id));
    await postEntries(tx, { dealId: null, bankTransactionId: wire.id }, [postExpense(neg(wire.amount), wire.postedOn)]);
  });
}

// ── Reading ───────────────────────────────────────────────────────────

export async function listTransactions(ctx: Ctx) {
  const rows = await ctx.db.select().from(bankTransactions).orderBy(desc(bankTransactions.postedOn), asc(bankTransactions.id));
  const matches = await ctx.db
    .select({ transactionId: reconciliationMatches.bankTransactionId, amount: reconciliationMatches.amount, investorName: investors.legalName, dealName: deals.name })
    .from(reconciliationMatches)
    .innerJoin(commitments, eq(commitments.id, reconciliationMatches.commitmentId))
    .innerJoin(investors, eq(investors.id, commitments.investorId))
    .innerJoin(deals, eq(deals.id, commitments.dealId));
  const byTransaction = Map.groupBy(matches, (m) => m.transactionId);
  return rows.map((row) => {
    const own = byTransaction.get(row.id) ?? [];
    const remaining = sub(row.amount, sum(own.map((m) => m.amount)));
    return {
      id: row.id,
      postedOn: row.postedOn,
      description: row.description,
      amount: toAmountString(row.amount),
      remaining: toAmountString(isOpen(row) ? remaining : ZERO),
      status: row.status,
      manual: row.matchKey !== null,
      reviewReason: row.reviewReason,
      suggestedCommitmentIds: row.suggestedCommitmentIds ?? [],
      matches: own.map((m) => ({ investorName: m.investorName, dealName: m.dealName, amount: toAmountString(m.amount) })),
    };
  });
}

/** Commitments a wire can be assigned to. */
export async function assignableCommitments(ctx: Ctx) {
  const rows = await ctx.db
    .select({ id: commitments.id, investorName: investors.legalName, dealName: deals.name, reference: commitments.paymentReference })
    .from(commitments)
    .innerJoin(investors, eq(investors.id, commitments.investorId))
    .innerJoin(deals, eq(deals.id, commitments.dealId))
    .where(inArray(commitments.status, ['SIGNED', 'FUNDED']))
    .orderBy(asc(investors.legalName), asc(deals.name));
  return rows;
}

/** Proves the ledger against the bank. `variance` must be 0.00. */
export async function getSummary(ctx: Ctx) {
  const transactions = (await ctx.db.select().from(bankTransactions).where(isNull(bankTransactions.duplicateOfId)));
  const matched = await ctx.db.select({ id: reconciliationMatches.bankTransactionId, amount: reconciliationMatches.amount }).from(reconciliationMatches);
  const matchedById = Map.groupBy(matched, (m) => m.id);
  const bank = sum(transactions.map((t) => t.amount));
  // Money out that nobody has classified yet is at the bank but not in the ledger.
  const unbookedOut = sum(transactions.filter((t) => isOpen(t) && t.amount.lt(0))
    .map((t) => min(sub(t.amount, sum((matchedById.get(t.id) ?? []).map((m) => m.amount))), ZERO)));
  const cash = await accountTotal(ctx, 'CASH');
  return {
    bank: toAmountString(bank),
    ledgerCash: toAmountString(cash),
    unbookedOut: toAmountString(unbookedOut),
    variance: toAmountString(sub(sub(bank, cash), unbookedOut)),
    unidentified: toAmountString(neg(await accountTotal(ctx, 'UNAPPLIED_CASH'))),
    refundsOwed: toAmountString(neg(await accountTotal(ctx, 'REFUNDS_PAYABLE'))),
    toReview: transactions.filter(isOpen).length,
  };
}

export async function listImports(ctx: Ctx) {
  const rows = await ctx.db.select().from(bankImports).where(isNotNull(bankImports.summary)).orderBy(desc(bankImports.importedAt)).limit(20);
  return rows.map((row) => ({ id: row.id, filename: row.filename, importedAt: row.importedAt.toISOString(), summary: row.summary! }));
}
