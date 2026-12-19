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
export type CashLinks = { category: string | null; watchId: string | null; dealId: string | null; contactId: string | null };
export type CashRates = Record<string, { qarPerUnit: number; updatedAt: string }>;
export type CashFlow = { watchId: string | null; contactId: string | null; currency: string; inflow: number; outflow: number };
export type CashWatch = { id: string; label: string; status: string };
export type CashDeal = { id: string; side: 'buy' | 'sell'; party: string; watchId: string; label: string; dealDate: string; totalQar: number; paidQar: number };
export type CashContact = { id: string; name: string; kind: 'customer' | 'supplier' };
export type CashOverview = {
  merchantId: string;
  enrolled: boolean;
  usdtStock: number;
  rates: CashRates;
  accounts: CashAccountRow[];
  entries: (CashEntryRow & Partial<CashLinks>)[];
  flows: CashFlow[];
  watches: CashWatch[];
  deals: CashDeal[];
  contacts: CashContact[];
};

export const MAIN_CURRENCIES = ['QAR', 'AED', 'USDT'] as const;
export const ALL_CURRENCIES = ['QAR', 'AED', 'USDT', 'USD', 'SAR', 'EGP'] as const;
export const INCOME_CATEGORIES = ['capital', 'customer_payment', 'other_income'] as const;
export const EXPENSE_CATEGORIES = ['supplier_payment', 'service', 'shipping', 'authentication', 'insurance', 'commission', 'rent', 'salary', 'other_expense'] as const;

export const CATEGORY_NAMES: Record<string, [string, string]> = {
  capital: ['Capital added', 'رأس مال'],
  customer_payment: ['Customer payment', 'دفعة عميل'],
  other_income: ['Other income', 'إيراد آخر'],
  supplier_payment: ['Supplier payment', 'دفعة مورد'],
  service: ['Service and repair', 'صيانة وإصلاح'],
  shipping: ['Shipping', 'شحن'],
  authentication: ['Authentication', 'توثيق'],
  insurance: ['Insurance', 'تأمين'],
  commission: ['Commission and fees', 'عمولات ورسوم'],
  rent: ['Rent', 'إيجار'],
  salary: ['Salaries', 'رواتب'],
  other_expense: ['Other expense', 'مصروف آخر'],
};

async function rpc<T>(name: string, args?: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(name as never, (args ?? {}) as never);
  if (error) throw new Error(error.message);
  return data as T;
}

export const readCashOverview = () => rpc<CashOverview>('watch_cash_overview');
export const addCashAccount = (name: string, type: string, currency: string) =>
  rpc<string>('watch_cash_add_account', { p_name: name, p_type: type, p_currency: currency });
export type CashTag = { category?: string; watch?: string; deal?: string; contact?: string };
export const recordCash = (op: string, account: string, kind: 'deposit' | 'withdrawal', amount: number, note: string, tag: CashTag = {}) =>
  rpc('watch_cash_record', {
    p_op: op, p_account: account, p_kind: kind, p_amount: amount, p_note: note || null,
    p_category: tag.category || null, p_watch: tag.watch || null, p_deal: tag.deal || null, p_contact: tag.contact || null,
  });
export const setCashRate = (from: string, to: string, rate: number) => rpc('watch_cash_set_rate', { p_from: from, p_to: to, p_rate: rate });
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

// ─── Conversion between currencies, pivoting through QAR ───

/** How many QAR one unit of the currency is worth, or null when the merchant has not set a rate. */
export function qarPerUnit(currency: string, rates: CashRates): number | null {
  if (currency === 'QAR') return 1;
  return rates[currency]?.qarPerUnit ?? null;
}

/** Units of `to` that one unit of `from` buys, or null when either side has no rate. */
export function rateBetween(from: string, to: string, rates: CashRates): number | null {
  const a = qarPerUnit(from, rates);
  const b = qarPerUnit(to, rates);
  return a === null || b === null ? null : a / b;
}

export function convert(amount: number, from: string, to: string, rates: CashRates): number | null {
  const r = rateBetween(from, to, rates);
  return r === null ? null : amount * r;
}

export type Position = { cash: number; stock: number; receivable: number; payable: number; net: number; unpriced: string[] };

/** The business position in one currency: cash, USDT stock, money customers owe and money owed to suppliers. */
export function netPosition(data: Pick<CashOverview, 'accounts' | 'usdtStock' | 'deals' | 'rates'>, base: string): Position {
  const unpriced = new Set<string>();
  const into = (amount: number, from: string) => {
    const v = convert(amount, from, base, data.rates);
    if (v === null) unpriced.add(from);
    return v ?? 0;
  };
  const cash = data.accounts.reduce((sum, a) => sum + into(a.balance, a.currency), 0);
  const stock = into(data.usdtStock, 'USDT');
  let receivable = 0;
  let payable = 0;
  for (const d of data.deals) {
    const open = Math.max(0, d.totalQar - d.paidQar);
    if (d.side === 'sell') receivable += into(open, 'QAR');
    else payable += into(open, 'QAR');
  }
  return { cash, stock, receivable, payable, net: cash + stock + receivable - payable, unpriced: [...unpriced] };
}

export type ObjectCash = { id: string; inflow: number; outflow: number; net: number; unpriced: boolean };

/** Cash that came in and went out for each linked watch or contact, valued in one currency. */
export function flowsBy(flows: CashFlow[], key: 'watchId' | 'contactId', base: string, rates: CashRates): ObjectCash[] {
  const out = new Map<string, ObjectCash>();
  for (const f of flows) {
    const id = f[key];
    if (!id) continue;
    const row = out.get(id) ?? { id, inflow: 0, outflow: 0, net: 0, unpriced: false };
    const i = convert(f.inflow, f.currency, base, rates);
    const o = convert(f.outflow, f.currency, base, rates);
    if (i === null || o === null) row.unpriced = true;
    row.inflow += i ?? 0;
    row.outflow += o ?? 0;
    row.net = row.inflow - row.outflow;
    out.set(id, row);
  }
  return [...out.values()].sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
}
