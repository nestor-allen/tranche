import { randomUUID } from 'node:crypto';
import { investors } from '@tranche/db';
import { type Money, addDays, money, previousQuarterEnd, rate } from '@tranche/engine';
import { like, sql } from 'drizzle-orm';
import { type Ctx, businessDate, inTransaction } from '../context.ts';
import { conflict } from '../errors.ts';
import type { DealInput, InvestorInput } from '../inputs.ts';
import { allocatePledges, pledge, recordPayment, signCommitment } from './commitments.ts';
import { recordFiling, saveDetails, saveIssuer } from './compliance.ts';
import { closeDeal, createDeal, openDeal } from './deals.ts';
import { deployCapital } from './exits.ts';
import { addCompanyUpdate, addValuation, publishReport } from './reporting.ts';
import { certifyInvestor, createInvestor, setKycStatus } from './investors.ts';

export const DEMO_DOMAIN = 'demo.example'; // reserved TLD: can never be a real address
const DAY_MS = 86_400_000;

export async function isDemoLoaded(ctx: Ctx): Promise<boolean> {
  const rows = await ctx.db.select({ id: investors.id }).from(investors).where(like(investors.email, `%@${DEMO_DOMAIN}`)).limit(1);
  return rows.length > 0;
}

/**
 * Fills the app with deals at every stage. Goes through the real services, so
 * demo data obeys the same rules, audit log and ledger as anything else.
 */
