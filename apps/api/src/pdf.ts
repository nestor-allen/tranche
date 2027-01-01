import PDFDocument from 'pdfkit';

/** The built-in PDF fonts only cover Western European letters. */
export const printable = (text: string) => text.replace(/[łŁđĐ]/g, (c) => ({ ł: 'l', Ł: 'L', đ: 'd', Đ: 'D' })[c]!)
  .replace(/[^\x20-\x7e\xa0-\xff]/g, (c) => c.normalize('NFD').replace(/[^\x20-\x7e]/g, '') || '?');

export const INK = '#13211f';
export const MUTED = '#52625f';
export const BRAND = '#0b5345';
export const LINE = '#d8e0e0';
export const left = 54;
export const right = 558;

/** A letter-size page with the pieces every document here uses. Call `finish` to get the file. */
export function startPdf(title: string, notice: string) {
  const doc = new PDFDocument({ size: 'LETTER', margin: left, info: { Title: title } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const rule = () => doc.moveTo(left, doc.y).lineTo(right, doc.y).strokeColor(LINE).lineWidth(0.75).stroke();
  const fact = (label: string, value: string) => {
    const y = doc.y;
    doc.font('Helvetica').fillColor(MUTED).text(label, left, y, { width: 150 });
    doc.font('Helvetica-Bold').fillColor(INK).text(printable(value), left + 150, y, { width: right - left - 150 });
    doc.moveDown(0.35);
  };

  doc.rect(left, 54, right - left, 24).fill('#fdf1dd');
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#8a4b08').text(notice, left, 61, { width: right - left, align: 'center' });
  doc.y = 100;
  doc.fontSize(18).fillColor('#073a30').text(printable(title), left);
  doc.moveDown(0.8).fontSize(10);
  return { doc, rule, fact, finish: () => { doc.end(); return done; } };
}
