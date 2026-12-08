import ExcelJS from 'exceljs';

export interface SheetRecords {
  header: string[];
  records: { line: number; values: Record<string, string> }[];
}

/** Text of one cell: dates as ISO, formulas as their result, rich text joined. */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('result' in value) return cellText(value.result);
    if ('richText' in value) return value.richText.map((part) => part.text).join('');
    if ('text' in value) return value.text;
    return '';
  }
  return String(value);
}

/**
 * First worksheet of an XLSX file (base64) as header + records, like `parseCsvRecords`: the first
 * non-empty row is the header, `line` is the sheet row number, cells are trimmed.
 * Throws when the file is not a readable workbook.
 */
export async function readXlsxRecords(base64: string): Promise<SheetRecords> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(base64, 'base64') as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return { header: [], records: [] };
  const rows: { line: number; cells: string[] }[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, line) => {
    const cells: (string | undefined)[] = [];
    row.eachCell({ includeEmpty: true }, (cell, column) => {
      cells[column - 1] = cellText(cell.value).trim();
    });
    rows.push({ line, cells: Array.from(cells, (text) => text ?? '') });
  });
  const [head, ...rest] = rows;
  if (!head) return { header: [], records: [] };
  return {
    header: head.cells,
    records: rest.map(({ line, cells }) => ({
      line,
      values: Object.fromEntries(head.cells.map((name, i) => [name, cells[i] ?? ''])),
    })),
  };
}
