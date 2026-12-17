-- Opt-in pilot. The existing merchant must have one operator. No change to
-- balances, reservations or permissions until an admin opts in AND the
-- operator reconciles the opening amounts using open_watch_funding.
alter table public.watch_workspaces add column funding_pilot boolean not null default false;

create table public.watch_funding_books (
  merchant_id text primary key references public.watch_workspaces(merchant_id),
  user_id uuid not null unique references auth.users(id),
  opened_at timestamptz not null default clock_timestamp(),
  revision bigint not null default 0,
  opening_generation bigint not null
);
create table public.watch_funding_accounts (
  merchant_id text references public.watch_funding_books,
  source text not null, -- stock or cash:<account id>
  currency text not null,
  balance numeric not null check(balance >= 0 and balance < 1e20),
  held numeric not null default 0 check(held >= 0 and held <= balance),
  primary key (merchant_id,source)
);
create table public.watch_funding_events (
  merchant_id text not null,
  revision bigint not null,
  operation_id uuid not null default gen_random_uuid(),
  actor uuid not null,
  source text not null,
  action text not null check(action in ('opening','tracker','reserve','release','post','receive')),
  amount numeric not null,
  held_delta numeric not null,
  balance_after numeric not null,
  held_after numeric not null,
  watch_id uuid references public.watch_items(id),
  hold_id uuid,
  price_qar numeric,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (merchant_id,revision),
  unique(merchant_id,operation_id),
  foreign key(merchant_id,source) references public.watch_funding_accounts
);
create unique index watch_hold_consumed_once on public.watch_funding_events(merchant_id,hold_id) where hold_id is not null;
alter table public.watch_funding_books enable row level security;
alter table public.watch_funding_accounts enable row level security;
alter table public.watch_funding_events enable row level security;
revoke all on public.watch_funding_books, public.watch_funding_accounts, public.watch_funding_events from public, anon, authenticated;

