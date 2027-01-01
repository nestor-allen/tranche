import type { Statement } from '@tranche/db';
import { Decimal, formatCad, money, quarterLabel } from '@tranche/engine';
import { businessDate } from './context.ts';
import { BRAND, INK, MUTED, left, printable, right, startPdf } from './pdf.ts';

const cad = (amount: string) => formatCad(money(amount));
const times = (multiple: string | null) => (multiple ? `${new Decimal(multiple).toFixed(2)}x` : 'n/a');
const BASIS = { PRICED_ROUND: 'priced round', ESTIMATE: 'syndicate estimate', WRITE_DOWN: 'write-down' };

export function renderStatementPdf(statement: Statement, periodEnd: string, publishedAt: string): Promise<Buffer> {
  const { doc, rule, fact, finish } = startPdf(`Investor report, ${quarterLabel(periodEnd)}`, 'DEMONSTRATION. Unaudited, and not investment advice.');
  const { totals } = statement;
  fact('Investor', statement.investorName);
  fact('As of', periodEnd);
  fact('Published', businessDate(new Date(publishedAt)));
  doc.moveDown(0.6);
  fact('Paid in, with fees', cad(totals.paidIn));
  fact('Paid out to you', cad(totals.distributed));
  fact('Value still held', cad(totals.value));
  fact('Net multiple', times(totals.multiple));
  fact('Net annual return (IRR)', totals.irr ? `${new Decimal(totals.irr).times(100).toFixed(1)}%` : 'Shown after one year');

  for (const p of statement.positions) {
    if (doc.y > 600) doc.addPage();
    doc.moveDown(0.8);
    rule();
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(12).fillColor(BRAND).text(printable(p.companyName), left, doc.y, { width: right - left });
    doc.font('Helvetica').fontSize(10).fillColor(MUTED).text(printable(p.dealName)).moveDown(0.5);
    fact('Invested', `${cad(p.capital)} plus ${cad(p.fee)} in fees`);
    if (p.status === 'EXITED') fact('Sold', p.distributed === '0.00' ? `${cad(p.value)} owed to you` : `${cad(p.distributed)} paid to you`);
    else fact('Your value, after carry', `${cad(p.value)} (${p.valuedOn && p.basis ? `${BASIS[p.basis]}, ${p.valuedOn}` : 'held at cost'})`);
    fact('Net multiple', times(p.multiple));
    if (p.update) {
      const u = p.update;
      fact(`Company, ${quarterLabel(u.periodEnd)}`, [
        `Revenue ${cad(u.revenue)}`, `cash ${cad(u.cash)}`, u.runwayMonths === null ? 'not burning cash' : `${u.runwayMonths} months of runway`, ...(u.headcount === null ? [] : [`${u.headcount} staff`]),
      ].join(', '));
      doc.font('Helvetica').fillColor(INK).text(u.highlights.split('\n').map(printable).join('\n'), left, doc.y, { width: right - left, lineGap: 2 });
    }
  }
  if (doc.y > 660) doc.addPage();
  doc.moveDown(1.2);
  doc.font('Helvetica-Bold').fillColor(INK).text('How values are worked out', left).moveDown(0.4);
  doc.font('Helvetica').fillColor(MUTED).text(
    'Your value is what you would receive if each company were sold at its latest valuation on the report date, after preferred return and carried interest. '
    + 'Companies with no valuation are held at cost. Returns count fees as money paid in. Actual results will differ.', { width: right - left, lineGap: 2 });
  return finish();
}
