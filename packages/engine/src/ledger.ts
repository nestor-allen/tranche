import type { IsoDate } from './dates.ts';
import { type Money, ZERO, add, max, min, neg, sub, sum } from './money.ts';

export type LedgerAccount =
  | 'CASH' | 'SUBSCRIPTION_DEPOSITS' | 'LP_CAPITAL' | 'FEE_INCOME' | 'REFUNDS_PAYABLE'
  | 'UNAPPLIED_CASH' | 'INVESTMENT' | 'REALIZED_GAIN' | 'DISTRIBUTIONS_PAYABLE' | 'EXPENSES';

export interface LedgerLine {
  account: LedgerAccount;
  commitmentId: string | null;
  /** Debit positive, credit negative. */
  amount: Money;
}

export interface JournalEntry {
  effectiveOn: IsoDate;
  memo: string;
  lines: LedgerLine[];
}

function journal(effectiveOn: IsoDate, memo: string, lines: LedgerLine[]): JournalEntry {
  const entry = { effectiveOn, memo, lines: lines.filter((l) => !l.amount.isZero()) };
  const balance = sum(entry.lines.map((l) => l.amount));
  if (!balance.isZero()) throw new Error(`Unbalanced journal entry "${memo}": ${balance}`);
  return entry;
}

function assertPositive(amount: Money): void {
  if (amount.lte(0)) throw new RangeError(`Payment must be positive: ${amount}`);
}

export interface PaymentPosting {
  commitmentId: string;
  /** Amount invested, excluding the fee. */
  allocated: Money;
  fee: Money;
  receivedBefore: Money;
  payment: Money;
  effectiveOn: IsoDate;
  /** UNAPPLIED_CASH when a person matches money that was already booked as unidentified. */
  source?: 'CASH' | 'UNAPPLIED_CASH';
}

/**
 * Books an investor payment. Money is held as a deposit until the commitment is
 * fully paid, then released to capital and fees. Any excess is owed back.
 */
export function postPayment(p: PaymentPosting): JournalEntry[] {
  assertPositive(p.payment);
  const due = add(p.allocated, p.fee);
  const stillOwed = max(sub(due, p.receivedBefore), ZERO);
  const deposit = min(p.payment, stillOwed);
  const line = (account: LedgerAccount, amount: Money): LedgerLine => ({
    account, commitmentId: p.commitmentId, amount,
  });

  const entries = [
    journal(p.effectiveOn, 'Investor payment received', [
      line(p.source ?? 'CASH', p.payment),
      line('SUBSCRIPTION_DEPOSITS', neg(deposit)),
      line('REFUNDS_PAYABLE', neg(sub(p.payment, deposit))),
    ]),
  ];
  if (stillOwed.gt(0) && deposit.eq(stillOwed)) {
    entries.push(
      journal(p.effectiveOn, 'Commitment fully funded', [
        line('SUBSCRIPTION_DEPOSITS', due),
        line('LP_CAPITAL', neg(p.allocated)),
        line('FEE_INCOME', neg(p.fee)),
      ]),
    );
  }
  return entries;
}

/** Books money in the bank that has not been matched to a commitment yet. */
export function postUnappliedReceipt(amount: Money, effectiveOn: IsoDate): JournalEntry {
  assertPositive(amount);
  return journal(effectiveOn, 'Unidentified deposit', [
    { account: 'CASH', commitmentId: null, amount },
    { account: 'UNAPPLIED_CASH', commitmentId: null, amount: neg(amount) },
  ]);
}

export function accountBalances(entries: readonly JournalEntry[]): Map<LedgerAccount, Money> {
  const balances = new Map<LedgerAccount, Money>();
  for (const { account, amount } of entries.flatMap((e) => e.lines)) {
    balances.set(account, add(balances.get(account) ?? ZERO, amount));
  }
  return balances;
}
