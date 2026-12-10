import { describe, expect, it } from 'vitest';
import {
  buildMerchantPerformance,
  buildMerchantPerformanceTotals,
  qatarDay,
  type PerformanceRange,
} from './merchant-performance';
import type { MerchantFlowPoint, RadarMerchant } from './useMarketRadar';

const NOW = Date.parse('2026-12-10T18:00:00Z');

function offer(overrides: Partial<RadarMerchant> & Pick<RadarMerchant, 'userNo' | 'nick' | 'side'>): RadarMerchant {
  return {
    rank: 1,
    advNo: `adv-${overrides.userNo}`,
    price: 3.8,
    available: 10_000,
    min: 100,
    max: 25_000,
    methods: ['Bank Transfer'],
    monthOrders: 20,
    monthFinishRate: 1,
    adsCount: 1,
    inferredQty: 0,
    restockedQty: 0,
    online: true,
    active_seconds: 10,
    last_active_at: null,
    total_orders: 100,
    sell_orders: 60,
    buy_orders: 40,
    month_sell_orders: 12,
    month_buy_orders: 8,
    finish_rate_30d: 0.95,
    avg_release_minutes: 2,
    register_days: 300,
    counterparties: 80,
    profile_updated_at: '2026-12-10T17:00:00Z',
    ...overrides,
  };
}

function flow(overrides: Partial<MerchantFlowPoint> & Pick<MerchantFlowPoint, 'user_no' | 'side' | 'day'>): MerchantFlowPoint {
  return {
    sold_qty: 0,
    bought_qty: 0,
    restocked_qty: 0,
    price_open: 3.8,
    price_high: 3.8,
    price_low: 3.8,
    price_close: 3.8,
    stock_open: 10_000,
    stock_close: 10_000,
    ads_count: 1,
    rank_min: 1,
    rank_max: 1,
    rank_close: 1,
    sell_orders_delta: 0,
    buy_orders_delta: 0,
    online_samples: 1,
    samples: 1,
    ...overrides,
  };
}

describe('buildMerchantPerformance', () => {
  const sell = [
    offer({ userNo: 'a', nick: 'Alpha', side: 'sell', rank: 1, price: 3.82, available: 5_000, inferredQty: 75 }),
    offer({ userNo: 'b', nick: 'Beta', side: 'sell', rank: 3, price: 3.84, available: 2_000 }),
  ];
  const buy = [
    offer({ userNo: 'a', nick: 'Alpha', side: 'buy', rank: 2, price: 3.78, available: 4_000, inferredQty: 30 }),
  ];
  const flows = [
    flow({ user_no: 'a', side: 'sell', day: '2026-12-10', sold_qty: 100, restocked_qty: 20 }),
    flow({ user_no: 'a', side: 'sell', day: '2026-12-09', sold_qty: 30 }),
    flow({ user_no: 'a', side: 'buy', day: '2026-12-10', bought_qty: 40, restocked_qty: 5 }),
    flow({ user_no: 'b', side: 'sell', day: '2026-12-06', sold_qty: 9 }),
    flow({ user_no: 'b', side: 'sell', day: '2026-10-01', sold_qty: 999 }),
  ];

  it('merges a merchant that is on both sides without mixing the prices', () => {
    const rows = buildMerchantPerformance(sell, buy, flows, 7, NOW);
    const alpha = rows.find((row) => row.userNo === 'a')!;
    expect(alpha.sellPrice).toBe(3.82);
    expect(alpha.buyPrice).toBe(3.78);
    expect(alpha.sellStock).toBe(5_000);
    expect(alpha.buyStock).toBe(4_000);
    expect(alpha.spread).toBe(0.04);
    expect(alpha.sellRank).toBe(1);
    expect(alpha.buyRank).toBe(2);
    expect(alpha.bestRank).toBe(1);
  });

  it('sums sold, bought, restock and today inside the selected window', () => {
    const rows = buildMerchantPerformance(sell, buy, flows, 7, NOW);
    const alpha = rows.find((row) => row.userNo === 'a')!;
    expect(alpha.sold).toBe(130);
    expect(alpha.bought).toBe(40);
    expect(alpha.restocked).toBe(25);
    expect(alpha.net).toBe(-90);
    expect(alpha.soldToday).toBe(100);
    expect(alpha.boughtToday).toBe(40);
    expect(alpha.flowDays).toBe(2);
  });

  it('honours the range and the Doha calendar day', () => {
    expect(qatarDay(0, NOW)).toBe('2026-12-10');
    const seven = buildMerchantPerformance(sell, buy, flows, 7, NOW);
    const thirty: PerformanceRange = 30;
    const thirtyRows = buildMerchantPerformance(sell, buy, flows, thirty, NOW);
    const one = buildMerchantPerformance(sell, buy, flows, 1, NOW);
    expect(seven.find((row) => row.userNo === 'b')!.sold).toBe(9);
    expect(thirtyRows.find((row) => row.userNo === 'b')!.sold).toBe(9);
    expect(one.find((row) => row.userNo === 'b')!.sold).toBe(0);
    expect(one.find((row) => row.userNo === 'a')!.sold).toBe(100);
  });

  it('sorts by the best rank across both sides and keeps profile quality', () => {
    const rows = buildMerchantPerformance(sell, buy, flows, 30, NOW);
    expect(rows.map((row) => row.userNo)).toEqual(['a', 'b']);
    expect(rows[0].completion).toBe(0.95);
    expect(rows[0].monthBuyOrders).toBe(8);
    expect(rows[0].monthSellOrders).toBe(12);
    expect(rows[1].buyRank).toBeNull();
  });

  it('builds market-wide totals for both sides', () => {
    const rows = buildMerchantPerformance(sell, buy, flows, 7, NOW);
    const totals = buildMerchantPerformanceTotals(rows);
    expect(totals.merchants).toBe(2);
    expect(totals.sellers).toBe(2);
    expect(totals.buyers).toBe(1);
    expect(totals.bothSides).toBe(1);
    expect(totals.sold).toBe(139);
    expect(totals.bought).toBe(40);
    expect(totals.restocked).toBe(25);
    expect(totals.net).toBe(-99);
    expect(totals.sellStock).toBe(7_000);
    expect(totals.buyStock).toBe(4_000);
    expect(totals.orders30d).toBe(40);
  });
});
