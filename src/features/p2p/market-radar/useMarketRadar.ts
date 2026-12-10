import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { RadarHistoryPoint, RadarOffer, RadarSummary } from './radar';

export type RadarSide = 'sell' | 'buy';

export interface RadarScan extends RadarSummary {
  id: number;
  market: string;
  scanned_at: string;
  buyHighest: number | null;
  buyTop5Avg: number | null;
  buyDepth: number;
  buySpreadPct: number | null;
  buyMerchantCount: number;
  inferredSoldQty: number;
  inferredBoughtQty: number;
}

export interface RadarMerchant extends RadarOffer {
  side: RadarSide;
  adsCount: number;
  inferredQty: number;
  restockedQty: number;
  online: boolean | null;
  active_seconds: number | null;
  last_active_at: string | null;
  total_orders: number | null;
  sell_orders: number | null;
  buy_orders: number | null;
  month_sell_orders: number | null;
  month_buy_orders: number | null;
  finish_rate_30d: number | null;
  avg_release_minutes: number | null;
  register_days: number | null;
  counterparties: number | null;
  profile_updated_at: string | null;
}

export interface MerchantDailyPoint {
  user_no: string;
  day: string;
  nick: string | null;
  last_price: number | null;
  last_available: number | null;
  min_price: number | null;
  max_price: number | null;
  month_orders: number | null;
  total_orders: number | null;
  scanned_at: string;
}

export interface MerchantFlowPoint {
  user_no: string;
  side: RadarSide;
  day: string;
  sold_qty: number;
  bought_qty: number;
  restocked_qty: number;
  price_open: number | null;
  price_high: number | null;
  price_low: number | null;
  price_close: number | null;
  stock_open: number | null;
  stock_close: number | null;
  ads_count: number | null;
  rank_min: number | null;
  rank_max: number | null;
  rank_close: number | null;
  sell_orders_delta: number;
  buy_orders_delta: number;
  online_samples: number;
  samples: number;
}

const n = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const mapSummary = (row: Record<string, unknown>): RadarScan => ({
  id: Number(row.id),
  market: String(row.market ?? 'qatar'),
  scanned_at: String(row.scanned_at ?? ''),
  lowest: n(row.lowest),
  rank3: n(row.rank3),
  rank4: n(row.rank4),
  rank5: n(row.rank5),
  median: n(row.median),
  top5Avg: n(row.top5_avg),
  depth: n(row.depth) ?? 0,
  spreadPct: n(row.spread_pct),
  merchantCount: n(row.merchant_count) ?? 0,
  buyHighest: n(row.buy_highest),
  buyTop5Avg: n(row.buy_top5_avg),
  buyDepth: n(row.buy_depth) ?? 0,
  buySpreadPct: n(row.buy_spread_pct),
  buyMerchantCount: n(row.buy_merchant_count) ?? 0,
  inferredSoldQty: n(row.inferred_sold_qty) ?? 0,
  inferredBoughtQty: n(row.inferred_bought_qty) ?? 0,
});

const mapOffer = (row: Record<string, unknown>): RadarMerchant => ({
  side: row.side === 'buy' ? 'buy' : 'sell',
  rank: Number(row.rank ?? 0),
  userNo: String(row.user_no ?? ''),
  advNo: String(row.adv_no ?? ''),
  nick: String(row.nick ?? ''),
  price: n(row.price) ?? 0,
  available: n(row.available) ?? 0,
  min: n(row.min_amount) ?? 0,
  max: n(row.max_amount) ?? 0,
  methods: Array.isArray(row.methods) ? row.methods.map(String) : [],
  monthOrders: n(row.month_orders) ?? 0,
  monthFinishRate: n(row.month_finish_rate),
  adsCount: n(row.ads_count) ?? 1,
  inferredQty: n(row.inferred_qty) ?? 0,
  restockedQty: n(row.restocked_qty) ?? 0,
  online: typeof row.online === 'boolean' ? row.online : null,
  active_seconds: n(row.active_seconds),
  last_active_at: row.last_active_at ? String(row.last_active_at) : null,
  total_orders: n(row.total_orders),
  sell_orders: n(row.sell_orders),
  buy_orders: n(row.buy_orders),
  month_sell_orders: n(row.month_sell_orders),
  month_buy_orders: n(row.month_buy_orders),
  finish_rate_30d: n(row.finish_rate_30d),
  avg_release_minutes: n(row.avg_release_minutes),
  register_days: n(row.register_days),
  counterparties: n(row.counterparties),
  profile_updated_at: row.profile_updated_at ? String(row.profile_updated_at) : null,
});

