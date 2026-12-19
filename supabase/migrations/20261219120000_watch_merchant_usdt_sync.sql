-- Incoming USDT from another merchant (a custody request addressed to this
-- merchant) becomes spendable watch funding automatically, with no approval
-- step. The credit is an ordinary ledger entry on a dedicated USDT account per
-- sending merchant, enrolled in the funding book, so every existing guard
-- (revision bump, journal event, reconciliation) applies unchanged.
--
-- Idempotency comes from the ledger primary key 'merchant-usdt:<request id>':
-- a refresh, a second device or a repeated call cannot credit a request twice.
create function public.watch_sync_merchant_usdt() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  mid text := watch_dealer_id(); b watch_funding_books%rowtype; r cash_custody_requests%rowtype;
  acct text; sender text; credited int := 0; reversed int := 0; blocked int := 0; stamp bigint;
begin
  if mid is null then raise exception 'Watch access required'; end if;
  select * into b from watch_funding_books where merchant_id = mid and user_id = watch_funding_owner() for update;
  if not found then return jsonb_build_object('enabled', false, 'credited', 0, 'reversed', 0, 'blocked', 0); end if;
  stamp := floor(extract(epoch from clock_timestamp()) * 1000);

  for r in select * from cash_custody_requests q
    where q.custodian_user_id = b.user_id and q.currency = 'USDT' and q.amount > 0
      and q.status in ('pending', 'accepted') and q.created_at >= b.opened_at
      and not exists (select from cash_ledger l where l.id = 'merchant-usdt:' || q.id)
    order by q.created_at, q.id
  loop
    sender := r.requester_merchant_id;
    acct := 'mu:' || substr(md5(b.user_id::text || sender), 1, 16);
    insert into cash_accounts(id, user_id, name, type, currency, status, notes)
      values (acct, b.user_id, 'Merchant USDT · ' || coalesce(
        (select coalesce(nullif(nickname, ''), display_name) from merchant_profiles where merchant_id = sender limit 1), sender),
        'vault', 'USDT', 'active', 'Merchant transfers from ' || sender)
      on conflict (id) do nothing;
    insert into watch_funding_accounts(merchant_id, source, currency, balance, held)
      values (mid, 'cash:' || acct, 'USDT', 0, 0) on conflict do nothing;
    insert into cash_ledger(id, user_id, account_id, ts, type, direction, amount, currency, note,
        linked_entity_id, linked_entity_type)
      values ('merchant-usdt:' || r.id, b.user_id, acct, stamp, 'transfer_in', 'in', r.amount, 'USDT',
        'Merchant USDT transfer from ' || sender || ' · request ' || r.id, r.relationship_id::text,
        case when r.relationship_id is null then null else 'relationship' end);
    credited := credited + 1;
  end loop;

  -- A request withdrawn or countered after it was credited is taken back, but
  -- only while the funds are still unreserved. Spent money is never clawed back.
  for r in select * from cash_custody_requests q
    where q.custodian_user_id = b.user_id and q.currency = 'USDT'
      and q.status in ('rejected', 'cancelled', 'counter_proposed')
      and exists (select from cash_ledger l where l.id = 'merchant-usdt:' || q.id)
      and not exists (select from cash_ledger l where l.id = 'merchant-usdt-reversal:' || q.id)
    order by q.created_at, q.id
  loop
    begin
      insert into cash_ledger(id, user_id, account_id, ts, type, direction, amount, currency, note,
          linked_entity_id, linked_entity_type)
        select 'merchant-usdt-reversal:' || r.id, l.user_id, l.account_id, stamp, 'transfer_out', 'out', l.amount, 'USDT',
          'Reversal of merchant USDT transfer · request ' || r.id, l.linked_entity_id, l.linked_entity_type
        from cash_ledger l where l.id = 'merchant-usdt:' || r.id;
      reversed := reversed + 1;
    exception when others then
      blocked := blocked + 1;
    end;
  end loop;
  return jsonb_build_object('enabled', true, 'credited', credited, 'reversed', reversed, 'blocked', blocked);
end $$;
revoke all on function public.watch_sync_merchant_usdt() from public, anon;
grant execute on function public.watch_sync_merchant_usdt() to authenticated;
