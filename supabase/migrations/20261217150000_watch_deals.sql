-- One acquisition and one disposal per inventory item in the first pilot.
-- Buybacks and trade-ins need separate ownership periods (Phase 4).
create table public.watch_deals (
  id uuid primary key default gen_random_uuid(),
  merchant_id text not null references public.watch_funding_books,
  watch_id uuid not null references public.watch_items,
  side text not null check (side in ('buy','sell')),
  party text not null check (length(trim(party)) between 1 and 180),
  customer_user_id uuid references auth.users,
  customer_id text,
  location_id uuid not null references public.watch_locations,
  deal_date date not null,
  currency text not null check(currency ~ '^[A-Z]{3,5}$'),
  price numeric not null check(price > 0 and price < 1e16),
  rate numeric not null check(rate > 0 and rate < 1e9),
  total_qar numeric not null check(total_qar > 0),
  paid_qar numeric not null default 0 check(paid_qar between 0 and total_qar),
  fee_qar numeric not null default 0 check(fee_qar>=0),
  cost_qar numeric,
  credit_terms text,
  delivered_at timestamptz,
  delivery_location_id uuid references public.watch_locations,
  version integer not null default 0,
  created_by uuid not null references auth.users,
  created_at timestamptz not null default clock_timestamp(),
  unique(merchant_id,watch_id,side)
);

create table public.watch_payments (
  id uuid primary key default gen_random_uuid(),
  merchant_id text not null,
  deal_id uuid not null references public.watch_deals,
  source text not null,
  currency text not null,
  amount numeric not null check(amount>0 and amount<1e16),
  rate numeric not null check(rate>0 and rate<1e9),
  value_qar numeric not null check(value_qar>0),
  is_fee boolean not null,
  reference text,
  status text not null check(status in ('cleared','pending','cancelled')),
  cleared_at timestamptz,
  funding_op uuid,
  created_at timestamptz not null default clock_timestamp(),
  foreign key(merchant_id,source) references public.watch_funding_accounts,
  foreign key(merchant_id,funding_op) references public.watch_funding_events(merchant_id,operation_id),
  check ((status='cleared')=(funding_op is not null))
);
create index watch_payments_deal on public.watch_payments(deal_id);
create unique index watch_payment_reference_once on public.watch_payments(merchant_id,lower(reference))
  where reference is not null and status<>'cancelled';
create table public.watch_deal_requests (
  merchant_id text not null, operation_id uuid not null, payload jsonb not null,
  deal_id uuid not null references public.watch_deals, actor uuid not null references auth.users,
  created_at timestamptz not null default clock_timestamp(),
  primary key(merchant_id,operation_id)
);
alter table public.watch_deals enable row level security;
alter table public.watch_payments enable row level security;
alter table public.watch_deal_requests enable row level security;
revoke all on public.watch_deals,public.watch_payments,public.watch_deal_requests from public,anon,authenticated;

-- Only a deal may actually post funds. Manual controls can hold and release.
alter function public.watch_fund(uuid,bigint,text,uuid,text,numeric,uuid,numeric) rename to watch_project_funding;
revoke all on function public.watch_project_funding(uuid,bigint,text,uuid,text,numeric,uuid,numeric) from public,anon,authenticated;

