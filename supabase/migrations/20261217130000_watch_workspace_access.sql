-- Existing merchants retain inventory access. Administrators can disable a
-- business or individual member without affecting their USDT or buyer access.
create table public.watch_workspaces (
  merchant_id text primary key,
  enabled boolean not null default true
);
create table public.watch_member_access (
  merchant_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  enabled boolean not null,
  primary key (merchant_id, user_id)
);
alter table public.watch_workspaces enable row level security;
alter table public.watch_member_access enable row level security;
revoke all on public.watch_workspaces, public.watch_member_access from anon, authenticated;

-- Only the service-side login creator may issue this capability. A regular
-- connection, nickname, JWT metadata or a shared document cannot grant it.
create table public.watch_portal_logins (
  customer_user_id uuid primary key references auth.users(id) on delete cascade,
  connection_id uuid unique not null references public.customer_merchant_connections(id) on delete cascade,
  merchant_id text unique not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  customer_key text not null check (length(trim(customer_key))>0),
  created_at timestamptz not null default now(),
  check (owner_id<>customer_user_id)
);
alter table public.watch_portal_logins enable row level security;
revoke all on public.watch_portal_logins from public,anon,authenticated;
grant insert on public.watch_portal_logins to service_role;

create function public.watch_revoke_connection() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if new.status is distinct from 'active' or
    (new.merchant_id,new.customer_user_id,new.merchant_customer_id)
    is distinct from (old.merchant_id,old.customer_user_id,old.merchant_customer_id) then
    delete from watch_portal_logins where connection_id=old.id;
  end if;
  return new;
end $$;
create trigger watch_disconnect after update on public.customer_merchant_connections
  for each row execute function public.watch_revoke_connection();

create function public.watch_portal_merchant() returns text
language sql stable security definer set search_path=public as $$
  select l.merchant_id from watch_portal_logins l
  join customer_merchant_connections c on c.id=l.connection_id and c.merchant_id=l.merchant_id
    and c.customer_user_id=l.customer_user_id and c.merchant_customer_id=l.customer_key and c.status='active'
  join merchant_profiles m on m.user_id=l.owner_id and m.merchant_id=l.merchant_id and m.status='active'
  join profiles p on p.user_id=l.customer_user_id and p.status='approved' and p.role='customer'
  join profiles o on o.user_id=l.owner_id and o.status='approved' and o.role<>'driver'
  where l.customer_user_id=auth.uid()
    and (select count(*) from merchant_profiles where merchant_id=l.merchant_id)=1
    and not exists(select from merchant_profiles where user_id=l.customer_user_id)
    and not exists(select from watch_workspaces where merchant_id=l.merchant_id and not enabled)
    and not exists(select from watch_member_access where merchant_id=l.merchant_id
      and user_id in (l.owner_id,l.customer_user_id) and not enabled)
$$;
revoke all on function public.watch_portal_merchant() from public,anon;
grant execute on function public.watch_portal_merchant() to authenticated;

-- Keep the authenticated actor for the audit trail. Only the monetary
-- projection resolves to the linked USDT operator. Never accept an owner ID from the UI.
create function public.watch_funding_owner() returns uuid
language sql stable security definer set search_path=public as $$
  select coalesce((select owner_id from watch_portal_logins
    where customer_user_id=auth.uid() and merchant_id=watch_portal_merchant()),auth.uid())
$$;
revoke all on function public.watch_funding_owner() from public,anon,authenticated;

create function public.watch_dealer_id() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(watch_portal_merchant(), (select m.merchant_id
  from public.merchant_profiles m
  join public.profiles p on p.user_id = m.user_id
  left join public.watch_workspaces w on w.merchant_id = m.merchant_id
  left join public.watch_member_access a on a.merchant_id = m.merchant_id and a.user_id = m.user_id
  where m.user_id = auth.uid() and m.status = 'active'
    and p.status = 'approved' and p.role <> 'driver'
    and coalesce(w.enabled, true) and coalesce(a.enabled, true)))
$$;
revoke all on function public.watch_dealer_id() from public;
grant execute on function public.watch_dealer_id() to authenticated;

-- Leave separate customer share policies and list_shared_watch_documents intact.
alter policy "Merchants can view watch locations" on public.watch_locations
  using (merchant_id = (select public.watch_dealer_id()));
alter policy "Merchants can view watch items" on public.watch_items
  using (merchant_id = (select public.watch_dealer_id()));
alter policy "Merchants can view watch custody events" on public.watch_custody_events
  using (merchant_id = (select public.watch_dealer_id()));
alter policy "Merchants can view watch documents" on public.watch_documents
  using (merchant_id = (select public.watch_dealer_id()));
alter policy "Merchants view watch shares" on public.watch_document_shares
  using (merchant_id = (select public.watch_dealer_id()));
alter policy "Users upload own watch documents" on storage.objects
  with check (bucket_id = 'watch-documents' and (storage.foldername(name))[1] = auth.uid()::text
    and (select public.watch_dealer_id()) is not null);
alter policy "Users view own watch documents" on storage.objects
  using (bucket_id = 'watch-documents' and (storage.foldername(name))[1] = auth.uid()::text
    and (select public.watch_dealer_id()) is not null);
alter policy "Users delete own watch documents" on storage.objects
  using (bucket_id = 'watch-documents' and (storage.foldername(name))[1] = auth.uid()::text
    and (select public.watch_dealer_id()) is not null);

