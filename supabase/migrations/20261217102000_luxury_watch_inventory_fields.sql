-- Phase 1 inventory identity fields. Existing watches remain valid through safe defaults.
ALTER TABLE public.watch_items
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'pre_owned'
    CHECK (category IN ('new', 'pre_owned', 'mint')),
  ADD COLUMN IF NOT EXISTS provenance_source TEXT,
  ADD COLUMN IF NOT EXISTS provenance_notes TEXT;

CREATE INDEX IF NOT EXISTS idx_watch_items_merchant_category
  ON public.watch_items (merchant_id, category, status);

-- Replace the original RPC with the extended input while preserving its atomic
-- initial-custody behavior. The old signature is removed to avoid ambiguity.
DROP FUNCTION IF EXISTS public.create_watch_item(TEXT, TEXT, TEXT, TEXT, TEXT, DATE, UUID, TEXT);
CREATE OR REPLACE FUNCTION public.create_watch_item(
  p_brand TEXT,
  p_model TEXT,
  p_reference TEXT DEFAULT NULL,
  p_serial_number TEXT DEFAULT NULL,
  p_category TEXT DEFAULT 'pre_owned',
  p_condition TEXT DEFAULT 'unknown',
  p_acquisition_date DATE DEFAULT CURRENT_DATE,
  p_location_id UUID DEFAULT NULL,
  p_provenance_source TEXT DEFAULT NULL,
  p_provenance_notes TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _merchant TEXT := public.current_merchant_id(); _id UUID;
BEGIN
  IF _merchant IS NULL THEN RAISE EXCEPTION 'merchant profile required'; END IF;
  IF p_location_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.watch_locations WHERE id = p_location_id AND merchant_id = _merchant AND active
  ) THEN RAISE EXCEPTION 'location not found'; END IF;
  INSERT INTO public.watch_items
    (merchant_id, brand, model, reference, serial_number, category, condition,
     acquisition_date, current_location_id, provenance_source, provenance_notes, notes)
  VALUES (_merchant, trim(p_brand), trim(p_model), NULLIF(trim(p_reference), ''),
          NULLIF(trim(p_serial_number), ''), p_category, p_condition, p_acquisition_date,
          p_location_id, NULLIF(trim(p_provenance_source), ''),
          NULLIF(trim(p_provenance_notes), ''), p_notes)
  RETURNING id INTO _id;
  IF p_location_id IS NOT NULL THEN
    INSERT INTO public.watch_custody_events
      (merchant_id, watch_id, to_location_id, event_type, created_by, note)
    VALUES (_merchant, _id, p_location_id, 'received', auth.uid(), 'Initial custody');
  END IF;
  RETURN _id;
END $$;

GRANT EXECUTE ON FUNCTION public.create_watch_item(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, UUID, TEXT, TEXT, TEXT) TO authenticated;
