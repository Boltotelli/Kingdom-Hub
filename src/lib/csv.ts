export type Cell = string | number | null;

// A leading = + - @ would run as a formula in Excel, so such text gets an apostrophe in front.
function cell(value: Cell) {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const text = /^[\s]*[=+\-@]|^[\t\r\n]/.test(value) ? `'${value}` : value;
  return /[",;\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

// The byte order mark makes Excel read player names as UTF-8.
export const toCsv = (rows: Cell[][]) => '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
