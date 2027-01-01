import {
  type JournalEntry, type Money, ZERO, calculateAmountDue, calculateExitProceeds, money, postPayment, rate, reconcile, runWaterfall,
} from '@tranche/engine';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Db, accreditationCertifications, bankImports, bankTransactions, commitmentEvents, commitments, deals,
  distributionAllocations, distributions, investors, journalEntries, ledgerEntries,
  companyUpdates, distributionFilings, reconciliationMatches, reportPeriods, users, valuations,
} from '../src/index.ts';
import { createTestDb } from '../src/testing.ts';

const m = (v: string): Money => money(v);

let db: Db;
let close: (() => Promise<void>) | undefined;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
}, 30_000);
afterAll(() => close?.());

/** Drizzle wraps driver errors; the Postgres message is on `cause`. */
async function rejection(query: PromiseLike<unknown>): Promise<string> {
  try {
    await query;
  } catch (error) {
    const { cause, message } = error as Error;
    return cause instanceof Error ? cause.message : message;
  }
  throw new Error('Expected the database to reject this');
}

let n = 0;
async function newDeal(over: Partial<typeof deals.$inferInsert> = {}) {
  const [deal] = await db.insert(deals).values({
    name: `SPV ${++n}`, companyName: 'Acme', targetAmount: m('100000'), minCommitment: m('1000'), ...over,
  }).returning();
  return deal!;
}
async function newSigned(dealId: string, allocated: Money, fee: Money) {
  const id = ++n;
  const [investor] = await db.insert(investors).values({
    type: 'INDIVIDUAL', legalName: `Investor ${id}`, email: `i${id}@example.com`, province: 'ON', kycStatus: 'APPROVED',
  }).returning();
  const now = new Date();
  const [cert] = await db.insert(accreditationCertifications).values({
    investorId: investor!.id, category: 'j', riskAckSigned: true, signedName: investor!.legalName,
    certifiedAt: now, expiresAt: new Date(now.getTime() + 365 * 86_400_000),
  }).returning();
  const commitment = await insertCommitment({
    dealId, investorId: investor!.id, certificationId: cert!.id, status: 'SIGNED', signedAt: now,
    pledgedAmount: allocated, allocatedAmount: allocated, feeAmount: fee, paymentReference: `TR-${id}`,
  });
  return { commitment, investor: investor! };
}
const insertCommitment = (values: typeof commitments.$inferInsert) =>
  db.transaction(async (tx) => {
    const [commitment] = await tx.insert(commitments).values(values).returning();
    await tx.insert(commitmentEvents).values({ commitmentId: commitment!.id, toStatus: commitment!.status });
    return commitment!;
  });
/** Updates a SIGNED commitment's status along with its audit event. */
const moveTo = (id: string, toStatus: 'FUNDED' | 'CANCELLED', fundedAt: string | null = null) =>
  db.transaction(async (tx) => {
    await tx.update(commitments).set({ status: toStatus, fundedAt }).where(eq(commitments.id, id));
    await tx.insert(commitmentEvents).values({ commitmentId: id, fromStatus: 'SIGNED', toStatus });
  });
const post = (dealId: string | null, entry: JournalEntry) =>
  db.transaction(async (tx) => {
    const [header] = await tx.insert(journalEntries).values({ dealId, effectiveOn: entry.effectiveOn, memo: entry.memo }).returning();
    await tx.insert(ledgerEntries).values(entry.lines.map((line) => ({ ...line, journalEntryId: header!.id })));
    return header!;
  });
const balancedEntry = (): JournalEntry => ({
  effectiveOn: '2026-03-02', memo: 'test',
  lines: [{ account: 'CASH', commitmentId: null, amount: m('10') }, { account: 'UNAPPLIED_CASH', commitmentId: null, amount: m('-10') }],
});

describe('money columns', () => {
  it('round-trips the largest amount exactly', async () => {
    const deal = await newDeal({ targetAmount: m('999999999999999.99') });
    expect(deal.targetAmount.toFixed(2)).toBe('999999999999999.99');
  });
  it('rejects fractional cents even from raw SQL', async () => {
    const deal = await newDeal();
    expect(await rejection(db.execute(sql`UPDATE deals SET target_amount = 1.005 WHERE id = ${deal.id}`))).toMatch(/money_cad/);
  });
  it('rejects rates that Postgres would round', async () => {
    expect(await rejection(newDeal({ carryRate: rate('0.2000001') }))).toMatch(/6 decimal/);
  });
});

