-- Cash hub for the Luxury Watches workspace: merchant-set conversion rates between currencies, and cash
-- entries that carry a category and a link to the watch, deal or contact they belong to. Deal payments and
-- shipping fees are linked automatically from the records that produced them.

create table public.watch_cash_rates (
  merchant_id text not null,
  currency text not null check (currency in ('USDT', 'USD', 'AED', 'SAR', 'EGP')),
  qar_per_unit numeric not null check (qar_per_unit > 0 and qar_per_unit < 1e9),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (merchant_id, currency)
);
create table public.watch_cash_tags (
  ledger_id text primary key,
  merchant_id text not null,
  category text check (category in ('capital', 'customer_payment', 'other_income', 'supplier_payment', 'service',
    'shipping', 'authentication', 'insurance', 'commission', 'rent', 'salary', 'other_expense')),
  watch_id uuid references public.watch_items,
  deal_id uuid references public.watch_deals,
  contact_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (merchant_id, contact_id) references public.watch_contacts (merchant_id, id)
);
create index watch_cash_tags_watch on public.watch_cash_tags (merchant_id, watch_id) where watch_id is not null;
create index watch_cash_tags_contact on public.watch_cash_tags (merchant_id, contact_id) where contact_id is not null;
alter table public.watch_cash_rates enable row level security;
alter table public.watch_cash_tags enable row level security;
revoke all on public.watch_cash_rates, public.watch_cash_tags from public, anon, authenticated;

