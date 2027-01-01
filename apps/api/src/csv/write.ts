/** Quotes every cell, and stops a name like "=HYPERLINK(...)" running as a formula in a spreadsheet. */
export const cell = (value: string, isText = false) => `"${(isText && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;

/** Excel needs the byte order mark to read accents. */
export const toCsv = (header: string[], rows: string[][]): string => `\ufeff${[header.map((h) => cell(h)), ...rows].map((r) => r.join(',')).join('\r\n')}\r\n`;
