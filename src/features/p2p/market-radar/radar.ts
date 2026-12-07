/**
 * Pure calculations for the Qatar P2P market radar.
 *
 * The radar watches the green side of Binance P2P: merchant ads that sell
 * USDT to customers. One merchant can hold several ads, so every calculation
 * works on a de-duplicated, price-ascending ladder.
 */

export type TargetRank = 3 | 4 | 5;
export type RadarConfidence = 'high' | 'medium' | 'low';
export type RadarAction = 'lower' | 'raise' | 'hold' | 'link';
export type RadarReason =
  | 'middle'
  | 'one-tick'
  | 'never-lowest'
  | 'step-limit'
  | 'cost-floor'
  | 'wide-spread'
  | 'thin-margin'
  | 'few-merchants';

export interface RawRadarOffer {
  userNo: string;
  advNo: string;
  nick: string;
  price: number;
  available: number;
  min: number;
  max: number;
  methods: string[];
  monthOrders: number;
  monthFinishRate: number | null;
}

export interface RadarOffer extends RawRadarOffer {
  rank: number;
}

export interface RadarSummary {
  lowest: number | null;
  rank3: number | null;
  rank4: number | null;
  rank5: number | null;
  median: number | null;
  top5Avg: number | null;
  depth: number;
  spreadPct: number | null;
  merchantCount: number;
}

export interface RecommendationInput {
  offers: RadarOffer[];
  targetRank: TargetRank;
  /** Landed cost per USDT in QAR, from the tracker's FIFO batches. */
  cost: number | null;
  /** The user's current selling price, when their ad is linked. */
  ownPrice: number | null;
  /** Never quote below cost + this fraction. Default 0.008 (0.8%). */
  floorPct?: number;
  /** Largest price move from the current quote per refresh. Default 0.005 QAR. */
  maxStep?: number;
  /** Smallest price increment on Binance Qatar. Default 0.001 QAR. */
  tick?: number;
  /** Standard deviation of the #4 price over the last 7 days. */
  volatility7d?: number | null;
}

export interface RadarRecommendation {
  action: RadarAction;
  targetRank: TargetRank;
  targetPrice: number | null;
  suggestedPrice: number | null;
  currentPrice: number | null;
  currentRank: number | null;
  expectedRank: number | null;
  marginPct: number | null;
  aboveLowest: number | null;
  floor: number | null;
  confidence: RadarConfidence;
  reasons: RadarReason[];
}

export interface RadarHistoryPoint {
  ts: number;
  lowest: number | null;
  rank3: number | null;
  rank4: number | null;
  rank5: number | null;
  median: number | null;
  top5Avg: number | null;
  depth: number;
  spreadPct: number | null;
}

