import { getAccountBalance, type CashAccount, type CashLedgerEntry } from '@/lib/tracker-helpers';
import { EXCHANGE_LABELS, type ExchangeBalance } from '@/features/exchanges/types';

/** One row of cash_account_shares: one account of the owner, shared with one connected merchant. */
export interface CashShareRow {
  id?: string;
  owner_merchant_id: string;
  recipient_merchant_id: string;
  account_id: string;
  account_name: string;
  account_type: string;
  currency: string;
  balance: number | string;
  updated_at?: string;
}

export type ShareWrite = Omit<CashShareRow, 'id' | 'updated_at'>;

/** One thing the owner can share: a cash account, or an exchange's USDT balance. */
export interface ShareSource {
  id: string;
  name: string;
  type: string;
  currency: string;
  balance: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Custody accounts hold money that belongs to another merchant, so they are never offered for sharing. */
export function shareableAccounts(accounts: CashAccount[]): CashAccount[] {
  return accounts.filter(a => a.status === 'active' && a.type !== 'merchant_custody');
}

/** The shareable cash accounts, with the balance partners would see. */
export function cashShareSources(accounts: CashAccount[], ledger: CashLedgerEntry[]): ShareSource[] {
  return shareableAccounts(accounts).map(a => ({ id: a.id, name: a.name, type: a.type, currency: a.currency, balance: getAccountBalance(a.id, ledger) }));
}

/**
 * One entry per exchange holding USDT. The balance is spot + funding combined, the same
 * "Exchange Balance" figure the dashboard shows. Virtual ids never touch cash accounts.
 */
export function exchangeShareSources(balances: ExchangeBalance[] | undefined): ShareSource[] {
  const totals = new Map<string, number>();
  for (const b of balances ?? []) {
    if (b.asset !== 'USDT') continue;
    totals.set(b.exchange, (totals.get(b.exchange) || 0) + b.free + b.locked);
  }
  return [...totals].map(([exchange, balance]) => ({
    id: `exchange:${exchange}`,
    name: `${EXCHANGE_LABELS[exchange as keyof typeof EXCHANGE_LABELS] ?? exchange} — USDT`,
    type: 'exchange',
    currency: 'USDT',
    balance: round2(balance),
  }));
}

/** The key of one (merchant, account) pair in the picker. */
export const pairKey = (merchantId: string, accountId: string) => `${merchantId}|${accountId}`;

function writeFor(ownerMerchantId: string, recipient: string, source: ShareSource): ShareWrite {
  return {
    owner_merchant_id: ownerMerchantId,
    recipient_merchant_id: recipient,
    account_id: source.id,
    account_name: source.name,
    account_type: source.type,
    currency: source.currency,
    balance: round2(source.balance),
  };
}

/**
 * What the picker's choice changes. `wanted` is the full set of (merchant, account) pairs the owner
 * wants shared. Rows that no longer appear in it are removed; new pairs are written. Pairs for
 * an account that cannot be shared are ignored.
 */
export function planShareChange(
  ownerMerchantId: string,
  accounts: CashAccount[],
  ledger: CashLedgerEntry[],
  existing: CashShareRow[],
  wanted: Set<string>,
  extraSources: ShareSource[] = [],
): { writes: ShareWrite[]; removeIds: string[] } {
  const usable = new Map([...cashShareSources(accounts, ledger), ...extraSources].map(s => [s.id, s]));
  const have = new Map(existing.map(r => [pairKey(r.recipient_merchant_id, r.account_id), r]));
  const writes: ShareWrite[] = [];
  for (const key of wanted) {
    if (have.has(key)) continue;
    const [recipient, ...rest] = key.split('|');
    const source = usable.get(rest.join('|'));
    if (source) writes.push(writeFor(ownerMerchantId, recipient, source));
  }
  const removeIds = existing.filter(r => !wanted.has(pairKey(r.recipient_merchant_id, r.account_id)) && r.id).map(r => r.id as string);
  return { writes, removeIds };
}

/**
 * Keeps what recipients see in step with the owner's books: a balance, name or currency that
 * changed is rewritten, and a share whose account is gone, closed or now custody is removed.
 */
export function planShareSync(
  ownerMerchantId: string,
  accounts: CashAccount[],
  ledger: CashLedgerEntry[],
  existing: CashShareRow[],
  extraSources: ShareSource[] = [],
): { writes: ShareWrite[]; removeIds: string[] } {
  const usable = new Map([...cashShareSources(accounts, ledger), ...extraSources].map(s => [s.id, s]));
  const writes: ShareWrite[] = [];
  const removeIds: string[] = [];
  for (const row of existing) {
    const source = usable.get(row.account_id);
    if (!source) { if (row.id) removeIds.push(row.id); continue; }
    const next = writeFor(ownerMerchantId, row.recipient_merchant_id, source);
    const changed = Math.abs(Number(row.balance) - Number(next.balance)) >= 0.005
      || row.account_name !== next.account_name || row.currency !== next.currency || row.account_type !== next.account_type;
    if (changed) writes.push(next);
  }
  return { writes, removeIds };
}

export interface ReceivedGroup {
  merchantId: string;
  rows: CashShareRow[];
  totals: { currency: string; amount: number }[];
}

/** Rows shared with me, grouped by the merchant who shares them, biggest accounts first. */
export function groupReceived(rows: CashShareRow[]): ReceivedGroup[] {
  const groups = new Map<string, CashShareRow[]>();
  for (const row of rows) groups.set(row.owner_merchant_id, [...(groups.get(row.owner_merchant_id) || []), row]);
  return [...groups].map(([merchantId, list]) => {
    const sorted = [...list].sort((a, b) => Number(b.balance) - Number(a.balance));
    const totals = new Map<string, number>();
    for (const r of sorted) totals.set(r.currency, (totals.get(r.currency) || 0) + Number(r.balance));
    return { merchantId, rows: sorted, totals: [...totals].map(([currency, amount]) => ({ currency, amount: round2(amount) })) };
  });
}
