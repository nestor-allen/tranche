import { type IsoDate, assertIsoDate, daysBetween } from './dates.ts';
import { type Money, ZERO, add, max, money, sub, sum } from './money.ts';

export interface RawBankRow {
  id: string;
  date: string;
  amount: string;
  description: string;
}

export interface BankRow {
  id: string;
  postedOn: IsoDate;
  /** Positive = money in, negative = money out. */
  amount: Money;
  description: string;
}

/** Accepts the amount styles banks export: 25500.00, "$25,500.00", -40.00, (40.00). */
export function parseBankAmount(raw: string): Money {
  const text = raw.trim();
  const parenthesised = /^\((.*)\)$/.exec(text);
  const body = (parenthesised?.[1] ?? text).replace('$', '').trim();
  if (!/^-?(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(body) || (parenthesised && body.startsWith('-'))) {
    throw new RangeError(`Invalid bank amount: "${raw}"`);
  }
  const digits = body.replaceAll(',', '');
  return money(parenthesised ? `-${digits}` : digits);
}

export function parseBankRow(raw: RawBankRow): BankRow {
  const postedOn = raw.date.trim();
  assertIsoDate(postedOn);
  return { id: raw.id, postedOn, amount: parseBankAmount(raw.amount), description: raw.description.trim() };
}

export interface ReconcilableCommitment {
  id: string;
  investorName: string;
  paymentReference: string;
  status: 'PLEDGED' | 'SIGNED' | 'FUNDED' | 'CANCELLED';
  /** Null until allocation and fee are frozen at signing. */
  amountDue: Money | null;
  /** Total matched in earlier imports. */
  alreadyReceived: Money;
}

export interface Match {
  commitmentId: string;
  amount: Money;
  matchedBy: 'REFERENCE';
}

export type ReviewReason =
  | 'COMMITMENT_NOT_PAYABLE' // references a pledge that is unsigned or cancelled
  | 'AMBIGUOUS_SPLIT' // several references, and the amount is not exactly what they owe
  | 'NAME_AND_AMOUNT' // no reference, but name and outstanding amount agree
  | 'NAME_ONLY';

export type RowResult =
  | { rowId: string; status: 'MATCHED'; matches: Match[] }
  | { rowId: string; status: 'NEEDS_REVIEW'; reason: ReviewReason; candidateIds: string[] }
  | { rowId: string; status: 'UNMATCHED' }
  | { rowId: string; status: 'IGNORED' }; // not an incoming payment

export type PaymentStatus = 'UNPAID' | 'UNDERPAID' | 'PAID' | 'OVERPAID';

export interface CommitmentResult {
  commitmentId: string;
  amountDue: Money;
  received: Money;
  /** received - amountDue: negative = still owed, positive = refund owed. */
  variance: Money;
  status: PaymentStatus;
  /** Date this batch brought the commitment to fully paid; null if it did not. */
  fundedOn: IsoDate | null;
}

export interface ReconciliationReport {
  rows: RowResult[];
  commitments: CommitmentResult[];
  totals: { incoming: Money; matched: Money; needsReview: Money; unmatched: Money };
}

const WORD = '[\\p{L}\\p{N}]';
const normalise = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase();

/**
 * Whole-word matcher that tolerates banks changing punctuation ("TR-7K3QX" ->
 * "TR 7K3QX") but never matches inside a longer token (TR-10 vs TR-101).
 */
export function phraseMatcher(phrase: string): (description: string) => boolean {
  const words = normalise(phrase).match(/[\p{L}\p{N}]+/gu);
  if (!words) return () => false;
  const pattern = new RegExp(`(?<!${WORD})${words.join('[^\\p{L}\\p{N}]*')}(?!${WORD})`, 'u');
  return (description) => pattern.test(normalise(description));
}

function assertUnique(ids: readonly string[], label: string): void {
  if (new Set(ids).size !== ids.length) throw new Error(`Duplicate ${label}`);
}

/**
 * Matches incoming bank rows to commitments. Only an exact payment reference
 * matches automatically; anything inferred from names goes to a person.
 */
export function reconcile(
  bankRows: readonly BankRow[],
  commitments: readonly ReconcilableCommitment[],
): ReconciliationReport {
  assertUnique(bankRows.map((r) => r.id), 'bank row id');
  assertUnique(commitments.map((c) => c.id), 'commitment id');
  assertUnique(commitments.map((c) => normalise(c.paymentReference).replace(/[^\p{L}\p{N}]/gu, '')), 'payment reference');

  const received = new Map(commitments.map((c) => [c.id, c.alreadyReceived]));
  const fundedOn = new Map<string, IsoDate>();
  const matchers = commitments.map((c) => ({
    commitment: c,
    hasReference: phraseMatcher(c.paymentReference),
    hasName: phraseMatcher(c.investorName),
  }));

  const isPayable = (c: ReconcilableCommitment): c is ReconcilableCommitment & { amountDue: Money } =>
    (c.status === 'SIGNED' || c.status === 'FUNDED') && c.amountDue !== null;
  const outstanding = (c: ReconcilableCommitment & { amountDue: Money }): Money =>
    max(sub(c.amountDue, received.get(c.id) ?? ZERO), ZERO);

  function matchRow(row: BankRow): RowResult {
    if (row.amount.lte(0)) return { rowId: row.id, status: 'IGNORED' };

    const referenced = matchers.filter((m) => m.hasReference(row.description)).map((m) => m.commitment);
    if (referenced.length > 0) {
      const review = (reason: ReviewReason): RowResult => ({
        rowId: row.id, status: 'NEEDS_REVIEW', reason, candidateIds: referenced.map((c) => c.id),
      });
      const payable = referenced.filter(isPayable);
      if (payable.length !== referenced.length) return review('COMMITMENT_NOT_PAYABLE');

      let matches: Match[];
      const [only] = payable;
      if (payable.length === 1 && only) {
        matches = [{ commitmentId: only.id, amount: row.amount, matchedBy: 'REFERENCE' }];
      } else {
        // One wire for several commitments is only unambiguous when it settles all of them exactly.
        matches = payable.map((c) => ({ commitmentId: c.id, amount: outstanding(c), matchedBy: 'REFERENCE' }));
        if (matches.some((m) => m.amount.isZero()) || !sum(matches.map((m) => m.amount)).eq(row.amount)) {
          return review('AMBIGUOUS_SPLIT');
        }
      }
      for (const match of matches) {
        const commitment = payable.find((c) => c.id === match.commitmentId)!;
        const before = received.get(match.commitmentId) ?? ZERO;
        const after = add(before, match.amount);
        received.set(match.commitmentId, after);
        if (before.lt(commitment.amountDue) && after.gte(commitment.amountDue)) {
          fundedOn.set(match.commitmentId, row.postedOn);
        }
      }
      return { rowId: row.id, status: 'MATCHED', matches };
    }

    const named = matchers.filter((m) => m.hasName(row.description)).map((m) => m.commitment).filter(isPayable);
    const exact = named.filter((c) => outstanding(c).eq(row.amount));
    if (named.length === 0) return { rowId: row.id, status: 'UNMATCHED' };
    return {
      rowId: row.id,
      status: 'NEEDS_REVIEW',
      reason: exact.length > 0 ? 'NAME_AND_AMOUNT' : 'NAME_ONLY',
      candidateIds: (exact.length > 0 ? exact : named).map((c) => c.id),
    };
  }

  // Process chronologically so fundedOn is right even if the statement lists newest first.
  const results = new Map<string, RowResult>();
  for (const row of [...bankRows].sort((a, b) => (a.postedOn < b.postedOn ? -1 : a.postedOn > b.postedOn ? 1 : 0))) {
    results.set(row.id, matchRow(row));
  }
  const rows = bankRows.map((r) => results.get(r.id)!);

  const totalWhere = (include: (status: RowResult['status']) => boolean): Money =>
    sum(bankRows.filter((_, i) => include(rows[i]!.status)).map((r) => r.amount));
  const totals = {
    incoming: totalWhere((s) => s !== 'IGNORED'),
    matched: sum(rows.flatMap((r) => (r.status === 'MATCHED' ? r.matches.map((m) => m.amount) : []))),
    needsReview: totalWhere((s) => s === 'NEEDS_REVIEW'),
    unmatched: totalWhere((s) => s === 'UNMATCHED'),
  };
  const accounted = sum([totals.matched, totals.needsReview, totals.unmatched]);
  if (!accounted.eq(totals.incoming)) {
    throw new Error(`Reconciliation variance: ${sub(totals.incoming, accounted)}`);
  }

  return {
    rows,
    commitments: commitments.filter(isPayable).map((c) => {
      const got = received.get(c.id) ?? ZERO;
      return {
        commitmentId: c.id,
        amountDue: c.amountDue,
        received: got,
        variance: sub(got, c.amountDue),
        status: paymentStatus(got, c.amountDue),
        fundedOn: fundedOn.get(c.id) ?? null,
      };
    }),
    totals,
  };
}

export function paymentStatus(received: Money, due: Money): PaymentStatus {
  if (received.gt(due)) return 'OVERPAID';
  if (received.eq(due)) return 'PAID';
  return received.isZero() ? 'UNPAID' : 'UNDERPAID';
}

// ── Payments a person already recorded ────────────────────────────────

/** Banks post a wire up to a few days either side of the date someone writes down. */
export const DUPLICATE_WINDOW_DAYS = 5;

/** A movement recorded by hand that no statement row has confirmed yet. */
export interface ManualEntry {
  id: string;
  postedOn: IsoDate;
  /** Signed, like a bank row. */
  amount: Money;
  /** Text expected on the statement: a payment reference or company name. */
  matchKey: string;
}

export interface DuplicateCheck {
  /** Bank row id -> manual entry id: same money, so it must not be booked again. */
  confirmed: Map<string, string>;
  /** Same amount and dates, but nothing on the row identifies it. A person decides. */
  possible: Map<string, string>;
}

export const withinDuplicateWindow = (a: IsoDate, b: IsoDate): boolean => Math.abs(daysBetween(a, b)) <= DUPLICATE_WINDOW_DAYS;

/**
 * Finds statement rows for money that was already recorded by hand. Each manual
 * entry can be used once, so a genuine second wire for the same amount still counts.
 * `otherReferences` are known references: a row naming a different one is not a duplicate.
 */
export function findDuplicates(
  rows: readonly BankRow[], manualEntries: readonly ManualEntry[], otherReferences: readonly string[] = [],
): DuplicateCheck {
  const unused = new Map(manualEntries.map((entry) => [entry.id, { ...entry, isNamedIn: phraseMatcher(entry.matchKey) }]));
  const referenceMatchers = otherReferences.map(phraseMatcher);

  function claim(row: BankRow, named: boolean): string | undefined {
    const [best] = [...unused.values()]
      .filter((e) => e.amount.eq(row.amount) && withinDuplicateWindow(e.postedOn, row.postedOn) && (!named || e.isNamedIn(row.description)))
      .sort((a, b) => Math.abs(daysBetween(a.postedOn, row.postedOn)) - Math.abs(daysBetween(b.postedOn, row.postedOn)) || (a.id < b.id ? -1 : 1));
    if (best) unused.delete(best.id);
    return best?.id;
  }

  const chronological = [...rows].sort((a, b) => (a.postedOn < b.postedOn ? -1 : a.postedOn > b.postedOn ? 1 : 0));
  const result: DuplicateCheck = { confirmed: new Map(), possible: new Map() };
  // Certain matches first, so a vague row cannot use up an entry that a labelled row confirms.
  for (const row of chronological) {
    const id = claim(row, true);
    if (id) result.confirmed.set(row.id, id);
  }
  for (const row of chronological) {
    if (result.confirmed.has(row.id) || referenceMatchers.some((matches) => matches(row.description))) continue;
    const id = claim(row, false);
    if (id) result.possible.set(row.id, id);
  }
  return result;
}
