-- TronLink and Trust Wallet join Binance and OKX as sources of balances and transfers.
-- They are watch-only: api_key holds the public address and api_secret stays empty.
do $$
declare
  t text;
begin
  foreach t in array array['exchange_credentials', 'exchange_balances', 'exchange_p2p_orders', 'exchange_transfers', 'exchange_counterparty_map']
  loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_exchange_check');
    execute format(
      'alter table public.%I add constraint %I check (exchange in (''binance'', ''okx'', ''tronlink'', ''trustwallet''))',
      t, t || '_exchange_check');
  end loop;
end $$;
