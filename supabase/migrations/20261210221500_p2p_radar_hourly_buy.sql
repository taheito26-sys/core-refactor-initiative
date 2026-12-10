-- Buy-side book summary on the hourly market rollup.

ALTER TABLE public.p2p_radar_hourly
  ADD COLUMN IF NOT EXISTS buy_highest numeric(12,4),
  ADD COLUMN IF NOT EXISTS buy_top5_avg numeric(12,4),
  ADD COLUMN IF NOT EXISTS buy_depth numeric(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS buy_spread_pct numeric(10,4),
  ADD COLUMN IF NOT EXISTS buy_merchant_count integer NOT NULL DEFAULT 0;
