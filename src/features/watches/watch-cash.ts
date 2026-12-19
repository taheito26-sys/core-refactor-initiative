import { supabase } from '@/integrations/supabase/client';

export type CashAccountRow = {
  id: string;
  name: string;
  type: 'hand' | 'bank' | 'vault';
  currency: string;
  balance: number;
  held: number;
};
export type CashEntryRow = {
  id: string;
  accountId: string;
  contraAccountId: string | null;
  ts: number;
  type: string;
  direction: 'in' | 'out';
  amount: number;
  currency: string;
  note: string | null;
};
export type CashOverview = {
  merchantId: string;
  enrolled: boolean;
  usdtStock: number;
  accounts: CashAccountRow[];
  entries: CashEntryRow[];
};

async function rpc<T>(name: string, args?: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(name as never, (args ?? {}) as never);
  if (error) throw new Error(error.message);
  return data as T;
}

export const readCashOverview = () => rpc<CashOverview>('watch_cash_overview');
export const addCashAccount = (name: string, type: string, currency: string) =>
  rpc<string>('watch_cash_add_account', { p_name: name, p_type: type, p_currency: currency });
export const recordCash = (op: string, account: string, kind: 'deposit' | 'withdrawal', amount: number, note: string) =>
  rpc('watch_cash_record', { p_op: op, p_account: account, p_kind: kind, p_amount: amount, p_note: note || null });
export const transferCash = (op: string, from: string, to: string, amount: number, received: number) =>
  rpc('watch_cash_transfer', { p_op: op, p_from: from, p_to: to, p_amount: amount, p_to_amount: received });
export const moveUsdtStock = (op: string, direction: 'in' | 'out', qty: number, rate: number, account: string | null) =>
  rpc('watch_usdt_stock_move', { p_op: op, p_direction: direction, p_qty: qty, p_rate: rate, p_account: account });

/** Parses what a merchant typed into a number, or null when it is not a positive amount with at most `places` decimals. */
export function parseAmount(text: string, places = 2): number | null {
  const cleaned = text.replace(/[,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  if (!(value > 0) || value >= 1e12) return null;
  return Math.abs(value - Number(value.toFixed(places))) < 1e-12 ? value : null;
}

export const money = (n: number, digits = 2) => n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits });

/** Cash value of a USDT stock move at the quoted rate, rounded to the cent the server books. */
export const usdtCost = (qty: number, rate: number) => Math.round(qty * rate * 100) / 100;

export function groupByCurrency(accounts: CashAccountRow[]) {
  const totals = new Map<string, number>();
  for (const a of accounts) totals.set(a.currency, (totals.get(a.currency) ?? 0) + a.balance);
  return [...totals.entries()].sort(([a], [b]) => a.localeCompare(b));
}
