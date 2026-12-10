import { toCsv, type ExportFormat } from '@itdesk/shared';
import ExcelJS from 'exceljs';
import type { FastifyReply } from 'fastify';

/** Plain decimals without a leading zero (so tags like "00123" stay text). */
const NUMBER = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/;

/**
 * One sheet: the first row is the header (bold). Number-looking cells become numbers so Excel
 * can sum them; everything else stays text, never a formula.
 */
export async function toXlsx(rows: readonly (readonly string[])[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Export');
  for (const row of rows) sheet.addRow(row.map((v) => (NUMBER.test(v) ? Number(v) : v)));
  sheet.getRow(1).font = { bold: true };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** Sends a table (header row first) as `<name>.csv` or `<name>.xlsx`. */
export async function sendTable(
  reply: FastifyReply,
  name: string,
  rows: readonly (readonly string[])[],
  format: ExportFormat,
): Promise<FastifyReply> {
  reply.header('content-disposition', `attachment; filename="${name}.${format}"`);
  if (format === 'csv') {
    return reply.header('content-type', 'text/csv; charset=utf-8').send(toCsv(rows));
  }
  return reply
    .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .send(await toXlsx(rows));
}
