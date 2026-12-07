-- Qatar P2P market radar / price coach.
--
-- The radar scans the green side of the Binance P2P book (merchant ads that
-- sell USDT to customers), de-duplicates merchants, and records the top 15
-- every minute. The app reads the latest scan plus the hourly/daily rollups
-- for the price-band chart and merchant drawer.
--
-- Raw snapshots are intentionally short-lived: 15 offer rows a minute would
-- become 648k rows a month. Hourly and daily rollups keep the long history
-- small enough for a phone to load.

CREATE TABLE IF NOT EXISTS public.p2p_radar_scans (
  id bigserial PRIMARY KEY,
  market text NOT NULL DEFAULT 'qatar',
  scanned_at timestamptz NOT NULL DEFAULT now(),
  lowest numeric(12,4),
  rank3 numeric(12,4),
  rank4 numeric(12,4),
  rank5 numeric(12,4),
  median numeric(12,4),
  top5_avg numeric(12,4),
  depth numeric(18,2) NOT NULL DEFAULT 0,
  spread_pct numeric(10,4),
  merchant_count integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS p2p_radar_scans_market_time_idx
  ON public.p2p_radar_scans (market, scanned_at DESC);

CREATE TABLE IF NOT EXISTS public.p2p_radar_offers (
  id bigserial PRIMARY KEY,
  scan_id bigint NOT NULL REFERENCES public.p2p_radar_scans(id) ON DELETE CASCADE,
  market text NOT NULL,
  scanned_at timestamptz NOT NULL,
  rank integer NOT NULL,
  user_no text NOT NULL,
  adv_no text,
  nick text,
  price numeric(12,4) NOT NULL,
  available numeric(18,2) NOT NULL DEFAULT 0,
  min_amount numeric(18,2),
  max_amount numeric(18,2),
  methods jsonb NOT NULL DEFAULT '[]'::jsonb,
  month_orders integer,
  month_finish_rate numeric(8,4),
  online boolean,
  active_seconds integer,
  last_active_at timestamptz,
  total_orders integer,
  sell_orders integer,
  buy_orders integer,
  month_sell_orders integer,
  month_buy_orders integer,
  finish_rate_30d numeric(8,4),
  avg_release_minutes numeric(10,2),
  register_days integer,
  counterparties integer,
  profile_updated_at timestamptz,
  UNIQUE (scan_id, user_no)
);

CREATE INDEX IF NOT EXISTS p2p_radar_offers_market_time_idx
  ON public.p2p_radar_offers (market, scanned_at DESC);
CREATE INDEX IF NOT EXISTS p2p_radar_offers_user_time_idx
  ON public.p2p_radar_offers (user_no, scanned_at DESC);

CREATE TABLE IF NOT EXISTS public.p2p_radar_profiles (
  user_no text PRIMARY KEY,
  nick text,
  online boolean NOT NULL DEFAULT false,
  active_seconds integer,
  last_active_at timestamptz,
  total_orders integer,
  sell_orders integer,
  buy_orders integer,
  month_orders integer,
  month_sell_orders integer,
  month_buy_orders integer,
  finish_rate_30d numeric(8,4),
  avg_release_minutes numeric(10,2),
  register_days integer,
  counterparties integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.p2p_radar_hourly (
  market text NOT NULL,
  hour timestamptz NOT NULL,
  lowest numeric(12,4),
  rank3 numeric(12,4),
  rank4 numeric(12,4),
  rank5 numeric(12,4),
  median numeric(12,4),
  top5_avg numeric(12,4),
  depth numeric(18,2) NOT NULL DEFAULT 0,
  spread_pct numeric(10,4),
  merchant_count integer NOT NULL DEFAULT 0,
  samples integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (market, hour)
);

CREATE TABLE IF NOT EXISTS public.p2p_radar_merchant_daily (
  market text NOT NULL,
  user_no text NOT NULL,
  day date NOT NULL,
  nick text,
  last_price numeric(12,4),
  last_available numeric(18,2),
  min_price numeric(12,4),
  max_price numeric(12,4),
  month_orders integer,
  total_orders integer,
  scanned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (market, user_no, day)
);

CREATE INDEX IF NOT EXISTS p2p_radar_merchant_daily_market_day_idx
  ON public.p2p_radar_merchant_daily (market, day DESC);

ALTER TABLE public.p2p_radar_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.p2p_radar_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.p2p_radar_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.p2p_radar_hourly ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.p2p_radar_merchant_daily ENABLE ROW LEVEL SECURITY;

-- Public Binance figures, not account data. Read-only for the app; the
-- service-role radar function is the only writer.
DROP POLICY IF EXISTS "p2p radar scans read" ON public.p2p_radar_scans;
CREATE POLICY "p2p radar scans read" ON public.p2p_radar_scans
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "p2p radar offers read" ON public.p2p_radar_offers;
CREATE POLICY "p2p radar offers read" ON public.p2p_radar_offers
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "p2p radar profiles read" ON public.p2p_radar_profiles;
CREATE POLICY "p2p radar profiles read" ON public.p2p_radar_profiles
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "p2p radar hourly read" ON public.p2p_radar_hourly;
CREATE POLICY "p2p radar hourly read" ON public.p2p_radar_hourly
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "p2p radar merchant daily read" ON public.p2p_radar_merchant_daily;
CREATE POLICY "p2p radar merchant daily read" ON public.p2p_radar_merchant_daily
  FOR SELECT TO anon, authenticated USING (true);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'p2p_radar_scans'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.p2p_radar_scans;
  END IF;
END $$;

-- One scan per minute. The function itself throttles profile lookups to every
-- 10 minutes, so most runs only make the one Binance ad-search request.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'p2p-radar-every-minute') THEN
    PERFORM cron.unschedule('p2p-radar-every-minute');
  END IF;
END $$;

SELECT cron.schedule(
  'p2p-radar-every-minute',
  '* * * * *',
  $$
  SELECT net.http_post(
    url := 'https://uqinpckirpatvkxyizqf.supabase.co/functions/v1/p2p-market-radar',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := '{"market":"qatar"}'::jsonb,
    timeout_milliseconds := 55000
  ) AS request_id;
  $$
);