describe('deal and commitment constraints', () => {
  it('requires fee terms that agree with the fee type', async () => {
    expect(await rejection(newDeal({ feeType: 'PERCENT' }))).toMatch(/deals_fee_rate/);
    expect(await rejection(newDeal({ feeFlat: m('5') }))).toMatch(/deals_fee_flat/);
  });
  it('rejects a catch-up at or below the carry rate', async () => {
    expect(await rejection(newDeal({ catchUpRate: rate('0.2') }))).toMatch(/deals_catch_up_rate/);
  });
  it('computes amount due and blocks incomplete or duplicate commitments', async () => {
    const deal = await newDeal();
    const { commitment, investor } = await newSigned(deal.id, m('25000'), m('500'));
    expect(commitment.amountDue!.toFixed(2)).toBe('25500.00');

    const set = (values: Partial<typeof commitments.$inferInsert>) =>
      db.update(commitments).set(values).where(eq(commitments.id, commitment.id));
    expect(await rejection(set({ status: 'FUNDED' }))).toMatch(/funded_complete/);
    expect(await rejection(set({ certificationId: null }))).toMatch(/signed_complete/);

    const again = { dealId: deal.id, investorId: investor.id, pledgedAmount: m('1000') };
    expect(await rejection(db.insert(commitments).values({ ...again, paymentReference: `TR-${++n}` }))).toMatch(/one_live_commitment/);
    await moveTo(commitment.id, 'CANCELLED');
    await insertCommitment({ ...again, paymentReference: `TR-${++n}` });
  });
  it('rejects a status change that has no audit event', async () => {
    const deal = await newDeal();
    const { commitment, investor } = await newSigned(deal.id, m('1000'), ZERO);
    const cancel = db.update(commitments).set({ status: 'CANCELLED' }).where(eq(commitments.id, commitment.id));
    expect(await rejection(cancel)).toMatch(/without an audit event/);
    const pledge = { dealId: (await newDeal()).id, investorId: investor.id, pledgedAmount: m('1000'), paymentReference: `TR-${++n}` };
    expect(await rejection(db.insert(commitments).values(pledge))).toMatch(/without an audit event/);
  });
});

describe('ledger triggers', () => {
  it('accepts a balanced entry', async () => {
    await post(null, balancedEntry());
  });
  it('rejects an entry that is off by one cent, or has no lines', async () => {
    const entry = balancedEntry();
    entry.lines[1]!.amount = m('-9.99');
    expect(await rejection(post(null, entry))).toMatch(/unbalanced: 2 line\(s\), balance 0\.01/);
    expect(await rejection(db.insert(journalEntries).values({ effectiveOn: '2026-03-02', memo: 'empty' }))).toMatch(/unbalanced: 0/);
  });
  it('rejects new lines on a posted entry, even balanced ones', async () => {
    const { id } = await post(null, balancedEntry());
    const lines = balancedEntry().lines.map((line) => ({ ...line, journalEntryId: id }));
    expect(await rejection(db.insert(ledgerEntries).values(lines))).toMatch(/already posted/);
  });
  it('blocks update, delete and truncate on every append-only table', async () => {
    for (const table of [ledgerEntries, journalEntries, commitmentEvents, accreditationCertifications]) {
      expect(await rejection(db.delete(table))).toMatch(/append-only/);
      expect(await rejection(db.execute(sql`UPDATE ${table} SET id = id`))).toMatch(/append-only|can only be updated to DEFAULT/);
      expect(await rejection(db.execute(sql`TRUNCATE ${table} CASCADE`))).toMatch(/append-only/);
    }
    expect(await rejection(db.update(ledgerEntries).set({ amount: m('1') }))).toMatch(/append-only/);
    expect(await rejection(db.update(commitmentEvents).set({ reason: 'x' }))).toMatch(/append-only/);
  });
});

