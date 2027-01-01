import { type BankRow, type IsoDate, assertIsoDate, neg, parseBankAmount } from '@tranche/engine';
import { parse } from 'csv-parse/sync';

export type StatementRow = Omit<BankRow, 'id'> & { line: number };
export interface ParsedStatement {
  rows: StatementRow[];
  /** Rows that could not be read. Reported, never guessed at. */
  rejected: { line: number; reason: string }[];
}

const HEADERS = {
  date: /^((transaction|posting|posted|value) )?date$/i,
  description: /^(description|details|transaction details|memo|narrative|payee)( 1)?$/i,
  amount: /^(amount|cad\$?|amount \(cad\))$/i,
  moneyOut: /^(debit|withdrawals?|money out)$/i,
  moneyIn: /^(credit|deposits?|money in)$/i,
};
type Column = keyof typeof HEADERS;

/** Accepts 2026-03-19, 2026/03/19 and the MM/DD/YYYY that Canadian banks export. */
function parseDate(raw: string): IsoDate {
  const text = raw.trim();
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const iso = us ? `${us[3]}-${us[1]!.padStart(2, '0')}-${us[2]!.padStart(2, '0')}` : text.replaceAll('/', '-');
  assertIsoDate(iso);
  return iso;
}

/** Reads a bank export, skipping any account details above the header row. Throws if there is no header. */
export function parseStatement(csv: string): ParsedStatement {
  const records = parse(csv, { bom: true, relax_column_count: true, skip_empty_lines: true, trim: true, info: true }) as unknown as
    { record: string[]; info: { lines: number } }[];

  const find = (cells: string[], column: Column) => cells.findIndex((cell) => HEADERS[column].test(cell));
  const headerAt = records.findIndex(({ record }) =>
    find(record, 'date') >= 0 && (find(record, 'amount') >= 0 || (find(record, 'moneyIn') >= 0 && find(record, 'moneyOut') >= 0)));
  if (headerAt < 0) throw new Error('No header row found. The file needs a Date column and an Amount (or Debit and Credit) column.');
  const header = records[headerAt]!.record;
  const at = Object.fromEntries((Object.keys(HEADERS) as Column[]).map((c) => [c, find(header, c)])) as Record<Column, number>;

  const result: ParsedStatement = { rows: [], rejected: [] };
  for (const { record, info } of records.slice(headerAt + 1)) {
    const cell = (column: Column) => record[at[column]]?.trim() ?? '';
    if (record.every((value) => value === '')) continue;
    try {
      const postedOn = parseDate(cell('date'));
      let amount;
      if (at.amount >= 0) {
        amount = parseBankAmount(cell('amount'));
      } else {
        const [moneyIn, moneyOut] = [cell('moneyIn'), cell('moneyOut')];
        if (Boolean(moneyIn) === Boolean(moneyOut)) throw new Error('Expected either a debit or a credit');
        amount = moneyIn ? parseBankAmount(moneyIn) : neg(parseBankAmount(moneyOut));
      }
      if (amount.isZero()) throw new Error('Amount is zero');
      result.rows.push({ line: info.lines, postedOn, amount, description: cell('description').slice(0, 500) });
    } catch (error) {
      result.rejected.push({ line: info.lines, reason: (error as Error).message });
    }
  }
  return result;
}