export interface RadarSignal {
  key: 'rank4' | 'lowest' | 'depth' | 'spread';
  changePct: number | null;
  direction: 'up' | 'down' | 'flat';
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;
const finite = (value: unknown): number | null => {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
};

/**
 * Merges multiple ads from the same merchant, then ranks the unique merchants
 * by price. Stock is additive; min/max limits and payment methods are unioned;
 * the 30-day order count belongs to the merchant, so the largest value wins.
 */
export function dedupeRadarOffers(raw: RawRadarOffer[], limit = 15): RadarOffer[] {
  const byMerchant = new Map<string, RawRadarOffer>();

  for (const item of raw) {
    const price = finite(item.price);
    const userNo = String(item.userNo || item.advNo || item.nick || '').trim();
    if (!userNo || price == null || price <= 0) continue;

    const methods = Array.isArray(item.methods) ? item.methods.filter(Boolean) : [];
    const available = Math.max(0, finite(item.available) ?? 0);
    const min = Math.max(0, finite(item.min) ?? 0);
    const max = Math.max(0, finite(item.max) ?? 0);
    const monthOrders = Math.max(0, finite(item.monthOrders) ?? 0);
    const monthFinishRate = finite(item.monthFinishRate);

    const previous = byMerchant.get(userNo);
    if (!previous) {
      byMerchant.set(userNo, {
        userNo,
        advNo: String(item.advNo || ''),
        nick: String(item.nick || ''),
        price,
        available,
        min,
        max,
        methods: [...new Set(methods)],
        monthOrders,
        monthFinishRate,
      });
      continue;
    }

    // Keep the cheapest ad as the representative one, but expose all stock.
    const cheaper = price < previous.price;
    byMerchant.set(userNo, {
      ...previous,
      advNo: cheaper ? String(item.advNo || '') : previous.advNo,
      price: cheaper ? price : previous.price,
      available: previous.available + available,
      min: previous.min > 0 && min > 0 ? Math.min(previous.min, min) : previous.min || min,
      max: Math.max(previous.max, max),
      methods: [...new Set([...previous.methods, ...methods])],
      monthOrders: Math.max(previous.monthOrders, monthOrders),
      monthFinishRate: previous.monthFinishRate ?? monthFinishRate,
    });
  }

  return [...byMerchant.values()]
    .sort((a, b) => a.price - b.price || b.available - a.available || a.nick.localeCompare(b.nick))
    .slice(0, limit)
    .map((offer, index) => ({ ...offer, rank: index + 1 }));
}

export function summarizeOffers(offers: RadarOffer[]): RadarSummary {
  if (offers.length === 0) {
    return {
      lowest: null,
      rank3: null,
      rank4: null,
      rank5: null,
      median: null,
      top5Avg: null,
      depth: 0,
      spreadPct: null,
      merchantCount: 0,
    };
  }

  const sorted = [...offers].sort((a, b) => a.price - b.price);
  const prices = sorted.map((offer) => offer.price);
  const middle = Math.floor(prices.length / 2);
  const median = prices.length % 2 === 1
    ? prices[middle]
    : (prices[middle - 1] + prices[middle]) / 2;
  const top5 = prices.slice(0, 5);
  const lowest = prices[0];
  const highest = prices[prices.length - 1];

  return {
    lowest: round3(lowest),
    rank3: sorted[2] ? round3(sorted[2].price) : null,
    rank4: sorted[3] ? round3(sorted[3].price) : null,
    rank5: sorted[4] ? round3(sorted[4].price) : null,
    median: round3(median),
    top5Avg: round3(top5.reduce((sum, price) => sum + price, 0) / top5.length),
    depth: sorted.reduce((sum, offer) => sum + Math.max(0, offer.available), 0),
    spreadPct: lowest > 0 ? ((highest - lowest) / lowest) * 100 : null,
    merchantCount: sorted.length,
  };
}

/**
 * The price coach. It aims one tick under the chosen rank, never rank #1,
 * never below the FIFO cost floor, and never moves more than `maxStep` per
 * refresh so a stale radar cannot make the user slash their quote.
 */
export function recommendPrice(input: RecommendationInput): RadarRecommendation {
  const offers = [...input.offers].sort((a, b) => a.price - b.price);
  const target = offers[input.targetRank - 1];
  const lowest = offers[0]?.price ?? null;
  const floorPct = input.floorPct ?? 0.008;
  const maxStep = input.maxStep ?? 0.005;
  const tick = input.tick ?? 0.001;
  const cost = finite(input.cost);
  const ownPrice = finite(input.ownPrice);
  const floor = cost != null && cost > 0 ? round3(cost * (1 + floorPct)) : null;

  if (!target || lowest == null) {
    return {
      action: 'link',
      targetRank: input.targetRank,
      targetPrice: null,
      suggestedPrice: null,
      currentPrice: ownPrice,
      currentRank: null,
      expectedRank: null,
      marginPct: null,
      aboveLowest: null,
      floor,
      confidence: 'low',
      reasons: ['few-merchants'],
    };
  }

  const reasons: RadarReason[] = ['middle', 'one-tick'];
  let suggested = round3(target.price - tick);

  // The user must never be the cheapest merchant on the page.
  if (suggested <= lowest) {
    suggested = round3(lowest + tick);
    reasons.push('never-lowest');
  }

  if (floor != null && suggested < floor) {
    suggested = floor;
    reasons.push('cost-floor');
  }
  if (suggested <= lowest) {
    suggested = round3(lowest + tick);
    reasons.push('never-lowest');
  }

  let stepLimited = false;
  if (ownPrice != null && maxStep > 0) {
    const minAllowed = round3(ownPrice - maxStep);
    const maxAllowed = round3(ownPrice + maxStep);
    if (suggested < minAllowed) {
      suggested = minAllowed;
      stepLimited = true;
    } else if (suggested > maxAllowed) {
      suggested = maxAllowed;
      stepLimited = true;
    }
    if (stepLimited) reasons.push('step-limit');
  }

  // Clamping can never reintroduce rank #1.
  if (suggested <= lowest) suggested = round3(lowest + tick);

  const expectedRank = 1 + offers.filter((offer) => offer.price < suggested - 1e-9).length;
  const currentRank = ownPrice != null
    ? 1 + offers.filter((offer) => offer.price < ownPrice - 1e-9).length
    : null;
  const marginPct = cost != null && cost > 0 ? ((suggested - cost) / cost) * 100 : null;
  const action: RadarAction = ownPrice == null
    ? 'link'
    : Math.abs(suggested - ownPrice) < 0.0005
      ? 'hold'
      : suggested < ownPrice
        ? 'lower'
        : 'raise';

  if (currentRank === 1) reasons.push('never-lowest');
  if (marginPct != null && marginPct < 1) reasons.push('thin-margin');
  if (offers.length < 8) reasons.push('few-merchants');

  const spreadPct = summarizeOffers(offers).spreadPct;
  if (spreadPct != null && spreadPct > 3) reasons.push('wide-spread');

  return {
    action,
    targetRank: input.targetRank,
    targetPrice: round3(target.price),
    suggestedPrice: suggested,
    currentPrice: ownPrice,
    currentRank,
    expectedRank,
    marginPct,
    aboveLowest: lowest != null ? round3(suggested - lowest) : null,
    floor,
    confidence: recommendationConfidence(input.volatility7d ?? null, spreadPct),
    reasons: [...new Set(reasons)],
  };
}

export function recommendationConfidence(
  volatility7d: number | null,
  spreadPct: number | null,
): RadarConfidence {
  if (volatility7d == null || spreadPct == null) return 'medium';
  if (volatility7d <= 0.004 && spreadPct <= 3) return 'high';
  if (volatility7d > 0.015 || spreadPct > 6) return 'low';
  return 'medium';
}

/** Population standard deviation of the #4 price; null until there are 3 points. */
export function priceVolatility(points: RadarHistoryPoint[], key: 'rank4' | 'median' = 'rank4'): number | null {
  const values = points.map((point) => point[key]).filter((value): value is number => value != null && Number.isFinite(value));
  if (values.length < 3) return null;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

/** Compares the current snapshot with the oldest point inside the window. */
export function buildRadarSignals(
  current: RadarSummary,
  history: RadarHistoryPoint[],
  windowMs = 24 * 60 * 60 * 1000,
  now = Date.now(),
): RadarSignal[] {
  const cutoff = now - windowMs;
  const previous = history
    .filter((point) => point.ts <= cutoff)
    .sort((a, b) => b.ts - a.ts)[0] ?? history[0];

  const change = (before: number | null, after: number | null): number | null => {
    if (before == null || after == null || before === 0) return null;
    return ((after - before) / before) * 100;
  };
  const direction = (pct: number | null): RadarSignal['direction'] =>
    pct == null || Math.abs(pct) < 0.01 ? 'flat' : pct > 0 ? 'up' : 'down';

  const rank4 = change(previous?.rank4 ?? null, current.rank4);
  const lowest = change(previous?.lowest ?? null, current.lowest);
  const depth = change(previous?.depth ?? null, current.depth);
  const spread = change(previous?.spreadPct ?? null, current.spreadPct);

  return [
    { key: 'rank4', changePct: rank4, direction: direction(rank4) },
    { key: 'lowest', changePct: lowest, direction: direction(lowest) },
    { key: 'depth', changePct: depth, direction: direction(depth) },
    { key: 'spread', changePct: spread, direction: direction(spread) },
  ];
}

export const radarPrice = round3;

/**
 * Accepts the formats Binance actually gives a merchant:
 *   s009c93ea25753959a06c4736d75d6eb9
 *   https://p2p.binance.com/en/advertiserDetail?advertiserNo=s009...
 *   ...?userNo=s009... / merchantNo=... / uid=...
 * Returns the normalized s+32-hex merchant number, or null.
 */
export function parseBinanceUserNo(input: string): string | null {
  const text = input.trim();
  if (!text) return null;

  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    // Keep the original text if the link has a malformed escape.
  }

  const labeled = decoded.match(/(?:advertiserNo|advertiser_no|userNo|user_no|merchantNo|merchant_no|uid)=([^&#\s]+)/i);
  const raw = labeled?.[1] ?? decoded;
  const match = raw.match(/(?:^|[^0-9a-f])(s?[0-9a-f]{32})(?:[^0-9a-f]|$)/i);
  const hex = match?.[1]?.replace(/^s/i, '').toLowerCase() ?? '';
  return /^[0-9a-f]{32}$/.test(hex) ? `s${hex}` : null;
}