-- SECURITY DEFINER routines must enforce the same scope independently of RLS.
CREATE OR REPLACE FUNCTION public.create_watch_location(
  p_name TEXT, p_city TEXT, p_country TEXT DEFAULT NULL,
  p_location_type TEXT DEFAULT 'other'
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id UUID;
BEGIN
  IF public.watch_dealer_id() IS NULL THEN RAISE EXCEPTION 'merchant profile required'; END IF;
  INSERT INTO public.watch_locations (merchant_id, name, city, country, location_type)
  VALUES (public.watch_dealer_id(), trim(p_name), trim(p_city), NULLIF(trim(p_country), ''), p_location_type)
  RETURNING id INTO _id;
  RETURN _id;
END $$;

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
DECLARE _merchant TEXT := public.watch_dealer_id(); _id UUID;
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

CREATE OR REPLACE FUNCTION public.transfer_watch_custody(
  p_watch_id UUID, p_to_location_id UUID, p_note TEXT DEFAULT NULL,
  p_occurred_at TIMESTAMPTZ DEFAULT now()
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _merchant TEXT := public.watch_dealer_id(); _watch public.watch_items%ROWTYPE; _event UUID;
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

CREATE OR REPLACE FUNCTION public.create_watch_document(
  p_watch_id UUID,
  p_document_type TEXT,
  p_title TEXT,
  p_issuer TEXT,
  p_issued_on DATE,
  p_file_path TEXT,
  p_file_name TEXT,
  p_mime_type TEXT,
  p_size_bytes INTEGER,
  p_notes TEXT DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _merchant TEXT := public.watch_dealer_id(); _id UUID;
BEGIN
  IF _merchant IS NULL THEN RAISE EXCEPTION 'merchant profile required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.watch_items WHERE id = p_watch_id AND merchant_id = _merchant
  ) THEN RAISE EXCEPTION 'watch not found'; END IF;
  IF p_document_type NOT IN ('authentication_certificate', 'appraisal') THEN RAISE EXCEPTION 'invalid document type'; END IF;
  IF p_file_path IS NULL OR split_part(p_file_path, '/', 1) <> auth.uid()::text THEN RAISE EXCEPTION 'invalid document path'; END IF;
  IF p_size_bytes <= 0 OR p_size_bytes > 10485760 THEN RAISE EXCEPTION 'document exceeds 10 MB'; END IF;
  INSERT INTO public.watch_documents
    (merchant_id, watch_id, document_type, title, issuer, issued_on, file_path,
     file_name, mime_type, size_bytes, notes, created_by)
  VALUES
    (_merchant, p_watch_id, p_document_type, trim(p_title), NULLIF(trim(p_issuer), ''),
     p_issued_on, p_file_path, p_file_name, p_mime_type, p_size_bytes, p_notes, auth.uid())
  RETURNING id INTO _id;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.list_watch_share_recipients()
RETURNS TABLE (customer_user_id UUID, display_name TEXT, country TEXT)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT cp.user_id, cp.display_name, cp.region AS country
  FROM public.customer_profiles cp
  WHERE EXISTS (
    SELECT 1 FROM public.customer_orders o
    WHERE o.customer_user_id = cp.user_id AND o.merchant_id = public.watch_dealer_id()
  )
  ORDER BY cp.display_name
$$;

CREATE OR REPLACE FUNCTION public.grant_watch_document_share(
  p_document_id UUID, p_customer_user_id UUID
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _merchant TEXT := public.watch_dealer_id(); _id UUID;
BEGIN
  IF _merchant IS NULL THEN RAISE EXCEPTION 'merchant profile required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.watch_documents WHERE id = p_document_id AND merchant_id = _merchant) THEN RAISE EXCEPTION 'document not found'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.customer_orders
    WHERE customer_user_id = p_customer_user_id AND merchant_id = _merchant
  ) THEN RAISE EXCEPTION 'customer is not associated with this merchant'; END IF;
  INSERT INTO public.watch_document_shares (merchant_id, document_id, customer_user_id, granted_by, revoked_at)
  VALUES (_merchant, p_document_id, p_customer_user_id, auth.uid(), NULL)
  ON CONFLICT (document_id, customer_user_id) WHERE revoked_at IS NULL
  DO UPDATE SET revoked_at = NULL, granted_by = auth.uid(), created_at = now()
  RETURNING id INTO _id;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.revoke_watch_document_share(p_share_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.watch_document_shares
  SET revoked_at = now()
  WHERE id = p_share_id AND merchant_id = public.watch_dealer_id() AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'active share not found'; END IF;
END $$;

-- Only the original USDT operator may identify or withdraw the delegated login.
create function public.my_watch_login() returns uuid
language sql stable security definer set search_path=public as $$
  select customer_user_id from watch_portal_logins
    where owner_id=auth.uid() and merchant_id=watch_dealer_id()
$$;
create function public.revoke_watch_login(linked_user uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
  update customer_merchant_connections c set status='blocked'
    from watch_portal_logins l where c.id=l.connection_id and l.owner_id=auth.uid()
      and l.merchant_id=watch_dealer_id() and l.customer_user_id=linked_user;
  if not found then raise exception 'Watch connection unavailable'; end if;
  -- watch_disconnect removes the grant even if someone later reactivates the link.
end $$;
revoke all on function public.my_watch_login(), public.revoke_watch_login(uuid) from public,anon;
grant execute on function public.my_watch_login(), public.revoke_watch_login(uuid) to authenticated;
