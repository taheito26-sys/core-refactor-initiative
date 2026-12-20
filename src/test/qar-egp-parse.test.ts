import { describe, expect, it } from 'vitest';
import { parseBankTable, parseCairoStamp, parseCbeQatariRow, parseQiibEgp } from '../../supabase/functions/_shared/qar-egp-parse';

const row = (name: string, buy: string, sell: string, stamp: string) =>
  `<tr><td><a href="#"><img alt=""><span>${name}</span></a></td><td><div><span>${buy}

</span><span class="x">0.09%</span></div></td><td><div><span>${sell}

</span><span>0.10%</span></div></td><td>${stamp}</td></tr>`;
const table = `<table><tr><th>البنك</th><th>سعر الشراء</th><th>سعر البيع</th><th>آخر تحديث</th></tr>
${row('الأهلي المصري (NBE)', '13.72', '14.89', '11:39 20/12/2026')}${row('بنك مصر (BM)', '13.99', '14.84', '11:39 20/12/2026')}${row('Broken', '-', '14.9', '11:39 20/12/2026')}</table>`;

describe('QAR to EGP page parsers', () => {
  it('reads bank buy and sell rates and skips malformed rows', () => {
    const banks = parseBankTable(table);
    expect(banks.map((b) => [b.name, b.buy, b.sell])).toEqual([['الأهلي المصري (NBE)', 13.72, 14.89], ['بنك مصر (BM)', 13.99, 14.84]]);
    expect(banks[0].updatedAt).toBe('2026-12-20T09:39:00.000Z');
  });
  it('finds the Qatari riyal row on the central bank page', () => {
    const page = `<table>${row('دولار أمريكي (USD)', '47.5', '47.6', '11:39 20/12/2026')}${row('ريال قطري (QAR)', '14.80', '14.91', '11:39 20/12/2026')}</table>`;
    expect(parseCbeQatariRow(page)).toMatchObject({ buy: 14.8, sell: 14.91 });
    expect(parseCbeQatariRow('<table></table>')).toBeNull();
  });
  it('reads the Egyptian pound row of the QIIB table', () => {
    const page = '<table><tr><td>DZD</td><td>ALGERIAN DINAR</td><td>0.0237</td><td>0.0293</td></tr><tr><td>EGP</td><td>EGYPTIAN POUND</td><td>0.0661</td><td>0.0709</td></tr></table>';
    expect(parseQiibEgp(page)).toEqual({ buyQarPerEgp: 0.0661, sellQarPerEgp: 0.0709 });
    expect(parseQiibEgp('<table><tr><td>EGP</td><td>x</td><td>0</td><td>0</td></tr></table>')).toBeNull();
  });
  it('rejects an unreadable timestamp', () => {
    expect(parseCairoStamp('yesterday')).toBeNull();
  });
});
