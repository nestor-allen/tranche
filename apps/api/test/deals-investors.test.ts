import { accreditationCertifications } from '@tranche/db';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { businessDate } from '../src/context.ts';
import { dealTerms, expectError, useApi } from './helpers.ts';

const t = useApi();

describe('deals', () => {
  it('creates a draft and returns money and rates as exact strings', async () => {
    const deal = await t.api().deals.create({ ...dealTerms, targetAmount: '250000.10', carryRate: '0.175' });
    expect(deal).toMatchObject({
      status: 'DRAFT', targetAmount: '250000.10', carryRate: '0.175', fee: { type: 'PERCENT', rate: '0.02', years: 1 },
    });
    expect(await t.api().deals.get({ id: deal.id })).toEqual(deal);
  });

  it.each([
    [{ targetAmount: '100.001' }, /two decimals/],
    [{ targetAmount: '-5' }, /greater than zero/],
    [{ minCommitment: '100000.01' }, /cannot exceed the target/],
    [{ catchUpRate: '0.2' }, /higher than the carry/],
    [{ carryRate: '1.01' }, /100%/],
    [{ prefRate: '0.0800001' }, /four decimals/],
    [{ name: '  ' }, /name is required/],
  ])('rejects %o', async (over, message) => {
    await expectError(t.api().deals.create({ ...dealTerms, ...over }), 'BAD_REQUEST', message);
  });

  it('locks terms once open', async () => {
    const { id } = await t.api().deals.create(dealTerms);
    const edited = await t.api().deals.update({ id, deal: { ...dealTerms, fee: { type: 'FLAT', amount: '750' } } });
    expect(edited.fee).toEqual({ type: 'FLAT', amount: '750.00' });
    await t.api().deals.open({ id });
    await expectError(t.api().deals.update({ id, deal: dealTerms }), 'PRECONDITION_FAILED', /draft/);
    await expectError(t.api().deals.open({ id }), 'PRECONDITION_FAILED', /draft/);
  });

  it('closes only when every commitment is funded or cancelled', async () => {
    const { id } = await t.openDeal();
    await expectError(t.api().deals.close({ id }), 'PRECONDITION_FAILED', /at least one funded/);
    const c = await t.signed(id);
    await expectError(t.api().deals.close({ id }), 'PRECONDITION_FAILED', /remaining 1/);
    await expectError(t.api().deals.cancel({ id }), 'PRECONDITION_FAILED', /every commitment/);
    await t.api().commitments.recordPayment({ commitmentId: c.id, amount: '25500', receivedOn: '2026-06-15', requestId: randomUUID() });
    expect(await t.api().deals.close({ id })).toMatchObject({ status: 'CLOSED', closingDate: '2026-06-15', totals: { funded: '25000.00' } });
  });

  it('reports unknown deals', async () => {
    await expectError(t.api().deals.get({ id: randomUUID() }), 'NOT_FOUND', /Deal not found/);
  });
});

describe('investors', () => {
  it('rejects a duplicate email regardless of case', async () => {
    const { email } = await t.newInvestor();
    await expectError(t.newInvestor({ email: ` ${email.toUpperCase()} ` }), 'CONFLICT', /already exists/);
  });

  it('moves KYC only along allowed steps', async () => {
    const { id } = await t.newInvestor();
    const set = (status: 'PENDING' | 'APPROVED' | 'REJECTED') => t.api().investors.setKycStatus({ id, status });
    await expectError(set('APPROVED'), 'PRECONDITION_FAILED', /NOT_STARTED to APPROVED/);
    await set('PENDING');
    await set('REJECTED');
    await expectError(set('APPROVED'), 'PRECONDITION_FAILED', /REJECTED to APPROVED/);
    await set('PENDING');
    expect(await set('APPROVED')).toMatchObject({ kycStatus: 'APPROVED', canSign: false });
  });

  it('requires Form 45-106F9 and a category that fits the investor', async () => {
    const { id: investorId } = await t.newInvestor();
    const certify = (category: string, riskAckSigned: boolean) =>
      t.api().investors.certify({ investorId, category, riskAckSigned, signedName: 'Sig' });
    await expectError(certify('j', false), 'BAD_REQUEST', /45-106F9/);
    await expectError(certify('m', true), 'BAD_REQUEST', /does not apply/);
    expect((await certify('j', true)).certification).toMatchObject({ category: 'j', certifiedOn: '2026-06-15', expiresOn: '2027-06-15', expired: false });
  });

  it('appends certifications and uses the newest', async () => {
    const investor = await t.readyInvestor();
    const nextYear = t.api(new Date('2027-07-01T16:00:00Z'));
    expect(await nextYear.investors.get({ id: investor.id })).toMatchObject({ canSign: false, certification: { expired: true } });
    await nextYear.investors.certify({ investorId: investor.id, category: 'l', riskAckSigned: true, signedName: 'Sig' });
    expect(await nextYear.investors.get({ id: investor.id })).toMatchObject({ canSign: true, certification: { category: 'l', expiresOn: '2028-07-01' } });
    const rows = await t.db.select().from(accreditationCertifications).where(eq(accreditationCertifications.investorId, investor.id));
    expect(rows).toHaveLength(2);
  });
});

it('dates events in Eastern time', () => {
  expect(businessDate(new Date('2026-06-16T03:30:00Z'))).toBe('2026-06-15');
  expect(businessDate(new Date('2026-01-16T04:59:00Z'))).toBe('2026-01-15');
});
