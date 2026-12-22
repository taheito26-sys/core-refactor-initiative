import { supabase } from '@/integrations/supabase/client';
import type { ExchangeDismissReason, ExchangeId, ExchangeP2POrder } from './types';

export async function connectExchange(params: {
  exchange: ExchangeId;
  apiKey: string;
  apiSecret?: string;
  passphrase?: string;
  label?: string;
}) {
  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData?.user) throw new Error('Not signed in');

  const { error } = await supabase.from('exchange_credentials' as any).upsert(
    {
      user_id: userData.user.id,
      exchange: params.exchange,
      api_key: params.apiKey,
      api_secret: params.apiSecret ?? '',
      passphrase: params.passphrase || null,
      label: params.label || null,
    },
    { onConflict: 'user_id,exchange' },
  );
  if (error) throw error;
}

export async function disconnectExchange(exchange: ExchangeId) {
  const { error } = await supabase.from('exchange_credentials' as any).delete().eq('exchange', exchange);
  if (error) throw error;
}

export async function syncExchange(
  exchange: ExchangeId,
  action: 'balances' | 'p2p-orders' | 'all' = 'all',
  /**
   * Explicit P2P history window (Binance only). Omit for the normal rolling
   * trailing-90-days sync; pass a specific month's bounds to pull orders
   * older than that window in on demand -- see useExchangeMonthSync.
   */
  range?: { startTimestamp: number; endTimestamp: number },
) {
  const { data, error } = await supabase.functions.invoke('exchange-sync', {
    body: { exchange, action, ...range },
  });
  if (error) {
    // supabase-js only gives a generic "non-2xx status code" message here;
    // the actual error body is on error.context (the raw Response).
    const context = (error as { context?: Response }).context;
    if (context) {
      try {
        const body = await context.clone().json();
        if (body?.error) throw new Error(body.error);
      } catch {
        // fall through to the generic error below
      }
    }
    throw error;
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

/**
 * Re-reads one Binance P2P order straight from Binance before it is registered
 * again, so a re-registered sale carries the order as it stands now (the full
 * quantity taken, fee included, at the listed price) rather than a stale copy
 * synced under older rules. A one-day window around the order keeps the call
 * small. Returns null when the refresh or the lookup fails; the caller then
 * falls back to the row it already holds.
 */
export async function fetchFreshExchangeOrder(order: { id: string; exchange: ExchangeId; order_time: string | null }): Promise<ExchangeP2POrder | null> {
  if (order.exchange !== 'binance' || !order.order_time) return null;
  try {
    const at = new Date(order.order_time).getTime();
    const day = 24 * 60 * 60 * 1000;
    await syncExchange('binance', 'p2p-orders', { startTimestamp: at - day, endTimestamp: at + day });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await supabase.from('exchange_p2p_orders' as any).select('*').eq('id', order.id).maybeSingle();
    if (error || !data) return null;
    return data as unknown as ExchangeP2POrder;
  } catch {
    return null;
  }
}

export async function markTransfersLinked(
  links: { transferId: string; entityType: 'batch' | 'trade'; entityId: string }[],
) {
  await Promise.all(
    links.map(async ({ transferId, entityType, entityId }) => {
      const { error } = await supabase
        .from('exchange_transfers' as any)
        .update({
          linked_entity_type: entityType,
          linked_entity_id: entityId,
          linked_at: new Date().toISOString(),
        })
        .eq('id', transferId);
      if (error) throw error;
    }),
  );
}

export async function markOrdersLinked(
  links: { orderId: string; entityType: 'batch' | 'trade'; entityId: string }[],
) {
  await Promise.all(links.map((l) => markOrderLinked(l.orderId, l.entityType, l.entityId)));
}

export async function markOrderLinked(orderId: string, entityType: 'batch' | 'trade', entityId: string) {
  const { error } = await supabase
    .from('exchange_p2p_orders' as any)
    .update({ linked_entity_type: entityType, linked_entity_id: entityId, linked_at: new Date().toISOString() })
    .eq('id', orderId);
  if (error) throw error;
}

/**
 * Records one allocation of an exchange P2P order into the tracker, and is
 * safe to call more than once for the same order -- each call adds a split
 * row (e.g. part of the order registered under a second customer) rather
 * than overwriting the previous link. Also refreshes the order's legacy
 * scalar linked_* columns so existing single-link consumers (badges, the
 * exchange inbox) keep seeing it as "linked" once any amount is registered.
 */
export async function addOrderLink(
  orderId: string,
  entityType: 'batch' | 'trade',
  entityId: string,
  allocatedAmount: number,
  customerLabel?: string,
) {
  const { error: linkError } = await supabase
    .from('exchange_p2p_order_links' as any)
    .insert({ order_id: orderId, entity_type: entityType, entity_id: entityId, allocated_amount: allocatedAmount, customer_label: customerLabel || null });
  if (linkError) throw linkError;
  await markOrderLinked(orderId, entityType, entityId);
}

/**
 * Records the fiat, price and buyer of an OKX P2P order. OKX reports none of them,
 * so the merchant enters them. The total is the fiat actually received when the
 * merchant typed it, otherwise it follows from the amount and price.
 */
export async function setOrderSaleDetails(
  order: { id: string; amount: number },
  details: { fiat: string; price: number; customer: string | null; total?: number },
) {
  const { error } = await supabase
    .from('exchange_p2p_orders' as any)
    .update({
      fiat: details.fiat,
      price: details.price,
      total: details.total ?? Number((order.amount * details.price).toFixed(4)),
      counterparty: details.customer?.trim() || null,
    })
    .eq('id', order.id);
  if (error) throw error;
}

/** Marks a Pay/network transfer as "not an order" (e.g. a loan repayment received via Pay) so it stops showing in the exchange inbox without ever being imported as a batch/trade. */
export async function dismissTransfer(transferId: string) {
  const { error } = await supabase
    .from('exchange_transfers' as any)
    .update({ dismissed_at: new Date().toISOString() })
    .eq('id', transferId);
  if (error) throw error;
}

/**
 * Reverses one addOrderLink: removes the split row for this entity and, if
 * the order's legacy "most recent link" pointer still names it, clears that
 * too so single-link consumers stop treating the order as imported.
 */
export async function removeOrderLink(orderId: string, entityId: string) {
  const { error: linkError } = await supabase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .from('exchange_p2p_order_links' as any)
    .delete()
    .eq('order_id', orderId)
    .eq('entity_id', entityId);
  if (linkError) throw linkError;
  const { error } = await supabase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .from('exchange_p2p_orders' as any)
    .update({ linked_entity_type: null, linked_entity_id: null, linked_at: null })
    .eq('id', orderId)
    .eq('linked_entity_id', entityId);
  if (error) throw error;
}

/** Reverses dismissTransfer, e.g. when a borrow/lend tag made from this transfer is undone. */
export async function undismissTransfer(transferId: string) {
  const { error } = await supabase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .from('exchange_transfers' as any)
    .update({ dismissed_at: null })
    .eq('id', transferId);
  if (error) throw error;
}

/**
 * Resolves one exchange record without registering it. Works for both P2P
 * orders and transfers; the reason and note are kept so it can be listed and
 * restored later. An order is dismissed whole, including any part of it that
 * was never registered.
 */
export async function dismissExchangeRecord(
  record: { source: 'order' | 'transfer'; id: string },
  reason: ExchangeDismissReason,
  note?: string,
) {
  const { error } = await supabase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .from((record.source === 'order' ? 'exchange_p2p_orders' : 'exchange_transfers') as any)
    .update({ dismissed_at: new Date().toISOString(), dismiss_reason: reason, dismiss_note: note?.trim() || null })
    .eq('id', record.id);
  if (error) throw error;
}

/** Reverses dismissExchangeRecord: the record goes back to "needs a decision". */
export async function restoreExchangeRecord(record: { source: 'order' | 'transfer'; id: string }) {
  const { error } = await supabase
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .from((record.source === 'order' ? 'exchange_p2p_orders' : 'exchange_transfers') as any)
    .update({ dismissed_at: null, dismiss_reason: null, dismiss_note: null })
    .eq('id', record.id);
  if (error) throw error;
}

/**
 * Asks Binance / OKX directly for one transaction hash (or Pay id) and saves
 * what it finds into the tracker's exchange history, so a record the rolling
 * sync never reached becomes searchable and registrable. Returns how many
 * records were found on that exchange.
 */
export async function lookupExchangeReference(exchange: ExchangeId, reference: string): Promise<number> {
  const { data, error } = await supabase.functions.invoke('exchange-sync', {
    body: { exchange, action: 'lookup', reference },
  });
  if (error) {
    const context = (error as { context?: Response }).context;
    if (context) {
      try {
        const body = await context.clone().json();
        if (body?.error) throw new Error(body.error);
      } catch (inner) {
        if (inner instanceof Error && inner.message) throw inner;
      }
    }
    throw error;
  }
  if (data?.error) throw new Error(data.error);
  return Number(data?.found ?? 0);
}
