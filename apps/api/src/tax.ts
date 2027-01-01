import { formatCad, money } from '@tranche/engine';
import PDFDocument from 'pdfkit';
import type { ExitDto } from './services/exits.ts';

type Recipient = ExitDto['recipients'][number];

const boxes = ({ t5013: t }: Recipient): [box: string, label: string, value: string][] => [
  ['002', 'Partner code', t.box002 === '0' ? '0 (limited partner)' : '2 (general partner)'],
  ['003', 'Country code', t.box003 ?? 'Not collected'],
  ['004', 'Recipient type', t.box004 ?? 'Not collected'],
  ['005', "Partner's share of income (loss), %", t.box005],
  ['030', 'Total capital gains (losses)', formatCad(money(t.box030))],
  ['113', 'Non-taxable amounts distributed (return of capital)', formatCad(money(t.box113))],
  ['151', 'Capital gains (losses), full amount', formatCad(money(t.box151))],
];

/** The built-in PDF fonts only cover Western European letters. */
const printable = (text: string) => text.replace(/[łŁđĐ]/g, (c) => ({ ł: 'l', Ł: 'L', đ: 'd', Đ: 'D' })[c]!)
  .replace(/[^\x20-\x7e\xa0-\xff]/g, (c) => c.normalize('NFD').replace(/[^\x20-\x7e]/g, '') || '?');

export function renderT5013Pdf(exit: ExitDto, recipient: Recipient): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'LETTER', margin: 54, info: { Title: `T5013 summary ${exit.taxYear}` } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const [left, right] = [54, 558];
  const rule = (color: string) => doc.moveTo(left, doc.y).lineTo(right, doc.y).strokeColor(color).lineWidth(0.75).stroke();
  const fact = (label: string, value: string) => {
    const y = doc.y;
    doc.font('Helvetica').fillColor('#52625f').text(label, left, y, { width: 150 });
    doc.font('Helvetica-Bold').fillColor('#13211f').text(printable(value), left + 150, y, { width: right - left - 150 });
    doc.moveDown(0.35);
  };

  doc.rect(left, 54, right - left, 24).fill('#fdf1dd');
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#8a4b08')
    .text('MOCK SUMMARY FOR DEMONSTRATION. Not a CRA form. Do not file.', left, 61, { width: right - left, align: 'center' });
  doc.y = 100;
  doc.fontSize(18).fillColor('#073a30').text(`T5013 partnership income summary, ${exit.taxYear}`, left);
  doc.moveDown(0.8).fontSize(10);
  fact('Partnership', exit.dealName);
  fact('Fiscal period end', `${exit.taxYear}-12-31`);
  fact('Partner', recipient.name);
  fact('Province', recipient.province ?? 'Not collected');
  fact('SIN / business number', 'Not collected in this demo');
  doc.moveDown(0.8);

  for (const [box, label, value] of boxes(recipient)) {
    rule('#d8e0e0');
    doc.moveDown(0.5);
    const y = doc.y;
    doc.font('Helvetica-Bold').fillColor('#0b5345').text(box, left, y, { width: 40 });
    doc.font('Helvetica').fillColor('#13211f').text(label, left + 44, y, { width: 290 });
    doc.font('Helvetica-Bold').text(value, left + 334, y, { width: right - left - 334, align: 'right' });
    doc.moveDown(0.5);
  }
  rule('#d8e0e0');
  doc.moveDown(1.2);
  doc.font('Helvetica-Bold').text('How this was worked out', left).moveDown(0.4);
  doc.font('Helvetica').fillColor('#52625f').text(
    `The partnership sold its shares of ${printable(exit.companyName)} on ${exit.eventDate}. Received ${formatCad(money(recipient.total))}, `
    + `less capital contributed of ${formatCad(money(recipient.capital))}. Preferred return and carried interest are shares of the same `
    + 'capital gain, so they are reported in box 151. That box shows the whole gain or loss, before any inclusion rate.',
    { width: right - left, lineGap: 2 },
  );
  doc.end();
  return done;
}

/** Quotes every cell, and stops a name like "=HYPERLINK(...)" running as a formula in a spreadsheet. */
const cell = (value: string, isText = false) => `"${(isText && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;

export function renderT5013Csv(exit: ExitDto): string {
  const header = ['Mock summary, not a CRA form', 'Tax year', 'Partner', 'Province', 'Box 002', 'Box 003', 'Box 004', 'Box 005', 'Box 030', 'Box 113', 'Box 151'];
  const lines = exit.recipients.map(({ name, province, t5013: t }) => [
    cell(exit.dealName, true), cell(exit.taxYear), cell(name, true), cell(province ?? ''), cell(t.box002), cell(t.box003 ?? ''), cell(t.box004 ?? ''),
    cell(t.box005), cell(t.box030), cell(t.box113), cell(t.box151),
  ].join(','));
  return `\ufeff${[header.map((h) => cell(h)).join(','), ...lines].join('\r\n')}\r\n`;
}