export function loadDemo(ctx: Ctx): Promise<{ deals: number; investors: number }> {
  return inTransaction(ctx, async (tx) => {
    await tx.db.execute(sql`select pg_advisory_xact_lock(hashtext('tranche-demo'))`); // two clicks, one load
    if (await isDemoLoaded(tx)) throw conflict('The demo syndicate is already loaded');

    const start = tx.now().getTime();
    const daysAgo = (days: number): Ctx => ({ ...tx, now: () => new Date(start - days * DAY_MS) });

    let investorCount = 0;
    const addInvestor = async (at: Ctx, type: InvestorInput['type'], legalName: string, province: InvestorInput['province'], slug: string) => {
      investorCount++;
      return (await createInvestor(at, { type, legalName, province, email: `${slug}@${DEMO_DOMAIN}` })).id;
    };
    const certify = (at: Ctx, investorId: string, category: string, signedName: string) =>
      certifyInvestor(at, { investorId, category, signedName, riskAckSigned: ['j', 'k', 'l'].includes(category) });
    const approveKyc = async (at: Ctx, id: string) => {
      await setKycStatus(at, id, 'PENDING');
      await setKycStatus(at, id, 'APPROVED');
    };

    const old = daysAgo(430);
    const amelie = await addInvestor(old, 'INDIVIDUAL', 'Amélie Tremblay', 'QC', 'amelie');
    const raj = await addInvestor(old, 'INDIVIDUAL', 'Raj Patel', 'ON', 'raj');
    const cedar = await addInvestor(old, 'CORPORATION', 'Cedar & Stone Holdings Inc.', 'BC', 'cedar');
    const grace = await addInvestor(old, 'INDIVIDUAL', 'Grace Oyelaran', 'AB', 'grace');
    for (const [id, category, name] of [
      [amelie, 'j', 'Amélie Tremblay'], [raj, 'k', 'Raj Patel'], [cedar, 'm', 'Helen Cho, Director'], [grace, 'l', 'Grace Oyelaran'],
    ] as const) {
      await approveKyc(old, id);
      await certify(old, id, category, name);
    }

    const recent = daysAgo(30);
    const trust = await addInvestor(recent, 'TRUST', 'MacLeod Family Trust', 'NS', 'macleod');
    const noor = await addInvestor(recent, 'INDIVIDUAL', 'Noor Haddad', 'ON', 'noor');
    const sam = await addInvestor(recent, 'INDIVIDUAL', 'Sam Whitford', 'MB', 'sam');
    await addInvestor(recent, 'INDIVIDUAL', 'Lena Kowalczyk', 'SK', 'lena'); // has not started onboarding
    await approveKyc(recent, trust);
    await certify(recent, trust, 'w', 'Ian MacLeod, Trustee');
    await approveKyc(recent, noor);
    await certify(recent, noor, 'j.1', 'Noor Haddad');
    await certify(recent, sam, 'k', 'Sam Whitford');
    await setKycStatus(recent, sam, 'PENDING'); // waiting on an admin
    // Grace is left to lapse, so the demo has an expired certification.
    await certify(recent, amelie, 'j', 'Amélie Tremblay');
    await certify(recent, raj, 'k', 'Raj Patel');
    await certify(recent, cedar, 'm', 'Helen Cho, Director');

    // The MacLeod trust is left out, so the next closing has something to chase.
    for (const [id, familyName, givenName, street, municipality, postalCode, phone] of [
      [amelie, 'Tremblay', 'Amélie', '410 rue Sainte-Catherine O', 'Montréal', 'H3B 1A1', '514-555-0110'],
      [raj, 'Patel', 'Raj', '88 Queens Quay W', 'Toronto', 'M5J 0B6', '416-555-0121'],
      [cedar, null, null, '1055 Georgia St W', 'Vancouver', 'V6E 3P3', '604-555-0132'],
      [grace, 'Oyelaran', 'Grace', '10180 101 St NW', 'Edmonton', 'T5J 3S4', '780-555-0143'],
      [noor, 'Haddad', 'Noor', '55 Metcalfe St', 'Ottawa', 'K1P 6L5', '613-555-0154'],
      [sam, 'Whitford', 'Sam', '201 Portage Ave', 'Winnipeg', 'R3B 3K6', '204-555-0165'],
    ] as const) {
      await saveDetails(recent, id, { familyName, givenName, otherNames: null, street, municipality, postalCode, phone, isRegistrant: false, isInsider: false });
    }

    const terms = {
      ownershipPct: null, prefRate: rate('0.08'), prefMethod: 'SIMPLE', carryRate: rate('0.2'), catchUpRate: rate('0'),
    } satisfies Partial<DealInput>;
    const percentFee = (r: string, years: number): DealInput['fee'] => ({ type: 'PERCENT', rate: rate(r), years });
    const pledgeAll = async (at: Ctx, dealId: string, pledges: readonly (readonly [investorId: string, amount: string, reference?: string])[]) => {
      const ids: string[] = [];
      for (const [investorId, amount, reference] of pledges) {
        ids.push((await pledge(at, { dealId, investorId, amount: money(amount) }, reference ? () => reference : undefined)).id);
      }
      return ids;
    };
    const sign = (at: Ctx, id: string, name: string) => signCommitment(at, id, name);
    const pay = (at: Ctx, commitmentId: string, amount: Money) =>
      recordPayment(at, { commitmentId, amount, receivedOn: businessDate(at.now()), requestId: randomUUID() });

    // 1. Closed more than a year ago, so it has preferred return to model in an exit.
    const northlight = await createDeal(daysAgo(428), {
      ...terms, name: 'Northlight Robotics SPV LP', companyName: 'Northlight Robotics Inc.',
      targetAmount: money('400000'), minCommitment: money('25000'), ownershipPct: rate('0.05'), fee: percentFee('0.02', 2),
    });
    await openDeal(daysAgo(427), northlight.id);
    const closed = await pledgeAll(daysAgo(425), northlight.id, [[amelie, '100000'], [raj, '75000'], [cedar, '175000'], [grace, '50000']]);
    await allocatePledges(daysAgo(422), northlight.id);
    for (const [i, name] of ['Amélie Tremblay', 'Raj Patel', 'Helen Cho, Director', 'Grace Oyelaran'].entries()) {
      const signed = await sign(daysAgo(420), closed[i]!, name);
      await pay(daysAgo(418 - i * 3), signed.id, money(signed.amountDue!));
    }
    await closeDeal(daysAgo(405), northlight.id);
    await deployCapital(daysAgo(404), { dealId: northlight.id, on: businessDate(daysAgo(404).now()), requestId: randomUUID() });

    const closedOn = businessDate(daysAgo(405).now());
    await saveIssuer(tx, { dealId: northlight.id, headOffice: 'AB', unitPrice: money('1') });
    await recordFiling(tx, { dealId: northlight.id, filedOn: addDays(closedOn, 6), reference: 'DEMO-0001' });

    // Four quarters of reporting: a priced round along the way, last quarter published, this one ready to review.
    const latest = previousQuarterEnd(businessDate(tx.now()));
    const quarters = [latest];
    for (let i = 0; i < 3; i++) quarters.unshift(previousQuarterEnd(quarters[0]!));
    for (const [i, [revenue, cash, monthlyBurn, headcount, highlights]] of ([
      ['210000', '2600000', '185000', 14, 'First two warehouse pilots went live. Gross margin is still thin while units are built by hand.'],
      ['340000', '2045000', '190000', 17, 'Signed a three-year contract with a national grocer. Lost one pilot to a competitor.'],
      ['515000', '8150000', '240000', 23, 'Closed a $7 million Series A. Hiring for field support in Calgary and Mississauga.'],
      ['690000', '7390000', '255000', 28, 'Revenue grew by a third over the quarter. A parts shortage pushed 12 installations into next quarter.'],
    ] as const).entries()) {
      await addCompanyUpdate(tx, {
        dealId: northlight.id, periodEnd: quarters[i]!, revenue: money(revenue), cash: money(cash), monthlyBurn: money(monthlyBurn), headcount, highlights,
      });
    }
    await addValuation(tx, {
      dealId: northlight.id, asOf: quarters[2]!, companyValue: money('18000000'), ownershipPct: rate('0.0425'), basis: 'PRICED_ROUND',
      note: 'Series A at $18 million post-money. New shares diluted the partnership from 5% to 4.25%.',
    });
    await publishReport(tx, quarters[2]!);

    // 2. Mid-raise: one commitment at each stage.
    const harbourline = await createDeal(daysAgo(24), {
      ...terms, name: 'Harbourline Health SPV LP', companyName: 'Harbourline Health Ltd.',
      targetAmount: money('300000'), minCommitment: money('10000'), ownershipPct: rate('0.0375'), fee: { type: 'FLAT', amount: money('750') },
      catchUpRate: rate('1'),
    });
    await openDeal(daysAgo(23), harbourline.id);
    const [paid, partial, unpaid] = await pledgeAll(daysAgo(21), harbourline.id, [
      [amelie, '60000', 'TR-HB2AME'], [cedar, '100000', 'TR-HB2CED'], [trust, '50000', 'TR-HB2MAC'], [grace, '25000', 'TR-HB2GRA'], [sam, '15000'],
    ]);
    await allocatePledges(daysAgo(18), harbourline.id);
    const paidInFull = await sign(daysAgo(16), paid!, 'Amélie Tremblay');
    await pay(daysAgo(12), paidInFull.id, money(paidInFull.amountDue!));
    await sign(daysAgo(15), partial!, 'Helen Cho, Director');
    await pay(daysAgo(10), partial!, money('60000'));
    await sign(daysAgo(14), unpaid!, 'Ian MacLeod, Trustee');

    // 3. Oversubscribed and waiting for the admin to allocate.
    const mapleGrid = await createDeal(daysAgo(9), {
      ...terms, name: 'Maple Grid Energy SPV LP', companyName: 'Maple Grid Energy Corp.',
      targetAmount: money('250000'), minCommitment: money('5000'), ownershipPct: rate('0.025'), fee: percentFee('0.0175', 1),
    });
    await openDeal(daysAgo(8), mapleGrid.id);
    await pledgeAll(daysAgo(5), mapleGrid.id, [[raj, '85000'], [noor, '120000'], [trust, '65000'], [cedar, '55000']]);

    // 4. Not yet open.
    await createDeal(daysAgo(2), {
      ...terms, name: 'Prairie Protein SPV LP', companyName: 'Prairie Protein Co-operative',
      targetAmount: money('500000'), minCommitment: money('10000'), fee: { type: 'NONE' },
    });

    return { deals: 4, investors: investorCount };
  });
}
