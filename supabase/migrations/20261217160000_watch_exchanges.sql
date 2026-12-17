-- Trade-ins are two ordinary deals. The non-cash portion is tracked separately
-- from cleared payments and never enters either funding ledger.
alter table public.watch_deals
  drop constraint watch_deals_merchant_id_watch_id_side_key,
  add column exchange_id uuid,
  add column exchange_mode text check(exchange_mode in ('swap','linked')),
  add column trade_in_qar numeric not null default 0 check(trade_in_qar>=0 and trade_in_qar<=paid_qar),
  add column failed_at timestamptz,
  add column failure_reason text,
  add column reversed_at timestamptz,
  add column reversal_reason text,
  add column return_location_id uuid references public.watch_locations;
create unique index watch_open_side on public.watch_deals(merchant_id,watch_id,side) where reversed_at is null;
create unique index watch_exchange_pair on public.watch_deals(merchant_id,exchange_id,side) where exchange_id is not null;

create table public.watch_refunds (
  payment_id uuid primary key references public.watch_payments,
  merchant_id text not null,
  funding_op uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  foreign key(merchant_id,funding_op) references public.watch_funding_events(merchant_id,operation_id)
);
alter table public.watch_refunds enable row level security;
revoke all on public.watch_refunds from public,anon,authenticated;

create table public.watch_shipments (
  id uuid primary key default gen_random_uuid(),
  merchant_id text not null,
  watch_id uuid not null references public.watch_items,
  origin uuid not null references public.watch_locations,
  destination uuid not null references public.watch_locations,
  courier text not null check(length(trim(courier)) between 1 and 150),
  tracking text not null check(length(trim(tracking)) between 1 and 150),
  dispatched_at timestamptz not null,
  finished_at timestamptz,
  outcome text check(outcome in ('received','returned')),
  note text,
  fee_qar numeric not null default 0,
  fee_op uuid,
  foreign key(merchant_id,fee_op) references public.watch_funding_events(merchant_id,operation_id),
  check(origin<>destination),
  check((finished_at is null)=(outcome is null)),
  check(finished_at>=dispatched_at)
);
create unique index watch_one_shipment on public.watch_shipments(watch_id) where finished_at is null;
create table public.watch_shipment_requests (
  merchant_id text not null, operation_id uuid not null, payload jsonb not null,
  shipment_id uuid not null references public.watch_shipments,
  actor uuid not null references auth.users,
  primary key(merchant_id,operation_id)
);
alter table public.watch_shipments enable row level security;
alter table public.watch_shipment_requests enable row level security;
revoke all on public.watch_shipments,public.watch_shipment_requests from public,anon,authenticated;
grant select on public.watch_shipments to authenticated;
create policy watch_shipments_dealer on public.watch_shipments for select to authenticated
  using(merchant_id=(select public.watch_dealer_id()));

create or replace function public.watch_custody_guard() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if new.event_type='transfer' and (exists(select from watch_items where id=new.watch_id and status in ('sold','archived'))
    or exists(select from watch_shipments where watch_id=new.watch_id and finished_at is null)
    or exists(select from watch_deals d where d.watch_id=new.watch_id and d.reversed_at is null
      and ((d.side='sell' and d.delivered_at is not null) or (d.side='buy' and d.delivered_at is null))))
    then raise exception 'Watch is outside inventory'; end if;
  return new;
end $$;

create function public.watch_ship(op uuid, payload jsonb) returns uuid
language plpgsql security definer set search_path=public as $$
declare mid text:=watch_dealer_id(); act text:=payload->>'action'; w watch_items%rowtype;
  s watch_shipments%rowtype; prev watch_shipment_requests%rowtype; dest uuid; stamp timestamptz;
  src text; fee numeric; rate numeric; rev bigint; h uuid; movement uuid; curr text;
