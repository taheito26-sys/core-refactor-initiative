-- No backfill. Only a database operator can bind the single owner or unlock writes.
begin;
create schema raseed_agent;
revoke all on schema raseed_agent from public, anon, authenticated;
create table raseed_agent.config (
 singleton boolean primary key default true check(singleton),
 owner_id uuid not null references auth.users(id) on delete cascade,
 gateway_hash text not null check(gateway_hash ~ '^[0-9a-f]{64}$'),
 journal_gap boolean not null default false,
 allow_writes boolean not null default false
);
create table raseed_agent.tokens (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null,
 digest text unique not null check(digest ~ '^[0-9a-f]{64}$'),
 writable boolean not null, expires_at timestamptz not null, revoked_at timestamptz
);
create table raseed_agent.audit (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null, token_id uuid,
 at timestamptz not null default clock_timestamp(), endpoint text not null, scope text not null,
 reference text, request_key text, status int not null default 503
);
create index on raseed_agent.audit(owner_id,at desc);
create table raseed_agent.buckets (bucket text primary key, minute bigint not null, hits int not null);
create table raseed_agent.actions (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null, token_id uuid not null,
 request_key text not null, fingerprint text not null, preview jsonb not null, patch jsonb not null,
 version text not null, expires_at timestamptz not null default clock_timestamp()+interval '10 minutes',
 status text not null default 'pending', unique(owner_id,request_key)
);
create table raseed_agent.events (
 id bigint generated always as identity primary key, owner_id uuid not null, at timestamptz not null default clock_timestamp(),
 kind text not null, trade_id text not null, reference text
);
create index on raseed_agent.events(owner_id,at,id);
revoke all on all tables in schema raseed_agent from public,anon,authenticated;

-- Compare by identity, not the editable date of the trade or payment.
create function raseed_agent.journal() returns trigger language plpgsql security definer
set search_path=pg_catalog,raseed_agent as $$
declare previous jsonb := case when tg_op='UPDATE' then old.state else '{}'::jsonb end;
begin
 if not exists(select from config where owner_id=new.user_id) then return new; end if;
 if previous->'trades' is distinct from new.state->'trades' then
   insert into events(owner_id,kind,trade_id,reference)
   with a as (select x->>'id' k,x from jsonb_array_elements(previous->'trades') x),
        b as (select y->>'id' k,y from jsonb_array_elements(new.state->'trades') y)
   select new.user_id,case when y->>'voided'='true' or y->>'approvalStatus'='cancelled' then 'voided'
        when x is null then 'registered' else 'updated' end,b.k,y->>'exchangeOrderNumber'
   from b left join a using(k) where x is distinct from y and b.k is not null;
 end if;
 if previous->'customerLoans' is distinct from new.state->'customerLoans' then
   insert into events(owner_id,kind,trade_id)
   with a as (select x->>'id' k,x from jsonb_array_elements(previous->'customerLoans') x),
        b as (select y->>'id' k,y from jsonb_array_elements(new.state->'customerLoans') y)
   select new.user_id,'repayment_changed',coalesce(y,x)->>'tradeId'
   from b full join a using(k) where coalesce(y,x)->>'tradeId' is not null
     and coalesce(x->'repayments','[]') is distinct from coalesce(y->'repayments','[]');
 end if;
 return new;
exception when others then
 -- A malformed legacy record must not stop the tracker from saving.
 update config set journal_gap=true where owner_id=new.user_id;
 return new;
end $$;
create trigger raseed_order_events after insert or update of state on public.tracker_snapshots
 for each row execute function raseed_agent.journal();

create function raseed_agent.allow_call(k text, ceiling int) returns boolean language sql
set search_path=pg_catalog,raseed_agent as $$
 insert into buckets values(k,floor(extract(epoch from clock_timestamp())/60),1)
 on conflict(bucket) do update set minute=excluded.minute,
 hits=case when buckets.minute=excluded.minute then buckets.hits+1 else 1 end
 returning hits<=ceiling
$$;

