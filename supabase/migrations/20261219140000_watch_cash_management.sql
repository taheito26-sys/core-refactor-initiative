-- Cash and USDT management for the Luxury Watches workspace. Every routine resolves the owner from the
-- signed-in session (watch_dealer_id / watch_funding_owner), never from an argument, and writes through
-- the same ledger and funding journal that watch deals use, so balances, the journal and reconciliation
-- stay in step. Every write takes a caller-chosen operation id, so a retry or a second device cannot post twice.

create function public.watch_cash_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare mid text := watch_dealer_id(); owner uuid := watch_funding_owner(); snap tracker_snapshots%rowtype;
begin
  if mid is null then raise exception 'Watch access required'; end if;
  select * into snap from tracker_snapshots where user_id = owner and not is_cleared;
  return jsonb_build_object(
    'merchantId', mid,
    'enrolled', exists(select from watch_funding_books where merchant_id = mid and user_id = owner),
    'usdtStock', coalesce(watch_stock_quantity(snap.state), 0),
    'accounts', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'type', a.type, 'currency', a.currency,
        'balance', coalesce((select sum(case when l.direction = 'in' then l.amount else -l.amount end)
          from cash_ledger l where l.account_id = a.id and l.user_id = a.user_id), 0),
        'held', coalesce((select f.held from watch_funding_accounts f where f.merchant_id = mid and f.source = 'cash:' || a.id), 0))
        order by a.currency, a.name)
      from cash_accounts a
      where a.user_id = owner and a.status = 'active' and not coalesce(a.is_merchant_account, false)
        and a.type in ('hand', 'bank', 'vault')), '[]'),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'accountId', e.account_id, 'contraAccountId', e.contra_account_id,
        'ts', e.ts, 'type', e.type, 'direction', e.direction, 'amount', e.amount, 'currency', e.currency, 'note', e.note)
        order by e.ts desc, e.created_at desc)
      from (select * from cash_ledger l where l.user_id = owner
              and exists(select from cash_accounts a where a.id = l.account_id and a.user_id = owner
                and a.type in ('hand', 'bank', 'vault') and not coalesce(a.is_merchant_account, false))
            order by l.ts desc, l.created_at desc limit 80) e), '[]'));
end $$;

create function public.watch_cash_add_account(p_name text, p_type text, p_currency text) returns text
language plpgsql security definer set search_path = public as $$
declare mid text := watch_dealer_id(); owner uuid := watch_funding_owner(); acct text; nm text := trim(coalesce(p_name, ''));
begin
  if mid is null then raise exception 'Watch access required'; end if;
  if length(nm) < 1 or length(nm) > 60 then raise exception 'Invalid account name'; end if;
  if p_type is null or p_type not in ('hand', 'bank', 'vault') then raise exception 'Invalid account type'; end if;
  if p_currency is null or p_currency not in ('QAR', 'EGP', 'USD', 'USDT', 'AED', 'SAR') then raise exception 'Invalid currency'; end if;
  if exists(select from cash_accounts where user_id = owner and status = 'active' and lower(name) = lower(nm))
    then raise exception 'An account with this name already exists'; end if;
  acct := 'wc' || substr(md5(gen_random_uuid()::text), 1, 14);
  insert into cash_accounts(id, user_id, name, type, currency, status, created_at)
    values (acct, owner, nm, p_type, p_currency, 'active', floor(extract(epoch from clock_timestamp()) * 1000));
  if exists(select from watch_funding_books where merchant_id = mid and user_id = owner) then
    insert into watch_funding_accounts(merchant_id, source, currency, balance, held)
      values (mid, 'cash:' || acct, p_currency, 0, 0) on conflict do nothing;
  end if;
  return acct;
end $$;

