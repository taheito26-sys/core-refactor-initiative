import { describe, expect, it } from 'vitest';
import {
  buildRadarSignals,
  dedupeRadarOffers,
  parseBinanceUserNo,
  priceVolatility,
  recommendPrice,
  summarizeOffers,
  type RadarHistoryPoint,
  type RawRadarOffer,
} from './radar';

const offer = (over: Partial<RawRadarOffer> = {}): RawRadarOffer => ({
  userNo: 's00000000000000000000000000000001',
  advNo: 'a1',
  nick: 'Merchant 1',
  price: 3.83,
  available: 10_000,
  min: 100,
  max: 50_000,
  methods: ['Qatar National Bank'],
  monthOrders: 100,
  monthFinishRate: 0.99,
  ...over,
});

const ladder = () => dedupeRadarOffers([
  offer({ price: 3.83, nick: 'Al_Rayyan' }),
  offer({ userNo: 's00000000000000000000000000000002', nick: 'honeycup', price: 3.83, available: 8_000 }),
  offer({ userNo: 's00000000000000000000000000000003', nick: 'CoinFlowking', price: 3.845 }),
  offer({ userNo: 's00000000000000000000000000000004', nick: 'BuHamad_Pay', price: 3.846, available: 34_540 }),
  offer({ userNo: 's00000000000000000000000000000005', nick: 'Abdullah', price: 3.848 }),
  offer({ userNo: 's00000000000000000000000000000006', nick: 'ASTRO_USDT', price: 3.849 }),
]);

describe('dedupeRadarOffers', () => {
  it('merges multiple ads from one merchant and ranks unique merchants by price', () => {
    const result = dedupeRadarOffers([
      offer({ advNo: 'a1', price: 3.86, available: 1_000, methods: ['QNB'] }),
      offer({ advNo: 'a2', price: 3.84, available: 2_000, methods: ['QIB'], max: 80_000 }),
      offer({ userNo: 's00000000000000000000000000000002', nick: 'Other', price: 3.85, available: 500 }),
    ]);

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      nick: 'Merchant 1',
      rank: 1,
      price: 3.84,
      advNo: 'a2',
      available: 3_000,
      max: 80_000,
      methods: ['QNB', 'QIB'],
    });
    expect(result[1].rank).toBe(2);
  });

  it('drops invalid prices and applies the ladder limit', () => {
    const result = dedupeRadarOffers([
      offer({ price: 0 }),
      offer({ price: Number.NaN }),
      ...Array.from({ length: 20 }, (_, i) => offer({
        userNo: `s${String(i).padStart(32, '0')}`,
        price: 3.8 + i / 1000,
        nick: `M${i}`,
      })),
    ], 15);
    expect(result).toHaveLength(15);
    expect(result.at(-1)?.rank).toBe(15);
  });
});

describe('summarizeOffers', () => {
  it('computes the live ladder summary', () => {
    const summary = summarizeOffers(ladder());
    expect(summary.lowest).toBe(3.83);
    expect(summary.rank3).toBe(3.845);
    expect(summary.rank4).toBe(3.846);
    expect(summary.rank5).toBe(3.848);
    expect(summary.median).toBe(3.846);
    expect(summary.top5Avg).toBe(3.84);
    expect(summary.depth).toBe(82_540);
    expect(summary.spreadPct).toBeCloseTo(0.4961, 3);
    expect(summary.merchantCount).toBe(6);
  });
});

