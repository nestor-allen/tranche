import { type TermsSnapshot, commitments, deals, distributionAllocations, distributions, investors, journalEntries } from '@tranche/db';
import {
  type IsoDate, type Money, type WaterfallTerms, ZERO, buildT5013Slips, calculateExit, money, neg, postDistributionDeclared, postDistributionPaid,
  postExitProceeds, postExpense, postInvestment, recipientTypeCode, sum, toAmountString,
} from '@tranche/engine';
import { and, asc, desc, eq, ne } from 'drizzle-orm';
import { type Ctx, businessDate } from '../context.ts';
import { blocked, invalid, notFound } from '../errors.ts';
import type { ExitInput } from '../inputs.ts';
import { type DealDto, type DealRow, getDeal, lockDeal } from './deals.ts';
import { inTreasury, postEntries, recordCash } from './ledger.ts';

const fundedCommitments = (ctx: Ctx, dealId: string) =>
  ctx.db.select().from(commitments).where(and(eq(commitments.dealId, dealId), eq(commitments.status, 'FUNDED'))).orderBy(asc(commitments.id));

/** Wires a closed deal's capital to the company. Fees stay in the account. */
export function deployCapital(ctx: Ctx, input: { dealId: string; on: IsoDate; requestId: string }): Promise<DealDto> {
  return inTreasury(ctx, async (tx) => {
    const deal = await lockDeal(tx, input.dealId);
    if (deal.status !== 'CLOSED') throw blocked('Close the deal before investing its capital');
    if ((await getDeal(tx, deal.id)).deployedOn) throw blocked('This capital has already been invested');
    const funded = await fundedCommitments(tx, deal.id);
    const lastFunded = funded.map((c) => c.fundedAt!).sort().at(-1)!;
    if (input.on < lastFunded) throw invalid(`The last investor payment arrived on ${lastFunded}, so the wire cannot be earlier`);
    const capital = sum(funded.map((c) => c.allocatedAmount!));
    const wire = await recordCash(tx, {
      amount: neg(capital), on: input.on, matchKey: deal.companyName, requestId: input.requestId,
      description: `Investment in ${deal.companyName}`, unlabelled: 'ADOPT',
    });
    await postEntries(tx, { dealId: deal.id, bankTransactionId: wire.id }, [postInvestment(capital, wire.postedOn)]);
    return getDeal(tx, deal.id);
  });
}

export const waterfallTerms = (deal: DealRow): WaterfallTerms => ({
  prefRate: deal.prefRate, prefMethod: deal.prefMethod, carryRate: deal.carryRate, catchUpRate: deal.catchUpRate,
});

