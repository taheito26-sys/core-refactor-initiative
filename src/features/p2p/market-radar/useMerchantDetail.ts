import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { MerchantFlowPoint, RadarSide } from './useMarketRadar';

export interface MerchantHourlyPoint {
  side: RadarSide;
  hour: string;
  price_open: number | null;
  price_high: number | null;
  price_low: number | null;
  price_close: number | null;
  stock_open: number | null;
  stock_close: number | null;
  sold_qty: number;
  bought_qty: number;
  restocked_qty: number;
  ads_count: number | null;
  rank_min: number | null;
  rank_max: number | null;
  rank_close: number | null;
  sell_orders_delta: number;
  buy_orders_delta: number;
  online_samples: number;
  samples: number;
}

export interface MerchantAdState {
  side: RadarSide;
  adv_no: string;
  price: number;
  available: number;
  min_amount: number | null;
  max_amount: number | null;
  methods: string[];
  first_seen: string;
  last_seen: string;
  active: boolean;
}

export interface MerchantEvent {
  id: number;
  side: string;
  adv_no: string | null;
  event_type: string;
  price: number | null;
  available: number | null;
  delta_qty: number | null;
  created_at: string;
}

export interface MerchantTotals {
  side: RadarSide;
  sold_qty: number;
  bought_qty: number;
  restocked_qty: number;
  sell_orders_delta: number;
  buy_orders_delta: number;
  first_seen: string;
  last_seen: string;
}

export interface MerchantProfileDetail {
  nick: string;
  online: boolean | null;
  total_orders: number | null;
  sell_orders: number | null;
  buy_orders: number | null;
  month_orders: number | null;
  month_sell_orders: number | null;
  month_buy_orders: number | null;
  finish_rate_30d: number | null;
  avg_release_minutes: number | null;
  register_days: number | null;
  counterparties: number | null;
  sell_listing_qty: number | null;
  buy_listing_qty: number | null;
  sell_ad_count: number | null;
  buy_ad_count: number | null;
  updated_at: string | null;
}

