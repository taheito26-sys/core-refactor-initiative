-- Private, merchant-scoped address book. Contacts never confer login or receipt access.
create table public.watch_contacts (
 id uuid primary key default gen_random_uuid(),
 merchant_id text not null,
 kind text not null check(kind in ('customer','supplier')),
 name text not null check(length(trim(name)) between 1 and 180),
 phone text check(length(phone)<=50), email text check(length(email)<=254),
 city text check(length(city)<=120), notes text check(length(notes)<=2000),
 active boolean not null default true,
 updated_at timestamptz not null default clock_timestamp(),
 unique(merchant_id,id)
);
create unique index watch_contact_unique on public.watch_contacts(merchant_id,kind,lower(name),coalesce(phone,'')) where active;
create table public.watch_contact_links (
 deal_id uuid primary key references public.watch_deals(id),
 merchant_id text not null,contact_id uuid not null,
 foreign key(merchant_id,contact_id) references public.watch_contacts(merchant_id,id)
);
create index watch_link_contact on public.watch_contact_links(merchant_id,contact_id);
alter table public.watch_contacts enable row level security;
alter table public.watch_contact_links enable row level security;
revoke all on public.watch_contacts,public.watch_contact_links from public,anon,authenticated;

create function public.watch_directory() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare mid text:=public.watch_dealer_id();
begin
 if mid is null then raise exception 'Watch access required'; end if;
 return jsonb_build_object(
 'contacts',coalesce((select jsonb_agg(to_jsonb(c)-'merchant_id' order by c.name) from public.watch_contacts c where c.merchant_id=mid),'[]'),
 'links',coalesce((select jsonb_object_agg(l.deal_id,l.contact_id) from public.watch_contact_links l where l.merchant_id=mid),'{}'),
 'locations',coalesce((select jsonb_agg(to_jsonb(l)-'merchant_id' order by l.city,l.name) from public.watch_locations l where l.merchant_id=mid),'[]'));
end $$;

create function public.save_watch_directory(entry jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare mid text:=public.watch_dealer_id(); rid uuid:=(entry->>'id')::uuid;
 k text:=entry->>'kind'; n text:=nullif(trim(entry->>'name'),''); town text:=nullif(trim(entry->>'city'),'');
 enabled boolean:=coalesce((entry->>'active')::boolean,true); stamp timestamptz:=(entry->>'updated_at')::timestamptz;
begin
 if mid is null then raise exception 'Watch access required'; end if;
 if n is null or length(n)>180 then raise exception 'Invalid name'; end if;
 if k='location' then
   if town is null or length(town)>120 then raise exception 'Invalid city'; end if;
   if rid is null then
     return public.create_watch_location(n,town,entry->>'country',entry->>'location_type');
   end if;
   if not enabled and (exists(select from public.watch_items where merchant_id=mid and current_location_id=rid)
     or exists(select from public.watch_shipments where merchant_id=mid and finished_at is null and rid in (origin,destination))
     or exists(select from public.watch_deals where merchant_id=mid and location_id=rid and delivered_at is null and reversed_at is null))
   then raise exception 'Location still in use'; end if;
   update public.watch_locations set name=n,city=town,country=nullif(trim(entry->>'country'),''),
   location_type=entry->>'location_type',active=enabled,updated_at=clock_timestamp()
   where merchant_id=mid and id=rid and updated_at=stamp;
 elsif k in ('customer','supplier') then
   if rid is null then
     insert into public.watch_contacts(merchant_id,kind,name,phone,email,city,notes)
     values(mid,k,n,nullif(trim(entry->>'phone'),''),nullif(trim(entry->>'email'),''),town,nullif(trim(entry->>'notes'),''))
     returning id into rid;
   else
     update public.watch_contacts set name=n,phone=nullif(trim(entry->>'phone'),''),email=nullif(trim(entry->>'email'),''),
       city=town,notes=nullif(trim(entry->>'notes'),''),active=enabled,updated_at=clock_timestamp()
     where merchant_id=mid and id=rid and kind=k and updated_at=stamp;
   end if;
 else raise exception 'Invalid record type';
 end if;
 if not found then raise exception 'Record changed. Refresh and retry'; end if;
 return rid;
end $$;

-- Link inside the original transaction, including each child of an exchange.
-- Existing clients and payment/delivery requests do not supply a contact.
create function public.watch_capture_contact() returns trigger
language plpgsql security definer set search_path='' as $$
declare cid uuid:=(new.payload->>'contactId')::uuid;
begin
 perform 1 from public.watch_contacts c join public.watch_deals d on d.merchant_id=c.merchant_id
 where d.merchant_id=new.merchant_id and d.id=new.deal_id and c.id=cid and c.active
 and c.kind=case d.side when 'sell' then 'customer' else 'supplier' end and c.name=d.party
 for share of c;
 if not found then raise exception 'Contact changed. Refresh and select again'; end if;
 insert into public.watch_contact_links values(new.deal_id,new.merchant_id,cid);
 return new;
end $$;
create trigger watch_capture_contact after insert on public.watch_deal_requests
for each row when (new.payload->>'contactId' is not null and new.payload->>'action' in ('buy','sell'))
execute function public.watch_capture_contact();

create function public.link_watch_contact(deal uuid,contact uuid) returns void
language plpgsql security definer set search_path='' as $$
declare mid text:=public.watch_dealer_id();
begin
 insert into public.watch_contact_links(deal_id,merchant_id,contact_id)
 select d.id,mid,c.id from public.watch_deals d join public.watch_contacts c on c.merchant_id=d.merchant_id
 where d.merchant_id=mid and d.id=deal and c.id=contact and c.active
 and c.kind=case d.side when 'sell' then 'customer' else 'supplier' end;
 if not found then raise exception 'Invalid deal or contact'; end if;
end $$;
revoke all on function public.watch_capture_contact(), public.watch_directory(),public.save_watch_directory(jsonb),public.link_watch_contact(uuid,uuid) from public,anon,authenticated;
grant execute on function public.watch_directory(),public.save_watch_directory(jsonb),public.link_watch_contact(uuid,uuid) to authenticated;
