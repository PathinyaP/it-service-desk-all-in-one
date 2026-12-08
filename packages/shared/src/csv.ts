/**
 * Small RFC 4180 CSV reader (no dependency): quoted fields with `""`, commas and line breaks
 * inside quotes, CRLF or LF, a UTF-8 BOM, and `;` as separator when the header uses it (Excel in
 * many locales). Blank lines are skipped.
 */
export interface CsvRow {
  /** Line in the file where the row starts (1-based). */
  line: number;
  cells: string[];
}

export class CsvError extends Error {
  override readonly name = 'CsvError';
  readonly line: number;
  constructor(message: string, line: number) {
    super(message);
    this.line = line;
  }
}

/** The separator of the header line: `;` if it has more `;` than `,` outside quotes, else `,`. */
export function detectSeparator(text: string): ',' | ';' {
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  const unquoted = firstLine.replace(/"[^"]*"/g, '');
  const commas = unquoted.split(',').length;
  const semicolons = unquoted.split(';').length;
  return semicolons > commas ? ';' : ',';
}

export function parseCsv(input: string, separator = detectSeparator(input)): CsvRow[] {
  const text = input.replace(/^\uFEFF/, '');
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  let afterQuote = false;

  const endRow = (): void => {
    cells.push(cell);
    if (!(cells.length === 1 && cells[0] === '')) rows.push({ line: rowLine, cells });
    cells = [];
    cell = '';
    afterQuote = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? '';
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      if (cell !== '' || afterQuote) throw new CsvError('Unexpected quote inside a field', line);
      quoted = true;
    } else if (ch === separator) {
      cells.push(cell);
      cell = '';
      afterQuote = false;
    } else if (ch === '\r' && text[i + 1] === '\n') {
      // handled by the \n
    } else if (ch === '\n' || ch === '\r') {
      endRow();
      line++;
      rowLine = line;
    } else {
      if (afterQuote) throw new CsvError('Text after a closing quote', line);
      cell += ch;
    }
  }
  if (quoted) throw new CsvError('A quoted field is not closed', rowLine);
  endRow();
  return rows;
}

/**
 * Header + records as objects keyed by header name (trimmed). Cells are trimmed; missing cells are
 * empty strings.
 */
export function parseCsvRecords(input: string): {
  header: string[];
  records: { line: number; values: Record<string, string> }[];
} {
  const [head, ...rest] = parseCsv(input);
  if (!head) return { header: [], records: [] };
  const header = head.cells.map((name) => name.trim());
  return {
    header,
    records: rest.map((row) => ({
      line: row.line,
      values: Object.fromEntries(header.map((name, i) => [name, (row.cells[i] ?? '').trim()])),
    })),
  };
}

/**
 * CSV text (CRLF, every cell quoted when needed) with a UTF-8 BOM so Excel reads Thai correctly.
 * Cells starting with `= + - @` get a leading `'` so spreadsheets do not run them as formulas
 * (CSV injection).
 */
export function toCsv(rows: readonly (readonly string[])[]): string {
  const cell = (value: string): string => {
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[",;\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