begin
  if mid is null then raise exception 'Dealer access required'; end if;
  -- Keep lock order identical to deal posting.
  select revision into rev from watch_funding_books where merchant_id=mid and user_id=watch_funding_owner() for update;
  select * into strict w from watch_items where merchant_id=mid and id=(payload->>'watchId')::uuid for update;
  select * into prev from watch_shipment_requests where merchant_id=mid and operation_id=op;
  if found then
    if prev.payload is distinct from payload then raise exception 'Operation ID reused'; end if;
    return prev.shipment_id;
  end if;
  stamp:=coalesce((payload->>'at')::timestamptz,clock_timestamp());
  if not isfinite(stamp) or stamp>clock_timestamp() then raise exception 'Invalid movement time'; end if;
  if act='dispatch' then
    dest:=(payload->>'destination')::uuid;
    if w.status<>'in_stock' or w.current_location_id is null or w.current_location_id is distinct from (payload->>'origin')::uuid
      or dest=w.current_location_id or not exists(select from watch_locations where merchant_id=mid and id=dest and active)
      then raise exception 'Check current custody and destination'; end if;
    if exists(select from watch_custody_events where watch_id=w.id and occurred_at>stamp)
      then raise exception 'Dispatch precedes last custody event'; end if;
    -- Transport is an explicit, separate expense. No amount means no posting.
    fee:=coalesce((payload->>'fee')::numeric,0);
    if fee<0 then raise exception 'Invalid transport charge'; end if;
    if fee>0 then
      src:=payload->>'source'; rate:=(payload->>'rate')::numeric;
      select currency into strict curr from watch_funding_accounts where merchant_id=mid and source=src;
      if rev is null or rev is distinct from (payload->>'revision')::bigint or rate is null or rate<=0
        or rate>=1e9 or rate<>round(rate,8) or (curr='QAR' and rate<>1) or round(fee*rate,2)<=0
        then raise exception 'Check transport charge, rate and funding revision'; end if;
      h:=gen_random_uuid(); movement:=gen_random_uuid();
      rev:=watch_project_funding(h,rev,'reserve',w.id,src,fee);
      perform watch_project_funding(movement,rev,'post',w.id,src,fee,h);
    end if;
    insert into watch_shipments(merchant_id,watch_id,origin,destination,courier,tracking,dispatched_at,fee_qar,fee_op)
      values(mid,w.id,w.current_location_id,dest,trim(payload->>'courier'),trim(payload->>'tracking'),stamp,
        coalesce(round(fee*rate,2),0),movement) returning * into s;
    update watch_items set status='in_transit',current_location_id=null where id=w.id;
    insert into watch_custody_events(merchant_id,watch_id,from_location_id,event_type,occurred_at,created_by,note)
      values(mid,w.id,s.origin,'assigned',stamp,auth.uid(),'Dispatched · '||s.courier||' · '||s.tracking);
  elsif act in ('received','returned') then
    select * into strict s from watch_shipments where id=(payload->>'shipmentId')::uuid and merchant_id=mid
      and watch_id=w.id and finished_at is null for update;
    if w.status<>'in_transit' or stamp<s.dispatched_at then raise exception 'Invalid receipt'; end if;
    dest:=case when act='returned' then s.origin else s.destination end;
    if act='returned' and nullif(trim(payload->>'note'),'') is null then raise exception 'Return reason required'; end if;
    update watch_shipments set outcome=act,finished_at=stamp,note=payload->>'note' where id=s.id;
    update watch_items set status='in_stock',current_location_id=dest where id=w.id;
    insert into watch_custody_events(merchant_id,watch_id,from_location_id,to_location_id,event_type,occurred_at,created_by,note)
      values(mid,w.id,s.origin,dest,act,stamp,auth.uid(),s.tracking||' · '||coalesce(payload->>'note',''));
  else raise exception 'Invalid transport action'; end if;
  insert into watch_shipment_requests values(mid,op,payload,s.id,auth.uid());
  return s.id;
end $$;

create or replace function public.record_watch_deal(op uuid, expected_revision bigint, payload jsonb)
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
    if d.reversed_at is not null then raise exception 'Deal has been reversed'; end if;
    if d.version is distinct from (payload->>'version')::integer then raise exception 'Deal changed. Refresh first'; end if;
    w.id:=d.watch_id;
  end if;
  select * into strict w from watch_items where id=w.id and merchant_id=mid for update;
  if action in ('buy','sell') then
    if w.status<>'in_stock' or exists(select from watch_deals where watch_id=w.id and reversed_at is null and (side=action or side='sell'))
      then raise exception 'Watch unavailable for this deal'; end if;
    if not exists(select from watch_locations where merchant_id=mid and id=(payload->>'location')::uuid and active)
      then raise exception 'Choose a deal location'; end if;
    if action='sell' then
      select * into purchase from watch_deals where watch_id=w.id and merchant_id=mid and side='buy' and reversed_at is null;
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
          where merchant_id=mid and customer_user_id=buyer and status='active'
          and not exists(select from watch_portal_logins l where l.customer_user_id=buyer);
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
        and status<>'cancelled' and not is_fee)+d.trade_in_qar+round(amount*fx,2)>d.total_qar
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
    if exists(select from watch_shipments where watch_id=w.id and finished_at is null) then raise exception 'Resolve the shipment first'; end if;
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

