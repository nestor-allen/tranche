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
      line('CASH', p.payment),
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

/**
 * Takes money out of the unidentified pool. Used when a deposit is assigned to a
 * commitment (then booked with `postPayment`) or turns out to be a duplicate.
 */
export function postUnappliedRelease(amount: Money, effectiveOn: IsoDate, memo = 'Deposit identified'): JournalEntry {
  assertPositive(amount);
  return journal(effectiveOn, memo, [
    { account: 'UNAPPLIED_CASH', commitmentId: null, amount },
    { account: 'CASH', commitmentId: null, amount: neg(amount) },
  ]);
}

export interface RefundPosting {
  commitmentId: string;
  amount: Money;
  /** DEPOSIT returns money held on an unfunded commitment; OVERPAYMENT returns the excess on a funded one. */
  from: 'DEPOSIT' | 'OVERPAYMENT';
  effectiveOn: IsoDate;
}

/** Pays money back to an investor. Deposits pass through REFUNDS_PAYABLE so every refund shows there. */
export function postRefund({ commitmentId, amount, from, effectiveOn }: RefundPosting): JournalEntry[] {
  assertPositive(amount);
  const paid = journal(effectiveOn, 'Refund paid', [
    { account: 'REFUNDS_PAYABLE', commitmentId, amount },
    { account: 'CASH', commitmentId, amount: neg(amount) },
  ]);
  if (from === 'OVERPAYMENT') return [paid];
  return [
    journal(effectiveOn, 'Deposit released for refund', [
      { account: 'SUBSCRIPTION_DEPOSITS', commitmentId, amount },
      { account: 'REFUNDS_PAYABLE', commitmentId, amount: neg(amount) },
    ]),
    paid,
  ];
}

/** Wires the raised capital to the company. */
export function postInvestment(amount: Money, effectiveOn: IsoDate): JournalEntry {
  assertPositive(amount);
  return journal(effectiveOn, 'Capital invested', [
    { account: 'INVESTMENT', commitmentId: null, amount },
    { account: 'CASH', commitmentId: null, amount: neg(amount) },
  ]);
}

/** Books a fund cost paid from the bank account. */
export function postExpense(amount: Money, effectiveOn: IsoDate, memo = 'Expense paid'): JournalEntry {
  assertPositive(amount);
  return journal(effectiveOn, memo, [
    { account: 'EXPENSES', commitmentId: null, amount },
    { account: 'CASH', commitmentId: null, amount: neg(amount) },
  ]);
}

/** Books the sale of the whole position. A loss leaves a debit in REALIZED_GAIN. */
export function postExitProceeds(gross: Money, cost: Money, effectiveOn: IsoDate): JournalEntry {
  return journal(effectiveOn, 'Exit proceeds received', [
    { account: 'CASH', commitmentId: null, amount: gross },
    { account: 'INVESTMENT', commitmentId: null, amount: neg(cost) },
    { account: 'REALIZED_GAIN', commitmentId: null, amount: sub(cost, gross) },
  ]);
}

export interface Payee {
  /** Null for the GP. */
  commitmentId: string | null;
  /** Capital originally contributed; zero for the GP. */
  capital: Money;
  payout: Money;
}

/**
 * Closes capital, gain and exit expenses into what each partner is owed, so all
 * three end at zero whether the exit made or lost money.
 */
export function postDistributionDeclared(
  { gross, expenses, payees, effectiveOn }: { gross: Money; expenses: Money; payees: readonly Payee[]; effectiveOn: IsoDate },
): JournalEntry {
  const cost = sum(payees.map((p) => p.capital));
  return journal(effectiveOn, 'Distribution declared', [
    ...payees.map((p): LedgerLine => ({ account: 'LP_CAPITAL', commitmentId: p.commitmentId, amount: p.capital })),
    { account: 'REALIZED_GAIN', commitmentId: null, amount: sub(gross, cost) },
    { account: 'EXPENSES', commitmentId: null, amount: neg(expenses) },
    ...payees.map((p): LedgerLine => ({ account: 'DISTRIBUTIONS_PAYABLE', commitmentId: p.commitmentId, amount: neg(p.payout) })),
  ]);
}

export function postDistributionPaid(commitmentId: string | null, amount: Money, effectiveOn: IsoDate): JournalEntry {
  assertPositive(amount);
  return journal(effectiveOn, 'Distribution paid', [
    { account: 'DISTRIBUTIONS_PAYABLE', commitmentId, amount },
    { account: 'CASH', commitmentId, amount: neg(amount) },
  ]);
}

export function accountBalances(entries: readonly JournalEntry[]): Map<LedgerAccount, Money> {
  const balances = new Map<LedgerAccount, Money>();
  for (const { account, amount } of entries.flatMap((e) => e.lines)) {
    balances.set(account, add(balances.get(account) ?? ZERO, amount));
  }
  return balances;
}
