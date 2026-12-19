-- The merchant no longer reviews or confirms opening balances. The book opens from the
-- server's own ledger; a client may still pass expected_balances to assert them, but null skips
-- the comparison. Everything else, including the stock generation check, is unchanged.
create or replace function public.open_watch_funding(expected_generation bigint, expected_balances jsonb) returns bigint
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
  if expected_balances is not null
    and expected_balances is distinct from (select jsonb_object_agg(source,balance) from watch_funding_accounts where merchant_id=mid)
    then raise exception 'Opening balances changed. Refresh before enabling'; end if;
  perform set_config('watch.projection','opening',true);
  update tracker_snapshots set state=snap.state||jsonb_build_object('watchFundingCursor',0), updated_at=clock_timestamp(), write_generation=snap.write_generation+1
      where user_id=snap.user_id and write_generation=snap.write_generation and not is_cleared;
    if not found then raise exception 'Opening conflict'; end if;
  perform set_config('watch.projection','',true);
  return v;
end $$;