/** Runs the waterfall, books the sale, and fixes what each partner is owed. Cannot be undone. */
export function finalizeExit(ctx: Ctx, input: ExitInput): Promise<ExitDto> {
  return inTreasury(ctx, async (tx) => {
    const deal = await lockDeal(tx, input.dealId);
    if (deal.status === 'EXITED') throw blocked('This deal has already been exited');
    const { deployedOn } = await getDeal(tx, deal.id);
    if (deal.status !== 'CLOSED' || !deployedOn) throw blocked('The capital must be invested before an exit can be finalized');
    if (input.eventDate < deployedOn) throw invalid(`The exit cannot be before the investment on ${deployedOn}`);
    if (input.eventDate > businessDate(tx.now())) throw invalid('An exit can only be finalized once it has happened');

    const lps = (await fundedCommitments(tx, deal.id)).map((c) => ({ commitmentId: c.id, capital: c.allocatedAmount!, fundedOn: c.fundedAt! }));
    const terms = waterfallTerms(deal);
    let result;
    try {
      result = calculateExit({ ...input, terms, lps });
    } catch (error) {
      throw invalid((error as Error).message);
    }

    const termsSnapshot: TermsSnapshot = {
      prefRate: terms.prefRate.toFixed(), prefMethod: terms.prefMethod, carryRate: terms.carryRate.toFixed(), catchUpRate: terms.catchUpRate.toFixed(),
    };
    const [distribution] = await tx.db.insert(distributions).values({
      dealId: deal.id, eventDate: input.eventDate, exitValuation: input.valuation, ownershipPct: input.ownershipPct,
      grossProceeds: result.grossProceeds, expenses: input.expenses, termsSnapshot, createdAt: tx.now(),
    }).returning();
    const distributionId = distribution!.id;
    await tx.db.insert(distributionAllocations).values([
      ...result.lps.flatMap((lp) => [
        { distributionId, commitmentId: lp.commitmentId, tier: 'RETURN_OF_CAPITAL' as const, amount: lp.returnOfCapital },
        { distributionId, commitmentId: lp.commitmentId, tier: 'PREFERRED_RETURN' as const, amount: lp.preferredReturn },
        { distributionId, commitmentId: lp.commitmentId, tier: 'RESIDUAL_LP' as const, amount: lp.residual },
      ]),
      { distributionId, tier: 'GP_CATCH_UP' as const, amount: result.gp.catchUp },
      { distributionId, tier: 'CARRIED_INTEREST' as const, amount: result.gp.carriedInterest },
    ]);

    const links = { dealId: deal.id, distributionId };
    const cash = (amount: Money, description: string, part: string) => recordCash(tx, {
      amount, on: input.eventDate, matchKey: deal.companyName, description, requestId: `${input.requestId}:${part}`, unlabelled: 'ADOPT',
    });
    const proceeds = result.grossProceeds.gt(0) ? await cash(result.grossProceeds, `Exit proceeds from ${deal.companyName}`, 'proceeds') : null;
    await postEntries(tx, { ...links, ...(proceeds && { bankTransactionId: proceeds.id }) },
      [postExitProceeds(result.grossProceeds, sum(lps.map((lp) => lp.capital)), input.eventDate)]);
    if (input.expenses.gt(0)) {
      const wire = await cash(neg(input.expenses), `Exit expenses for ${deal.companyName}`, 'expenses');
      await postEntries(tx, { ...links, bankTransactionId: wire.id }, [postExpense(input.expenses, input.eventDate, 'Exit expenses paid')]);
    }
    await postEntries(tx, links, [postDistributionDeclared({
      gross: result.grossProceeds, expenses: input.expenses, effectiveOn: input.eventDate,
      payees: [
        ...result.lps.map((lp, i) => ({ commitmentId: lp.commitmentId, capital: lps[i]!.capital, payout: lp.total })),
        { commitmentId: null, capital: ZERO, payout: result.gp.total },
      ],
    })]);
    // The database refuses FINAL unless the allocations add up to net proceeds.
    await tx.db.update(distributions).set({ status: 'FINAL' }).where(eq(distributions.id, distributionId));
    await tx.db.update(deals).set({ status: 'EXITED' }).where(eq(deals.id, deal.id));
    return (await getExit(tx, deal.id))!;
  });
}

/** Records one wire per partner and marks the distribution PAID. */
export function payDistribution(ctx: Ctx, input: { distributionId: string; paidOn: IsoDate; requestId: string }): Promise<ExitDto> {
  return inTreasury(ctx, async (tx) => {
    const [found] = await tx.db.select().from(distributions).where(eq(distributions.id, input.distributionId));
    if (!found) throw notFound('Distribution');
    const deal = await lockDeal(tx, found.dealId);
    const exit = (await getExit(tx, deal.id))!;
    if (exit.status !== 'FINAL') throw blocked('This distribution has already been paid');
    if (input.paidOn < exit.eventDate) throw invalid(`Payouts cannot be dated before the exit on ${exit.eventDate}`);
    for (const [i, recipient] of exit.recipients.entries()) {
      const payout = money(recipient.total);
      if (payout.isZero()) continue;
      const wire = await recordCash(tx, {
        amount: neg(payout), on: input.paidOn, matchKey: recipient.paymentReference ?? deal.name, requestId: `${input.requestId}:${i}`,
        description: `Distribution to ${recipient.name}${recipient.paymentReference ? ` ${recipient.paymentReference}` : ''}`, unlabelled: 'ADOPT',
      });
      await postEntries(tx, { dealId: deal.id, distributionId: exit.id, bankTransactionId: wire.id },
        [postDistributionPaid(recipient.commitmentId, payout, wire.postedOn)]);
    }
    await tx.db.update(distributions).set({ status: 'PAID' }).where(eq(distributions.id, exit.id));
    return (await getExit(tx, deal.id))!;
  });
}

// ── Reading ───────────────────────────────────────────────────────────

