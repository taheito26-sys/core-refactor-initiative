import type { WatchItem } from './watch-inventory';
import { supabase } from '@/integrations/supabase/client';

export type Leg = {
  source: string;
  amount: string;
  rate: string;
  reference: string;
  pending: boolean;
  fee: boolean;
  hold?: string;
};
export type Payment = {
  id: string;
  source: string;
  currency: string;
  amount: number;
  rate: number;
  value_qar: number;
  is_fee: boolean;
  reference: string | null;
  status: 'pending' | 'cleared' | 'cancelled';
  funding_op: string | null;
};
export type Deal = {
  id: string;
  side: 'buy' | 'sell';
  watch_id: string;
  party: string;
  version: number;
  deal_date: string;
  location_id: string;
  delivery_location_id: string | null;
  currency: string;
  price: number;
  total_qar: number;
  paid_qar: number;
  cost_qar: number | null;
  fee_qar: number;
  profit_qar: number | null;
  delivered_at: string | null;
  credit_terms: string | null;
  payments: Payment[];
  exchange_id?: string | null;
  exchange_mode?: 'swap' | 'linked' | null;
  trade_in_qar?: number;
  failed_at?: string | null;
  failure_reason?: string | null;
  reversed_at?: string | null;
  reversal_reason?: string | null;
  return_location_id?: string | null;
};
export type DealBook = {
  contactLinks?: Record<string, string>;
  contacts?: import('./watch-directory').Contact[];
  deals: Deal[];
  bankSources: string[];
  buyers: { id: string; name: string; key: string | null }[];
};
export type Receipt = {
  watchId?: string;
  id: string;
  merchant: string;
  date: string;
  brand: string;
  model: string;
  reference: string;
  price: number;
  currency: string;
  total: number;
  paid: number;
  delivered: string | null;
  returned?: string | null;
  tradeIn?: number;
  receipts: { id: string; date: string; amount: number; currency: string; value: number }[];
};

async function rpc<T>(name: string, args = {}) {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error)
    throw new Error(
      error.code === '23505' ? 'This payment reference or deal is already recorded.' : error.message,
    );
  return data as T;
}

export const readReconciliation = () => rpc<import('./watch-reports').Reconciliation>('watch_reconciliation');
export const readDeals = () => rpc<DealBook>('watch_deal_book');
export const readReceipts = () => rpc<Receipt[]>('my_watch_receipts');
export const postDeal = (op: string, revision: number, payload: object) =>
  rpc<string>(
    'action' in payload && ['swap', 'linked', 'fail', 'return'].includes(String(payload.action))
      ? 'watch_agreement'
      : 'record_watch_deal',
    { op, expected_revision: revision, payload },
  );

export const fmt = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 8 });
export const qar = (value: number) =>
  value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' QAR';

// Match PostgreSQL numeric rounding for positive decimal inputs in the preview.
export function cents(amount: string, rate: string) {
  const scaled = (s: string) => {
    if (!/^\d+(?:\.\d{0,8})?$/.test(s)) return 0n;
    const [whole, fraction = ''] = s.split('.');
    return BigInt(whole + fraction.padEnd(8, '0'));
  };
  return Number((scaled(amount) * scaled(rate) + 50000000000000n) / 100000000000000n);
}

export function preview(total: number, legs: Leg[], deal?: Deal) {
  let paid = Math.round((deal?.paid_qar ?? 0) * 100);
  let pending = (deal?.payments ?? [])
    .filter((p) => p.status === 'pending')
    .reduce((sum, p) => sum + Math.round(p.value_qar * 100), 0);
  let fees = 0;
  for (const leg of legs) {
    const value = cents(leg.amount, leg.rate);
    if (leg.fee) fees += value;
    else if (leg.pending) pending += value;
    else paid += value;
  }
  return { paid, pending, fees, due: total - paid, over: paid + pending > total };
}

export function dealTotals(deals: Deal[]) {
  const active = deals.filter((d) => !d.reversed_at);
  const delivered = new Set(active.filter((d) => d.side === 'sell' && d.delivered_at).map((d) => d.watch_id));
  const totals = { cost: 0, payable: 0, receivable: 0, profit: 0 };
  for (const d of active) {
    if (d.side === 'buy') {
      totals.payable += d.total_qar - d.paid_qar;
      if (d.delivered_at && !delivered.has(d.watch_id)) totals.cost += d.total_qar + d.fee_qar;
    } else {
      totals.receivable += d.total_qar - d.paid_qar;
      totals.profit += d.profit_qar ?? 0;
    }
  }
  return totals;
}

export const watchName = (w: WatchItem) =>
  [w.brand, w.model, w.serial_number || w.reference || w.id.slice(0, 8)].join(' · ');
