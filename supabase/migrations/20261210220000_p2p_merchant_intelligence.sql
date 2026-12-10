-- P2P merchant intelligence for the top 15 on both sides of the Binance book.
--
-- Public Binance data does not include a merchant's executed order size. The
-- radar records every active ad's visible stock and infers executed quantity
-- from the drop between two consecutive readings. Buy ads are included, so a
-- merchant's inferred bought quantity is tracked beside their inferred sold
-- quantity. Actual 30-day buy/sell order counts still come from the Binance
-- merchant profile.
--
-- Raw ad state is kept as a current snapshot plus change events. Hourly,
-- daily and lifetime rollups keep the history small enough for the app.

-- Market scans gain a buy-side summary and the inferred flow for that scan.
ALTER TABLE public.p2p_radar_scans
  ADD COLUMN IF NOT EXISTS buy_highest numeric(12,4),
  ADD COLUMN IF NOT EXISTS buy_top5_avg numeric(12,4),
  ADD COLUMN IF NOT EXISTS buy_depth numeric(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS buy_spread_pct numeric(10,4),
  ADD COLUMN IF NOT EXISTS buy_merchant_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS inferred_sold_qty numeric(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS inferred_bought_qty numeric(18,2) NOT NULL DEFAULT 0;

-- One merchant row per side per scan.
ALTER TABLE public.p2p_radar_offers
  ADD COLUMN IF NOT EXISTS side text NOT NULL DEFAULT 'sell',
  ADD COLUMN IF NOT EXISTS ads_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS inferred_qty numeric(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS restocked_qty numeric(18,2) NOT NULL DEFAULT 0;

DO $$
DECLARE
  constraint_name text;
BEGIN
  SELECT conname INTO constraint_name
  FROM pg_constraint
  WHERE conrelid = 'public.p2p_radar_offers'::regclass
    AND contype = 'u'
    AND pg_get_constraintdef(oid) = 'UNIQUE (scan_id, user_no)';
  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.p2p_radar_offers DROP CONSTRAINT %I', constraint_name);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS p2p_radar_offers_scan_user_side_key
  ON public.p2p_radar_offers (scan_id, user_no, side);
CREATE INDEX IF NOT EXISTS p2p_radar_offers_side_rank_idx
  ON public.p2p_radar_offers (market, side, scan_id, rank);

-- Current state of every active ad we have seen, used to diff the next scan.
CREATE TABLE IF NOT EXISTS public.p2p_radar_merchant_ads (
  market text NOT NULL,
  side text NOT NULL CHECK (side IN ('sell', 'buy')),
  adv_no text NOT NULL,
  user_no text NOT NULL,
  nick text,
  price numeric(12,4) NOT NULL,
  available numeric(18,2) NOT NULL DEFAULT 0,
  min_amount numeric(18,2),
  max_amount numeric(18,2),
  methods jsonb NOT NULL DEFAULT '[]'::jsonb,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  last_changed_at timestamptz NOT NULL DEFAULT now(),
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (market, side, adv_no)
);

CREATE INDEX IF NOT EXISTS p2p_radar_merchant_ads_user_idx
  ON public.p2p_radar_merchant_ads (market, user_no, side, active);

-- Every change worth keeping: new/removed ad, price move, stock drain,
-- restock and online/offline. Flow events are the inferred trades.
CREATE TABLE IF NOT EXISTS public.p2p_radar_merchant_events (
  id bigserial PRIMARY KEY,
  market text NOT NULL,
  user_no text NOT NULL,
  side text NOT NULL,
  adv_no text,
  event_type text NOT NULL,
  price numeric(12,4),
  available numeric(18,2),
  delta_qty numeric(18,2),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS p2p_radar_merchant_events_user_idx
  ON public.p2p_radar_merchant_events (market, user_no, created_at DESC);
CREATE INDEX IF NOT EXISTS p2p_radar_merchant_events_created_idx
  ON public.p2p_radar_merchant_events (market, created_at DESC);

-- Hourly per-merchant flow and price range.
CREATE TABLE IF NOT EXISTS public.p2p_radar_merchant_hourly (
  market text NOT NULL,
  user_no text NOT NULL,
  side text NOT NULL,
  hour timestamptz NOT NULL,
  price_open numeric(12,4),
  price_high numeric(12,4),
  price_low numeric(12,4),
  price_close numeric(12,4),
  stock_open numeric(18,2),
  stock_close numeric(18,2),
  sold_qty numeric(18,2) NOT NULL DEFAULT 0,
  bought_qty numeric(18,2) NOT NULL DEFAULT 0,
  restocked_qty numeric(18,2) NOT NULL DEFAULT 0,
  ads_count integer,
  rank_min integer,
  rank_max integer,
  rank_close integer,
  sell_orders_delta integer NOT NULL DEFAULT 0,
  buy_orders_delta integer NOT NULL DEFAULT 0,
  online_samples integer NOT NULL DEFAULT 0,
  samples integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (market, user_no, side, hour)
);

CREATE INDEX IF NOT EXISTS p2p_radar_merchant_hourly_market_idx
  ON public.p2p_radar_merchant_hourly (market, hour DESC);

-- Daily per-merchant flow, price range and online time.
CREATE TABLE IF NOT EXISTS public.p2p_radar_merchant_flow_daily (
  market text NOT NULL,
  user_no text NOT NULL,
  side text NOT NULL,
  day date NOT NULL,
  sold_qty numeric(18,2) NOT NULL DEFAULT 0,
  bought_qty numeric(18,2) NOT NULL DEFAULT 0,
  restocked_qty numeric(18,2) NOT NULL DEFAULT 0,
  price_open numeric(12,4),
  price_high numeric(12,4),
  price_low numeric(12,4),
  price_close numeric(12,4),
  stock_open numeric(18,2),
  stock_close numeric(18,2),
  ads_count integer,
  rank_min integer,
  rank_max integer,
  rank_close integer,
  sell_orders_delta integer NOT NULL DEFAULT 0,
  buy_orders_delta integer NOT NULL DEFAULT 0,
  online_samples integer NOT NULL DEFAULT 0,
  samples integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (market, user_no, side, day)
);

CREATE INDEX IF NOT EXISTS p2p_radar_merchant_flow_daily_market_idx
  ON public.p2p_radar_merchant_flow_daily (market, day DESC);

-- Lifetime totals since tracking began.
CREATE TABLE IF NOT EXISTS public.p2p_radar_merchant_totals (
  market text NOT NULL,
  user_no text NOT NULL,
  side text NOT NULL,
  sold_qty numeric(18,2) NOT NULL DEFAULT 0,
  bought_qty numeric(18,2) NOT NULL DEFAULT 0,
  restocked_qty numeric(18,2) NOT NULL DEFAULT 0,
  sell_orders_delta integer NOT NULL DEFAULT 0,
  buy_orders_delta integer NOT NULL DEFAULT 0,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (market, user_no, side)
);

-- One atomic write for the hourly, daily and lifetime rollups. The function
-- runs as the service role only; public readers use the SELECT policies below.
CREATE OR REPLACE FUNCTION public.p2p_radar_record_merchant_flow(
  p_market text,
  p_user_no text,
  p_side text,
  p_hour timestamptz,
  p_day date,
  p_price numeric,
  p_stock numeric,
  p_rank integer,
  p_ads integer,
  p_online boolean,
  p_sold numeric,
  p_bought numeric,
  p_restocked numeric,
  p_sell_order_delta integer,
  p_buy_order_delta integer,
  p_ts timestamptz
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.p2p_radar_merchant_hourly AS h (
    market, user_no, side, hour,
    price_open, price_high, price_low, price_close,
    stock_open, stock_close,
    sold_qty, bought_qty, restocked_qty,
    ads_count, rank_min, rank_max, rank_close,
    sell_orders_delta, buy_orders_delta,
    online_samples, samples, updated_at
  ) VALUES (
    p_market, p_user_no, p_side, p_hour,
    p_price, p_price, p_price, p_price,
    p_stock, p_stock,
    GREATEST(COALESCE(p_sold, 0), 0),
    GREATEST(COALESCE(p_bought, 0), 0),
    GREATEST(COALESCE(p_restocked, 0), 0),
    p_ads, p_rank, p_rank, p_rank,
    COALESCE(p_sell_order_delta, 0), COALESCE(p_buy_order_delta, 0),
    CASE WHEN p_online THEN 1 ELSE 0 END, 1, p_ts
  )
  ON CONFLICT (market, user_no, side, hour) DO UPDATE SET
    price_high = GREATEST(COALESCE(h.price_high, EXCLUDED.price_high), EXCLUDED.price_high),
    price_low = LEAST(COALESCE(h.price_low, EXCLUDED.price_low), EXCLUDED.price_low),
    price_close = EXCLUDED.price_close,
    stock_close = EXCLUDED.stock_close,
    sold_qty = h.sold_qty + EXCLUDED.sold_qty,
    bought_qty = h.bought_qty + EXCLUDED.bought_qty,
    restocked_qty = h.restocked_qty + EXCLUDED.restocked_qty,
    ads_count = EXCLUDED.ads_count,
    rank_min = LEAST(COALESCE(h.rank_min, EXCLUDED.rank_min), EXCLUDED.rank_min),
    rank_max = GREATEST(COALESCE(h.rank_max, EXCLUDED.rank_max), EXCLUDED.rank_max),
    rank_close = EXCLUDED.rank_close,
    sell_orders_delta = h.sell_orders_delta + EXCLUDED.sell_orders_delta,
    buy_orders_delta = h.buy_orders_delta + EXCLUDED.buy_orders_delta,
    online_samples = h.online_samples + EXCLUDED.online_samples,
    samples = h.samples + 1,
    updated_at = EXCLUDED.updated_at;

  INSERT INTO public.p2p_radar_merchant_flow_daily AS d (
    market, user_no, side, day,
    sold_qty, bought_qty, restocked_qty,
    price_open, price_high, price_low, price_close,
    stock_open, stock_close,
    ads_count, rank_min, rank_max, rank_close,
    sell_orders_delta, buy_orders_delta,
    online_samples, samples, updated_at
  ) VALUES (
    p_market, p_user_no, p_side, p_day,
    GREATEST(COALESCE(p_sold, 0), 0),
    GREATEST(COALESCE(p_bought, 0), 0),
    GREATEST(COALESCE(p_restocked, 0), 0),
    p_price, p_price, p_price, p_price,
    p_stock, p_stock,
    p_ads, p_rank, p_rank, p_rank,
    COALESCE(p_sell_order_delta, 0), COALESCE(p_buy_order_delta, 0),
    CASE WHEN p_online THEN 1 ELSE 0 END, 1, p_ts
  )
  ON CONFLICT (market, user_no, side, day) DO UPDATE SET
    sold_qty = d.sold_qty + EXCLUDED.sold_qty,
    bought_qty = d.bought_qty + EXCLUDED.bought_qty,
    restocked_qty = d.restocked_qty + EXCLUDED.restocked_qty,
    price_high = GREATEST(COALESCE(d.price_high, EXCLUDED.price_high), EXCLUDED.price_high),
    price_low = LEAST(COALESCE(d.price_low, EXCLUDED.price_low), EXCLUDED.price_low),
    price_close = EXCLUDED.price_close,
    stock_close = EXCLUDED.stock_close,
    ads_count = EXCLUDED.ads_count,
    rank_min = LEAST(COALESCE(d.rank_min, EXCLUDED.rank_min), EXCLUDED.rank_min),
    rank_max = GREATEST(COALESCE(d.rank_max, EXCLUDED.rank_max), EXCLUDED.rank_max),
    rank_close = EXCLUDED.rank_close,
    sell_orders_delta = d.sell_orders_delta + EXCLUDED.sell_orders_delta,
    buy_orders_delta = d.buy_orders_delta + EXCLUDED.buy_orders_delta,
    online_samples = d.online_samples + EXCLUDED.online_samples,
    samples = d.samples + 1,
    updated_at = EXCLUDED.updated_at;

  INSERT INTO public.p2p_radar_merchant_totals AS t (
    market, user_no, side,
    sold_qty, bought_qty, restocked_qty,
    sell_orders_delta, buy_orders_delta,
    first_seen, last_seen, updated_at
  ) VALUES (
    p_market, p_user_no, p_side,
    GREATEST(COALESCE(p_sold, 0), 0),
    GREATEST(COALESCE(p_bought, 0), 0),
    GREATEST(COALESCE(p_restocked, 0), 0),
    COALESCE(p_sell_order_delta, 0), COALESCE(p_buy_order_delta, 0),
    p_ts, p_ts, p_ts
  )
  ON CONFLICT (market, user_no, side) DO UPDATE SET
    sold_qty = t.sold_qty + EXCLUDED.sold_qty,
    bought_qty = t.bought_qty + EXCLUDED.bought_qty,
    restocked_qty = t.restocked_qty + EXCLUDED.restocked_qty,
    sell_orders_delta = t.sell_orders_delta + EXCLUDED.sell_orders_delta,
    buy_orders_delta = t.buy_orders_delta + EXCLUDED.buy_orders_delta,
    first_seen = LEAST(t.first_seen, EXCLUDED.first_seen),
    last_seen = GREATEST(t.last_seen, EXCLUDED.last_seen),
    updated_at = EXCLUDED.updated_at;
END;
$$;

REVOKE ALL ON FUNCTION public.p2p_radar_record_merchant_flow(
  text, text, text, timestamptz, date, numeric, numeric, integer, integer,
  boolean, numeric, numeric, numeric, integer, integer, timestamptz
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.p2p_radar_record_merchant_flow(
  text, text, text, timestamptz, date, numeric, numeric, integer, integer,
  boolean, numeric, numeric, numeric, integer, integer, timestamptz
) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p2p_radar_record_merchant_flow(
  text, text, text, timestamptz, date, numeric, numeric, integer, integer,
  boolean, numeric, numeric, numeric, integer, integer, timestamptz
) TO service_role;

ALTER TABLE public.p2p_radar_merchant_ads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.p2p_radar_merchant_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.p2p_radar_merchant_hourly ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.p2p_radar_merchant_flow_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.p2p_radar_merchant_totals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "p2p radar merchant ads read" ON public.p2p_radar_merchant_ads;
CREATE POLICY "p2p radar merchant ads read" ON public.p2p_radar_merchant_ads
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "p2p radar merchant events read" ON public.p2p_radar_merchant_events;
CREATE POLICY "p2p radar merchant events read" ON public.p2p_radar_merchant_events
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "p2p radar merchant hourly read" ON public.p2p_radar_merchant_hourly;
CREATE POLICY "p2p radar merchant hourly read" ON public.p2p_radar_merchant_hourly
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "p2p radar merchant flow daily read" ON public.p2p_radar_merchant_flow_daily;
CREATE POLICY "p2p radar merchant flow daily read" ON public.p2p_radar_merchant_flow_daily
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "p2p radar merchant totals read" ON public.p2p_radar_merchant_totals;
CREATE POLICY "p2p radar merchant totals read" ON public.p2p_radar_merchant_totals
  FOR SELECT TO anon, authenticated USING (true);

-- Retention. Event history is the long-term record; ad state is disposable.
CREATE OR REPLACE FUNCTION public.p2p_radar_prune_merchant_intelligence()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM public.p2p_radar_merchant_ads
  WHERE active = false AND last_seen < now() - interval '7 days';

  DELETE FROM public.p2p_radar_merchant_events
  WHERE created_at < now() - interval '90 days';

  DELETE FROM public.p2p_radar_merchant_hourly
  WHERE hour < now() - interval '90 days';

  DELETE FROM public.p2p_radar_merchant_flow_daily
  WHERE day < (now() - interval '90 days')::date;
$$;

REVOKE ALL ON FUNCTION public.p2p_radar_prune_merchant_intelligence() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.p2p_radar_prune_merchant_intelligence() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p2p_radar_prune_merchant_intelligence() TO service_role;
