-- One buyer access check for receipt, document and storage reads. Preserve
-- explicit legacy shares without a portal connection only for prior customers
-- who have no watch sale on that item. A disconnected link is never a fallback.
create function public.watch_can_read_document(doc uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select exists (
    select from watch_documents d
    join watch_document_shares s on s.document_id=d.id and s.merchant_id=d.merchant_id
    join profiles p on p.user_id=s.customer_user_id and p.status='approved'
    left join customer_merchant_connections c on c.merchant_id=d.merchant_id and c.customer_user_id=s.customer_user_id
    where d.id=doc and s.customer_user_id=auth.uid() and s.revoked_at is null
      and (
        (c.status='active' and not exists(select from watch_deals x
          where x.merchant_id=d.merchant_id and x.watch_id=d.watch_id and x.customer_user_id=auth.uid()
            and x.customer_id is not null and x.customer_id is distinct from c.merchant_customer_id))
        or (c.customer_user_id is null and exists(select from customer_orders o
              where o.customer_user_id=auth.uid() and o.merchant_id=d.merchant_id)
            and not exists(select from watch_deals x where x.customer_user_id=auth.uid()
              and x.merchant_id=d.merchant_id and x.watch_id=d.watch_id))
      )
  )
$$;

create function public.watch_can_open_file(path text) returns boolean
language sql stable security definer set search_path=public as $$
  select exists(select from watch_documents d where d.file_path=path and watch_can_read_document(d.id))
$$;
-- Customer metadata goes through the restricted projection, not raw rows with internal notes.
drop policy "Customers view shared watch documents" on public.watch_documents;
alter policy "Customers view active watch shares" on public.watch_document_shares
  using (customer_user_id=auth.uid() and revoked_at is null and public.watch_can_read_document(document_id));
alter policy "Customers view shared watch document files" on storage.objects
  using (bucket_id='watch-documents' and public.watch_can_open_file(name));

create or replace function public.list_shared_watch_documents()
returns table (
  id uuid, watch_id uuid, brand text, model text, reference text,
  document_type text, title text, issuer text, issued_on date,
  file_path text, file_name text, mime_type text, size_bytes integer,
  notes text, shared_at timestamptz
) language sql stable security definer set search_path=public as $$
  select d.id,d.watch_id,w.brand,w.model,w.reference,d.document_type,d.title,d.issuer,d.issued_on,
    d.file_path,d.file_name,d.mime_type,d.size_bytes,null::text,s.created_at
  from watch_documents d join watch_items w on w.id=d.watch_id
    join watch_document_shares s on s.document_id=d.id and s.merchant_id=d.merchant_id
  where s.customer_user_id=auth.uid() and s.revoked_at is null and watch_can_read_document(d.id)
  order by s.created_at desc
$$;

-- A single statement sees one consistent snapshot. No mutation or automatic
-- repair. For the dealer only, compare projections with the journal, custody
-- and recorded consideration, including returns and non-cash trade-in credit.
create function public.watch_reconciliation() returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare mid text:=watch_dealer_id(); b watch_funding_books%rowtype; result jsonb;
begin
  if mid is null then raise exception 'Dealer access required'; end if;
  select * into strict b from watch_funding_books where merchant_id=mid and user_id=watch_funding_owner();
  with ledger as (
    select source,sum(amount) balance,sum(held_delta) held from watch_funding_events
    where merchant_id=mid group by source
  ), cash as (
    select 'cash:'||account_id source,sum(case when direction='in' then amount else -amount end) balance
    from cash_ledger where user_id=b.user_id group by account_id
  ), accounts as (
    select a.source,a.currency,a.balance,a.held,l.balance as journal,l.held as reserved,
      case when a.source='stock' then (select watch_stock_quantity(state) from tracker_snapshots where user_id=b.user_id and not is_cleared)
        else coalesce(c.balance,0) end as tracker
    from watch_funding_accounts a left join ledger l using(source) left join cash c using(source)
    where a.merchant_id=mid
  ), payments as (
    select d.id,d.side,d.paid_qar,d.total_qar,d.fee_qar,d.cost_qar,d.delivered_at,d.reversed_at,
      d.trade_in_qar+coalesce(sum(p.value_qar) filter(where not p.is_fee),0) as settled,
      coalesce(sum(p.value_qar) filter(where p.is_fee),0) as fees,
      count(*) filter(where p.id is not null and (e.operation_id is null or e.watch_id<>d.watch_id
        or e.source<>p.source or e.amount<>case when p.is_fee or d.side='buy' then -p.amount else p.amount end
        or (not p.is_fee and d.reversed_at is not null and (r.operation_id is null or r.amount<>-e.amount or r.source<>p.source)))) as errors
    from watch_deals d left join watch_payments p on p.deal_id=d.id and p.status='cleared'
      left join watch_funding_events e on e.merchant_id=d.merchant_id and e.operation_id=p.funding_op
      left join watch_refunds f on f.payment_id=p.id
      left join watch_funding_events r on r.merchant_id=d.merchant_id and r.operation_id=f.funding_op
    where d.merchant_id=mid group by d.id
  ), invalid_custody as (
    select w.id from watch_items w where w.merchant_id=mid and (
      (w.status='sold') is distinct from exists(select from watch_deals d where d.watch_id=w.id and d.side='sell'
        and d.delivered_at is not null and d.reversed_at is null)
      or (w.status='in_transit') is distinct from (exists(select from watch_shipments sh where sh.watch_id=w.id and sh.finished_at is null)
        or exists(select from watch_deals d where d.watch_id=w.id and d.side='buy' and d.delivered_at is null and d.reversed_at is null))
      or (w.status='in_stock' and w.current_location_id is distinct from
        (select e.to_location_id from watch_custody_events e where e.watch_id=w.id order by e.occurred_at desc,e.created_at desc limit 1))
    )
  )
  select jsonb_build_object(
    'revision',b.revision,'checked',statement_timestamp(),
    'accounts',(select coalesce(jsonb_agg(to_jsonb(a) order by source),'[]') from accounts a),
    'journalGap',(select count(*)<>b.revision or coalesce(max(revision),0)<>b.revision from watch_funding_events where merchant_id=mid),
    'deals',(select coalesce(jsonb_agg(id),'[]') from payments where errors>0 or settled<>paid_qar or fees<>fee_qar),
    'custody',(select coalesce(jsonb_agg(id),'[]') from invalid_custody),
    'margin',(select coalesce(sum(total_qar-cost_qar-fees),0) from payments where side='sell' and delivered_at is not null and reversed_at is null),
    'unassigned',(select count(*) from watch_items where merchant_id=mid and status='in_stock' and current_location_id is null),
    'inTransit',(select count(*) from watch_shipments where merchant_id=mid and finished_at is null)
  ) into result;
  return result;
end $$;

revoke all on function public.watch_can_read_document(uuid),public.watch_can_open_file(text),
  public.list_shared_watch_documents(),public.watch_reconciliation() from public,anon;
grant execute on function public.watch_can_read_document(uuid),public.watch_can_open_file(text),
  public.list_shared_watch_documents(),public.watch_reconciliation() to authenticated;


create or replace function public.my_watch_receipts() returns jsonb
language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',d.id,'watchId',w.id,'merchant',d.merchant_id,'date',d.deal_date,'brand',w.brand,'model',w.model,'reference',w.reference,
    'price',d.price,'currency',d.currency,'total',d.total_qar,'paid',d.paid_qar,'delivered',d.delivered_at,
    'returned',d.reversed_at,'tradeIn',d.trade_in_qar,'receipts',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'date',p.cleared_at,'value',p.value_qar,
      'amount',p.amount,'currency',p.currency) order by p.cleared_at)
      from watch_payments p where p.deal_id=d.id and p.status='cleared' and not p.is_fee),'[]'))
    order by d.created_at desc),'[]')
  from watch_deals d join watch_items w on w.id=d.watch_id
  where d.side='sell' and d.customer_user_id=auth.uid() and exists(select from profiles where user_id=auth.uid() and status='approved') and exists(select from customer_merchant_connections c
    where c.customer_user_id=auth.uid() and c.merchant_id=d.merchant_id and c.status='active'
      and (d.customer_id is null or c.merchant_customer_id=d.customer_id))
$$;