-- Quantity equivalent of computeFIFO for a single snapshot. No silent
-- clamping of deficits. Cost allocation remains in the Tracker FIFO engine.
create function public.watch_stock_quantity(s jsonb) returns numeric
language sql immutable set search_path = public as $$
  with moves as (
    select m, (m->>'amountUSDT')::numeric qty
    from jsonb_array_elements(coalesce(s->'usdtTransfers','[]')) m
    where not coalesce((m->>'voided')::boolean,false) and (m->>'amountUSDT')::numeric > 0
  ), lots as (
    select b, coalesce((select sum(qty) from moves where m#>>'{source,type}'='batch'
      and m#>>'{source,id}'=b->>'id'),0) tagged
    from jsonb_array_elements(coalesce(s->'batches','[]')) b
    where not (coalesce(s->'deletedBatchIds','[]') ? (b->>'id'))
  )
  select coalesce((select sum(case when tagged>0 and exists(select from moves where m->>'id'=b->>'id')
      then 0 else greatest(0,(b->>'initialUSDT')::numeric-tagged) end) from lots),0)
    + coalesce((select sum(case when m->>'kind' in ('borrow_in','lend_return','watch_in') then qty else -qty end) from moves),0)
    - coalesce((select sum((t->>'amountUSDT')::numeric) from jsonb_array_elements(coalesce(s->'trades','[]')) t
      where (t->>'usesStock')::boolean and not coalesce((t->>'voided')::boolean,false)
        and coalesce(t->>'approvalStatus','') not in ('cancelled','rejected')),0)
$$;

-- One lock order for every funding source, even when two devices submit
-- different types of transaction. Server checks apply to all write routes.
create function public.watch_apply_delta(mid text, src text, kind text, delta numeric, hold_delta numeric,
  op uuid default gen_random_uuid(), item uuid default null, hold uuid default null, rate numeric default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v bigint; a watch_funding_accounts%rowtype;
begin
  update watch_funding_books set revision=revision+1 where merchant_id=mid returning revision into strict v;
  update watch_funding_accounts set balance=balance+delta, held=held+hold_delta
    where merchant_id=mid and source=src and held+hold_delta>=0 and balance+delta>=held+hold_delta
    returning * into a;
  if not found then raise exception 'Insufficient unreserved funds or unavailable account'; end if;
  insert into watch_funding_events(merchant_id,revision,operation_id,actor,source,action,amount,held_delta,
    balance_after,held_after,watch_id,hold_id,price_qar)
    values(mid,v,op,auth.uid(),src,kind,delta,hold_delta,a.balance,a.held,item,hold,rate);
  return v;
end $$;
revoke all on function public.watch_apply_delta(text,text,text,numeric,numeric,uuid,uuid,uuid,numeric) from public, anon, authenticated;

create function public.watch_funding_status() returns jsonb
language plpgsql security definer set search_path = public as $$
declare mid text := watch_dealer_id(); book watch_funding_books%rowtype;
begin
  if mid is null then raise exception 'Watch access required'; end if;
  select * into book from watch_funding_books where merchant_id=mid for share;
  if book.user_id is not null and book.user_id <> watch_funding_owner() then raise exception 'Funding account mismatch'; end if;
  return jsonb_build_object(
    'pilot',exists(select from watch_workspaces where merchant_id=mid and funding_pilot)
      and (select count(*) from merchant_profiles where merchant_id=mid)=1,
    'revision',book.revision,'openedAt',book.opened_at,
    'accounts',coalesce((select jsonb_agg(jsonb_build_object('source',source,
      'name',case when source='stock' then 'USDT' else (select name from cash_accounts where id=substr(source,6)) end,
      'currency',currency,'balance',balance,'held',held)
      order by source) from watch_funding_accounts where merchant_id=mid),'[]'),
    'holds',coalesce((select jsonb_agg(jsonb_build_object('id',e.operation_id,'watchId',e.watch_id,
      'source',e.source,'amount',e.held_delta)) from watch_funding_events e
      where e.merchant_id=mid and e.action='reserve' and not exists
        (select from watch_funding_events f where f.merchant_id=mid and f.hold_id=e.operation_id)),'[]'));
end $$;

-- The opening transaction serializes with ordinary writes, including writes
-- that began before this merchant had a book. Enrolment is infrequent.
create function public.open_watch_funding(expected_generation bigint, expected_balances jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare mid text := watch_dealer_id(); snap tracker_snapshots%rowtype; acc record; qty numeric; v bigint;
begin
  if not exists(select from watch_workspaces where merchant_id=mid and funding_pilot) then raise exception 'Pilot disabled'; end if;
  lock table merchant_profiles, tracker_snapshots, cash_accounts, cash_ledger in share row exclusive mode nowait;
  if (select count(*) from merchant_profiles where merchant_id=mid)<>1 then raise exception 'Single operator required'; end if;
  select revision into v from watch_funding_books where merchant_id=mid and user_id=watch_funding_owner();
  if found then return v; end if;
  select * into strict snap from tracker_snapshots where user_id=watch_funding_owner() and not is_cleared for update;
  if snap.write_generation is distinct from expected_generation or snap.state is null or snap.state ? 'watchFundingCursor'
    or exists(select from jsonb_array_elements(snap.state->'usdtTransfers') m where m->>'kind' in ('watch_in','watch_out'))
    then raise exception 'Reload and reconcile stock'; end if;
  insert into watch_funding_books(merchant_id,user_id,opening_generation) values(mid,snap.user_id,snap.write_generation);
  qty := watch_stock_quantity(snap.state);
  insert into watch_funding_accounts values(mid,'stock','USDT',0,0);
  v := watch_apply_delta(mid,'stock','opening',qty,0);
  for acc in select a.id,a.currency,coalesce(sum(case when l.direction='in' then l.amount else -l.amount end),0) total,
      bool_or(l.user_id<>a.user_id or l.currency<>a.currency) mismatch
    from cash_accounts a left join cash_ledger l on a.id=l.account_id
    where a.user_id=watch_funding_owner() and a.status='active' and not coalesce(a.is_merchant_account,false)
      and a.type in ('hand','bank','vault') and a.currency<>'USDT' group by a.id,a.currency order by a.id
  loop
    if acc.mismatch then raise exception 'Cash ownership or currency mismatch'; end if;
    insert into watch_funding_accounts values(mid,'cash:'||acc.id,acc.currency,0,0);
    v := watch_apply_delta(mid,'cash:'||acc.id,'opening',acc.total,0);
  end loop;
  if expected_balances is distinct from (select jsonb_object_agg(source,balance) from watch_funding_accounts where merchant_id=mid)
    then raise exception 'Opening balances changed. Refresh before enabling'; end if;
  perform set_config('watch.projection','opening',true);
  update tracker_snapshots set state=snap.state||jsonb_build_object('watchFundingCursor',0), updated_at=clock_timestamp(), write_generation=snap.write_generation+1
      where user_id=snap.user_id and write_generation=snap.write_generation and not is_cleared;
    if not found then raise exception 'Opening conflict'; end if;
  perform set_config('watch.projection','',true);
  return v;
end $$;

-- A stale full snapshot must never remove a watch movement or overwrite
-- a competing order. Other merchants continue to use the existing RPC.
create function public.save_funded_tracker(_state jsonb, _expected_generation bigint, _write_generation bigint,
  _fifo numeric, _expected_updated_at timestamptz, _cash jsonb default '[]') returns boolean
language plpgsql security definer set search_path = public as $$
declare snap tracker_snapshots%rowtype; mid text; qty numeric;
begin
  select merchant_id into strict mid from watch_funding_books where user_id=auth.uid() for update;
  if mid is distinct from current_merchant_id() then raise exception 'Merchant changed'; end if;
  select * into strict snap from tracker_snapshots where user_id=auth.uid() for update;
  if snap.updated_at is distinct from _expected_updated_at or snap.write_generation is distinct from _expected_generation or _write_generation < _expected_generation
    or snap.state->'watchFundingCursor' is distinct from _state->'watchFundingCursor'
    or (select jsonb_agg(t order by t->>'id') from jsonb_array_elements(snap.state->'usdtTransfers') t where t->>'kind' in ('watch_in','watch_out'))
    is distinct from (select jsonb_agg(t order by t->>'id') from jsonb_array_elements(_state->'usdtTransfers') t where t->>'kind' in ('watch_in','watch_out'))
    then raise exception 'Funding changed. Reload before saving'; end if;
  qty := watch_stock_quantity(_state);
  if _fifo is null or abs(qty-_fifo)>0.00000001 or qty<0 then raise exception 'Stock does not reconcile'; end if;
  -- Include new cash legs in the same commit as stock. The ordinary cash
  -- sync that follows can safely upsert these exact IDs again.
  if exists(
    select 1 from jsonb_populate_recordset(null::cash_ledger,_cash) e
    join watch_funding_accounts a on a.merchant_id=mid and a.source='cash:'||e.account_id
    join cash_ledger l on l.id=e.id
    where (l.user_id,l.account_id,l.amount,l.direction,l.currency)
      is distinct from (auth.uid(),e.account_id,e.amount,e.direction,e.currency)
  ) then raise exception 'Conflicting cash movement. Reload the ledger'; end if;
  insert into cash_ledger(id,user_id,account_id,contra_account_id,ts,type,direction,amount,currency,note,
    linked_entity_id,linked_entity_type,batch_id)
    select e.id,auth.uid(),e.account_id,e.contra_account_id,e.ts,e.type,e.direction,e.amount,e.currency,e.note,
      e.linked_entity_id,e.linked_entity_type,e.batch_id
    from jsonb_populate_recordset(null::cash_ledger,_cash) e
    join watch_funding_accounts a on a.merchant_id=mid and a.source='cash:'||e.account_id
    where not exists(select from cash_ledger l where l.id=e.id)
    order by e.ts,e.id;
  perform set_config('watch.projection','tracker',true);
  if not save_tracker_snapshot_if_newer(auth.uid(),_state,clock_timestamp(),_write_generation,false)
    then raise exception 'Stale snapshot'; end if;
  perform set_config('watch.projection','',true);
  return true;
end $$;

create function public.watch_guard_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare mid text; delta numeric; mode text := coalesce(current_setting('watch.projection',true),'');
begin
  if tg_op='UPDATE' and old.user_id=new.user_id and old.state is not distinct from new.state
     and old.is_cleared=new.is_cleared and old.write_generation=new.write_generation then return new; end if;
  select merchant_id into mid from watch_funding_books where user_id=old.user_id for update;
  if not found then return old; end if;
  if tg_op='DELETE' or new.user_id<>old.user_id or new.is_cleared or mode not in ('tracker','opening','watch')
    then raise exception 'Funded stock requires a current client and a reconciled write'; end if;
  select watch_stock_quantity(new.state)-balance into strict delta from watch_funding_accounts where merchant_id=mid and source='stock';
  if mode='tracker' and delta<>0 then perform watch_apply_delta(mid,'stock','tracker',delta,0);
  elsif delta<>0 then raise exception 'Stock projection mismatch'; end if;
  return new;
end $$;
create trigger watch_guard_stock after update or delete on public.tracker_snapshots
  for each row execute function public.watch_guard_stock();

-- An active book cannot silently change owners, split between members or
-- lose an enrolled cash account. Existing ledger rows are append-only in
-- the pilot. Corrections use compensating entries, never stale bulk edits.
create function public.watch_guard_membership() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op='UPDATE' and old.merchant_id=new.merchant_id and old.user_id=new.user_id then return new; end if;
  if exists(select from watch_funding_books where (tg_op<>'INSERT' and merchant_id=old.merchant_id)
    or (tg_op<>'DELETE' and merchant_id=new.merchant_id))
    then raise exception 'Reconcile the funding book before changing membership'; end if;
  return null;
end $$;
create trigger watch_guard_membership after insert or update or delete on public.merchant_profiles
  for each row execute function public.watch_guard_membership();

create function public.watch_guard_cash_account() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists(select from watch_funding_books b join watch_funding_accounts a using(merchant_id)
    where b.user_id=old.user_id and a.source='cash:'||old.id)
    and (tg_op='DELETE' or (old.id,old.user_id,old.status,old.currency,old.type,old.is_merchant_account)
      is distinct from (new.id,new.user_id,new.status,new.currency,new.type,new.is_merchant_account))
    then raise exception 'Enrolled account cannot be removed or reassigned'; end if;
  return null;
end $$;
create trigger watch_guard_cash_account after update or delete on public.cash_accounts
  for each row execute function public.watch_guard_cash_account();

create function public.watch_guard_cash() returns trigger
language plpgsql security definer set search_path = public as $$
declare a watch_funding_accounts%rowtype; owner_id uuid; delta numeric;
begin
  if tg_op='UPDATE' and (new.id,new.user_id,new.account_id,new.currency,new.amount,new.direction)
    is not distinct from (old.id,old.user_id,old.account_id,old.currency,old.amount,old.direction) then return null; end if;
  if tg_op<>'INSERT' and exists(select from watch_funding_accounts where source='cash:'||old.account_id)
    then raise exception 'Use a compensating entry for an enrolled cash account'; end if;
  if tg_op='DELETE' then return null; end if;
  select b.user_id into owner_id from watch_funding_books b join watch_funding_accounts f using(merchant_id)
    where f.source='cash:'||new.account_id for update of b;
  if not found then return null; end if;
  select * into strict a from watch_funding_accounts where source='cash:'||new.account_id;
  if new.user_id<>owner_id or new.currency<>a.currency or new.amount<=0 then raise exception 'Invalid funding entry'; end if;
  if current_setting('watch.projection',true)='watch' then return null; end if;
  if new.id like 'watch:%' then raise exception 'Reserved watch identifier'; end if;
  delta := case when new.direction='in' then new.amount else -new.amount end;
  perform watch_apply_delta(a.merchant_id,a.source,'tracker',delta,0);
  return null;
end $$;
create trigger watch_guard_cash after insert or update or delete on public.cash_ledger
  for each row execute function public.watch_guard_cash();


-- Idempotency is scoped to the merchant and the complete operation payload.
-- The event, hold and its Tracker projection share one transaction. A failed
-- projection rolls back the event, so no second async replay queue is needed.
create function public.watch_fund(op uuid, expected_revision bigint, kind text, item uuid, src text,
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
  perform 1 from watch_items where id=item and merchant_id=mid and (status not in ('archived','sold') or kind='release') for update;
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

revoke all on function public.watch_funding_status(), public.open_watch_funding(bigint,jsonb),
  public.save_funded_tracker(jsonb,bigint,bigint,numeric,timestamptz,jsonb),
  public.watch_fund(uuid,bigint,text,uuid,text,numeric,uuid,numeric) from public, anon;
grant execute on function public.watch_funding_status(), public.open_watch_funding(bigint,jsonb),
  public.save_funded_tracker(jsonb,bigint,bigint,numeric,timestamptz,jsonb),
  public.watch_fund(uuid,bigint,text,uuid,text,numeric,uuid,numeric) to authenticated;


-- Connected operators see totals, never the owner's raw Tracker snapshot,
-- funding clients, ledger entries, personal wallet or banking credentials.
create function public.watch_shared_balances() returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare mid text:=watch_portal_merchant(); owner_id uuid:=watch_funding_owner();
  snap tracker_snapshots%rowtype; result jsonb;
begin
  if mid is null or owner_id=auth.uid() then raise exception 'Watch login required'; end if;
  select * into snap from tracker_snapshots where user_id=owner_id and not is_cleared;
  with accounts as (
    select a.id,a.name,a.type,a.currency,
      coalesce(sum(case when l.direction='in' then l.amount else -l.amount end),0) amount
    from cash_accounts a left join cash_ledger l on l.account_id=a.id and l.user_id=a.user_id
    where a.user_id=owner_id and a.status='active' and not coalesce(a.is_merchant_account,false)
      and a.type in ('hand','bank','vault') and a.currency<>'USDT'
    group by a.id,a.name,a.type,a.currency
  )
  select jsonb_build_object('merchantId',mid,'generation',snap.write_generation,
    'usdt',coalesce(watch_stock_quantity(snap.state),0),
    'qar',coalesce(sum(amount) filter(where currency='QAR'),0),
    'accounts',coalesce(jsonb_agg(to_jsonb(accounts) order by id),'[]')) into result from accounts;
  return result;
end $$;
revoke all on function public.watch_shared_balances() from public,anon;
grant execute on function public.watch_shared_balances() to authenticated;
