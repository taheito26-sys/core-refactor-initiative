-- Personal secret vault. Everything secret is encrypted on the device before it
-- arrives here; these tables only ever hold ciphertext and wrapped keys.

create table if not exists public.secret_vaults (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  iterations integer not null check (iterations >= 600000),
  pass_salt text not null,
  pass_iv text not null,
  pass_wrapped text not null,
  recovery_salt text not null,
  recovery_iv text not null,
  recovery_wrapped text not null,
  created_at timestamptz not null default now()
);

-- Append only: an edit or a delete adds a new version, so nothing saved is ever lost.
create table if not exists public.secret_vault_entries (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  iv text not null,
  data text not null check (length(data) <= 200000),
  created_at timestamptz not null default now()
);

create index if not exists idx_secret_vault_entries_user on public.secret_vault_entries (user_id, created_at);

alter table public.secret_vaults enable row level security;
alter table public.secret_vault_entries enable row level security;

revoke all on public.secret_vaults, public.secret_vault_entries from anon, authenticated;
grant select, insert on public.secret_vaults, public.secret_vault_entries to authenticated;
-- Only the passphrase wrapping can be replaced; the recovery wrapping is permanent.
grant update (pass_salt, pass_iv, pass_wrapped) on public.secret_vaults to authenticated;

create policy "Owner reads vault" on public.secret_vaults for select using (user_id = auth.uid());
create policy "Owner creates vault" on public.secret_vaults for insert with check (user_id = auth.uid());
create policy "Owner changes vault passphrase" on public.secret_vaults for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "Owner reads vault entries" on public.secret_vault_entries for select using (user_id = auth.uid());
create policy "Owner adds vault entries" on public.secret_vault_entries for insert with check (user_id = auth.uid());
