-- Give the merchant drawer a 30-day price/stock line immediately. Old
-- snapshots did not store Binance user ids, so match the current top-15
-- profiles by nickname. Only historical days are inserted; today's live
-- rollup wins.

WITH offers AS (
  SELECT
    s.fetched_at,
    (s.fetched_at AT TIME ZONE 'Asia/Qatar')::date AS day,
    trim(offer->>'nick') AS nick,
    (offer->>'price')::numeric AS price,
    COALESCE((offer->>'available')::numeric, 0) AS available
  FROM public.p2p_snapshots s
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.data->'sellOffers', '[]'::jsonb)) AS offer
  WHERE s.market = 'qatar'
    AND s.fetched_at >= now() - interval '30 days'
    AND jsonb_typeof(offer->'price') = 'number'
    AND nullif(trim(offer->>'nick'), '') IS NOT NULL
),
matched AS (
  SELECT
    p.user_no,
    o.day,
    o.nick,
    o.price,
    o.available,
    o.fetched_at,
    row_number() OVER (PARTITION BY p.user_no, o.day ORDER BY o.fetched_at DESC) AS rn
  FROM offers o
  JOIN public.p2p_radar_profiles p
    ON lower(trim(p.nick)) = lower(o.nick)
),
agg AS (
  SELECT
    user_no,
    day,
    max(nick) AS nick,
    max(price) FILTER (WHERE rn = 1) AS last_price,
    max(available) FILTER (WHERE rn = 1) AS last_available,
    min(price) AS min_price,
    max(price) AS max_price,
    max(fetched_at) AS scanned_at
  FROM matched
  GROUP BY user_no, day
)
INSERT INTO public.p2p_radar_merchant_daily (
  market, user_no, day, nick, last_price, last_available,
  min_price, max_price, month_orders, total_orders, scanned_at
)
SELECT
  'qatar', user_no, day, nick, last_price, last_available,
  min_price, max_price, NULL, NULL, scanned_at
FROM agg
WHERE day < (now() AT TIME ZONE 'Asia/Qatar')::date
ON CONFLICT (market, user_no, day) DO NOTHING;
