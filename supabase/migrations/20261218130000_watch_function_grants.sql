-- Older watch routines were granted to authenticated but never revoked from the
-- public role, so signed-out callers could execute them (they were still refused
-- inside by the dealer check). Lock them down like the newer routines, whatever
-- overload each one currently has.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'create_watch_location', 'create_watch_item', 'transfer_watch_custody',
      'create_watch_document', 'list_watch_share_recipients',
      'grant_watch_document_share', 'revoke_watch_document_share')
  loop
    execute format('revoke all on function %s from public, anon', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end $$;
