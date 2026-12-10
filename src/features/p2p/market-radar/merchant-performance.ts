import type { MerchantFlowPoint, RadarMerchant } from './useMarketRadar';

export type PerformanceRange = 1 | 7 | 30;

export interface MerchantPerformance {
  userNo: string;
  nick: string;
  online: boolean | null;
  completion: number | null;
  releaseMinutes: number | null;
  counterparties: number | null;
  registerDays: number | null;
  monthOrders: number;
  monthBuyOrders: number;
  monthSellOrders: number;
  totalOrders: number | null;
  sellRank: number | null;
  buyRank: number | null;
  sellPrice: number | null;
  buyPrice: number | null;
  sellStock: number;
  buyStock: number;
  sellAds: number;
  buyAds: number;
  sellMin: number | null;
  sellMax: number | null;
  buyMin: number | null;
  buyMax: number | null;
  sold: number;
  bought: number;
  restocked: number;
  net: number;
  soldToday: number;
  boughtToday: number;
  sellScanQty: number;
  buyScanQty: number;
  spread: number | null;
  bestRank: number | null;
  flowDays: number;
}

export interface MerchantPerformanceTotals {
  merchants: number;
  sellers: number;
  buyers: number;
  bothSides: number;
  sold: number;
  bought: number;
  restocked: number;
  net: number;
  sellStock: number;
  buyStock: number;
  online: number;
  orders30d: number;
}

const DAY_MS = 86_400_000;

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Doha calendar day, offset backwards by whole days. */
export function qatarDay(offsetDays = 0, now = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Qatar',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now - offsetDays * DAY_MS));
}

const rate = (value: number | null | undefined): number | null => {
  if (value == null || !Number.isFinite(value)) return null;
  return value > 1 ? value / 100 : value;
};

const minRank = (a: number | null, b: number | null): number | null => {
  if (a == null) return b;
  if (b == null) return a;
  return Math.min(a, b);
};

/**
 * Joins the two top-15 ladders with the daily stock-drain rollups. A merchant
 * can appear on one side or both; the row keeps each side separate so a sell
 * price is never confused with a buy price.
 */
export function buildMerchantPerformance(
  sellOffers: RadarMerchant[],
  buyOffers: RadarMerchant[],
  flowDaily: MerchantFlowPoint[],
  range: PerformanceRange = 30,
  now = Date.now(),
): MerchantPerformance[] {
  const byUser = new Map<string, RadarMerchant>();
  for (const offer of sellOffers) byUser.set(offer.userNo, offer);
  for (const offer of buyOffers) {
    if (!byUser.has(offer.userNo)) byUser.set(offer.userNo, offer);
  }

  const cutoffDay = qatarDay(range - 1, now);
  const today = qatarDay(0, now);
  const flowsByUser = new Map<string, MerchantFlowPoint[]>();
  for (const point of flowDaily) {
    const rows = flowsByUser.get(point.user_no) ?? [];
    rows.push(point);
    flowsByUser.set(point.user_no, rows);
  }

  const rows: MerchantPerformance[] = [];
  for (const [userNo, base] of byUser) {
    const sell = sellOffers.find((offer) => offer.userNo === userNo) ?? null;
    const buy = buyOffers.find((offer) => offer.userNo === userNo) ?? null;
    const points = flowsByUser.get(userNo) ?? [];
    const inRange = points.filter((point) => point.day >= cutoffDay);
    const todayPoints = points.filter((point) => point.day === today);

    const sold = inRange
      .filter((point) => point.side === 'sell')
      .reduce((sum, point) => sum + point.sold_qty, 0);
    const bought = inRange
      .filter((point) => point.side === 'buy')
      .reduce((sum, point) => sum + point.bought_qty, 0);
    const restocked = inRange.reduce((sum, point) => sum + point.restocked_qty, 0);
    const soldToday = todayPoints
      .filter((point) => point.side === 'sell')
      .reduce((sum, point) => sum + point.sold_qty, 0);
    const boughtToday = todayPoints
      .filter((point) => point.side === 'buy')
      .reduce((sum, point) => sum + point.bought_qty, 0);
    const flowDays = new Set(inRange.filter((point) => point.sold_qty > 0 || point.bought_qty > 0).map((point) => point.day)).size;

    rows.push({
      userNo,
      nick: base.nick,
      online: base.online,
      completion: rate(base.finish_rate_30d ?? base.monthFinishRate),
      releaseMinutes: base.avg_release_minutes,
      counterparties: base.counterparties,
      registerDays: base.register_days,
      monthOrders: base.monthOrders,
      monthBuyOrders: base.month_buy_orders ?? 0,
      monthSellOrders: base.month_sell_orders ?? 0,
      totalOrders: base.total_orders,
      sellRank: sell?.rank ?? null,
      buyRank: buy?.rank ?? null,
      sellPrice: sell?.price ?? null,
      buyPrice: buy?.price ?? null,
      sellStock: sell?.available ?? 0,
      buyStock: buy?.available ?? 0,
      sellAds: sell?.adsCount ?? 0,
      buyAds: buy?.adsCount ?? 0,
      sellMin: sell?.min ?? null,
      sellMax: sell?.max ?? null,
      buyMin: buy?.min ?? null,
      buyMax: buy?.max ?? null,
      sold: round2(sold),
      bought: round2(bought),
      restocked: round2(restocked),
      net: round2(bought - sold),
      soldToday: round2(soldToday),
      boughtToday: round2(boughtToday),
      sellScanQty: sell?.inferredQty ?? 0,
      buyScanQty: buy?.inferredQty ?? 0,
      spread: sell && buy ? round2(sell.price - buy.price) : null,
      bestRank: minRank(sell?.rank ?? null, buy?.rank ?? null),
      flowDays,
    });
  }

  return rows.sort((a, b) =>
    (a.bestRank ?? 999) - (b.bestRank ?? 999) ||
    (b.sold + b.bought) - (a.sold + a.bought) ||
    a.nick.localeCompare(b.nick),
  );
}

export function buildMerchantPerformanceTotals(rows: MerchantPerformance[]): MerchantPerformanceTotals {
  return {
    merchants: rows.length,
    sellers: rows.filter((row) => row.sellRank != null).length,
    buyers: rows.filter((row) => row.buyRank != null).length,
    bothSides: rows.filter((row) => row.sellRank != null && row.buyRank != null).length,
    sold: round2(rows.reduce((sum, row) => sum + row.sold, 0)),
    bought: round2(rows.reduce((sum, row) => sum + row.bought, 0)),
    restocked: round2(rows.reduce((sum, row) => sum + row.restocked, 0)),
    net: round2(rows.reduce((sum, row) => sum + row.net, 0)),
    sellStock: round2(rows.reduce((sum, row) => sum + row.sellStock, 0)),
    buyStock: round2(rows.reduce((sum, row) => sum + row.buyStock, 0)),
    online: rows.filter((row) => row.online).length,
    orders30d: rows.reduce((sum, row) => sum + row.monthBuyOrders + row.monthSellOrders, 0),
  };
}
