import { describe, expect, it } from 'vitest';
import { buildCustomerPerformanceHtml, customerPerformance, tradeEntries } from '@/features/customers/customer-performance';

const at = (month: number, day = 10) => new Date(2026, month, day).getTime();
const trade = (month: number, amountUSDT: number, customerId = 'a', voided = false) => ({ ts: at(month), amountUSDT, sellPriceQAR: 4, customerId, voided });

describe('customer performance', () => {
  const trades = [
    trade(8, 1000), trade(9, 500), trade(9, 500, 'a2'), trade(10, 1500), trade(11, 200),
    trade(10, 9999, 'someone-else'), trade(10, 777, 'a', true),
  ];
  const result = customerPerformance(tradeEntries(trades, new Set(['a', 'a2'])), 3, at(11, 24));

  it('totals each of the last months across every record of the buyer', () => {
    expect(result.months.map(m => [new Date(m.start).getMonth(), m.orders, m.usdt, m.qar]))
      .toEqual([[9, 2, 1000, 4000], [10, 1, 1500, 6000], [11, 1, 200, 800]]);
    expect([result.orders, result.usdt, result.qar]).toEqual([4, 2700, 10800]);
  });

  it('compares full months only', () => {
    expect(result.months.map(m => m.change)).toEqual([0, 50, null]);
  });

  it('crosses a year boundary', () => {
    const months = customerPerformance([], 4, new Date(2027, 0, 5).getTime()).months;
    expect(months.map(m => new Date(m.start).getFullYear())).toEqual([2026, 2026, 2026, 2027]);
  });

  it('shows the buyer their own figures and escapes the name', () => {
    const html = buildCustomerPerformanceHtml(result, '<Mohammed>', 'en');
    expect(html).toContain('&lt;Mohammed&gt;');
    expect(html).toContain('10,800');
    expect(html).not.toContain('9,999');
    expect(html).not.toMatch(/profit|cost/i);
  });
});