-- Operator secret and per-request token digest are both required. Never accept a caller-selected owner.
create function public.raseed_agent_call(p jsonb) returns jsonb language plpgsql security definer
set search_path=pg_catalog,raseed_agent as $$
declare
 cfg config; t tokens; a audit; act actions; op text:=p->>'op'; u uuid;
 s public.tracker_snapshots; mid text; result jsonb; watermark timestamptz;
begin
 select * into cfg from config;
 if not found or length(coalesce(current_setting('request.headers',true)::jsonb->>'x-raseed-gateway',''))<32 or encode(sha256(convert_to(coalesce(current_setting('request.headers',true)::jsonb->>'x-raseed-gateway',''),'UTF8')),'hex')
   is distinct from cfg.gateway_hash then raise exception 'disabled'; end if;
 u:=cfg.owner_id;
 select * into t from tokens where owner_id=u and digest=p->>'digest' and revoked_at is null and expires_at>clock_timestamp() for share;
 if op='begin' then
   insert into audit(owner_id,token_id,endpoint,scope,reference,request_key)
   values(u,t.id,p->>'endpoint',p->>'scope',p->>'reference',p->>'key') returning * into a;
   if not allow_call(coalesce(t.id::text,'invalid:'||(p->>'bucket')),60) then a.status:=429;
   elsif t.id is null then a.status:=401;
   elsif not exists(select from public.profiles where user_id=u and status='approved') then a.status:=403;
   elsif a.scope='orders:write' and not (cfg.allow_writes and t.writable) then a.status:=403;
   else return jsonb_build_object('ticket',a.id,'write',cfg.allow_writes and t.writable); end if;
   update audit set status=a.status where id=a.id;
   return jsonb_build_object('status',a.status);
 end if;
 select * into a from audit where owner_id=u and id=(p->>'ticket')::uuid and token_id=t.id
  and at>clock_timestamp()-interval '60 seconds' and status=503 for update;
 if not found then return '{"status":401}'; end if;
 if op='finish' then
   update audit set status=(p->>'status')::int,reference=coalesce(p->>'reference',reference) where id=a.id;
   return '{}'::jsonb;
 end if;
 if not exists(select from public.profiles where user_id=u and status='approved') then return '{"status":403}'; end if;
 if a.scope='orders:write' then
   if not (cfg.allow_writes and t.writable) then return '{"status":403}'; end if;
   perform pg_advisory_xact_lock(hashtextextended(u::text||a.request_key,0));
   select * into act from actions where owner_id=u and request_key=a.request_key;
   if found then
     if act.fingerprint<>p->>'fingerprint' or act.token_id<>t.id then return '{"status":409}'; end if;
     return jsonb_build_object('action',case when act.status='pending' and act.expires_at<=clock_timestamp()
       then 'expired' else act.status end,'id',act.id,'preview',act.preview);
   end if;
   if op='stage' then
     insert into actions(owner_id,token_id,request_key,fingerprint,preview,patch,version,status)
     values(u,t.id,a.request_key,p->>'fingerprint',p->'preview',p->'patch',p->>'version',case when p->'patch'->>'kind'='already_registered' then 'already_registered' else 'pending' end) returning * into act;
     return jsonb_build_object('action',act.status,'id',act.id,'preview',act.preview);
   end if;
 end if;
 select * into s from public.tracker_snapshots where user_id=u for share;
 if not found or s.is_cleared then return '{"status":409}'; end if;
 if op='changes' then
   if cfg.journal_gap then return '{"status":409}'; end if;
   watermark:=coalesce((p->>'until')::timestamptz,clock_timestamp());
   return jsonb_build_object('watermark',watermark,'items',coalesce((select jsonb_agg(row_to_json(e)) from
     (select id::text as id,at,kind,trade_id as "orderId",reference from events
      where owner_id=u and at>=(p->>'since')::timestamptz and at<=watermark and id>(p->>'after')::bigint
      order by events.id limit least(101,(p->>'take')::int)) e),'[]'));
 end if;
 if op<>'read' then return '{"status":400}'; end if;
 select merchant_id into mid from public.merchant_profiles where user_id=u and status='active';
 result:=jsonb_build_object('checksum',encode(sha256(convert_to(s.state::text,'UTF8')),'hex'),'version',s.updated_at::text,'generation',s.write_generation,'merchant',mid,
  'funded',exists(select from public.watch_funding_books where user_id=u),
  'state',(select jsonb_object_agg(key,value) from jsonb_each(s.state) where key in
     ('trades','batches','customers','customerLoans','usdtTransfers','deletedTradeIds','deletedLoanIds','deletedRepaymentIds','deletedCustomerIds')),
  'deals',(select jsonb_agg(to_jsonb(d)) from public.merchant_deals d where d.created_by=u),
  'agreements',(select jsonb_agg(to_jsonb(g)) from public.profit_share_agreements g
    join public.merchant_relationships r on r.id=g.relationship_id where mid in(r.merchant_a_id,r.merchant_b_id)
    and exists(select from public.merchant_deals d where d.relationship_id=r.id and d.created_by=u)),
  'exchange',(select jsonb_agg(to_jsonb(e)) from
    (select o.id,o.order_number,o.total,o.price,o.amount,o.fiat,o.status,o.counterparty,o.order_time,o.dismissed_at,
       o.linked_entity_id, (select jsonb_agg(l.entity_id) from public.exchange_p2p_order_links l
          where l.order_id=o.id and l.entity_type='trade') links
     from public.exchange_p2p_orders o where o.user_id=u and o.exchange='binance' and o.side='sell' and o.asset='USDT'
       and (p->>'suffix' is null or right(o.order_number,length(p->>'suffix'))=p->>'suffix')) e));
 if octet_length(result::text)>16000000 then return '{"status":413}'; end if;
 return result;
