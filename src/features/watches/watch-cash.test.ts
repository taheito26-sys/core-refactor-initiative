import { describe, expect, it } from 'vitest';
import { convert, flowsBy, groupByCurrency, netPosition, parseAmount, rateBetween, usdtCost, type CashRates } from './watch-cash';

const rates: CashRates = { USDT: { qarPerUnit: 3.64, updatedAt: '' }, AED: { qarPerUnit: 0.99, updatedAt: '' } };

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
  it('converts through QAR and refuses currencies without a rate', () => {
    expect(convert(100, 'USDT', 'QAR', rates)).toBeCloseTo(364);
    expect(rateBetween('USDT', 'AED', rates)).toBeCloseTo(3.67676767, 6);
    expect(convert(10, 'QAR', 'QAR', {})).toBe(10);
    expect(convert(10, 'EGP', 'QAR', rates)).toBeNull();
  });
  it('values the position and lists the currencies it could not price', () => {
    const accounts = [
      { id: '1', name: 'a', type: 'bank' as const, currency: 'QAR', balance: 100, held: 0 },
      { id: '2', name: 'b', type: 'bank' as const, currency: 'EGP', balance: 50, held: 0 },
    ];
    const deals = [
      { id: 'd', side: 'sell' as const, party: 'x', watchId: 'w', label: 'l', dealDate: '', totalQar: 300, paidQar: 100 },
      { id: 'e', side: 'buy' as const, party: 'y', watchId: 'w', label: 'l', dealDate: '', totalQar: 80, paidQar: 30 },
    ];
    const p = netPosition({ accounts, usdtStock: 10, deals, rates }, 'QAR');
    expect(p.unpriced).toEqual(['EGP']);
    expect(p.net).toBeCloseTo(100 + 36.4 + 200 - 50);
  });
  it('totals the cash flowing through each linked watch', () => {
    const flows = [
      { watchId: 'w1', contactId: null, currency: 'QAR', inflow: 0, outflow: 100 },
      { watchId: 'w1', contactId: null, currency: 'USDT', inflow: 50, outflow: 0 },
      { watchId: 'w2', contactId: null, currency: 'QAR', inflow: 10, outflow: 0 },
    ];
    const rows = flowsBy(flows, 'watchId', 'QAR', rates);
    expect(rows[0]).toMatchObject({ id: 'w1', inflow: 182, outflow: 100, net: 82 });
    expect(rows[1].id).toBe('w2');
  });
});