describe('treasury triggers', () => {
  const wire = async (amount: string, over: Partial<typeof bankTransactions.$inferInsert> = {}) => {
    const [file] = await db.insert(bankImports).values({ filename: 'x.csv', fileSha256: `sha-${++n}` }).returning();
    const [row] = await db.insert(bankTransactions).values({
      importId: file!.id, fingerprint: `fp-${++n}`, postedOn: '2026-03-02', amount: m(amount), description: 'WIRE', ...over,
    }).returning();
    return row!;
  };
  const target = async () => (await newSigned((await newDeal()).id, m('25000'), ZERO)).commitment.id;
  const match = (bankTransactionId: string, commitmentId: string, amount: string) =>
    db.insert(reconciliationMatches).values({ bankTransactionId, commitmentId, amount: m(amount), matchedBy: 'MANUAL' });

  it('never lets matches exceed the wire, for money in or out', async () => {
    const [a, b] = [await target(), await target()];
    const incoming = await wire('100');
    await match(incoming.id, a, '60');
    expect(await rejection(match(incoming.id, b, '40.01'))).toMatch(/exceed bank transaction/);
    await match(incoming.id, b, '40');
    const refund = await wire('-50');
    expect(await rejection(match(refund.id, a, '-50.01'))).toMatch(/exceed/);
    expect(await rejection(match(refund.id, a, '50'))).toMatch(/opposite sign/);
    await match(refund.id, a, '-50');
  });
  it('holds even when two matches run at the same time', async () => {
    const [a, b, { id }] = [await target(), await target(), await wire('100')];
    let second: Promise<string> | undefined;
    await db.transaction(async (tx) => {
      await tx.insert(reconciliationMatches).values({ bankTransactionId: id, commitmentId: a, amount: m('70'), matchedBy: 'MANUAL' });
      second = rejection(match(id, b, '70'));
      await Promise.race([second.catch(() => {}), new Promise((resolve) => setTimeout(resolve, 200))]);
    });
    expect(await second).toMatch(/exceed/);
  });
  it('keeps matches and bank facts immutable', async () => {
    const row = await wire('100');
    await match(row.id, await target(), '100');
    expect(await rejection(db.update(reconciliationMatches).set({ amount: m('1') }))).toMatch(/append-only/);
    expect(await rejection(db.update(bankTransactions).set({ amount: m('1') }).where(eq(bankTransactions.id, row.id)))).toMatch(/immutable/);
    expect(await rejection(db.delete(bankTransactions).where(eq(bankTransactions.id, row.id)))).toMatch(/cannot be deleted/);
  });
  it('links a duplicate only to one manual entry for the same amount', async () => {
    const manual = await wire('100', { matchKey: 'TR-X' });
    const duplicate = { status: 'DUPLICATE' as const, duplicateOfId: manual.id };
    expect(await rejection(wire('99', duplicate))).toMatch(/same amount/);
    expect(await rejection(wire('100', { ...duplicate, duplicateOfId: (await wire('100')).id }))).toMatch(/manual entry/);
    expect(await rejection(wire('100', { status: 'DUPLICATE' }))).toMatch(/bank_transactions_duplicate/);
    const row = await wire('100', duplicate);
    expect(await rejection(wire('100', duplicate))).toMatch(/duplicate_of_id_unique/);
    expect(await rejection(match(row.id, await target(), '100'))).toMatch(/is a duplicate/);
  });
});

describe('distribution triggers', () => {
  const draft = async (allocated: string) => {
    const deal = await newDeal();
    const { commitment } = await newSigned(deal.id, m('100'), ZERO);
    const [dist] = await db.insert(distributions).values({
      dealId: deal.id, eventDate: '2026-06-30', exitValuation: m('1000'), ownershipPct: rate('0.1'),
      grossProceeds: m('100'), expenses: m('10'),
      termsSnapshot: { prefRate: '0', prefMethod: 'SIMPLE', carryRate: '0.2', catchUpRate: '0' },
    }).returning();
    const [allocation] = await db.insert(distributionAllocations).values({
      distributionId: dist!.id, commitmentId: commitment.id, tier: 'RETURN_OF_CAPITAL', amount: m(allocated),
    }).returning();
    const setStatus = (status: 'DRAFT' | 'FINAL' | 'PAID') =>
      db.update(distributions).set({ status }).where(eq(distributions.id, dist!.id));
    return { dist: dist!, allocation: allocation!, setStatus };
  };

  it('cannot finalize unless allocations equal net proceeds to the cent', async () => {
    expect(await rejection((await draft('89.99')).setStatus('FINAL'))).toMatch(/allocates 89\.99\d* of 90/);
    await (await draft('90')).setStatus('FINAL');
  });
  it('freezes figures after finalizing but allows FINAL -> PAID', async () => {
    const { dist, allocation, setStatus } = await draft('90');
    await setStatus('FINAL');
    const byId = eq(distributionAllocations.id, allocation.id);
    expect(await rejection(db.update(distributionAllocations).set({ amount: m('1') }).where(byId))).toMatch(/finalized/);
    expect(await rejection(db.delete(distributionAllocations).where(byId))).toMatch(/finalized/);
    expect(await rejection(db.update(distributions).set({ status: 'PAID', expenses: m('11') }).where(eq(distributions.id, dist.id)))).toMatch(/finalized/);
    expect(await rejection(setStatus('DRAFT'))).toMatch(/finalized/);
    await setStatus('PAID');
    expect(await rejection(db.delete(distributions).where(eq(distributions.id, dist.id)))).toMatch(/finalized/);
  });
  it('allows only one finalized exit per deal', async () => {
    const first = await draft('90');
    await first.setStatus('FINAL');
    const { id, netProceeds, ...copy } = first.dist;
    expect([id, netProceeds]).toBeTruthy();
    const [again] = await db.insert(distributions).values({ ...copy, status: 'DRAFT' }).returning();
    await db.insert(distributionAllocations).values({
      distributionId: again!.id, commitmentId: first.allocation.commitmentId, tier: 'RETURN_OF_CAPITAL', amount: m('90'),
    });
    expect(await rejection(db.update(distributions).set({ status: 'FINAL' }).where(eq(distributions.id, again!.id)))).toMatch(/one_exit_per_deal/);
  });
  it('allows one GP row per tier and only GP rows in GP tiers', async () => {
    const { dist, allocation } = await draft('90');
    const gp = { distributionId: dist.id, commitmentId: null, tier: 'CARRIED_INTEREST' as const, amount: m('0') };
    await db.insert(distributionAllocations).values(gp);
    expect(await rejection(db.insert(distributionAllocations).values(gp))).toMatch(/one_allocation_per_tier/);
    expect(await rejection(db.insert(distributionAllocations).values({ ...gp, commitmentId: allocation.commitmentId }))).toMatch(/gp_tiers/);
  });
});