-- States how many QAR one unit of a currency is worth, or the rate between any two currencies. QAR is the
-- pivot: a pair that does not involve QAR needs the destination currency to have a QAR rate already.
create function public.watch_cash_set_rate(p_from text, p_to text, p_rate numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare mid text := watch_dealer_id(); cur text; q numeric; other numeric;
begin
  if mid is null then raise exception 'Watch access required'; end if;
  if p_from is null or p_to is null or p_from = p_to
    or p_from not in ('QAR', 'USDT', 'USD', 'AED', 'SAR', 'EGP') or p_to not in ('QAR', 'USDT', 'USD', 'AED', 'SAR', 'EGP')
    then raise exception 'Invalid currencies'; end if;
  if p_rate is null or p_rate <= 0 or p_rate >= 1e9 then raise exception 'Invalid rate'; end if;
  if p_to = 'QAR' then cur := p_from; q := p_rate;
  elsif p_from = 'QAR' then cur := p_to; q := 1 / p_rate;
  else
    select qar_per_unit into other from watch_cash_rates where merchant_id = mid and currency = p_to;
    if other is null then raise exception 'Set the rate of % against QAR first', p_to; end if;
    cur := p_from; q := p_rate * other;
  end if;
  q := round(q, 10);
  if q <= 0 then raise exception 'Invalid rate'; end if;
  insert into watch_cash_rates(merchant_id, currency, qar_per_unit) values (mid, cur, q)
    on conflict (merchant_id, currency) do update set qar_per_unit = excluded.qar_per_unit, updated_at = clock_timestamp();
  return jsonb_build_object('currency', cur, 'qarPerUnit', q);
end $$;

drop function public.watch_cash_record(text, text, text, numeric, text);
create function public.watch_cash_record(p_op text, p_account text, p_kind text, p_amount numeric, p_note text default null,
  p_category text default null, p_watch uuid default null, p_deal uuid default null, p_contact uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare mid text := watch_dealer_id(); owner uuid := watch_funding_owner(); acct cash_accounts%rowtype;
  lid text := 'wp:' || coalesce(p_op, ''); prior cash_ledger%rowtype; bal numeric;
begin
  if mid is null then raise exception 'Watch access required'; end if;
  if p_op is null or p_op !~ '^[A-Za-z0-9-]{8,64}$' then raise exception 'Invalid operation id'; end if;
  if p_kind is null or p_kind not in ('deposit', 'withdrawal') then raise exception 'Invalid entry type'; end if;
  if p_amount is null or p_amount <= 0 or p_amount >= 1e12 or p_amount <> round(p_amount, 2) then raise exception 'Invalid amount'; end if;
  if p_category is not null and p_category not in ('capital', 'customer_payment', 'other_income', 'supplier_payment', 'service',
    'shipping', 'authentication', 'insurance', 'commission', 'rent', 'salary', 'other_expense') then raise exception 'Invalid category'; end if;
  select * into prior from cash_ledger where id = lid;
  if found then
    if prior.user_id <> owner or prior.account_id <> p_account or prior.amount <> p_amount or prior.type <> p_kind
      then raise exception 'Operation ID reused'; end if;
    return jsonb_build_object('id', lid, 'replayed', true);
  end if;
  if p_watch is not null and not exists(select from watch_items where id = p_watch and merchant_id = mid)
    then raise exception 'Watch unavailable'; end if;
  if p_deal is not null and not exists(select from watch_deals where id = p_deal and merchant_id = mid)
    then raise exception 'Deal unavailable'; end if;
  if p_contact is not null and not exists(select from watch_contacts where id = p_contact and merchant_id = mid)
    then raise exception 'Contact unavailable'; end if;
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
  if p_category is not null or p_watch is not null or p_deal is not null or p_contact is not null then
    insert into watch_cash_tags(ledger_id, merchant_id, category, watch_id, deal_id, contact_id)
      values (lid, mid, p_category, p_watch, p_deal, p_contact);
  end if;
  return jsonb_build_object('id', lid, 'replayed', false);
end $$;

create or replace function public.watch_cash_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare mid text := watch_dealer_id(); owner uuid := watch_funding_owner(); snap tracker_snapshots%rowtype; res jsonb;
begin
  if mid is null then raise exception 'Watch access required'; end if;
  select * into snap from tracker_snapshots where user_id = owner and not is_cleared;
  with led as (
    select l.*, t.category as tag_category, t.watch_id as tag_watch, t.deal_id as tag_deal, t.contact_id as tag_contact,
      p.deal_id as pay_deal, p.is_fee as pay_fee, s.watch_id as ship_watch
    from cash_ledger l
    join cash_accounts a on a.id = l.account_id and a.user_id = owner and a.type in ('hand', 'bank', 'vault')
      and not coalesce(a.is_merchant_account, false)
    left join watch_cash_tags t on t.ledger_id = l.id and t.merchant_id = mid
    left join watch_payments p on p.merchant_id = mid and 'watch:' || p.funding_op = l.id
    left join watch_shipments s on s.merchant_id = mid and 'watch:' || s.fee_op = l.id
    where l.user_id = owner
  ), linked as (
    select led.id, led.account_id, led.contra_account_id, led.ts, led.created_at, led.type, led.direction, led.amount, led.currency, led.note,
      coalesce(led.tag_deal, led.pay_deal) as deal_id,
      coalesce(led.tag_watch, d.watch_id, led.ship_watch) as watch_id,
      coalesce(led.tag_contact, cl.contact_id) as contact_id,
      coalesce(led.tag_category, case when led.pay_fee then 'commission' when led.pay_deal is not null then
        case when d.side = 'sell' then 'customer_payment' else 'supplier_payment' end
        when led.ship_watch is not null then 'shipping' end) as category
    from led
    left join watch_deals d on d.id = coalesce(led.tag_deal, led.pay_deal) and d.merchant_id = mid
    left join watch_contact_links cl on cl.deal_id = d.id and cl.merchant_id = mid
  )
  select jsonb_build_object(
    'merchantId', mid,
    'enrolled', exists(select from watch_funding_books where merchant_id = mid and user_id = owner),
    'usdtStock', coalesce(watch_stock_quantity(snap.state), 0),
    'rates', coalesce((select jsonb_object_agg(r.currency, jsonb_build_object('qarPerUnit', r.qar_per_unit, 'updatedAt', r.updated_at))
      from watch_cash_rates r where r.merchant_id = mid), '{}'),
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
        'ts', e.ts, 'type', e.type, 'direction', e.direction, 'amount', e.amount, 'currency', e.currency, 'note', e.note,
        'category', e.category, 'watchId', e.watch_id, 'dealId', e.deal_id, 'contactId', e.contact_id)
        order by e.ts desc, e.created_at desc)
      from (select * from linked order by ts desc, created_at desc limit 200) e), '[]'),
    'flows', coalesce((
      select jsonb_agg(jsonb_build_object('watchId', f.watch_id, 'contactId', f.contact_id, 'currency', f.currency,
        'inflow', f.inflow, 'outflow', f.outflow))
      from (select watch_id, contact_id, currency,
              sum(case when direction = 'in' then amount else 0 end) as inflow,
              sum(case when direction = 'out' then amount else 0 end) as outflow
            from linked where (watch_id is not null or contact_id is not null)
            group by watch_id, contact_id, currency) f), '[]'),
    'watches', coalesce((
      select jsonb_agg(jsonb_build_object('id', w.id, 'label', trim(w.brand || ' ' || w.model || coalesce(' · ' || w.reference, '')),
        'status', w.status) order by w.created_at desc)
      from (select * from watch_items where merchant_id = mid and status <> 'archived' order by created_at desc limit 300) w), '[]'),
    'deals', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'side', d.side, 'party', d.party, 'watchId', d.watch_id,
        'label', trim(w.brand || ' ' || w.model), 'dealDate', d.deal_date, 'totalQar', d.total_qar, 'paidQar', d.paid_qar)
        order by d.deal_date desc, d.created_at desc)
      from (select * from watch_deals where merchant_id = mid and reversed_at is null and failed_at is null
            order by deal_date desc, created_at desc limit 300) d
      join watch_items w on w.id = d.watch_id), '[]'),
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.kind) order by c.name)
      from watch_contacts c where c.merchant_id = mid and c.active), '[]'))
  into res;
  return res;
end $$;

revoke all on function public.watch_cash_set_rate(text, text, numeric),
  public.watch_cash_record(text, text, text, numeric, text, text, uuid, uuid, uuid) from public, anon;
grant execute on function public.watch_cash_set_rate(text, text, numeric),
  public.watch_cash_record(text, text, text, numeric, text, text, uuid, uuid, uuid) to authenticated;