create or replace function public.watch_deal_book() returns jsonb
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
      case when d.side='sell' and d.delivered_at is not null and d.reversed_at is null then d.total_qar-d.cost_qar-d.fee_qar end,
      'payments',coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at) from watch_payments p where p.deal_id=d.id),'[]'))
      order by d.created_at desc) from watch_deals d where d.merchant_id=mid),'[]'));
end $$;

-- Explicit allow-list. Do not include inventory costs, sources, internal notes,
-- profit, fees, vault locations, other parties or unshared documents.
create or replace function public.my_watch_receipts() returns jsonb
language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',d.id,'merchant',d.merchant_id,'date',d.deal_date,'brand',w.brand,'model',w.model,'reference',w.reference,
    'price',d.price,'currency',d.currency,'total',d.total_qar,'paid',d.paid_qar,'delivered',d.delivered_at,
    'returned',d.reversed_at,'tradeIn',d.trade_in_qar,'receipts',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'date',p.cleared_at,'value',p.value_qar,
      'amount',p.amount,'currency',p.currency) order by p.cleared_at)
      from watch_payments p where p.deal_id=d.id and p.status='cleared' and not p.is_fee),'[]'))
    order by d.created_at desc),'[]')
  from watch_deals d join watch_items w on w.id=d.watch_id
  where d.side='sell' and d.customer_user_id=auth.uid() and exists(select from customer_merchant_connections c
    where c.customer_user_id=auth.uid() and c.merchant_id=d.merchant_id and c.status='active'
      and (d.customer_id is null or c.merchant_customer_id=d.customer_id))
$$;

-- Both legs, any difference and the idempotency record commit together.
create function public.watch_agreement(op uuid, expected_revision bigint, payload jsonb) returns uuid
language plpgsql security definer set search_path=public as $$
declare mid text:=watch_dealer_id(); act text:=payload->>'action'; rev bigint; prev watch_deal_requests%rowtype;
  sale watch_deals%rowtype; purchase watch_deals%rowtype; d watch_deals%rowtype; sibling watch_deals%rowtype;
  w watch_items%rowtype; p watch_payments%rowtype; outgoing jsonb; incoming jsonb; offset_value numeric;
  result_id uuid; peer_id uuid; dest uuid; reason text:=nullif(trim(payload->>'reason'),'');
  movement uuid; h uuid; target_id uuid; difference numeric;
