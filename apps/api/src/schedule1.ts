import type { DistributionReport } from '@tranche/db';
import { SECURITY_CODE } from '@tranche/engine';
import { cell, toCsv } from './csv/write.ts';

const yesNo = (value: boolean | null) => (value === null ? '' : value ? 'Y' : 'N');

/**
 * Columns b) to f) of Schedule 1, in the form's order, to copy into the
 * regulators' own Excel template. They reject modified or home-made templates.
 */
export function renderSchedule1Csv(report: DistributionReport): string {
  const header = [
    'Family name', 'First given name', 'Secondary given names', 'Full legal name of non-individual',
    'Residential street address', 'Municipality', 'Province/State', 'Postal code/Zip code', 'Country', 'Telephone number', 'Email address',
    'Date of distribution', 'Number of securities', 'Security code', 'Amount paid (Canadian $)',
    'Exemption relied on', 'Accredited investor paragraph', 'Registrant (Y/N)', 'Insider of the issuer (Y/N)', 'Person compensated',
  ];
  const text = (value: string | null) => cell(value ?? '', true);
  return toCsv(header, report.purchasers.map((p) => [
    text(p.familyName), text(p.givenName), text(p.otherNames), text(p.entityName),
    text(p.street), text(p.municipality), text(p.province), text(p.postalCode), text('Canada'), text(p.phone), text(p.email),
    cell(report.distributedOn), cell(p.units ?? ''), cell(SECURITY_CODE), cell(p.amount),
    text(p.exemption), cell(`(${p.paragraph})`), cell(yesNo(p.isRegistrant)), cell(yesNo(p.isInsider)), cell(''),
  ]));
}
