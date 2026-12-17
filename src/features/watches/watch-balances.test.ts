import { describe, expect, it, vi } from 'vitest';
import type { CashAccount, CashLedgerEntry, TrackerState } from '@/lib/tracker-helpers';
import { watchBalances } from './watch-balances';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('./useWatchAccess', () => ({ checkWatchAccess: vi.fn() }));

describe('watch workspace balances', () => {
  it('uses Stock FIFO, including transfers, and ignores deleted lots', () => {
    const snapshot = {
      batches: [
        { id: 'a', initialUSDT: 20000, buyPriceQAR: 3.65, ts: 1 },
        { id: 'b', initialUSDT: 4000, buyPriceQAR: 3.65, ts: 1 },
      ],
      deletedBatchIds: ['b'],
      trades: [{ id: 'sale', usesStock: true, ts: 2, amountUSDT: 3000 }],
      usdtTransfers: [{ id: 'loan', ts: 3, kind: 'lend_out', amountUSDT: 500 }],
    } as Partial<TrackerState>;
    expect(watchBalances(snapshot, [], []).usdt).toBe(16500);
    expect(snapshot.batches[0].initialUSDT).toBe(20000);
  });

  it('keeps foreign currency separate and excludes custody and inactive accounts', () => {
    const accounts = [
      { id: '1', type: 'hand', status: 'active', currency: 'QAR' },
      { id: '2', type: 'bank', status: 'active', currency: 'AED' },
      { id: '3', type: 'merchant_custody', status: 'active', currency: 'QAR' },
      { id: '4', type: 'bank', status: 'inactive', currency: 'QAR' },
    ] as CashAccount[];
    const ledger = [
      ...accounts.map(a => ({ accountId: a.id, direction: 'in', amount: 500 })),
      { accountId: '1', direction: 'out', amount: 75.25 },
    ] as CashLedgerEntry[];
    const result = watchBalances(null, accounts, ledger);
    expect(result.qar).toBe(424.75);
    expect(result.accounts.map(a => [a.currency, a.amount])).toEqual([['QAR', 424.75], ['AED', 500]]);
  });
});