it('full lifecycle: fees, bank import, ledger and exit tie out to $0.00 in SQL', async () => {
  const deal = await newDeal({ feeType: 'PERCENT', feeRate: rate('0.0175'), prefRate: rate('0.08'), catchUpRate: rate('1') });
  const signed = [];
  for (const amount of ['33333.33', '33333.33', '33333.34']) {
    const { fee } = calculateAmountDue(m(amount), { type: 'PERCENT', rate: deal.feeRate!, years: deal.feeYears });
    signed.push(await newSigned(deal.id, m(amount), fee));
  }

  const [imported] = await db.insert(bankImports).values({ filename: 'march.csv', fileSha256: `sha-${deal.id}` }).returning();
  const bankRows = await db.insert(bankTransactions).values(signed.map(({ commitment }, i) => ({
    importId: imported!.id, fingerprint: `${deal.id}-${i}`, postedOn: '2026-03-02',
    amount: i === 2 ? money(commitment.amountDue!.plus('100')) : commitment.amountDue!, // last investor overpays
    description: `WIRE ${commitment.paymentReference}`,
  }))).returning();

  const report = reconcile(bankRows, signed.map(({ commitment: c, investor }) => ({
    id: c.id, investorName: investor.legalName, paymentReference: c.paymentReference, status: c.status,
    amountDue: c.amountDue, alreadyReceived: ZERO,
  })));
  expect(report.commitments.map((c) => c.status)).toEqual(['PAID', 'PAID', 'OVERPAID']);

  for (const [i, { commitment: c }] of signed.entries()) {
    for (const entry of postPayment({
      commitmentId: c.id, allocated: c.allocatedAmount!, fee: c.feeAmount!, receivedBefore: ZERO,
      payment: bankRows[i]!.amount, effectiveOn: report.commitments[i]!.fundedOn!,
    })) await post(deal.id, entry);
    await moveTo(c.id, 'FUNDED', report.commitments[i]!.fundedOn);
  }

  const { rows: [tie] } = await db.execute<Record<string, string>>(sql`
    SELECT
      (SELECT sum(amount) FROM bank_transactions WHERE import_id = ${imported!.id}) - sum(l.amount) FILTER (WHERE account = 'CASH') AS bank_vs_cash,
      (SELECT sum(allocated_amount) FROM commitments WHERE deal_id = ${deal.id}) + sum(l.amount) FILTER (WHERE account = 'LP_CAPITAL') AS capital,
      (SELECT sum(fee_amount) FROM commitments WHERE deal_id = ${deal.id}) + sum(l.amount) FILTER (WHERE account = 'FEE_INCOME') AS fees,
      sum(l.amount) FILTER (WHERE account = 'REFUNDS_PAYABLE') AS refunds,
      sum(l.amount) AS trial_balance
    FROM ledger_entries l JOIN journal_entries j ON j.id = l.journal_entry_id WHERE j.deal_id = ${deal.id}`);
  expect(tie).toEqual({ bank_vs_cash: '0.0000', capital: '0.0000', fees: '0.0000', refunds: '-100.0000', trial_balance: '0.0000' });

  const ownershipPct = rate('0.033333');
  const expenses = m('1234.56');
  const exit = calculateExitProceeds(m('12345678.91'), ownershipPct, expenses);
  const funded = await db.select().from(commitments).where(eq(commitments.dealId, deal.id));
  const result = runWaterfall({
    netProceeds: exit.net, eventDate: '2028-09-17', terms: deal,
    lps: funded.map((c) => ({ commitmentId: c.id, capital: c.allocatedAmount!, fundedOn: c.fundedAt! })),
  });
  const [dist] = await db.insert(distributions).values({
    dealId: deal.id, eventDate: '2028-09-17', exitValuation: m('12345678.91'), ownershipPct, grossProceeds: exit.gross, expenses,
    termsSnapshot: {
      prefRate: deal.prefRate.toString(), prefMethod: deal.prefMethod, carryRate: deal.carryRate.toString(), catchUpRate: deal.catchUpRate.toString(),
    },
  }).returning();
  const lpTiers = [['RETURN_OF_CAPITAL', 'returnOfCapital'], ['PREFERRED_RETURN', 'preferredReturn'], ['RESIDUAL_LP', 'residual']] as const;
  await db.insert(distributionAllocations).values([
    ...result.lps.flatMap((lp) => lpTiers.map(([tier, key]) => ({ distributionId: dist!.id, commitmentId: lp.commitmentId, tier, amount: lp[key] }))),
    { distributionId: dist!.id, tier: 'GP_CATCH_UP' as const, amount: result.gp.catchUp },
    { distributionId: dist!.id, tier: 'CARRIED_INTEREST' as const, amount: result.gp.carriedInterest },
  ]);
  // The fully_allocated trigger rejects this if the payout is off by even a cent.
  await db.update(distributions).set({ status: 'FINAL' }).where(eq(distributions.id, dist!.id));
  expect(result.gp.total.gt(0)).toBe(true);
});

