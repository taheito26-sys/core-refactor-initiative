-- Seed the radar's hourly price-band chart from the snapshots that already
-- exist. The old scraper stored the cheapest ten merchant asks in
-- data->'sellOffers' (ordered high-to-low), with price and available stock.
-- This is a one-time, idempotent backfill: live radar rows win.

WITH src AS (
  SELECT
    s.fetched_at,
    date_trunc('hour', s.fetched_at) AS hour,
    offer
  FROM public.p2p_snapshots s
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.data->'sellOffers', '[]'::jsonb)) AS offer
  WHERE s.market = 'qatar'
    AND s.fetched_at >= now() - interval '30 days'
    AND jsonb_typeof(offer->'price') = 'number'
),
ranked AS (
  SELECT
    hour,
    (offer->>'price')::numeric AS price,
    COALESCE((offer->>'available')::numeric, 0) AS available,
    row_number() OVER (PARTITION BY hour ORDER BY (offer->>'price')::numeric ASC) AS rn,
    count(*) OVER (PARTITION BY hour) AS cnt
  FROM src
),
agg AS (
  SELECT
    hour,
    min(price) FILTER (WHERE rn = 1) AS lowest,
    min(price) FILTER (WHERE rn = 3) AS rank3,
    min(price) FILTER (WHERE rn = 4) AS rank4,
    min(price) FILTER (WHERE rn = 5) AS rank5,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY price) AS median,
    avg(price) FILTER (WHERE rn <= 5) AS top5_avg,
    sum(available) AS depth,
    max(price) AS highest,
    max(cnt) AS merchant_count
  FROM ranked
  GROUP BY hour
)
INSERT INTO public.p2p_radar_hourly (
  market, hour, lowest, rank3, rank4, rank5, median, top5_avg,
  depth, spread_pct, merchant_count, samples, updated_at
)
SELECT
  'qatar',
  hour,
  lowest,
  rank3,
  rank4,
  rank5,
  median,
  top5_avg,
  depth,
  CASE WHEN lowest > 0 THEN round(((highest - lowest) / lowest) * 100, 4) END,
  merchant_count,
  merchant_count,
  now()
FROM agg
WHERE merchant_count >= 5 AND lowest > 0
ON CONFLICT (market, hour) DO NOTHING;
