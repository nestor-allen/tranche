import { randomInt } from 'node:crypto';
import {
  bankImports, bankTransactions, commitmentEvents, commitments, deals, investors, journalEntries, ledgerEntries, reconciliationMatches,
} from '@tranche/db';
import {
  type CommitmentAction, type IsoDate, type Money, type TransitionError, ZERO, add, allocateDeal, calculateAmountDue, formatCad,
  paymentStatus, postPayment, sub, sum, toAmountString, transition,
} from '@tranche/engine';
import { type SQL, asc, eq, sql } from 'drizzle-orm';
import { type Ctx, businessDate, inTransaction } from '../context.ts';
import { blocked, invalid, notFound, onDuplicate } from '../errors.ts';
import type { PaymentInput } from '../inputs.ts';
import { type DealRow, feeTerms, lockDeal } from './deals.ts';
import { getInvestor, latestCertifications } from './investors.ts';

type CommitmentRow = typeof commitments.$inferSelect;

const TRANSITION_ERRORS: Record<TransitionError, string> = {
  INVALID_TRANSITION: 'This commitment is not at a stage that allows that',
  KYC_NOT_APPROVED: 'Identity verification must be approved before signing',
  NOT_ACCREDITED: 'An accredited investor certification is required before signing',
  CERTIFICATION_EXPIRED: 'The accredited investor certification has expired and must be renewed',
  NOTHING_ALLOCATED: 'This commitment has no allocation to sign for yet',
  NOT_FULLY_PAID: 'The full amount due has not been received',
  FUNDS_MUST_BE_REFUNDED: 'Payments already received must be refunded before cancelling',
};

// ── Reading ───────────────────────────────────────────────────────────

const receivedSql = sql`coalesce((
  select sum(${reconciliationMatches.amount}) from ${reconciliationMatches}
  where ${reconciliationMatches.commitmentId} = ${commitments.id}
), 0)`.mapWith(reconciliationMatches.amount);

async function selectCommitments(ctx: Ctx, where: SQL) {
  const rows = await ctx.db
    .select({ commitment: commitments, deal: deals, investorName: investors.legalName, received: receivedSql })
    .from(commitments)
    .innerJoin(deals, eq(deals.id, commitments.dealId))
    .innerJoin(investors, eq(investors.id, commitments.investorId))
    .where(where)
    .orderBy(asc(commitments.createdAt), asc(commitments.id));
  return rows.map(({ commitment: c, deal, investorName, received }) => {
    // Before signing, the fee is an estimate from the current allocation.
    const due = c.feeAmount && c.amountDue ? { fee: c.feeAmount, amountDue: c.amountDue }
      : c.allocatedAmount ? calculateAmountDue(c.allocatedAmount, feeTerms(deal)) : null;
    const payable = c.status === 'SIGNED' || c.status === 'FUNDED';
    return {
      id: c.id,
      dealId: c.dealId,
      dealName: deal.name,
      investorId: c.investorId,
      investorName,
      status: c.status,
      pledged: toAmountString(c.pledgedAmount),
      allocated: c.allocatedAmount && toAmountString(c.allocatedAmount),
      fee: due && toAmountString(due.fee),
      amountDue: due && toAmountString(due.amountDue),
      received: toAmountString(received),
      paymentStatus: payable && due ? paymentStatus(received, due.amountDue) : null,
      /** Negative: still owed by the investor. Positive: refund owed to them. */
      variance: payable && due ? toAmountString(sub(received, due.amountDue)) : null,
      paymentReference: c.paymentReference,
      signedOn: c.signedAt && businessDate(c.signedAt),
      fundedOn: c.fundedAt,
    };
  });
}
export type CommitmentDto = Awaited<ReturnType<typeof selectCommitments>>[number];

export const listByDeal = (ctx: Ctx, dealId: string): Promise<CommitmentDto[]> =>
  selectCommitments(ctx, eq(commitments.dealId, dealId));

export const listByInvestor = (ctx: Ctx, investorId: string): Promise<CommitmentDto[]> =>
  selectCommitments(ctx, eq(commitments.investorId, investorId));

async function getCommitment(ctx: Ctx, id: string): Promise<CommitmentDto> {
  const [dto] = await selectCommitments(ctx, eq(commitments.id, id));
  if (!dto) throw notFound('Commitment');
  return dto;
}

export async function getHistory(ctx: Ctx, id: string) {
  const rows = await ctx.db.select().from(commitmentEvents)
    .where(eq(commitmentEvents.commitmentId, id)).orderBy(asc(commitmentEvents.id));
  return rows.map((e) => ({ id: String(e.id), from: e.fromStatus, to: e.toStatus, reason: e.reason, at: e.createdAt.toISOString() }));
}

// ── Changing ──────────────────────────────────────────────────────────

interface Locked { ctx: Ctx; deal: DealRow; commitment: CommitmentRow }

