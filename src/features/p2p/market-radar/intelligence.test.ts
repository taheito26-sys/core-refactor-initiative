import { describe, expect, it } from 'vitest';
import { buildMarketIntelligence, buildMerchantInsights } from './intelligence';
import type { RadarHistoryPoint } from './radar';
import type { MerchantDailyPoint, RadarMerchant } from './useMarketRadar';

const merchant = (over: Partial<RadarMerchant> = {}): RadarMerchant => ({
  rank: 1,
  userNo: 's00000000000000000000000000000001',
  advNo: 'a1',
  nick: 'Al_Rayyan',
  price: 3.83,
  available: 10_000,
  min: 100,
  max: 50_000,
  methods: ['Bank Transfer'],
  monthOrders: 100,
  monthFinishRate: 0.99,
  online: true,
  active_seconds: 10,
  last_active_at: null,
  total_orders: 100,
  sell_orders: 70,
  buy_orders: 30,
  month_sell_orders: 70,
  month_buy_orders: 30,
  finish_rate_30d: 0.99,
  avg_release_minutes: 5,
  register_days: 400,
  counterparties: 100,
  profile_updated_at: null,
  ...over,
});

const daily = (userNo: string, values: Array<[string, number, number]>): MerchantDailyPoint[] =>
  values.map(([day, last_price, last_available]) => ({
    user_no: userNo,
    day,
    nick: 'Merchant',
    last_price,
    last_available,
    min_price: last_price,
    max_price: last_price,
    month_orders: 100,
    total_orders: 100,
    scanned_at: `${day}T12:00:00.000Z`,
  }));

const history = (): RadarHistoryPoint[] => [
  { ts: Date.now() - 48 * 3_600_000, lowest: 3.82, rank3: 3.84, rank4: 3.84, rank5: 3.85, median: 3.86, top5Avg: 3.84, depth: 80_000, spreadPct: 2 },
  { ts: Date.now() - 24 * 3_600_000, lowest: 3.825, rank3: 3.842, rank4: 3.842, rank5: 3.852, median: 3.865, top5Avg: 3.842, depth: 90_000, spreadPct: 2.1 },
];

describe('buildMerchantInsights', () => {
  it('derives price, stock and estimated-sold changes from daily rollups', () => {
    const [row] = buildMerchantInsights(
      [merchant({ month_buy_orders: 30, month_sell_orders: 70 })],
      daily('s00000000000000000000000000000001', [
        ['2026-12-01', 3.85, 12_000],
        ['2026-12-02', 3.84, 10_000],
        ['2026-12-03', 3.83, 8_000],
      ]),
    );

    expect(row.priceDelta).toBeCloseTo(-0.02);
    expect(row.priceChangePct).toBeCloseTo(-0.5195, 3);
    expect(row.stockDelta).toBe(-4_000);
    expect(row.stockChangePct).toBeCloseTo(-33.3333, 3);
    expect(row.estimatedSold).toBe(4_000);
    expect(row.buyShare).toBe(30);
    expect(row.sellOrders30d).toBe(70);
    expect(row.dailyPoints).toBe(3);
  });

  it('leaves estimated sold unknown when visible stock increased', () => {
    const [row] = buildMerchantInsights(
      [merchant()],
      daily('s00000000000000000000000000000001', [
        ['2026-12-01', 3.83, 8_000],
        ['2026-12-02', 3.83, 9_000],
      ]),
    );
    expect(row.stockDelta).toBe(1_000);
    expect(row.estimatedSold).toBeNull();
  });
});

describe('buildMarketIntelligence', () => {
  const scan = {
    lowest: 3.83,
    rank3: 3.844,
    rank4: 3.845,
    rank5: 3.848,
    median: 3.868,
    top5Avg: 3.84,
    depth: 30_000,
    spreadPct: 2.06,
    merchantCount: 3,
  };
  const offers = [
    merchant({ rank: 1, price: 3.83, available: 20_000, month_buy_orders: 10, month_sell_orders: 90 }),
    merchant({ rank: 2, userNo: 's00000000000000000000000000000002', nick: 'BuHamad', price: 3.844, available: 6_000, month_buy_orders: 20, month_sell_orders: 80 }),
    merchant({ rank: 3, userNo: 's00000000000000000000000000000003', nick: 'Abdullah', price: 3.848, available: 4_000, month_buy_orders: 60, month_sell_orders: 40, online: false }),
  ];
  const dailyRows = [
    ...daily(offers[0].userNo, [['2026-12-01', 3.85, 22_000], ['2026-12-02', 3.83, 20_000]]),
    ...daily(offers[1].userNo, [['2026-12-01', 3.83, 5_000], ['2026-12-02', 3.844, 6_000]]),
    ...daily(offers[2].userNo, [['2026-12-01', 3.86, 8_000], ['2026-12-02', 3.848, 4_000]]),
  ];

  it('summarizes flow, concentration, competition and movers', () => {
    const intel = buildMarketIntelligence(scan, offers, dailyRows, history());

    expect(intel.buyOrders30d).toBe(90);
    expect(intel.sellOrders30d).toBe(210);
    expect(intel.totalOrders30d).toBe(300);
    expect(intel.buyShare).toBe(30);
    expect(intel.sellShare).toBe(70);
    expect(intel.regime).toBe('sell-flow');
    expect(intel.onlineCount).toBe(2);
    expect(intel.nearLowestCount).toBe(1);
    expect(intel.top3DepthShare).toBe(100);
    expect(intel.depthPerMerchant).toBe(10_000);
    expect(intel.rank4Change24h).toBeCloseTo(0.0781, 3);
    expect(intel.depthChange24h).toBeCloseTo(-66.6667, 3);
    expect(intel.spreadChange24h).toBeCloseTo(-1.9048, 3);
    expect(intel.estimatedSoldTotal).toBe(6_000);
    expect(intel.estimatedSoldMerchants).toBe(2);
    expect(intel.priceCutters[0].nick).toBe('Al_Rayyan');
    expect(intel.priceRaisers[0].nick).toBe('BuHamad');
    expect(intel.stockDrainers[0].nick).toBe('Abdullah');
    expect(intel.stockBuilders[0].nick).toBe('BuHamad');
    expect(intel.topEstimatedSellers[0].nick).toBe('Abdullah');
  });

  it('handles an empty book without throwing', () => {
    const intel = buildMarketIntelligence(
      { lowest: null, rank3: null, rank4: null, rank5: null, median: null, top5Avg: null, depth: 0, spreadPct: null, merchantCount: 0 },
      [],
      [],
      [],
    );
    expect(intel.regime).toBe('balanced');
    expect(intel.buyShare).toBeNull();
    expect(intel.top3DepthShare).toBeNull();
    expect(intel.priceCutters).toEqual([]);
  });
});