/** The finalized exit of a deal with each partner's payout and tax slip, or null. */
export async function getExit(ctx: Ctx, dealId: string) {
  const [row] = await ctx.db.select({ distribution: distributions, deal: deals }).from(distributions).innerJoin(deals, eq(deals.id, distributions.dealId))
    .where(and(eq(distributions.dealId, dealId), ne(distributions.status, 'DRAFT')));
  if (!row) return null;
  const { distribution, deal } = row;
  const allocations = await ctx.db.select().from(distributionAllocations).where(eq(distributionAllocations.distributionId, distribution.id));
  const partners = await ctx.db.select({ commitment: commitments, investor: investors }).from(commitments)
    .innerJoin(investors, eq(investors.id, commitments.investorId))
    .where(and(eq(commitments.dealId, dealId), eq(commitments.status, 'FUNDED'))).orderBy(asc(commitments.createdAt), asc(commitments.id));
  const [payment] = await ctx.db.select({ on: journalEntries.effectiveOn }).from(journalEntries)
    .where(and(eq(journalEntries.distributionId, distribution.id), eq(journalEntries.memo, 'Distribution paid'))).orderBy(desc(journalEntries.effectiveOn)).limit(1);

  const people = [
    ...partners.map(({ commitment: c, investor: i }) => ({
      commitmentId: c.id as string | null, investorId: i.id as string | null, name: i.legalName, province: i.province as string | null,
      paymentReference: c.paymentReference as string | null, typeCode: recipientTypeCode[i.type] as string | null, capital: c.allocatedAmount!,
    })),
    { commitmentId: null, investorId: null, name: 'General partner', province: null, paymentReference: null, typeCode: null, capital: ZERO },
  ].map((person) => {
    const own = allocations.filter((a) => a.commitmentId === person.commitmentId);
    const tier = (name: (typeof own)[number]['tier']) => sum(own.filter((a) => a.tier === name).map((a) => a.amount));
    return { ...person, returnOfCapital: tier('RETURN_OF_CAPITAL'), preferredReturn: tier('PREFERRED_RETURN'), residual: tier('RESIDUAL_LP'),
      catchUp: tier('GP_CATCH_UP'), carriedInterest: tier('CARRIED_INTEREST'), total: sum(own.map((a) => a.amount)) };
  });
  const slips = buildT5013Slips(people);

  return {
    id: distribution.id,
    dealId,
    dealName: deal.name,
    companyName: deal.companyName,
    status: distribution.status,
    eventDate: distribution.eventDate,
    taxYear: distribution.eventDate.slice(0, 4),
    paidOn: distribution.status === 'PAID' ? (payment?.on ?? null) : null,
    exitValuation: toAmountString(distribution.exitValuation),
    ownershipPct: distribution.ownershipPct.toFixed(),
    grossProceeds: toAmountString(distribution.grossProceeds),
    expenses: toAmountString(distribution.expenses),
    netProceeds: toAmountString(distribution.netProceeds!),
    terms: distribution.termsSnapshot,
    recipients: people.map((p, i) => ({
      commitmentId: p.commitmentId,
      investorId: p.investorId,
      name: p.name,
      province: p.province,
      paymentReference: p.paymentReference,
      capital: toAmountString(p.capital),
      returnOfCapital: toAmountString(p.returnOfCapital),
      preferredReturn: toAmountString(p.preferredReturn),
      residual: toAmountString(p.residual),
      catchUp: toAmountString(p.catchUp),
      carriedInterest: toAmountString(p.carriedInterest),
      total: toAmountString(p.total),
      t5013: {
        box002: slips[i]!.box002PartnerCode,
        box003: p.commitmentId ? 'CAN' : null,
        box004: p.typeCode,
        box005: slips[i]!.box005SharePct,
        box030: toAmountString(slips[i]!.box030TotalCapitalGains),
        box113: toAmountString(slips[i]!.box113NonTaxableDistribution),
        box151: toAmountString(slips[i]!.box151CapitalGains),
      },
    })),
  };
}
export type ExitDto = NonNullable<Awaited<ReturnType<typeof getExit>>>;

/** One investor's payouts, without showing them anyone else's. */
export async function listPayouts(ctx: Ctx, investorId: string) {
  const rows = await ctx.db.select({ dealId: distributions.dealId }).from(distributions)
    .innerJoin(commitments, and(eq(commitments.dealId, distributions.dealId), eq(commitments.investorId, investorId), eq(commitments.status, 'FUNDED')))
    .where(ne(distributions.status, 'DRAFT'));
  const exits = [];
  for (const { dealId } of rows) exits.push((await getExit(ctx, dealId))!);
  return exits.map((exit) => {
    const own = exit.recipients.find((r) => r.investorId === investorId)!;
    return {
      distributionId: exit.id, commitmentId: own.commitmentId!, status: exit.status, eventDate: exit.eventDate, taxYear: exit.taxYear,
      paidOn: exit.paidOn, capital: own.capital, total: own.total,
    };
  });
}

/** Looks an exit up by distribution, for downloads. */
export async function getExitByDistribution(ctx: Ctx, distributionId: string): Promise<ExitDto> {
  const [row] = await ctx.db.select({ dealId: distributions.dealId }).from(distributions)
    .where(and(eq(distributions.id, distributionId), ne(distributions.status, 'DRAFT')));
  const exit = row && (await getExit(ctx, row.dealId));
  if (!exit) throw notFound('Distribution');
  return exit;
}
