import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { expectError, useApi } from './helpers.ts';

const t = useApi();
const on = (date: string) => new Date(`${date}T16:00:00Z`);
const details = (over = {}) => ({
  familyName: 'Roy', givenName: 'Ana', otherNames: '', street: '1 Main St', municipality: 'Calgary', postalCode: 't2p1j9', phone: '+1 (403) 555-0100', isRegistrant: false, isInsider: true, ...over,
});

/** Closed on 2026-06-15 with $50,000 from Ontario and $25,000 from a BC corporation. */
async function closed() {
  const deal = await t.openDeal();
  const people = [
    { type: 'INDIVIDUAL' as const, province: 'ON' as const, category: 'j', amount: '50000', legalName: '=Ana Roy' },
    { type: 'CORPORATION' as const, province: 'BC' as const, category: 'm', amount: '25000', legalName: 'Zed Corp' },
  ];
  const ids: string[] = [];
  for (const { category, amount, ...investor } of people) {
    const { id } = await t.newInvestor(investor);
    await t.api().investors.setKycStatus({ id, status: 'PENDING' });
    await t.api().investors.setKycStatus({ id, status: 'APPROVED' });
    await t.certify({ investorId: id, category, riskAckSigned: true, signedName: 'Sig' });
    const pledge = await t.pledge({ dealId: deal.id, investorId: id, amount });
    await t.api().commitments.setAllocation({ id: pledge.id, amount });
    const c = await t.sign({ id: pledge.id, signedName: 'Sig' });
    await t.api().commitments.recordPayment({ commitmentId: c.id, amount: c.amountDue!, receivedOn: '2026-06-10', requestId: randomUUID() });
    ids.push(id);
  }
  // Signed and then cancelled: bought nothing, so must not be reported.
  const gone = await t.signed(deal.id, '10000');
  await t.api().commitments.cancel({ id: gone.id, reason: 'Changed their mind' });
  await t.api().deals.close({ id: deal.id });
  return { dealId: deal.id, ana: ids[0]!, zed: ids[1]! };
}
const filing = (id: string, now?: Date) => t.api(now).compliance.filing({ id });
const file = (dealId: string, filedOn: string, now = on('2026-07-10'), reference = 'S-1') => t.api(now).compliance.recordFiling({ dealId, filedOn, reference });

describe('investor details', () => {
  it('tidies postal codes and phone numbers, and needs both names for a person', async () => {
    const { id } = await t.newInvestor();
    expect(await t.as(id).portal.details()).toBeNull();
    expect(await t.as(id).portal.saveDetails(details())).toMatchObject({ postalCode: 'T2P 1J9', phone: '403-555-0100', otherNames: null, familyName: 'Roy' });
    await expectError(t.as(id).portal.saveDetails(details({ givenName: ' ' })), 'BAD_REQUEST', /family name and first given name/);
    await expectError(t.as(id).portal.saveDetails(details({ postalCode: '90210' })), 'BAD_REQUEST', /postal code/);
    await expectError(t.as(id).portal.saveDetails(details({ phone: '555-0100' })), 'BAD_REQUEST', /ten-digit/);
    const { id: company } = await t.newInvestor({ type: 'CORPORATION' });
    expect(await t.api().investors.saveDetails({ id: company, ...details() })).toMatchObject({ familyName: null, givenName: null });
    expect((await t.as(id).portal.details())?.municipality).toBe('Calgary');
  });
});

