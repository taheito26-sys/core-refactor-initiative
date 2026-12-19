import { supabase } from '@/integrations/supabase/client';
import type { watchBalances } from './watch-balances';

export type FundingHold = { id: string; watchId: string; source: string; amount: number };
export type FundingStatus = {
  pilot: boolean;
  revision: number | null;
  openedAt: string | null;
  accounts: { name: string; source: string; currency: string; balance: number; held: number }[];
  holds: FundingHold[];
};
type Balances = ReturnType<typeof watchBalances>;

export function fundingSources(data: Balances) {
  return [
    { source: 'stock', currency: 'USDT', name: 'USDT', balance: Number(data.usdt.toFixed(8)) },
    ...data.accounts.filter(a => a.currency !== 'USDT' && ['bank', 'hand', 'vault'].includes(a.type))
      .map(a => ({ source: 'cash:' + a.id, name: a.name, currency: a.currency, balance: a.amount })),
  ];
}

/** USDT received from another merchant lives in its own enrolled account, never in Stock or the cash ledger totals. */
export const isMerchantTransferAccount = (account: { source: string; currency: string }) =>
  account.source !== 'stock' && account.currency === 'USDT';

export function fundingMatches(data: Balances, status: FundingStatus) {
  const sources = fundingSources(data);
  const accounts = status.accounts.filter(account => !isMerchantTransferAccount(account));
  return status.revision !== null && sources.length === accounts.length &&
    accounts.every(account => sources.some(s => s.source === account.source &&
      s.currency === account.currency && s.balance === account.balance &&
      account.held >= 0 && account.balance >= account.held));
}

// Shared transport boundary until the generated schema includes the pilot RPCs.
async function fundingRpc<T>(name: string, args: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}

/**
 * Credits any USDT a merchant has sent since the last look. The server writes each transfer once,
 * keyed by its request id, so calling this on every refresh, device or tab is safe. A failed sync
 * must never hide the balances that are already correct.
 */
export async function syncMerchantUsdt() {
  try {
    await fundingRpc('watch_sync_merchant_usdt', {});
  } catch {
    /* The next refresh tries again. */
  }
}

export async function readFunding() {
  await syncMerchantUsdt();
  return fundingRpc<FundingStatus>('watch_funding_status', {});
}

// The server computes the opening balances itself. Nobody reviews them, so none are asserted.
export function openFunding(_data: Balances, generation: number) {
  return fundingRpc<number>('open_watch_funding', { expected_generation: generation, expected_balances: null });
}

type Movement = { op: string; revision: number; watchId: string; source: string; amount: number } & (
  | { kind: 'reserve' }
  | { kind: 'release'; hold: string }
);

// Posting and receipts go through record_watch_deal. Manual actions only manage holds.
export function changeFunding(movement: Movement) {
  return fundingRpc<number>('watch_fund', {
    op: movement.op, expected_revision: movement.revision, kind: movement.kind,
    item: movement.watchId, src: movement.source, qty: movement.amount,
    hold: 'hold' in movement ? movement.hold : null,
    rate: null,
  });
}
