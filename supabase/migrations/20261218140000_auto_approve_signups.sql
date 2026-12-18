-- New accounts no longer wait for an administrator: the profile row created at
-- signup is approved immediately, and anyone still waiting is approved now.
-- Rejected and suspended accounts are left as they are.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (user_id, email, status, approved_at)
  values (new.id, coalesce(new.email, ''), 'approved', now())
  on conflict (user_id) do nothing;
  return new;
end;
$$;

update public.profiles
set status = 'approved', approved_at = coalesce(approved_at, now())
where status = 'pending';