begin
  select revision into strict rev from watch_funding_books where merchant_id=mid and user_id=watch_funding_owner() for update;
  select * into prev from watch_deal_requests where merchant_id=mid and operation_id=op;
  if found then
    if prev.payload is distinct from payload then raise exception 'Operation ID reused'; end if;
    return prev.deal_id;
  end if;
  if not exists(select from watch_workspaces where merchant_id=mid and funding_pilot) then raise exception 'Pilot disabled'; end if;
  if rev is distinct from expected_revision then raise exception 'Funding changed. Refresh first'; end if;
  if act in ('swap','linked') then
    outgoing:=payload->'outgoing'; incoming:=payload->'incoming';
    if jsonb_typeof(outgoing) is distinct from 'object' or jsonb_typeof(incoming) is distinct from 'object'
      or jsonb_typeof(payload->'legs') is distinct from 'array' then raise exception 'Two watch values required'; end if;
    if (outgoing->>'date')::date is distinct from (incoming->>'date')::date then raise exception 'Agreement dates must match'; end if;
    if act='swap' then incoming:=incoming||jsonb_build_object('party',outgoing->>'party'); end if;
    result_id:=record_watch_deal(gen_random_uuid(),rev,outgoing||jsonb_build_object('action','sell','legs','[]'::jsonb,'delivered',false));
    peer_id:=record_watch_deal(gen_random_uuid(),rev,incoming||jsonb_build_object('action','buy','legs','[]'::jsonb,'delivered',false));
    select * into strict sale from watch_deals where id=result_id;
    select * into strict purchase from watch_deals where id=peer_id;
    if sale.watch_id=purchase.watch_id then raise exception 'Choose two different watches'; end if;
    offset_value:=case when act='swap' then least(sale.total_qar,purchase.total_qar) else 0 end;
    update watch_deals set exchange_id=op,exchange_mode=act,paid_qar=offset_value,trade_in_qar=offset_value
      where id in (result_id,peer_id);
    difference:=purchase.total_qar-sale.total_qar;
    if jsonb_array_length(payload->'legs')>0 then
      if act='linked' or difference=0 then raise exception 'No net settlement for these terms'; end if;
      target_id:=case when difference>0 then peer_id else result_id end;
      perform record_watch_deal(gen_random_uuid(),rev,jsonb_build_object('action','pay','version',1,'dealId',target_id,'legs',payload->'legs'));
    end if;
  elsif act in ('fail','return') then
    select * into strict d from watch_deals where merchant_id=mid and id=(payload->>'dealId')::uuid for update;
    if reason is null or d.reversed_at is not null or d.version is distinct from (payload->>'version')::integer
      then raise exception 'Review the current deal and provide a reason'; end if;
    result_id:=d.id;
    if act='fail' then
      if d.delivered_at is not null or d.failed_at is not null then raise exception 'Handover already recorded'; end if;
      update watch_deals set failed_at=clock_timestamp(),failure_reason=reason,version=version+1 where id=d.id;
    else
      if (payload->>'reviewed')::boolean is distinct from true then raise exception 'Confirm the refund preview'; end if;
      if d.exchange_mode='swap' then
        select * into strict sibling from watch_deals where merchant_id=mid and exchange_id=d.exchange_id and id<>d.id for update;
        if sibling.reversed_at is not null or sibling.version is distinct from (payload->>'peerVersion')::integer
          then raise exception 'Review both sides of this swap'; end if;
        peer_id:=sibling.id;
      end if;
      -- Never silently undo a downstream disposal. Both legs of a netted
      -- agreement unwind together. Unrelated linked trades remain independent.
      for d in select * from watch_deals where id in (result_id,peer_id) order by side loop
        select * into strict w from watch_items where id=d.watch_id and merchant_id=mid for update;
        if exists(select from watch_shipments where watch_id=w.id and finished_at is null)
          then raise exception 'Resolve the shipment first'; end if;
        if d.side='buy' and exists(select from watch_deals where watch_id=w.id and side='sell' and reversed_at is null)
          then raise exception 'Resolve the subsequent sale first'; end if;
        if d.side='buy' and exists(select from watch_funding_events e where e.merchant_id=mid and e.watch_id=w.id
          and e.action='reserve' and not exists(select from watch_funding_events f where f.merchant_id=mid and f.hold_id=e.operation_id))
          then raise exception 'Release remaining watch holds before returning'; end if;
        if exists(select from watch_payments where deal_id=d.id and status='pending')
          then raise exception 'Clear or void pending transfers first'; end if;
        dest:=null;
        if d.delivered_at is not null then
          dest:=(payload->'locations'->>d.id::text)::uuid;
          if not exists(select from watch_locations where id=dest and merchant_id=mid and active)
            then raise exception 'Confirm the physical return location'; end if;
        end if;
        -- Compensating entries use the original currency, amount and account.
        -- Return fees are not assumed refundable. Never rewrite FIFO history.
        for p in select * from watch_payments where deal_id=d.id and status='cleared' and not is_fee order by created_at loop
          movement:=gen_random_uuid();
          if d.side='sell' then
            h:=gen_random_uuid();
            rev:=watch_project_funding(h,rev,'reserve',d.watch_id,p.source,p.amount);
            rev:=watch_project_funding(movement,rev,'post',d.watch_id,p.source,p.amount,h);
          else
            rev:=watch_project_funding(movement,rev,'receive',d.watch_id,p.source,p.amount,null,
              case when p.source='stock' then p.rate end);
          end if;
          insert into watch_refunds(payment_id,merchant_id,funding_op) values(p.id,mid,movement);
        end loop;
        if d.delivered_at is not null then
          insert into watch_custody_events(merchant_id,watch_id,from_location_id,to_location_id,event_type,created_by,note)
            values(mid,d.watch_id,coalesce(w.current_location_id,d.delivery_location_id),dest,'returned',auth.uid(),reason);
        end if;
        if d.side='buy' then
          update watch_items set status='archived',current_location_id=null where id=d.watch_id;
        elsif d.delivered_at is not null then
          update watch_items set status='in_stock',current_location_id=dest where id=d.watch_id;
        end if;
        update watch_deals set reversed_at=clock_timestamp(),reversal_reason=reason,return_location_id=dest,version=version+1 where id=d.id;
      end loop;
    end if;
  else raise exception 'Invalid agreement action'; end if;
  insert into watch_deal_requests values(mid,op,payload,result_id,auth.uid(),clock_timestamp());
  return result_id;
end $$;
revoke all on function public.watch_agreement(uuid,bigint,jsonb),public.watch_ship(uuid,jsonb) from public,anon;
grant execute on function public.watch_agreement(uuid,bigint,jsonb),public.watch_ship(uuid,jsonb) to authenticated;
