import { renderHtmlReportToPdf, triggerBlobDownload } from '@/lib/htmlReportToPdf';
import type { Report } from './watch-reports';

const escape = (value: string | number) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function reportHtml(r: Report) {
  const body = r.rows
    .map(
      (row) =>
        '<tr>' +
        row
          .map((v) => '<td><bdi>' + escape(typeof v === 'number' ? v.toFixed(2) : v) + '</bdi></td>')
          .join('') +
        '</tr>',
    )
    .join('');
  return `<style>.sheet{background:white;color:#142635;padding:28px;font:15px Arial,sans-serif;overflow-wrap:anywhere}.sheet table{table-layout:fixed;width:100%;border-collapse:collapse;font-size:13px}.sheet td,.sheet th{padding:9px 4px;border-bottom:1px solid #ccd9da;text-align:start}.sheet th{background:#e2efef}</style><section class="sheet" dir="${r.ar ? 'rtl' : 'ltr'}"><h1>${escape(r.title)}</h1><p>${escape(r.detail)}</p><p>${r.totals.map(([k, v]) => escape(k) + ' <bdi>' + v.toFixed(2) + ' QAR</bdi>').join(' · ')}</p><table><thead><tr>${r.columns.map((k) => '<th>' + escape(k) + '</th>').join('')}</tr></thead><tbody>${body}</tbody></table></section>`;
}
export async function spreadsheet(r: Report) {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Watches', {
    views: [{ rightToLeft: r.ar, state: 'frozen', ySplit: r.totals.length + 3 }],
  });
  sheet.columns = r.columns.map((_, i) => ({ width: i === 1 || i === 3 ? 38 : 23 }));
  for (const line of [r.title, r.detail]) {
    const row = sheet.addRow([line]);
    sheet.mergeCells(row.number, 1, row.number, r.columns.length);
    row.font = { bold: true };
  }
  r.totals.forEach((pair) => sheet.addRow(pair));
  const header = sheet.addRow(r.columns);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF165756' } };
  sheet.addRows(r.rows);
  sheet.eachRow((row) =>
    row.eachCell((cell) => {
      if (typeof cell.value === 'number') cell.numFmt = '#,##0.00';
      else cell.alignment = { wrapText: true };
    }),
  );
  return book.xlsx.writeBuffer();
}
export async function downloadReport(r: Report, format: 'pdf' | 'xlsx') {
  const filename = r.name + '.' + format;
  if (format === 'pdf') return renderHtmlReportToPdf(reportHtml(r), filename, { orientation: 'landscape' });
  triggerBlobDownload(
    new Blob([await spreadsheet(r)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    filename,
  );
}