create or replace function public.watch_project_funding(op uuid, expected_revision bigint, kind text, item uuid, src text,
  qty numeric, hold uuid default null, rate numeric default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare mid text:=watch_dealer_id(); book watch_funding_books%rowtype; prior watch_funding_events%rowtype;
  a watch_funding_accounts%rowtype; snap tracker_snapshots%rowtype; delta numeric; reserve_delta numeric;
  v bigint; stamp bigint; movement jsonb; projected jsonb;
begin
  select * into strict book from watch_funding_books where user_id=watch_funding_owner() and merchant_id=mid for update;
  if kind is null or kind not in ('reserve','post','release','receive') or qty is null or qty<=0 or qty>=1e20
    or qty<>round(qty,case when src='stock' then 8 else 2 end)
    or (kind in ('post','release'))<>(hold is not null)
    or (src='stock' and kind='receive' and (rate is null or rate<=0 or rate>=1e10))
    or (rate is not null and (src<>'stock' or kind<>'receive'))
    then raise exception 'Invalid funding request'; end if;
  delta:=case kind when 'post' then -qty when 'receive' then qty else 0 end;
  reserve_delta:=case kind when 'reserve' then qty when 'receive' then 0 else -qty end;
  select * into prior from watch_funding_events where merchant_id=mid and operation_id=op;
  if found then
    if (prior.action,prior.watch_id,prior.source,prior.amount,prior.held_delta,prior.hold_id,prior.price_qar)
      is distinct from (kind,item,src,delta,reserve_delta,hold,rate) then raise exception 'Operation ID reused'; end if;
    return prior.revision;
  end if;
  if expected_revision is distinct from book.revision then raise exception 'Funding changed. Refresh balances'; end if;
  if kind<>'release' and not exists(select from watch_workspaces where merchant_id=mid and funding_pilot)
    then raise exception 'Pilot disabled'; end if;
  perform 1 from watch_items where id=item and merchant_id=mid and (status<>'archived' or kind='release') for update;
  if not found then raise exception 'Watch unavailable'; end if;
  if hold is not null and not exists(select from watch_funding_events e where e.merchant_id=mid
    and e.operation_id=hold and e.action='reserve' and e.source=src and e.watch_id=item and e.held_delta=qty
    and not exists(select from watch_funding_events f where f.merchant_id=mid and f.hold_id=hold))
    then raise exception 'Hold unavailable'; end if;
  select * into strict a from watch_funding_accounts where merchant_id=mid and source=src;
  v:=watch_apply_delta(mid,src,kind,delta,reserve_delta,op,item,hold,rate);
  if delta=0 then return v; end if;
  stamp:=floor(extract(epoch from clock_timestamp())*1000);
  perform set_config('watch.projection','watch',true);
  if src='stock' then
    select * into strict snap from tracker_snapshots where user_id=watch_funding_owner() and not is_cleared for update;
    movement:=jsonb_build_object('id','watch:'||op,'watchId',item,'ts',stamp,'createdAt',stamp,
      'amountUSDT',qty,'counterpartyName','Luxury Watches','refPriceQAR',rate,
      'kind',case when delta>0 then 'watch_in' else 'watch_out' end);
    projected:=snap.state||jsonb_build_object('watchFundingCursor',v,'usdtTransfers',
      coalesce(snap.state->'usdtTransfers','[]')||jsonb_build_array(movement));
    update tracker_snapshots set state=projected, updated_at=clock_timestamp(), write_generation=snap.write_generation+1
      where user_id=snap.user_id and write_generation=snap.write_generation and not is_cleared;
    if not found
      then raise exception 'Stock write failed'; end if;
  else
    insert into cash_ledger(id,user_id,account_id,ts,type,direction,amount,currency,note)
      values('watch:'||op,book.user_id,substr(src,6),stamp,case when delta>0 then 'deposit' else 'withdrawal' end,
        case when delta>0 then 'in' else 'out' end,qty,a.currency,'Luxury Watches · '||item);
  end if;
  perform set_config('watch.projection','',true);
  return v;
end $$;

create function public.watch_fund(op uuid, expected_revision bigint, kind text, item uuid, src text,
  qty numeric, hold uuid default null, rate numeric default null) returns bigint
language plpgsql security definer set search_path=public as $$
begin
  if kind not in ('reserve','release') then raise exception 'Post through a watch deal'; end if;
  perform 1 from watch_funding_books where user_id=watch_funding_owner() and merchant_id=watch_dealer_id() for update;
  if kind='reserve' and exists(select from watch_items where merchant_id=watch_dealer_id() and id=item and status='sold')
    then raise exception 'Watch unavailable'; end if;
  return watch_project_funding(op,expected_revision,kind,item,src,qty,hold,rate);
end $$;

-- A watch awaiting receipt or already handed over cannot be moved as stock.
create function public.watch_custody_guard() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.event_type='transfer' and exists(select from watch_deals d where d.watch_id=new.watch_id
    and ((d.side='sell' and d.delivered_at is not null) or (d.side='buy' and d.delivered_at is null)))
    then raise exception 'Watch is outside inventory'; end if;
  return new;
end $$;
create trigger watch_custody_guard before insert on public.watch_custody_events
  for each row execute function public.watch_custody_guard();

-- Server-only posting helper. Every leg uses the same merchant book lock and
-- the original snapshot / cash projection. Costs always leave the business.
create function public.watch_clear_leg(d public.watch_deals, p public.watch_payments, existing_hold uuid)
returns void language plpgsql security definer set search_path=public as $$
declare rev bigint; movement uuid:=gen_random_uuid(); h uuid:=existing_hold;
begin
  select revision into strict rev from watch_funding_books where merchant_id=d.merchant_id for update;
  if d.side='buy' or p.is_fee then
    if h is null then
      h:=gen_random_uuid();
      rev:=watch_project_funding(h,rev,'reserve',d.watch_id,p.source,p.amount);
    end if;
    perform watch_project_funding(movement,rev,'post',d.watch_id,p.source,p.amount,h);
  else
    if h is not null then raise exception 'Receipts cannot consume holds'; end if;
    perform watch_project_funding(movement,rev,'receive',d.watch_id,p.source,p.amount,null,
      case when p.source='stock' then p.rate end);
  end if;
  update watch_payments set status='cleared',cleared_at=clock_timestamp(),funding_op=movement where id=p.id;
  update watch_deals set paid_qar=paid_qar+case when p.is_fee then 0 else p.value_qar end,
    fee_qar=fee_qar+case when p.is_fee then p.value_qar else 0 end where id=d.id;
end $$;
revoke all on function public.watch_clear_leg(public.watch_deals,public.watch_payments,uuid) from public,anon,authenticated;

create function public.record_watch_deal(op uuid, expected_revision bigint, payload jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
declare
  mid text:=watch_dealer_id(); rev bigint; previous watch_deal_requests%rowtype;
  d watch_deals%rowtype; purchase watch_deals%rowtype; w watch_items%rowtype;
  p watch_payments%rowtype; a watch_funding_accounts%rowtype;
  action text:=payload->>'action'; leg jsonb; amount numeric; fx numeric; curr text;
  isbank boolean; fee boolean; pending boolean; dest uuid; buyer uuid; customer_key text;
  outstanding numeric; delivered boolean:=coalesce((payload->>'delivered')::boolean,false);
begin
  select revision into strict rev from watch_funding_books where merchant_id=mid and user_id=watch_funding_owner() for update;
  select * into previous from watch_deal_requests where merchant_id=mid and operation_id=op;
  if found then
    if previous.payload is distinct from payload then raise exception 'Operation ID reused'; end if;
    return previous.deal_id;
  end if;
  if not exists(select from watch_workspaces where merchant_id=mid and funding_pilot) then raise exception 'Pilot disabled'; end if;
  if expected_revision is distinct from rev then raise exception 'Refresh balances before confirming'; end if;
  if action is null or action not in ('buy','sell','pay','clear','cancel','deliver') then raise exception 'Invalid action'; end if;
  if action in ('buy','sell') then
    if action='buy' and payload->>'watchId' is null then
      if exists(select from watch_items x where x.merchant_id=mid
        and lower(trim(x.serial_number))=lower(nullif(trim(payload->>'serial'),''))
        and x.status not in ('sold','archived')) then raise exception 'Serial already in inventory. Select the existing watch'; end if;
      w.id:=create_watch_item(payload->>'brand',payload->>'model',payload->>'reference',payload->>'serial',
        p_acquisition_date=>(payload->>'date')::date, p_provenance_source=>payload->>'party');
    else w.id:=(payload->>'watchId')::uuid; end if;
  else
    select * into strict d from watch_deals where merchant_id=mid and id=(payload->>'dealId')::uuid for update;
    if d.version is distinct from (payload->>'version')::integer then raise exception 'Deal changed. Refresh first'; end if;
    w.id:=d.watch_id;
  end if;
  select * into strict w from watch_items where id=w.id and merchant_id=mid for update;
  if action in ('buy','sell') then
    if w.status<>'in_stock' or exists(select from watch_deals where watch_id=w.id and (side=action or side='sell'))
      then raise exception 'Watch unavailable for this deal'; end if;
    if not exists(select from watch_locations where merchant_id=mid and id=(payload->>'location')::uuid and active)
      then raise exception 'Choose a deal location'; end if;
    if action='sell' then
      select * into purchase from watch_deals where watch_id=w.id and merchant_id=mid and side='buy';
      if found then
        if purchase.delivered_at is null then raise exception 'Receive this watch before selling'; end if;
        d.cost_qar:=purchase.total_qar+purchase.fee_qar;
      else
        d.cost_qar:=(payload->>'openingCost')::numeric;
        if d.cost_qar is null or d.cost_qar<=0 or d.cost_qar>=1e16 or d.cost_qar<>round(d.cost_qar,2)
          then raise exception 'Enter verified opening cost'; end if;
      end if;
      buyer:=(payload->>'buyer')::uuid;
      if buyer is not null then
        select merchant_customer_id into strict customer_key from customer_merchant_connections
          where merchant_id=mid and customer_user_id=buyer and status='active';
      end if;
    end if;
    amount:=(payload->>'price')::numeric; curr:=payload->>'currency'; fx:=(payload->>'rate')::numeric;
    if curr not in ('QAR','USDT','AED','HKD','USD','EUR','GBP') and not exists(
      select from watch_funding_accounts where merchant_id=mid and currency=curr
    ) then raise exception 'Invalid currency'; end if;
    if (curr='QAR' and fx<>1) or amount<>round(amount,case when curr='USDT' then 8 else 2 end)
      or fx<>round(fx,8) or (payload->>'date')::date>current_date+1 then raise exception 'Invalid deal amount, rate or date'; end if;
    if purchase.deal_date>(payload->>'date')::date then raise exception 'Sale predates purchase'; end if;
    insert into watch_deals(merchant_id,watch_id,side,party,customer_user_id,customer_id,location_id,deal_date,
      currency,price,rate,total_qar,cost_qar,credit_terms,created_by)
    values(mid,w.id,action,trim(payload->>'party'),buyer,customer_key,(payload->>'location')::uuid,
      (payload->>'date')::date,curr,amount,fx,round(amount*fx,2),d.cost_qar,
      nullif(trim(payload->>'credit'),''),auth.uid()) returning * into d;
  end if;
  if action in ('buy','sell','pay') then
    if jsonb_typeof(payload->'legs') is distinct from 'array' or jsonb_array_length(payload->'legs')>24
      or (action='pay' and jsonb_array_length(payload->'legs')=0) then raise exception 'Invalid payments'; end if;
    for leg in select value from jsonb_array_elements(payload->'legs') loop
      select * into strict a from watch_funding_accounts where merchant_id=mid and source=leg->>'source';
      amount:=(leg->>'amount')::numeric; fx:=(leg->>'rate')::numeric;
      fee:=coalesce((leg->>'fee')::boolean,false); pending:=coalesce((leg->>'pending')::boolean,false);
      isbank:=a.source<>'stock' and exists(select from cash_accounts where user_id=watch_funding_owner() and id=substr(a.source,6) and type='bank' and status='active');
      if (a.currency='QAR' and fx<>1) or fx<>round(fx,8) or amount<>round(amount,case when a.source='stock' then 8 else 2 end)
        or (fee and (action='pay' or pending)) or (pending and (not isbank or leg->>'hold' is not null))
        or (isbank and nullif(trim(leg->>'reference'),'') is null) then raise exception 'Check amount, rate and bank reference'; end if;
      if not fee and (select coalesce(sum(value_qar),0) from watch_payments where deal_id=d.id
        and status<>'cancelled' and not is_fee)+round(amount*fx,2)>d.total_qar
        then raise exception 'Pending and cleared payments exceed the price'; end if;
      insert into watch_payments(merchant_id,deal_id,source,currency,amount,rate,value_qar,is_fee,reference,status)
        values(mid,d.id,a.source,a.currency,amount,fx,round(amount*fx,2),fee,nullif(trim(leg->>'reference'),''),'pending') returning * into p;
      if not pending then perform watch_clear_leg(d,p,(leg->>'hold')::uuid); end if;
    end loop;
  elsif action in ('clear','cancel') then
    select * into strict p from watch_payments where deal_id=d.id and id=(payload->>'payment')::uuid and status='pending' for update;
    if action='clear' then perform watch_clear_leg(d,p,null);
    else update watch_payments set status='cancelled' where id=p.id; end if;
  end if;
  select * into strict d from watch_deals where id=d.id;
  outstanding:=d.total_qar-d.paid_qar;
  if (select coalesce(sum(value_qar),0) from watch_payments where deal_id=d.id and status='pending')>outstanding
    then raise exception 'Pending and cleared payments exceed the price'; end if;
  if action='deliver' or (delivered and action in ('buy','sell')) then
    if d.delivered_at is not null then raise exception 'Already delivered'; end if;
    if d.side='sell' and outstanding>0 and d.credit_terms is null then raise exception 'Credit terms required before handover'; end if;
    dest:=(payload->>'deliveryLocation')::uuid;
    if not exists(select from watch_locations where id=dest and merchant_id=mid and active) then raise exception 'Choose receipt or handover location'; end if;
    update watch_deals set delivered_at=clock_timestamp(),delivery_location_id=dest where id=d.id;
    insert into watch_custody_events(merchant_id,watch_id,from_location_id,to_location_id,event_type,created_by,note)
    values(mid,w.id,w.current_location_id,dest,case when d.side='buy' then 'received' else 'assigned' end,auth.uid(),d.side||' '||d.id);
    update watch_items set status=case when d.side='buy' then 'in_stock' else 'sold' end,
      current_location_id=case when d.side='buy' then dest end,
      acquisition_date=case when d.side='buy' then d.deal_date else acquisition_date end where id=w.id;
  elsif action='buy' then
    update watch_items set status='in_transit',acquisition_date=d.deal_date where id=w.id;
  end if;
  update watch_deals set version=version+1 where id=d.id;
  insert into watch_deal_requests values(mid,op,payload,d.id,auth.uid(),clock_timestamp());
  return d.id;
end $$;

create function public.watch_deal_book() returns jsonb
language plpgsql security definer set search_path=public as $$
declare mid text:=watch_dealer_id();
begin
  if mid is null then raise exception 'Watch access required'; end if;
  return jsonb_build_object(
    'buyers',coalesce((select jsonb_agg(jsonb_build_object('id',c.customer_user_id,'name',p.display_name,'key',c.merchant_customer_id)
      order by p.display_name) from customer_merchant_connections c join customer_profiles p on p.user_id=c.customer_user_id
      where c.merchant_id=mid and c.status='active' and not exists(select from watch_portal_logins l where l.customer_user_id=c.customer_user_id)),'[]'),
    'bankSources',coalesce((select jsonb_agg('cash:'||id) from cash_accounts where user_id=watch_funding_owner() and type='bank'),'[]'),
    'deals',coalesce((select jsonb_agg(to_jsonb(d)||jsonb_build_object('profit_qar',
      case when d.side='sell' and d.delivered_at is not null then d.total_qar-d.cost_qar-d.fee_qar end,
      'payments',coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at) from watch_payments p where p.deal_id=d.id),'[]'))
      order by d.created_at desc) from watch_deals d where d.merchant_id=mid),'[]'));
