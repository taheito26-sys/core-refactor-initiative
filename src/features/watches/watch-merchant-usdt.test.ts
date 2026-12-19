import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CashAccount, CashLedgerEntry, TrackerState } from '@/lib/tracker-helpers';

const rpc = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock('./useWatchAccess', () => ({ checkWatchAccess: vi.fn() }));

import { fundingMatches, isMerchantTransferAccount, readFunding, syncMerchantUsdt, type FundingStatus } from './watch-funding';
import { watchBalances } from './watch-balances';

const balances = () => {
  const accounts = [{ id: 'q1', name: 'Cash', type: 'hand', currency: 'QAR', status: 'active', createdAt: 1 }] as CashAccount[];
  const ledger = [{ id: 'l1', ts: 1, type: 'opening', accountId: 'q1', direction: 'in', amount: 5000, currency: 'QAR' }] as CashLedgerEntry[];
  return watchBalances({ batches: [{ id: 'a', initialUSDT: 1000, buyPriceQAR: 3.65, ts: 1 }] } as unknown as Partial<TrackerState>, accounts, ledger);
};
const status = (extra: FundingStatus['accounts'] = []): FundingStatus => ({
  pilot: true, revision: 3, openedAt: null, holds: [],
  accounts: [
    { source: 'stock', name: 'USDT', currency: 'USDT', balance: 1000, held: 0 },
    { source: 'cash:q1', name: 'Cash', currency: 'QAR', balance: 5000, held: 0 },
    ...extra,
  ],
});
const transfer = { source: 'cash:mu:abc', name: 'Merchant USDT · Bravo', currency: 'USDT', balance: 750.5, held: 0 };

describe('merchant USDT in the watch funding book', () => {
  beforeEach(() => rpc.mockReset());

  it('recognises a merchant-transfer account and never confuses it with Stock or cash', () => {
    expect(isMerchantTransferAccount(transfer)).toBe(true);
    expect(isMerchantTransferAccount(status().accounts[0])).toBe(false);
    expect(isMerchantTransferAccount(status().accounts[1])).toBe(false);
  });

  it('keeps the books reconciled when incoming merchant USDT adds an account', () => {
    const data = balances();
    expect(fundingMatches(data, status())).toBe(true);
    expect(fundingMatches(data, status([transfer]))).toBe(true);
    expect(fundingMatches(data, { ...status([transfer]), accounts: status([transfer]).accounts.map(a => a.source === 'stock' ? { ...a, balance: 999 } : a) })).toBe(false);
  });

  it('asks the server to credit incoming transfers before every balance read, with no confirmation argument', async () => {
    rpc.mockResolvedValueOnce({ data: { credited: 1 }, error: null }).mockResolvedValueOnce({ data: status([transfer]), error: null });
    const result = await readFunding();
    expect(rpc.mock.calls.map(c => c[0])).toEqual(['watch_sync_merchant_usdt', 'watch_funding_status']);
    expect(rpc.mock.calls[0][1]).toEqual({});
    expect(result.accounts.some(isMerchantTransferAccount)).toBe(true);
  });

  it('still shows the existing balances when the sync call fails', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'network' } }).mockResolvedValueOnce({ data: status(), error: null });
    await expect(readFunding()).resolves.toMatchObject({ revision: 3 });
  });

  it('never throws from the sync itself', async () => {
    rpc.mockRejectedValueOnce(new Error('offline'));
    await expect(syncMerchantUsdt()).resolves.toBeUndefined();
  });
});