/** Runs `change` holding the deal lock, then returns the updated commitment. */
function changeCommitment(ctx: Ctx, id: string, change: (locked: Locked) => Promise<void>): Promise<CommitmentDto> {
  return inTransaction(ctx, async (tx) => {
    const [found] = await tx.db.select({ dealId: commitments.dealId }).from(commitments).where(eq(commitments.id, id));
    if (!found) throw notFound('Commitment');
    const deal = await lockDeal(tx, found.dealId);
    // Read again: the row may have changed while waiting for the lock.
    const [commitment] = await tx.db.select().from(commitments).where(eq(commitments.id, id)).for('update');
    await change({ ctx: tx, deal, commitment: commitment! });
    return getCommitment(tx, id);
  });
}

/** The only code path that changes a commitment's status, and it always writes the audit event. */
async function applyTransition(
  { ctx, commitment }: Locked,
  action: CommitmentAction,
  values: Partial<typeof commitments.$inferInsert>,
  reason: string,
): Promise<void> {
  const result = transition(commitment.status, action);
  if (!result.ok) throw blocked(TRANSITION_ERRORS[result.error]);
  await ctx.db.update(commitments).set({ ...values, status: result.status }).where(eq(commitments.id, commitment.id));
  await ctx.db.insert(commitmentEvents).values({
    commitmentId: commitment.id, fromStatus: commitment.status, toStatus: result.status, reason, createdAt: ctx.now(),
  });
}

async function receivedFor(ctx: Ctx, commitmentId: string): Promise<{ total: Money; payments: { postedOn: IsoDate; amount: Money }[] }> {
  const payments = await ctx.db
    .select({ postedOn: bankTransactions.postedOn, amount: reconciliationMatches.amount })
    .from(reconciliationMatches)
    .innerJoin(bankTransactions, eq(bankTransactions.id, reconciliationMatches.bankTransactionId))
    .where(eq(reconciliationMatches.commitmentId, commitmentId))
    .orderBy(asc(bankTransactions.postedOn));
  return { total: sum(payments.map((p) => p.amount)), payments };
}

// No 0/O, 1/I/L or U/V: investors copy these into bank forms by hand.
const REFERENCE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTWXYZ';
const newPaymentReference = () =>
  `TR-${Array.from({ length: 6 }, () => REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)]).join('')}`;

export function pledge(
  ctx: Ctx,
  input: { dealId: string; investorId: string; amount: Money },
  generateReference: () => string = newPaymentReference,
): Promise<CommitmentDto> {
  return inTransaction(ctx, async (tx) => {
    const deal = await lockDeal(tx, input.dealId);
    if (deal.status !== 'OPEN') throw blocked('This deal is not open for commitments');
    if (input.amount.lt(deal.minCommitment)) {
      throw invalid(`The minimum commitment for this deal is ${formatCad(deal.minCommitment)}`);
    }
    await getInvestor(tx, input.investorId);

    for (let attempt = 0; attempt < 5; attempt++) {
      const [row] = await onDuplicate(
        'one_live_commitment', 'This investor already has a commitment in this deal',
        tx.db.insert(commitments).values({
          dealId: input.dealId, investorId: input.investorId, pledgedAmount: input.amount,
          paymentReference: generateReference(), createdAt: tx.now(),
        }).onConflictDoNothing({ target: commitments.paymentReference }).returning(),
      );
      if (!row) continue; // reference already taken, try another
      await tx.db.insert(commitmentEvents).values({
        commitmentId: row.id, toStatus: 'PLEDGED', reason: `Pledged ${formatCad(input.amount)}`, createdAt: tx.now(),
      });
      return getCommitment(tx, row.id);
    }
    throw new Error('Could not generate a unique payment reference');
  });
}

/**
 * Allocates the unsigned pledges, scaling them back pro-rata if oversubscribed.
 * Signed allocations are contracts, so they come off the target first.
 */
export function allocatePledges(ctx: Ctx, dealId: string): Promise<CommitmentDto[]> {
  return inTransaction(ctx, async (tx) => {
    const deal = await lockDeal(tx, dealId);
    if (deal.status !== 'OPEN') throw blocked('Allocations can only change while the deal is open');
    const rows = await tx.db.select().from(commitments).where(eq(commitments.dealId, dealId));
    const pledged = rows.filter((c) => c.status === 'PLEDGED');
    if (pledged.length === 0) throw blocked('There are no unsigned pledges to allocate');
    const locked = sum(rows.filter((c) => c.status === 'SIGNED' || c.status === 'FUNDED').map((c) => c.allocatedAmount!));
    const allocation = allocateDeal(sub(deal.targetAmount, locked), pledged.map((c) => ({ id: c.id, amount: c.pledgedAmount })));
    for (const [id, allocatedAmount] of allocation) {
      await tx.db.update(commitments).set({ allocatedAmount }).where(eq(commitments.id, id));
    }
    return listByDeal(tx, dealId);
  });
}

