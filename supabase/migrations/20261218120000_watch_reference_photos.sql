-- Never applied before this fix: create_watch_item keeps the dealer scope from watch_workspace_access
-- (portal logins and the workspace switch) instead of falling back to current_merchant_id().
ALTER TABLE public.watch_items ADD COLUMN IF NOT EXISTS photo_url TEXT;

DROP FUNCTION IF EXISTS public.create_watch_item(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, UUID, TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.create_watch_item(
  p_brand TEXT, p_model TEXT, p_reference TEXT DEFAULT NULL, p_serial_number TEXT DEFAULT NULL,
  p_category TEXT DEFAULT 'pre_owned', p_condition TEXT DEFAULT 'unknown',
  p_acquisition_date DATE DEFAULT CURRENT_DATE, p_location_id UUID DEFAULT NULL,
  p_provenance_source TEXT DEFAULT NULL, p_provenance_notes TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL, p_photo_url TEXT DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _merchant TEXT := public.watch_dealer_id(); _id UUID;
BEGIN
  IF _merchant IS NULL THEN RAISE EXCEPTION 'merchant profile required'; END IF;
  IF p_location_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.watch_locations WHERE id = p_location_id AND merchant_id = _merchant AND active) THEN RAISE EXCEPTION 'location not found'; END IF;
  INSERT INTO public.watch_items (merchant_id, brand, model, reference, serial_number, category, condition, acquisition_date, current_location_id, provenance_source, provenance_notes, notes, photo_url)
  VALUES (_merchant, trim(p_brand), trim(p_model), NULLIF(trim(p_reference), ''), NULLIF(trim(p_serial_number), ''), p_category, p_condition, p_acquisition_date, p_location_id, NULLIF(trim(p_provenance_source), ''), NULLIF(trim(p_provenance_notes), ''), p_notes, NULLIF(trim(p_photo_url), ''))
  RETURNING id INTO _id;
  IF p_location_id IS NOT NULL THEN
    INSERT INTO public.watch_custody_events (merchant_id, watch_id, to_location_id, event_type, created_by, note) VALUES (_merchant, _id, p_location_id, 'received', auth.uid(), 'Initial custody');
  END IF;
  RETURN _id;
END $$;
GRANT EXECUTE ON FUNCTION public.create_watch_item(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, UUID, TEXT, TEXT, TEXT, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.create_watch_item(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
