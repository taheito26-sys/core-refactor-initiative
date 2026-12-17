-- Luxury watch foundation: item-level inventory and append-only custody history.
-- This migration intentionally does not create sales, swaps, or USDT/cash links.

CREATE TABLE IF NOT EXISTS public.watch_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  city TEXT NOT NULL CHECK (length(trim(city)) > 0),
  country TEXT,
  location_type TEXT NOT NULL DEFAULT 'other'
    CHECK (location_type IN ('store', 'vault', 'supplier', 'courier', 'customer', 'other')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, name)
);

CREATE TABLE IF NOT EXISTS public.watch_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id TEXT NOT NULL,
  brand TEXT NOT NULL CHECK (length(trim(brand)) > 0),
  model TEXT NOT NULL CHECK (length(trim(model)) > 0),
  reference TEXT,
  serial_number TEXT,
  condition TEXT NOT NULL DEFAULT 'unknown'
    CHECK (condition IN ('new', 'excellent', 'very_good', 'good', 'fair', 'unknown')),
  status TEXT NOT NULL DEFAULT 'in_stock'
    CHECK (status IN ('in_stock', 'in_transit', 'with_customer', 'sold', 'archived')),
  acquisition_date DATE NOT NULL DEFAULT CURRENT_DATE,
  current_location_id UUID REFERENCES public.watch_locations(id),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.watch_custody_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id TEXT NOT NULL,
  watch_id UUID NOT NULL REFERENCES public.watch_items(id) ON DELETE RESTRICT,
  from_location_id UUID REFERENCES public.watch_locations(id),
  to_location_id UUID REFERENCES public.watch_locations(id),
  event_type TEXT NOT NULL
    CHECK (event_type IN ('received', 'transfer', 'assigned', 'returned', 'adjustment')),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  note TEXT,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_watch_locations_merchant
  ON public.watch_locations (merchant_id, active, city);
CREATE INDEX IF NOT EXISTS idx_watch_items_merchant_status
  ON public.watch_items (merchant_id, status, current_location_id);
CREATE INDEX IF NOT EXISTS idx_watch_custody_watch_time
  ON public.watch_custody_events (merchant_id, watch_id, occurred_at DESC);

ALTER TABLE public.watch_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.watch_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.watch_custody_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Merchants can view watch locations" ON public.watch_locations;
CREATE POLICY "Merchants can view watch locations"
  ON public.watch_locations FOR SELECT TO authenticated
  USING (merchant_id = public.current_merchant_id());

DROP POLICY IF EXISTS "Merchants can view watch items" ON public.watch_items;
CREATE POLICY "Merchants can view watch items"
  ON public.watch_items FOR SELECT TO authenticated
  USING (merchant_id = public.current_merchant_id());

DROP POLICY IF EXISTS "Merchants can view watch custody events" ON public.watch_custody_events;
CREATE POLICY "Merchants can view watch custody events"
  ON public.watch_custody_events FOR SELECT TO authenticated
  USING (merchant_id = public.current_merchant_id());

-- All mutations go through these functions so the item row and custody event
-- cannot get out of sync, and a transfer cannot be recorded for another merchant.
CREATE OR REPLACE FUNCTION public.create_watch_location(
  p_name TEXT, p_city TEXT, p_country TEXT DEFAULT NULL,
  p_location_type TEXT DEFAULT 'other'
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id UUID;
BEGIN
  IF public.current_merchant_id() IS NULL THEN RAISE EXCEPTION 'merchant profile required'; END IF;
  INSERT INTO public.watch_locations (merchant_id, name, city, country, location_type)
  VALUES (public.current_merchant_id(), trim(p_name), trim(p_city), NULLIF(trim(p_country), ''), p_location_type)
  RETURNING id INTO _id;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.create_watch_item(
  p_brand TEXT, p_model TEXT, p_reference TEXT DEFAULT NULL,
  p_serial_number TEXT DEFAULT NULL, p_condition TEXT DEFAULT 'unknown',
  p_acquisition_date DATE DEFAULT CURRENT_DATE, p_location_id UUID DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _merchant TEXT := public.current_merchant_id(); _id UUID;
BEGIN
  IF _merchant IS NULL THEN RAISE EXCEPTION 'merchant profile required'; END IF;
  IF p_location_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.watch_locations WHERE id = p_location_id AND merchant_id = _merchant AND active
  ) THEN RAISE EXCEPTION 'location not found'; END IF;
  INSERT INTO public.watch_items
    (merchant_id, brand, model, reference, serial_number, condition, acquisition_date, current_location_id, notes)
  VALUES (_merchant, trim(p_brand), trim(p_model), NULLIF(trim(p_reference), ''),
          NULLIF(trim(p_serial_number), ''), p_condition, p_acquisition_date, p_location_id, p_notes)
  RETURNING id INTO _id;
  IF p_location_id IS NOT NULL THEN
    INSERT INTO public.watch_custody_events
      (merchant_id, watch_id, to_location_id, event_type, created_by, note)
    VALUES (_merchant, _id, p_location_id, 'received', auth.uid(), 'Initial custody');
  END IF;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.transfer_watch_custody(
  p_watch_id UUID, p_to_location_id UUID, p_note TEXT DEFAULT NULL,
  p_occurred_at TIMESTAMPTZ DEFAULT now()
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _merchant TEXT := public.current_merchant_id(); _watch public.watch_items%ROWTYPE; _event UUID;
BEGIN
  SELECT * INTO _watch FROM public.watch_items
  WHERE id = p_watch_id AND merchant_id = _merchant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'watch not found'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.watch_locations WHERE id = p_to_location_id AND merchant_id = _merchant AND active
  ) THEN RAISE EXCEPTION 'destination location not found'; END IF;
  IF _watch.current_location_id = p_to_location_id THEN RAISE EXCEPTION 'watch is already at this location'; END IF;
  INSERT INTO public.watch_custody_events
    (merchant_id, watch_id, from_location_id, to_location_id, event_type, occurred_at, created_by, note)
  VALUES (_merchant, p_watch_id, _watch.current_location_id, p_to_location_id, 'transfer', p_occurred_at, auth.uid(), p_note)
  RETURNING id INTO _event;
  UPDATE public.watch_items SET current_location_id = p_to_location_id, updated_at = now()
  WHERE id = p_watch_id;
  RETURN _event;
END $$;

GRANT EXECUTE ON FUNCTION public.create_watch_location(TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_watch_item(TEXT, TEXT, TEXT, TEXT, TEXT, DATE, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_watch_custody(UUID, UUID, TEXT, TIMESTAMPTZ) TO authenticated;

CREATE TRIGGER trg_watch_locations_updated_at
  BEFORE UPDATE ON public.watch_locations FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trg_watch_items_updated_at
  BEFORE UPDATE ON public.watch_items FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

ALTER PUBLICATION supabase_realtime ADD TABLE public.watch_locations;
ALTER PUBLICATION supabase_realtime ADD TABLE public.watch_items;
ALTER PUBLICATION supabase_realtime ADD TABLE public.watch_custody_events;