const mapHistory = (row: Record<string, unknown>): RadarHistoryPoint => ({
  ts: new Date(String(row.hour)).getTime(),
  lowest: n(row.lowest),
  rank3: n(row.rank3),
  rank4: n(row.rank4),
  rank5: n(row.rank5),
  median: n(row.median),
  top5Avg: n(row.top5_avg),
  depth: n(row.depth) ?? 0,
  spreadPct: n(row.spread_pct),
});

const mapDaily = (row: Record<string, unknown>): MerchantDailyPoint => ({
  user_no: String(row.user_no ?? ''),
  day: String(row.day ?? ''),
  nick: row.nick ? String(row.nick) : null,
  last_price: n(row.last_price),
  last_available: n(row.last_available),
  min_price: n(row.min_price),
  max_price: n(row.max_price),
  month_orders: n(row.month_orders),
  total_orders: n(row.total_orders),
  scanned_at: String(row.scanned_at ?? ''),
});

const mapFlow = (row: Record<string, unknown>): MerchantFlowPoint => ({
  user_no: String(row.user_no ?? ''),
  side: row.side === 'buy' ? 'buy' : 'sell',
  day: String(row.day ?? ''),
  sold_qty: n(row.sold_qty) ?? 0,
  bought_qty: n(row.bought_qty) ?? 0,
  restocked_qty: n(row.restocked_qty) ?? 0,
  price_open: n(row.price_open),
  price_high: n(row.price_high),
  price_low: n(row.price_low),
  price_close: n(row.price_close),
  stock_open: n(row.stock_open),
  stock_close: n(row.stock_close),
  ads_count: n(row.ads_count),
  rank_min: n(row.rank_min),
  rank_max: n(row.rank_max),
  rank_close: n(row.rank_close),
  sell_orders_delta: n(row.sell_orders_delta) ?? 0,
  buy_orders_delta: n(row.buy_orders_delta) ?? 0,
  online_samples: n(row.online_samples) ?? 0,
  samples: n(row.samples) ?? 0,
});

export function useMarketRadar(market = 'qatar') {
  const [scan, setScan] = useState<RadarScan | null>(null);
  const [offers, setOffers] = useState<RadarMerchant[]>([]);
  const [buyOffers, setBuyOffers] = useState<RadarMerchant[]>([]);
  const [history, setHistory] = useState<RadarHistoryPoint[]>([]);
  const [merchantDaily, setMerchantDaily] = useState<MerchantDailyPoint[]>([]);
  const [flowDaily, setFlowDaily] = useState<MerchantFlowPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      // The generated Database type predates these tables; keep the cast local
      // instead of hand-editing generated types.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = supabase as any;

      const { data: latest, error: scanError } = await db
        .from('p2p_radar_scans')
        .select('*')
        .eq('market', market)
        .order('scanned_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (scanError) throw scanError;

      if (!latest) {
        setScan(null);
        setOffers([]);
        setBuyOffers([]);
        setHistory([]);
        setMerchantDaily([]);
        setFlowDaily([]);
        return;
      }

      const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
      const dayCutoff = cutoff.slice(0, 10);
      const [offerResult, historyResult, dailyResult, flowResult] = await Promise.all([
        db.from('p2p_radar_offers').select('*').eq('scan_id', latest.id).order('rank', { ascending: true }),
        db.from('p2p_radar_hourly').select('*').eq('market', market).gte('hour', cutoff).order('hour', { ascending: true }).limit(1000),
        db.from('p2p_radar_merchant_daily').select('*').eq('market', market).gte('day', dayCutoff).order('day', { ascending: true }).limit(1000),
        db.from('p2p_radar_merchant_flow_daily').select('*').eq('market', market).gte('day', dayCutoff).order('day', { ascending: true }).limit(4000),
      ]);

      if (offerResult.error) throw offerResult.error;
      const mappedOffers = ((offerResult.data ?? []) as Record<string, unknown>[]).map(mapOffer);
      setScan(mapSummary(latest));
      setOffers(mappedOffers.filter((offer) => offer.side === 'sell'));
      setBuyOffers(mappedOffers.filter((offer) => offer.side === 'buy'));
      setHistory(((historyResult.data ?? []) as Record<string, unknown>[]).map(mapHistory));
      setMerchantDaily(((dailyResult.data ?? []) as Record<string, unknown>[]).map(mapDaily));
      setFlowDaily(((flowResult.data ?? []) as Record<string, unknown>[]).map(mapFlow));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [market]);

  useEffect(() => {
    setLoading(true);
    void load();

    const timer = window.setInterval(() => { void load(); }, 60_000);
    const channel = supabase
      .channel(`p2p_radar_${market}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'p2p_radar_scans',
        filter: `market=eq.${market}`,
      }, () => { void load(); })
      .subscribe();

    return () => {
      window.clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [market, load]);

  return { scan, offers, buyOffers, history, merchantDaily, flowDaily, loading, error, refresh: load };
}