end $$;

-- Explicit allow-list. Do not include inventory costs, sources, internal notes,
-- profit, fees, vault locations, other parties or unshared documents.
create function public.my_watch_receipts() returns jsonb
language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',d.id,'merchant',d.merchant_id,'date',d.deal_date,'brand',w.brand,'model',w.model,'reference',w.reference,
    'price',d.price,'currency',d.currency,'total',d.total_qar,'paid',d.paid_qar,'delivered',d.delivered_at,
    'receipts',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'date',p.cleared_at,'value',p.value_qar,
      'amount',p.amount,'currency',p.currency) order by p.cleared_at)
      from watch_payments p where p.deal_id=d.id and p.status='cleared' and not p.is_fee),'[]'))
    order by d.created_at desc),'[]')
  from watch_deals d join watch_items w on w.id=d.watch_id
  where d.side='sell' and d.customer_user_id=auth.uid() and exists(select from customer_merchant_connections c
    where c.customer_user_id=auth.uid() and c.merchant_id=d.merchant_id and c.status='active'
      and (d.customer_id is null or c.merchant_customer_id=d.customer_id))
$$;

revoke all on function public.watch_fund(uuid,bigint,text,uuid,text,numeric,uuid,numeric),
  public.record_watch_deal(uuid,bigint,jsonb),public.watch_deal_book(),public.my_watch_receipts() from public,anon;