describe('recommendPrice', () => {
  const offers = ladder();

  it('quotes one tick under the target rank and never rank #1', () => {
    const rec = recommendPrice({ offers, targetRank: 4, cost: 3.79, ownPrice: 3.846 });
    expect(rec.suggestedPrice).toBe(3.845);
    expect(rec.targetPrice).toBe(3.846);
    expect(rec.expectedRank).toBe(3);
    expect(rec.aboveLowest).toBe(0.015);
    expect(rec.action).toBe('lower');
    expect(rec.floor).toBe(3.82);
    expect(rec.reasons).toContain('middle');
    expect(rec.reasons).toContain('one-tick');
  });

  it('uses the cost floor when the market falls below it', () => {
    const cheap = dedupeRadarOffers([
      offer({ price: 3.70 }),
      offer({ userNo: 's00000000000000000000000000000002', price: 3.71 }),
      offer({ userNo: 's00000000000000000000000000000003', price: 3.72 }),
      offer({ userNo: 's00000000000000000000000000000004', price: 3.73 }),
    ]);
    const rec = recommendPrice({ offers: cheap, targetRank: 4, cost: 3.79, ownPrice: null });
    expect(rec.floor).toBe(3.82);
    expect(rec.suggestedPrice).toBe(3.82);
    expect(rec.reasons).toContain('cost-floor');
    expect(rec.action).toBe('link');
  });

  it('never recommends the lowest price even when the target is rank #3 and the tick collides', () => {
    const tight = dedupeRadarOffers([
      offer({ price: 3.845 }),
      offer({ userNo: 's00000000000000000000000000000002', price: 3.846 }),
      offer({ userNo: 's00000000000000000000000000000003', price: 3.846 }),
      offer({ userNo: 's00000000000000000000000000000004', price: 3.847 }),
    ]);
    const rec = recommendPrice({ offers: tight, targetRank: 3, cost: 3.79, ownPrice: 3.85 });
    expect(rec.suggestedPrice).toBeGreaterThan(3.845);
    expect(rec.suggestedPrice).toBe(3.846);
    expect(rec.reasons).toContain('never-lowest');
  });

  it('limits a move to maxStep from the current quote', () => {
    const rec = recommendPrice({ offers, targetRank: 4, cost: 3.79, ownPrice: 3.90, maxStep: 0.005 });
    expect(rec.suggestedPrice).toBe(3.895);
    expect(rec.action).toBe('lower');
    expect(rec.reasons).toContain('step-limit');
  });

  it('holds when the current quote is already at the suggestion', () => {
    const rec = recommendPrice({ offers, targetRank: 4, cost: 3.79, ownPrice: 3.845 });
    expect(rec.suggestedPrice).toBe(3.845);
    expect(rec.action).toBe('hold');
  });

  it('handles an empty ladder without throwing', () => {
    const rec = recommendPrice({ offers: [], targetRank: 4, cost: 3.79, ownPrice: null });
    expect(rec.suggestedPrice).toBeNull();
    expect(rec.confidence).toBe('low');
    expect(rec.reasons).toContain('few-merchants');
  });
});

describe('history helpers', () => {
  const points = (values: number[]): RadarHistoryPoint[] => values.map((rank4, i) => ({
    ts: i * 3_600_000,
    lowest: 3.82,
    rank3: rank4 - 0.001,
    rank4,
    rank5: rank4 + 0.001,
    median: rank4,
    top5Avg: rank4,
    depth: 100_000,
    spreadPct: 2,
  }));

  it('computes #4 volatility', () => {
    expect(priceVolatility(points([3.845, 3.845, 3.845]))).toBe(0);
    expect(priceVolatility(points([3.84, 3.85]))).toBeNull();
  });

  it('compares the current snapshot with the oldest point in the window', () => {
    const history = points([3.80, 3.82, 3.84]);
    history[0].ts = 0;
    history[1].ts = Date.now() - 2 * 86_400_000;
    history[2].ts = Date.now() - 86_400_000;
    const signals = buildRadarSignals(
      { ...summarizeOffers(ladder()), rank4: 3.85 },
      history,
      86_400_000,
      Date.now(),
    );
    expect(signals[0]).toMatchObject({ key: 'rank4', direction: 'up' });
    expect(signals[0].changePct).toBeGreaterThan(0);
  });
});

describe('parseBinanceUserNo', () => {
  const id = 's009c93ea25753959a06c4736d75d6eb9';

  it('accepts the raw merchant number, uppercase and profile links', () => {
    expect(parseBinanceUserNo(id)).toBe(id);
    expect(parseBinanceUserNo(id.toUpperCase())).toBe(id);
    expect(parseBinanceUserNo(`https://p2p.binance.com/en/advertiserDetail?advertiserNo=${id}`)).toBe(id);
    expect(parseBinanceUserNo(`https://p2p.binance.com/en/advertiserDetail?userNo=${id}&tab=buy`)).toBe(id);
    expect(parseBinanceUserNo(`https://p2p.binance.com/en/advertiserDetail?advertiserNo=${encodeURIComponent(id)}`)).toBe(id);
  });

  it('rejects missing, malformed and 64-character IDs', () => {
    expect(parseBinanceUserNo('')).toBeNull();
    expect(parseBinanceUserNo('not a merchant')).toBeNull();
    expect(parseBinanceUserNo('s1234')).toBeNull();
    expect(parseBinanceUserNo('a'.repeat(64))).toBeNull();
  });
});
