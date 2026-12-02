import { describe, expect, it } from 'vitest';
import { qarImportPrice } from '@/features/exchanges/tracker-import';

describe('qarImportPrice', () => {
  it('prices a SELL so quantity × price equals what the buyer actually paid', () => {
    // 3,934 USDT left the wallet (sold amount + commission); the buyer paid 15,000 QAR.
    const price = qarImportPrice({ side: 'sell', price: 3.82, total: 15000, amount: 3934 });
    expect(Math.round(price * 3934 * 100) / 100).toBe(15000);
    expect(price).toBeLessThan(3.82);
  });

  it('keeps the stored price for a BUY, which is already total / net quantity', () => {
    expect(qarImportPrice({ side: 'buy', price: 3.77, total: 15000, amount: 3978.78 })).toBe(3.77);
  });

  it('falls back to the listed price when the order has no total', () => {
    expect(qarImportPrice({ side: 'sell', price: 3.82, total: 0, amount: 3934 })).toBe(3.82);
  });
});