grant execute on function public.watch_fund(uuid,bigint,text,uuid,text,numeric,uuid,numeric),
  public.record_watch_deal(uuid,bigint,jsonb),public.watch_deal_book(),public.my_watch_receipts() to authenticated;

CREATE OR REPLACE FUNCTION public.list_watch_share_recipients()
RETURNS TABLE (customer_user_id UUID, display_name TEXT, country TEXT)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT cp.user_id, cp.display_name, cp.region AS country
  FROM public.customer_profiles cp
  WHERE EXISTS (
    SELECT 1 FROM public.customer_orders o
    WHERE o.customer_user_id = cp.user_id AND o.merchant_id = public.watch_dealer_id()
  )
  OR EXISTS (select from watch_deals d where d.customer_user_id=cp.user_id and d.merchant_id=public.watch_dealer_id() and d.side='sell')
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
  ) AND NOT EXISTS (
    select from watch_deals d where d.customer_user_id=p_customer_user_id and d.merchant_id=_merchant and d.side='sell'
  ) THEN RAISE EXCEPTION 'customer is not associated with this merchant'; END IF;
  INSERT INTO public.watch_document_shares (merchant_id, document_id, customer_user_id, granted_by, revoked_at)
  VALUES (_merchant, p_document_id, p_customer_user_id, auth.uid(), NULL)
  ON CONFLICT (document_id, customer_user_id) WHERE revoked_at IS NULL
  DO UPDATE SET revoked_at = NULL, granted_by = auth.uid(), created_at = now()
  RETURNING id INTO _id;
  RETURN _id;
END $$;