create function public.watch_cash_record(p_op text, p_account text, p_kind text, p_amount numeric, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare mid text := watch_dealer_id(); owner uuid := watch_funding_owner(); acct cash_accounts%rowtype;
  lid text := 'wp:' || coalesce(p_op, ''); prior cash_ledger%rowtype; bal numeric;
begin
  if mid is null then raise exception 'Watch access required'; end if;
  if p_op is null or p_op !~ '^[A-Za-z0-9-]{8,64}$' then raise exception 'Invalid operation id'; end if;
  if p_kind is null or p_kind not in ('deposit', 'withdrawal') then raise exception 'Invalid entry type'; end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 1e12 or p_amount <> round(p_amount, 2) then raise exception 'Invalid amount'; end if;
  select * into prior from cash_ledger where id = lid;
  if found then
    if prior.user_id <> owner or prior.account_id <> p_account or prior.amount <> p_amount or prior.type <> p_kind
      then raise exception 'Operation ID reused'; end if;
    return jsonb_build_object('id', lid, 'replayed', true);
  end if;
  select * into acct from cash_accounts where id = p_account and user_id = owner and status = 'active'
    and type in ('hand', 'bank', 'vault') and not coalesce(is_merchant_account, false) for update;
  if not found then raise exception 'Account unavailable'; end if;
  if p_kind = 'withdrawal' then
    select coalesce(sum(case when direction = 'in' then amount else -amount end), 0) into bal
      from cash_ledger where account_id = acct.id and user_id = owner;
    if bal < p_amount then raise exception 'Insufficient balance'; end if;
  end if;
  insert into cash_ledger(id, user_id, account_id, ts, type, direction, amount, currency, note)
    values (lid, owner, acct.id, floor(extract(epoch from clock_timestamp()) * 1000), p_kind,
      case when p_kind = 'deposit' then 'in' else 'out' end, p_amount, acct.currency, left(nullif(trim(p_note), ''), 200));
  return jsonb_build_object('id', lid, 'replayed', false);
end $$;

-- Moves money between two accounts. Different currencies make it an exchange: the amount received is
-- stated explicitly, so the rate is whatever was actually agreed.
create function public.watch_cash_transfer(p_op text, p_from text, p_to text, p_amount numeric, p_to_amount numeric)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare mid text := watch_dealer_id(); owner uuid := watch_funding_owner(); a cash_accounts%rowtype; b cash_accounts%rowtype;
  out_id text := 'wp:' || coalesce(p_op, '') || ':out'; in_id text := 'wp:' || coalesce(p_op, '') || ':in';
  prior cash_ledger%rowtype; bal numeric; stamp bigint; note text;
begin
  if mid is null then raise exception 'Watch access required'; end if;
  if p_op is null or p_op !~ '^[A-Za-z0-9-]{8,64}$' then raise exception 'Invalid operation id'; end if;
  if p_from is null or p_to is null or p_from = p_to then raise exception 'Choose two different accounts'; end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 1e12 or p_amount <> round(p_amount, 2)
    or p_to_amount is null or p_to_amount <= 0 or p_to_amount >= 1e12 or p_to_amount <> round(p_to_amount, 2)
    then raise exception 'Invalid amount'; end if;
  select * into prior from cash_ledger where id = out_id;
  if found then
    if prior.user_id <> owner or prior.account_id <> p_from or prior.contra_account_id is distinct from p_to or prior.amount <> p_amount
      then raise exception 'Operation ID reused'; end if;
    return jsonb_build_object('id', p_op, 'replayed', true);
  end if;
  -- Lock in a fixed order so two opposite transfers cannot deadlock.
  perform 1 from cash_accounts where id in (p_from, p_to) and user_id = owner order by id for update;
  select * into a from cash_accounts where id = p_from and user_id = owner and status = 'active'
    and type in ('hand', 'bank', 'vault') and not coalesce(is_merchant_account, false);
  select * into b from cash_accounts where id = p_to and user_id = owner and status = 'active'
    and type in ('hand', 'bank', 'vault') and not coalesce(is_merchant_account, false);
  if a.id is null or b.id is null then raise exception 'Account unavailable'; end if;
  if a.currency = b.currency and p_to_amount <> p_amount then raise exception 'Same-currency transfers must match'; end if;
  select coalesce(sum(case when direction = 'in' then amount else -amount end), 0) into bal
    from cash_ledger where account_id = a.id and user_id = owner;
  if bal < p_amount then raise exception 'Insufficient balance'; end if;
  stamp := floor(extract(epoch from clock_timestamp()) * 1000);
  note := case when a.currency = b.currency then 'Transfer ' || a.name || ' → ' || b.name
    else 'Exchange ' || p_amount || ' ' || a.currency || ' → ' || p_to_amount || ' ' || b.currency end;
  insert into cash_ledger(id, user_id, account_id, contra_account_id, ts, type, direction, amount, currency, note)
    values (out_id, owner, a.id, b.id, stamp, 'transfer_out', 'out', p_amount, a.currency, note);
  insert into cash_ledger(id, user_id, account_id, contra_account_id, ts, type, direction, amount, currency, note)
    values (in_id, owner, b.id, a.id, stamp, 'transfer_in', 'in', p_to_amount, b.currency, note);
  return jsonb_build_object('id', p_op, 'replayed', false);
end $$;

-- Buys or sells USDT stock. With a QAR account chosen, the cash leg and the stock leg commit together or not at all.
create function public.watch_usdt_stock_move(p_op uuid, p_direction text, p_qty numeric, p_rate numeric, p_account text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare mid text := watch_dealer_id(); owner uuid := watch_funding_owner(); book watch_funding_books%rowtype;
  prior watch_funding_events%rowtype; acct cash_accounts%rowtype; snap tracker_snapshots%rowtype;
  buying boolean; expected numeric; cost numeric; cash_op uuid; v bigint; stamp bigint; movement jsonb; projected jsonb;
begin
  if mid is null then raise exception 'Watch access required'; end if;
  if p_op is null or p_direction is null or p_direction not in ('in', 'out') then raise exception 'Invalid request'; end if;
  buying := p_direction = 'in';
  expected := case when buying then p_qty else -p_qty end;
  if p_qty is null or p_qty <= 0 or p_qty >= 1e12 or p_qty <> round(p_qty, 8) then raise exception 'Invalid quantity'; end if;
  if p_rate is null or p_rate <= 0 or p_rate >= 1e10 then raise exception 'Invalid rate'; end if;
  select * into book from watch_funding_books where merchant_id = mid and user_id = owner for update;
  if not found then raise exception 'Balances are not set up yet'; end if;
  select * into prior from watch_funding_events where merchant_id = mid and operation_id = p_op;
  if found then
    if prior.source <> 'stock' or prior.amount <> expected
      then raise exception 'Operation ID reused'; end if;
    return jsonb_build_object('revision', prior.revision, 'replayed', true);
  end if;
  if p_account is not null then
    select * into acct from cash_accounts where id = p_account and user_id = owner and status = 'active'
      and type in ('hand', 'bank', 'vault') and currency = 'QAR' and not coalesce(is_merchant_account, false) for update;
    if not found or not exists(select from watch_funding_accounts where merchant_id = mid and source = 'cash:' || acct.id)
      then raise exception 'Choose a QAR account'; end if;
    cost := round(p_qty * p_rate, 2);
    if cost <= 0 then raise exception 'Amount too small'; end if;
  end if;
  stamp := floor(extract(epoch from clock_timestamp()) * 1000);
  perform set_config('watch.projection', 'watch', true);
  if p_account is not null then
    cash_op := md5(p_op::text || ':cash')::uuid;
    perform watch_apply_delta(mid, 'cash:' || acct.id, case when buying then 'post' else 'receive' end,
      case when buying then -cost else cost end, 0, cash_op, null, null, null);
    insert into cash_ledger(id, user_id, account_id, ts, type, direction, amount, currency, note)
      values ('watch:' || cash_op, owner, acct.id, stamp, case when buying then 'withdrawal' else 'deposit' end,
        case when buying then 'out' else 'in' end, cost, 'QAR',
        (case when buying then 'USDT purchase ' else 'USDT sale ' end) || p_qty || ' @ ' || p_rate);
  end if;
  v := watch_apply_delta(mid, 'stock', case when buying then 'receive' else 'post' end,
    case when buying then p_qty else -p_qty end, 0, p_op, null, null, case when buying then p_rate end);
  select * into strict snap from tracker_snapshots where user_id = owner and not is_cleared for update;
  movement := jsonb_strip_nulls(jsonb_build_object('id', 'watch:' || p_op, 'ts', stamp, 'createdAt', stamp,
    'amountUSDT', p_qty, 'counterpartyName', 'Luxury Watches', 'refPriceQAR', p_rate,
    'kind', case when buying then 'watch_in' else 'watch_out' end));
  projected := snap.state || jsonb_build_object('watchFundingCursor', v,
    'usdtTransfers', coalesce(snap.state->'usdtTransfers', '[]') || jsonb_build_array(movement));
  update tracker_snapshots set state = projected, updated_at = clock_timestamp(), write_generation = snap.write_generation + 1
    where user_id = snap.user_id and write_generation = snap.write_generation and not is_cleared;
  if not found then raise exception 'Stock write failed'; end if;
  perform set_config('watch.projection', '', true);
  return jsonb_build_object('revision', v, 'replayed', false);
end $$;

revoke all on function public.watch_cash_overview(), public.watch_cash_add_account(text, text, text),
  public.watch_cash_record(text, text, text, numeric, text), public.watch_cash_transfer(text, text, text, numeric, numeric),
  public.watch_usdt_stock_move(uuid, text, numeric, numeric, text) from public, anon;
grant execute on function public.watch_cash_overview(), public.watch_cash_add_account(text, text, text),
  public.watch_cash_record(text, text, text, numeric, text), public.watch_cash_transfer(text, text, text, numeric, numeric),
  public.watch_usdt_stock_move(uuid, text, numeric, numeric, text) to authenticated;
