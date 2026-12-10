-- Total quantity and ad count listed by each merchant on both sides,
-- taken from the public profile-and-ads-list endpoint.

ALTER TABLE public.p2p_radar_profiles
  ADD COLUMN IF NOT EXISTS sell_listing_qty numeric(18,2),
  ADD COLUMN IF NOT EXISTS buy_listing_qty numeric(18,2),
  ADD COLUMN IF NOT EXISTS sell_ad_count integer,
  ADD COLUMN IF NOT EXISTS buy_ad_count integer;