const n = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const mapHourly = (row: Record<string, unknown>): MerchantHourlyPoint => ({
  side: row.side === 'buy' ? 'buy' : 'sell',
  hour: String(row.hour ?? ''),
  price_open: n(row.price_open),
  price_high: n(row.price_high),
  price_low: n(row.price_low),
  price_close: n(row.price_close),
  stock_open: n(row.stock_open),
  stock_close: n(row.stock_close),
  sold_qty: n(row.sold_qty) ?? 0,
  bought_qty: n(row.bought_qty) ?? 0,
  restocked_qty: n(row.restocked_qty) ?? 0,
  ads_count: n(row.ads_count),
  rank_min: n(row.rank_min),
  rank_max: n(row.rank_max),
  rank_close: n(row.rank_close),
  sell_orders_delta: n(row.sell_orders_delta) ?? 0,
  buy_orders_delta: n(row.buy_orders_delta) ?? 0,
  online_samples: n(row.online_samples) ?? 0,
  samples: n(row.samples) ?? 0,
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

const mapAd = (row: Record<string, unknown>): MerchantAdState => ({
  side: row.side === 'buy' ? 'buy' : 'sell',
  adv_no: String(row.adv_no ?? ''),
  price: n(row.price) ?? 0,
  available: n(row.available) ?? 0,
  min_amount: n(row.min_amount),
  max_amount: n(row.max_amount),
  methods: Array.isArray(row.methods) ? row.methods.map(String) : [],
  first_seen: String(row.first_seen ?? ''),
  last_seen: String(row.last_seen ?? ''),
  active: Boolean(row.active),
});

const mapEvent = (row: Record<string, unknown>): MerchantEvent => ({
  id: Number(row.id),
  side: String(row.side ?? ''),
  adv_no: row.adv_no ? String(row.adv_no) : null,
  event_type: String(row.event_type ?? ''),
  price: n(row.price),
  available: n(row.available),
  delta_qty: n(row.delta_qty),
  created_at: String(row.created_at ?? ''),
});

const mapTotals = (row: Record<string, unknown>): MerchantTotals => ({
  side: row.side === 'buy' ? 'buy' : 'sell',
  sold_qty: n(row.sold_qty) ?? 0,
  bought_qty: n(row.bought_qty) ?? 0,
  restocked_qty: n(row.restocked_qty) ?? 0,
  sell_orders_delta: n(row.sell_orders_delta) ?? 0,
  buy_orders_delta: n(row.buy_orders_delta) ?? 0,
  first_seen: String(row.first_seen ?? ''),
  last_seen: String(row.last_seen ?? ''),
});

const mapProfile = (row: Record<string, unknown>): MerchantProfileDetail => ({
  nick: String(row.nick ?? ''),
  online: typeof row.online === 'boolean' ? row.online : null,
  total_orders: n(row.total_orders),
  sell_orders: n(row.sell_orders),
  buy_orders: n(row.buy_orders),
  month_orders: n(row.month_orders),
  month_sell_orders: n(row.month_sell_orders),
  month_buy_orders: n(row.month_buy_orders),
  finish_rate_30d: n(row.finish_rate_30d),
  avg_release_minutes: n(row.avg_release_minutes),
  register_days: n(row.register_days),
  counterparties: n(row.counterparties),
  sell_listing_qty: n(row.sell_listing_qty),
  buy_listing_qty: n(row.buy_listing_qty),
  sell_ad_count: n(row.sell_ad_count),
  buy_ad_count: n(row.buy_ad_count),
  updated_at: row.updated_at ? String(row.updated_at) : null,
});

export function useMerchantDetail(userNo: string | null, market = 'qatar') {
  const [hourly, setHourly] = useState<MerchantHourlyPoint[]>([]);
  const [flowDaily, setFlowDaily] = useState<MerchantFlowPoint[]>([]);
  const [ads, setAds] = useState<MerchantAdState[]>([]);
  const [events, setEvents] = useState<MerchantEvent[]>([]);
  const [totals, setTotals] = useState<MerchantTotals[]>([]);
  const [profile, setProfile] = useState<MerchantProfileDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userNo) {
      setHourly([]);
      setFlowDaily([]);
      setAds([]);
      setEvents([]);
      setTotals([]);
      setProfile(null);
      return;
    }

    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const db = supabase as any;
        const hourCutoff = new Date(Date.now() - 7 * 86_400_000).toISOString();
        const dayCutoff = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
        const [hourResult, flowResult, adResult, eventResult, totalResult, profileResult] = await Promise.all([
          db.from('p2p_radar_merchant_hourly').select('*').eq('market', market).eq('user_no', userNo).gte('hour', hourCutoff).order('hour', { ascending: true }).limit(500),
          db.from('p2p_radar_merchant_flow_daily').select('*').eq('market', market).eq('user_no', userNo).gte('day', dayCutoff).order('day', { ascending: true }).limit(200),
          db.from('p2p_radar_merchant_ads').select('*').eq('market', market).eq('user_no', userNo).eq('active', true).order('side', { ascending: true }).order('price', { ascending: true }).limit(100),
          db.from('p2p_radar_merchant_events').select('*').eq('market', market).eq('user_no', userNo).order('created_at', { ascending: false }).limit(40),
          db.from('p2p_radar_merchant_totals').select('*').eq('market', market).eq('user_no', userNo),
          db.from('p2p_radar_profiles').select('*').eq('user_no', userNo).maybeSingle(),
        ]);
        if (cancelled) return;
        const firstError = hourResult.error ?? flowResult.error ?? adResult.error ?? eventResult.error ?? totalResult.error ?? profileResult.error;
        if (firstError) throw firstError;
        setHourly(((hourResult.data ?? []) as Record<string, unknown>[]).map(mapHourly));
        setFlowDaily(((flowResult.data ?? []) as Record<string, unknown>[]).map(mapFlow));
        setAds(((adResult.data ?? []) as Record<string, unknown>[]).map(mapAd));
        setEvents(((eventResult.data ?? []) as Record<string, unknown>[]).map(mapEvent));
        setTotals(((totalResult.data ?? []) as Record<string, unknown>[]).map(mapTotals));
        setProfile(profileResult.data ? mapProfile(profileResult.data as Record<string, unknown>) : null);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => { cancelled = true; };
  }, [userNo, market]);

  return { hourly, flowDaily, ads, events, totals, profile, loading, error };
}