end $$;
revoke all on function public.raseed_agent_call(jsonb) from public,anon,authenticated;
grant execute on function public.raseed_agent_call(jsonb) to anon;

-- Only the authenticated owner can rotate credentials or execute a reviewed
-- action. The agent never supplies a replacement snapshot to this function.
create function public.raseed_agent_owner(p jsonb) returns jsonb language plpgsql security definer
set search_path=pg_catalog,raseed_agent as $$
declare
 cfg config; u uuid:=auth.uid(); op text:=p->>'op'; act actions; s public.tracker_snapshots;
 x jsonb; idx int; updated jsonb; item jsonb; eid uuid; ref text;
begin
 select * into cfg from config where owner_id=u;
 if not found or not exists(select from public.profiles where user_id=u and status='approved') then
   raise exception 'not authorized'; end if;
 if op in ('rotate','revoke') then
   perform pg_advisory_xact_lock(hashtextextended(u::text,0));
   update tokens set revoked_at=clock_timestamp() where owner_id=u and revoked_at is null;
   if op='rotate' then
     if not cfg.allow_writes and p->>'write'='true' then raise exception 'disabled'; end if;
     insert into tokens(owner_id,digest,writable,expires_at)
      values(u,p->>'digest',cfg.allow_writes and coalesce((p->>'write')::boolean,false),clock_timestamp()+interval '90 days');
   end if;
 elsif op in ('reject','apply') then
   select * into strict act from actions where owner_id=u and id=(p->>'id')::uuid
      and status='pending' and expires_at>clock_timestamp() for update;
   if op='reject' then update actions set status='rejected' where id=act.id;
   else
     if not cfg.allow_writes or not exists(select from tokens where id=act.token_id and owner_id=u
        and writable and revoked_at is null and expires_at>clock_timestamp() for share)
        or exists(select from public.watch_funding_books where user_id=u) then raise exception 'disabled'; end if;
     select * into strict s from public.tracker_snapshots where user_id=u and not is_cleared for update;
     if s.updated_at<>act.version::timestamptz or s.write_generation<>(act.patch->>'generation')::bigint
       or encode(sha256(convert_to(s.state::text,'UTF8')),'hex')<>act.patch->>'checksum'
       then raise exception 'refresh required'; end if;
     updated:=s.state;
     item:=act.patch->'item';
     if exists(select from public.customer_merchant_connections c
       join public.merchant_profiles m on m.merchant_id=c.merchant_id
       where m.user_id=u and c.merchant_customer_id=act.preview->'order'->>'buyerId' and c.status<>'blocked')
       then raise exception 'connected buyer requires app'; end if;
     if act.patch->>'kind'='register' then
       eid:=(act.patch->>'exchangeId')::uuid;
       ref:=item->>'exchangeOrderNumber';
       perform from public.exchange_p2p_orders where user_id=u and exchange='binance' and id=eid and order_number=ref
        and side='sell' and asset='USDT' and fiat='QAR' and dismissed_at is null
        and counterparty is not distinct from (item->>'exchangeCounterparty') and status=act.patch->>'exchangeStatus' and amount=(item->>'amountUSDT')::numeric
        and total=(act.patch->>'total')::numeric and order_time=(act.patch->>'time')::timestamptz for update;
       if not found or exists(select from jsonb_array_elements(updated->'trades') tr
          where tr->>'exchangeOrderNumber'=ref and tr->>'voided' is distinct from 'true'
             and coalesce(tr->>'approvalStatus','') not in ('cancelled','rejected')) then raise exception 'refresh required'; end if;
       updated:=jsonb_set(updated,'{trades}',(updated->'trades')||jsonb_build_array(item));
       insert into public.exchange_p2p_order_links(order_id,entity_type,entity_id,allocated_amount,customer_label)
         values(eid,'trade',item->>'id',(item->>'amountUSDT')::numeric,act.preview->'order'->>'buyer');
       update public.exchange_p2p_orders set linked_entity_type='trade',linked_entity_id=item->>'id',linked_at=now()
         where user_id=u and id=eid;
     elsif act.patch->>'kind'='void' then
       select n-1,v into strict idx,x from jsonb_array_elements(updated->'trades') with ordinality z(v,n)
          where v->>'id'=item->>'id';
       updated:=jsonb_set(updated,array['trades',idx::text],x||'{"voided":true,"approvalStatus":"cancelled"}'::jsonb);
       if act.patch->>'loanId' is not null then
          updated:=jsonb_set(updated,'{customerLoans}',coalesce((select jsonb_agg(l) from jsonb_array_elements(updated->'customerLoans') l
             where l->>'id'<>act.patch->>'loanId'),'[]'));
          updated:=jsonb_set(updated,'{deletedLoanIds}',coalesce(updated->'deletedLoanIds','[]')||jsonb_build_array(act.patch->>'loanId'));
       end if;
     elsif act.patch->>'kind'='repayment' then
       select n-1,v into strict idx,x from jsonb_array_elements(updated->'customerLoans') with ordinality z(v,n)
         where v->>'id'=item->>'id';
       updated:=jsonb_set(updated,array['customerLoans',idx::text],item);
     else raise exception 'invalid action'; end if;
     if public.save_tracker_snapshot_if_newer(u,updated,clock_timestamp(),s.write_generation+1,false) is not true then
       raise exception 'refresh required'; end if;
     update actions set status='applied' where id=act.id;
   end if;
 elsif op<>'list' then raise exception 'invalid action'; end if;
 if op<>'list' then
   insert into audit(owner_id,endpoint,scope,reference,request_key,status)
     values(u,'owner/'||op,'owner',act.preview->'order'->>'orderNumber',act.request_key,200);
 end if;
 return jsonb_build_object('writes',cfg.allow_writes,
  'token',(select jsonb_build_object('expires',expires_at,'write',writable and cfg.allow_writes)
     from tokens where owner_id=u and revoked_at is null and expires_at>clock_timestamp() limit 1),
  'requests',(select jsonb_agg(jsonb_build_object('id',a.id,'preview',a.preview,'expires',a.expires_at))
      from actions a join tokens t on t.id=a.token_id where a.owner_id=u and t.revoked_at is null and t.expires_at>clock_timestamp()
       and a.status='pending' and a.expires_at>clock_timestamp()),
  'audit',(select jsonb_agg(to_jsonb(r)) from (select at,endpoint,scope,reference,request_key,status from audit
      where owner_id=u order by at desc limit 100) r));
end $$;
revoke all on function public.raseed_agent_owner(jsonb) from public,anon,authenticated;
grant execute on function public.raseed_agent_owner(jsonb) to authenticated;
commit;
