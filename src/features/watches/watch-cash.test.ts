import { describe, expect, it } from 'vitest';
import { groupByCurrency, parseAmount, usdtCost } from './watch-cash';

describe('watch cash helpers', () => {
  it('accepts positive amounts with the allowed decimals only', () => {
    expect(parseAmount('1,000.50')).toBe(1000.5);
    expect(parseAmount('0')).toBeNull();
    expect(parseAmount('-5')).toBeNull();
    expect(parseAmount('1.234')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('1.23456789', 8)).toBe(1.23456789);
  });
  it('rounds a USDT cost to the cent', () => {
    expect(usdtCost(100, 3.65)).toBe(365);
    expect(usdtCost(10.5, 3.6)).toBe(37.8);
  });
  it('totals balances per currency', () => {
    const base = { type: 'bank' as const, held: 0 };
    expect(groupByCurrency([
      { id: '1', name: 'a', currency: 'QAR', balance: 10, ...base },
      { id: '2', name: 'b', currency: 'QAR', balance: 5, ...base },
      { id: '3', name: 'c', currency: 'USDT', balance: 2, ...base },
    ])).toEqual([['QAR', 15], ['USDT', 2]]);
  });
});
