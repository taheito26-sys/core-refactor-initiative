import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Receipt, Deal } from './watch-deals';
import type { WatchItem, WatchLocation } from './watch-inventory';
import { buyerReport, marginReport, reconciliationIssues, type Reconciliation } from './watch-reports';
import { reportHtml, spreadsheet } from './watch-export';
import { extractReportSheets } from '@/lib/htmlReportToPdf';

afterEach(() => vi.unstubAllGlobals());
const receipt: Receipt = {
  id: 'sale1',
  merchant: 'dealer',
  brand: '=SUM(A1)',
  model: '<img src=x>',
  reference: 'R1',
  date: '2026-01-12',
  total: 100.1,
  price: 100.1,
  currency: 'QAR',
  tradeIn: 20,
  paid: 56.5,
  delivered: '2026-01-13',
  returned: '2026-03-02',
  receipts: [{ id: 'payment1', date: '2026-01-31T21:00:00Z', value: 36.5, currency: 'USDT', amount: 10 }],
};
describe('watch reports', () => {
  it('carries forward trade credit and applies clearance and refunds only in their Qatar months', () => {
    const statement = (m: string) =>
      buyerReport([receipt, { ...receipt, merchant: 'other' }], 'dealer', '2026-0' + m, false);
    expect(statement('1').totals).toEqual([
      ['Opening', 0],
      ['Closing due', 80.1],
    ]);
    expect(statement('2').rows).toEqual([
      ['2026-02-01', expect.any(String), 'Payment #payment1', '10 USDT', -36.5, 43.6],
    ]);
    expect(statement('3').totals).toEqual([
      ['Opening', 43.6],
      ['Closing due', 0],
    ]);
    expect(statement('4').rows).toEqual([]);
  });
  it('refuses a receipt after the active link disappears', () => {
    expect(() => buyerReport([], receipt.merchant, '', false, receipt.id)).toThrow();
    expect(() => buyerReport([receipt], 'other', '', false, receipt.id)).toThrow();
  });
  it('escapes buyer values in the RTL PDF template and preserves literal strings and numbers in Excel', async () => {
    const report = buyerReport([receipt], 'dealer', '', true, 'sale1');
    const { sheets } = extractReportSheets(reportHtml(report));
    expect(sheets[0]).toContain('dir="rtl"');
    expect(sheets[0]).not.toContain('<img');
    expect(sheets[0]).toContain('&lt;img');
    // JSZip checks instanceof across the jsdom and Node realms.
    vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer));
    const { default: ExcelJS } = await import('exceljs');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await spreadsheet(report));
    const sheet = book.worksheets[0];
    expect(sheet.getCell('B6').value).toBe('=SUM(A1) <img src=x> R1 #sale1');
    expect(sheet.getCell('F6').value).toBe(100.1);
    expect(sheet.views[0].rightToLeft).toBe(true);
  });
  it('recognizes delivered sales by deal city and reverses the same margin on return', () => {
    const d = {
      id: '123',
      side: 'sell',
      location_id: 'l',
      watch_id: 'w',
      delivered_at: '2026-02-01',
      reversed_at: '2026-03-04',
      total_qar: 300,
      fee_qar: 5,
      cost_qar: 200,
    } as Deal;
    const report = (month: string, city = 'Doha') =>
      marginReport(
        [d, { ...d, delivered_at: null }],
        [{ id: 'w', brand: 'W' } as WatchItem],
        [{ id: 'l', city: 'Doha' } as WatchLocation],
        month,
        city,
        'W',
        false,
        'm',
      );
    expect(report('2026-02').totals[1][1]).toBe(95);
    expect(report('2026-03').totals[1][1]).toBe(-95);
    expect(report('2026-03', 'Dubai').rows).toHaveLength(0);
  });
  it('flags journal gaps, custody, source, margin and settlement discrepancies', () => {
    const check: Reconciliation = {
      revision: 3,
      checked: 'now',
      journalGap: false,
      unassigned: 0,
      inTransit: 0,
      accounts: [
        { source: 'stock', currency: 'USDT', balance: 10, held: 2, journal: 10, reserved: 2, tracker: 10 },
      ],
      margin: 40,
      deals: [],
      custody: [],
    };
    expect(reconciliationIssues(check, 3, true, 40, false)).toEqual([]);
    check.accounts[0].tracker = null;
    expect(
      reconciliationIssues({ ...check, journalGap: true, custody: ['w'], deals: ['d'] }, 2, false, 41, true),
    ).toHaveLength(6);
  });
});
