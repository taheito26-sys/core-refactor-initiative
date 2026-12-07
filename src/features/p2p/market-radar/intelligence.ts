import type { RadarHistoryPoint, RadarSummary } from './radar';
import type { MerchantDailyPoint, RadarMerchant } from './useMarketRadar';

export type FlowRegime = 'buy-flow' | 'sell-flow' | 'balanced';

export interface MerchantInsight {
  userNo: string;
  nick: string;
  rank: number;
  price: number;
  available: number;
  buyOrders30d: number;
  sellOrders30d: number;
  totalOrders30d: number;
  buyShare: number | null;
  completion: number | null;
  releaseMinutes: number | null;
  priceDelta: number | null;
  priceChangePct: number | null;
  stockDelta: number | null;
  stockChangePct: number | null;
  /** Lower visible stock is the closest public proxy for USDT sold. */
  estimatedSold: number | null;
  dailyPoints: number;
}

export interface MarketIntelligence {
  buyOrders30d: number;
  sellOrders30d: number;
  totalOrders30d: number;
  buyShare: number | null;
  sellShare: number | null;
  regime: FlowRegime;
  onlineCount: number;
  onlineShare: number | null;
  avgCompletion: number | null;
  avgReleaseMinutes: number | null;
  nearLowestCount: number;
  nearLowestShare: number | null;
  top3DepthShare: number | null;
  depthPerMerchant: number;
  rank4Change24h: number | null;
  depthChange24h: number | null;
  spreadChange24h: number | null;
  estimatedSoldTotal: number;
  estimatedSoldMerchants: number;
  merchants: MerchantInsight[];
  priceCutters: MerchantInsight[];
  priceRaisers: MerchantInsight[];
  stockDrainers: MerchantInsight[];
  stockBuilders: MerchantInsight[];
  topEstimatedSellers: MerchantInsight[];
}

const pctChange = (before: number | null | undefined, after: number | null | undefined): number | null => {
  if (before == null || after == null || before === 0) return null;
  return ((after - before) / before) * 100;
};

const rate = (value: number | null | undefined): number | null => {
  if (value == null || !Number.isFinite(value)) return null;
  return value > 1 ? value / 100 : value;
};

/** Joins each top-15 merchant with its 30-day daily rollup. */
export function buildMerchantInsights(
  offers: RadarMerchant[],
  daily: MerchantDailyPoint[],
): MerchantInsight[] {
  const byUser = new Map<string, MerchantDailyPoint[]>();
  for (const row of daily) {
    if (!row.user_no) continue;
    const rows = byUser.get(row.user_no) ?? [];
    rows.push(row);
    byUser.set(row.user_no, rows);
  }

  return offers.map((offer) => {
    const rows = (byUser.get(offer.userNo) ?? [])
      .slice()
      .sort((a, b) => a.day.localeCompare(b.day) || a.scanned_at.localeCompare(b.scanned_at));
    const first = rows[0];
    const last = rows.at(-1);
    const priceDelta = first?.last_price != null && last?.last_price != null
      ? last.last_price - first.last_price
      : null;
    const stockDelta = first?.last_available != null && last?.last_available != null
      ? last.last_available - first.last_available
      : null;
    const buy = offer.month_buy_orders ?? 0;
    const sell = offer.month_sell_orders ?? 0;
    const total = buy + sell;

    return {
      userNo: offer.userNo,
      nick: offer.nick,
      rank: offer.rank,
      price: offer.price,
      available: offer.available,
      buyOrders30d: buy,
      sellOrders30d: sell,
      totalOrders30d: total || offer.monthOrders,
      buyShare: total > 0 ? (buy / total) * 100 : null,
      completion: rate(offer.finish_rate_30d ?? offer.monthFinishRate),
      releaseMinutes: offer.avg_release_minutes,
      priceDelta,
      priceChangePct: pctChange(first?.last_price, last?.last_price),
      stockDelta,
      stockChangePct: pctChange(first?.last_available, last?.last_available),
      estimatedSold: stockDelta != null && stockDelta < 0 ? -stockDelta : null,
      dailyPoints: rows.length,
    };
  });
}

/**
 * Deterministic market read. It does not guess the future; it turns the
 * public signals into the few numbers that should change a merchant's quote.
 */