describe('report of exempt distribution', () => {
  it('goes from a list of gaps to a filed copy that no longer changes', async () => {
    const open = await t.openDeal();
    await expectError(filing(open.id), 'PRECONDITION_FAILED', /once the deal has closed/);
    const { dealId, ana, zed } = await closed();
    expect(await filing(dealId)).toMatchObject({ distributedOn: '2026-06-15', dueOn: '2026-06-25', status: 'DUE', days: 10, filing: null });
    expect((await filing(dealId)).gaps).toHaveLength(3);
    await expectError(file(dealId, '2026-06-20'), 'PRECONDITION_FAILED', /not complete/);

    await t.as(ana).portal.saveDetails(details());
    await t.api().investors.saveDetails({ id: zed, ...details({ isRegistrant: true }) });
    expect((await t.api().compliance.saveIssuer({ dealId, headOffice: 'AB', unitPrice: '30' })).gaps).toEqual(['The unit price does not divide evenly into every investment']);
    const ready = await t.api().compliance.saveIssuer({ dealId, headOffice: 'AB', unitPrice: '10' });
    expect(ready.gaps).toEqual([]);
    expect(ready.report).toMatchObject({
      jurisdictions: ['AB', 'BC', 'ON'], totalPurchasers: 2, totalAmount: '75000.00', totalUnits: '7500',
      lines: [{ province: 'BC', exemption: 'NI 45-106 2.3', purchasers: 1, amount: '25000.00' }, { province: 'ON', exemption: 'Securities Act (Ontario) 73.3(2)', purchasers: 1, amount: '50000.00' }],
    });
    expect(ready.report.purchasers.map((p) => [p.entityName, p.paragraph, p.units, p.isRegistrant])).toEqual([[null, 'j', '5000', false], ['Zed Corp', 'm', '2500', true]]);

    await expectError(file(dealId, '2026-06-14'), 'BAD_REQUEST', /before the closing/);
    await expectError(file(dealId, '2026-07-11'), 'BAD_REQUEST', /future/);
    expect(await file(dealId, '2026-06-27')).toMatchObject({ status: 'FILED_LATE', days: 2 });
    await t.as(ana).portal.saveDetails(details({ street: '2 New St' }));
    // Correcting the record keeps the report that was filed.
    const corrected = await file(dealId, '2026-06-25', on('2026-07-10'), 'S-2');
    expect(corrected).toMatchObject({ status: 'FILED', filing: { filedOn: '2026-06-25', reference: 'S-2' } });
    expect(corrected.report).toEqual(ready.report);
    await expectError(t.api().compliance.saveIssuer({ dealId, headOffice: 'BC', unitPrice: '1' }), 'PRECONDITION_FAILED', /already been filed/);
    expect((await t.api(on('2026-07-10')).compliance.filings()).find((f) => f.dealId === dealId)).toMatchObject({ status: 'FILED', filedOn: '2026-06-25' });
  });

  it('turns overdue the day after the deadline', async () => {
    const { dealId } = await closed();
    expect((await filing(dealId, on('2026-06-25'))).status).toBe('DUE');
    expect(await filing(dealId, on('2026-06-26'))).toMatchObject({ status: 'OVERDUE', days: 1 });
  });

  it('warns when an accreditation lapsed between signing and closing', async () => {
    const deal = await t.openDeal();
    const c = await t.signed(deal.id, '25000');
    await t.api().commitments.recordPayment({ commitmentId: c.id, amount: c.amountDue!, receivedOn: '2026-06-10', requestId: randomUUID() });
    await t.api(on('2027-06-20')).deals.close({ id: deal.id });
    expect((await filing(deal.id, on('2027-06-20'))).warnings).toEqual([expect.stringMatching(/expired after signing/)]);
  });

  it('exports Schedule 1 for administrators only', async () => {
    const { dealId, ana } = await closed();
    await t.as(ana).portal.saveDetails(details({ familyName: '=cmd()' }));
    const app = buildApp(t.ctx());
    const get = async (cookies: Record<string, string>) => app.inject({ url: `/files/compliance/${dealId}/schedule-1.csv`, cookies });
    const csv = await get(await t.cookie());
    expect(csv.statusCode).toBe(200);
    const lines = csv.body.trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(`"'=cmd()","Ana"`);
    expect(lines[1]).toContain('"2026-06-15","","LPU","50000.00","Securities Act (Ontario) 73.3(2)","(j)","N","Y"');
    expect((await get(await t.cookie(ana))).statusCode).toBe(404);
    expect((await get({})).statusCode).toBe(401);
    await app.close();
  });
});