/** Overrides one unsigned investor's allocation. */
export function setAllocation(ctx: Ctx, id: string, amount: Money): Promise<CommitmentDto> {
  return changeCommitment(ctx, id, async ({ ctx: tx, deal, commitment }) => {
    if (deal.status !== 'OPEN' || commitment.status !== 'PLEDGED') {
      throw blocked('An allocation can only change before the investor signs');
    }
    if (amount.gt(commitment.pledgedAmount)) throw invalid('An allocation cannot exceed the amount pledged');
    const rows = await tx.db.select().from(commitments).where(eq(commitments.dealId, deal.id));
    const others = sum(rows.filter((c) => c.id !== id && c.status !== 'CANCELLED').map((c) => c.allocatedAmount ?? ZERO));
    const available = sub(deal.targetAmount, others);
    if (amount.gt(available)) throw invalid(`Only ${formatCad(available)} of the target is still available`);
    await tx.db.update(commitments).set({ allocatedAmount: amount }).where(eq(commitments.id, id));
  });
}

export function signCommitment(ctx: Ctx, id: string, signedName: string): Promise<CommitmentDto> {
  return changeCommitment(ctx, id, async (locked) => {
    const { ctx: tx, deal, commitment } = locked;
    if (deal.status !== 'OPEN') throw blocked('This deal is not open for commitments');
    const investor = await getInvestor(tx, commitment.investorId);
    const certification = (await latestCertifications(tx, [commitment.investorId])).get(commitment.investorId);
    const allocated = commitment.allocatedAmount ?? ZERO;
    await applyTransition(locked, {
      type: 'SIGN',
      on: businessDate(tx.now()),
      kycStatus: investor.kycStatus,
      certificationExpiresOn: investor.certification?.expiresOn ?? null,
      allocated,
    }, {
      signedAt: tx.now(),
      certificationId: certification?.id ?? null,
      feeAmount: calculateAmountDue(allocated, feeTerms(deal)).fee,
    }, `Subscription signed by ${signedName}`);
  });
}

export function cancelCommitment(ctx: Ctx, id: string, reason: string): Promise<CommitmentDto> {
  return changeCommitment(ctx, id, async (locked) => {
    const { total } = await receivedFor(locked.ctx, id);
    await applyTransition(locked, { type: 'CANCEL', received: total }, {}, reason);
  });
}

/**
 * Books a wire entered by hand: bank transaction, match, and ledger postings.
 * Funds the commitment once the full amount due has arrived.
 */
export function recordPayment(ctx: Ctx, input: PaymentInput): Promise<CommitmentDto> {
  return changeCommitment(ctx, input.commitmentId, async (locked) => {
    const { ctx: tx, deal, commitment } = locked;
    if (commitment.status !== 'SIGNED' && commitment.status !== 'FUNDED') {
      throw blocked('Payments can only be recorded against a signed commitment');
    }
    if (input.receivedOn > businessDate(tx.now())) throw invalid('The payment date cannot be in the future');

    const [manualImport] = await onDuplicate(
      'bank_imports_file_sha256_unique', 'This payment has already been recorded',
      tx.db.insert(bankImports).values({
        filename: 'Manual entry', fileSha256: `manual:${input.requestId}`, importedAt: tx.now(),
      }).returning(),
    );
    const before = (await receivedFor(tx, commitment.id)).total;
    const [transaction] = await tx.db.insert(bankTransactions).values({
      importId: manualImport!.id, fingerprint: `manual:${input.requestId}`, postedOn: input.receivedOn, amount: input.amount,
      description: `Manual entry ${commitment.paymentReference}`, status: 'MATCHED',
    }).returning();
    await tx.db.insert(reconciliationMatches).values({
      bankTransactionId: transaction!.id, commitmentId: commitment.id, amount: input.amount, matchedBy: 'MANUAL',
    });

    const { total, payments } = await receivedFor(tx, commitment.id);
    const amountDue = commitment.amountDue!;
    const nowFunded = commitment.status === 'SIGNED' && total.gte(amountDue);
    const fundedOn = nowFunded ? coveredOn(payments, amountDue) : null;

    const [receipt, funding] = postPayment({
      commitmentId: commitment.id, allocated: commitment.allocatedAmount!, fee: commitment.feeAmount!,
      receivedBefore: before, payment: input.amount, effectiveOn: input.receivedOn,
    });
    for (const entry of [receipt, funding && { ...funding, effectiveOn: fundedOn ?? funding.effectiveOn }]) {
      if (!entry) continue;
      const [header] = await tx.db.insert(journalEntries).values({
        dealId: deal.id, effectiveOn: entry.effectiveOn, memo: entry.memo, bankTransactionId: transaction!.id,
      }).returning();
      await tx.db.insert(ledgerEntries).values(entry.lines.map((line) => ({ ...line, journalEntryId: header!.id })));
    }

    if (nowFunded) {
      await applyTransition(locked, { type: 'FUND', amountDue, received: total }, { fundedAt: fundedOn }, `Received ${formatCad(total)}`);
    }
  });
}

/** Payments can be entered out of order, so take the date the running total first covered the amount due. */
function coveredOn(payments: readonly { postedOn: IsoDate; amount: Money }[], due: Money): IsoDate | null {
  let running = ZERO;
  for (const payment of payments) {
    running = add(running, payment.amount);
    if (running.gte(due)) return payment.postedOn;
  }
  return null;
}