export function buildMarketIntelligence(
  scan: RadarSummary,
  offers: RadarMerchant[],
  daily: MerchantDailyPoint[],
  history: RadarHistoryPoint[],
  now = Date.now(),
): MarketIntelligence {
  const merchants = buildMerchantInsights(offers, daily);
  const buyOrders30d = merchants.reduce((sum, merchant) => sum + merchant.buyOrders30d, 0);
  const sellOrders30d = merchants.reduce((sum, merchant) => sum + merchant.sellOrders30d, 0);
  const totalOrders30d = buyOrders30d + sellOrders30d;
  const buyShare = totalOrders30d > 0 ? (buyOrders30d / totalOrders30d) * 100 : null;
  const sellShare = buyShare == null ? null : 100 - buyShare;
  const regime: FlowRegime = buyShare == null
    ? 'balanced'
    : buyShare >= 55
      ? 'buy-flow'
      : buyShare <= 45
        ? 'sell-flow'
        : 'balanced';

  const completions = merchants.map((merchant) => merchant.completion).filter((value): value is number => value != null);
  const releases = merchants.map((merchant) => merchant.releaseMinutes).filter((value): value is number => value != null);
  const sortedByDepth = [...offers].sort((a, b) => b.available - a.available);
  const top3Depth = sortedByDepth.slice(0, 3).reduce((sum, offer) => sum + offer.available, 0);
  const nearLowestCount = scan.lowest == null
    ? 0
    : offers.filter((offer) => offer.price <= scan.lowest! + 0.003 + 1e-9).length;

  const cutoff = now - 24 * 60 * 60 * 1000;
  const previous = history
    .filter((point) => point.ts <= cutoff)
    .sort((a, b) => b.ts - a.ts)[0] ?? history[0];
  const withSold = merchants.filter((merchant) => merchant.estimatedSold != null);

  const byPriceMove = [...merchants].filter((merchant) => merchant.priceChangePct != null);
  const byStockMove = [...merchants].filter((merchant) => merchant.stockDelta != null);

  return {
    buyOrders30d,
    sellOrders30d,
    totalOrders30d,
    buyShare,
    sellShare,
    regime,
    onlineCount: offers.filter((offer) => offer.online).length,
    onlineShare: offers.length > 0 ? (offers.filter((offer) => offer.online).length / offers.length) * 100 : null,
    avgCompletion: completions.length > 0 ? completions.reduce((sum, value) => sum + value, 0) / completions.length : null,
    avgReleaseMinutes: releases.length > 0 ? releases.reduce((sum, value) => sum + value, 0) / releases.length : null,
    nearLowestCount,
    nearLowestShare: offers.length > 0 ? (nearLowestCount / offers.length) * 100 : null,
    top3DepthShare: scan.depth > 0 ? (top3Depth / scan.depth) * 100 : null,
    depthPerMerchant: offers.length > 0 ? scan.depth / offers.length : 0,
    rank4Change24h: pctChange(previous?.rank4, scan.rank4),
    depthChange24h: pctChange(previous?.depth, scan.depth),
    spreadChange24h: pctChange(previous?.spreadPct, scan.spreadPct),
    estimatedSoldTotal: withSold.reduce((sum, merchant) => sum + (merchant.estimatedSold ?? 0), 0),
    estimatedSoldMerchants: withSold.length,
    merchants,
    priceCutters: byPriceMove
      .filter((merchant) => (merchant.priceChangePct ?? 0) < -0.01)
      .sort((a, b) => (a.priceChangePct ?? 0) - (b.priceChangePct ?? 0))
      .slice(0, 3),
    priceRaisers: byPriceMove
      .filter((merchant) => (merchant.priceChangePct ?? 0) > 0.01)
      .sort((a, b) => (b.priceChangePct ?? 0) - (a.priceChangePct ?? 0))
      .slice(0, 3),
    stockDrainers: byStockMove
      .filter((merchant) => (merchant.stockDelta ?? 0) < 0)
      .sort((a, b) => (a.stockDelta ?? 0) - (b.stockDelta ?? 0))
      .slice(0, 3),
    stockBuilders: byStockMove
      .filter((merchant) => (merchant.stockDelta ?? 0) > 0)
      .sort((a, b) => (b.stockDelta ?? 0) - (a.stockDelta ?? 0))
      .slice(0, 3),
    topEstimatedSellers: withSold
      .sort((a, b) => (b.estimatedSold ?? 0) - (a.estimatedSold ?? 0))
      .slice(0, 3),
  };
}