it('links every investor login to a record, and no administrator to one', async () => {
  const [investor] = await db.insert(investors).values({ type: 'INDIVIDUAL', legalName: 'Login', email: 'login@example.com', province: 'ON' }).returning();
  expect(await rejection(db.insert(users).values({ email: 'a@example.com', role: 'INVESTOR' }))).toMatch(/users_investor_link/);
  expect(await rejection(db.insert(users).values({ email: 'a@example.com', role: 'ADMIN', investorId: investor!.id }))).toMatch(/users_investor_link/);
});

describe('reporting', () => {
  it('keeps valuations, updates and published periods exactly as entered', async () => {
    const { id: dealId } = await newDeal();
    await db.insert(valuations).values({ dealId, asOf: '2026-03-01', companyValue: m('100'), ownershipPct: rate('0.05'), basis: 'ESTIMATE', note: 'x' });
    await db.insert(reportPeriods).values({ periodEnd: '2026-03-31', publishedAt: new Date() });
    expect(await rejection(db.update(valuations).set({ companyValue: m('200') }))).toMatch(/append-only/);
    expect(await rejection(db.delete(valuations))).toMatch(/append-only/);
    expect(await rejection(db.update(reportPeriods).set({ publishedAt: new Date() }))).toMatch(/append-only/);
  });

  it('accepts company updates only for whole quarters', async () => {
    const { id: dealId } = await newDeal();
    const add = (periodEnd: string) => db.insert(companyUpdates).values({ dealId, periodEnd, revenue: m('1'), cash: m('1'), monthlyBurn: m('0'), highlights: 'x' });
    for (const end of ['2026-03-31', '2026-06-30', '2026-09-30', '2026-12-31']) await add(end);
    for (const other of ['2026-03-30', '2026-04-30', '2026-07-01']) expect(await rejection(add(other))).toMatch(/quarter_end/);
  });
});

it('keeps filed reports exactly as recorded', async () => {
  const { id: dealId } = await newDeal();
  const report = { issuer: 'x', headOffice: 'AB', distributedOn: '2026-01-01', unitPrice: '1.00', jurisdictions: [], lines: [], totalPurchasers: 0, totalAmount: '0.00', totalUnits: '0', purchasers: [] };
  await db.insert(distributionFilings).values({ dealId, filedOn: '2026-01-05', reference: 'S-1', report });
  expect(await rejection(db.update(distributionFilings).set({ filedOn: '2026-01-02' }))).toMatch(/append-only/);
  expect(await rejection(db.delete(distributionFilings))).toMatch(/append-only/);
});
