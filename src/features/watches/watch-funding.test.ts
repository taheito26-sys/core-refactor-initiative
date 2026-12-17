import { describe, expect, it, vi } from 'vitest';
import { buildMerchantStatements } from '@/features/stock/loan-ledger';
import { computeFIFO, totalStock, type UsdtTransfer } from '@/lib/tracker-helpers';
import { getUsdtTransferBalances, mergeTransfersByRecency } from '@/lib/usdt-transfers';
import { fundingMatches, fundingSources } from './watch-funding';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

describe('watch funding', () => {
  it('consumes FIFO once, preserves incoming cost and stays out of loans and sales', () => {
    const moves: UsdtTransfer[] = [
      { id: 'watch:1', kind: 'watch_out', amountUSDT: 75, counterpartyName: 'Luxury Watches', ts: 3, createdAt: 3 },
      { id: 'watch:2', kind: 'watch_in', amountUSDT: 5, counterpartyName: 'Luxury Watches', ts: 4, createdAt: 4, refPriceQAR: 3.7 },
    ];
    const result = computeFIFO([3, 4].map((price, i) => ({
      id: String(i), initialUSDT: 50, source: '', ts: i + 1, revisions: [], buyPriceQAR: price, note: '',
    })), [], mergeTransfersByRecency(moves, moves));
    expect(totalStock(result)).toBe(30);
    expect(result.transferCalc.get('watch:1')).toMatchObject({ totalCost: 250, coveredQty: 75, shortfallQty: 0 });
    expect(result.batches.find(b => b.id === 'watch:2').buyPriceQAR).toBe(3.7);
    expect(result.tradeCalc.size).toBe(0);
    expect(buildMerchantStatements(moves)).toEqual([]);
    expect(getUsdtTransferBalances(moves)).toEqual([]);
  });

  it('reconciles individual sources without treating a USDT cash account as additional stock', () => {
    const balances = { usdt: 0.1 + 0.2, qar: 20, accounts: [
      { id: 'one', currency: 'QAR', type: 'bank', amount: 20, name: 'Main' },
      { id: 'two', currency: 'USDT', type: 'hand', amount: 200, name: 'Other' },
    ] } as Parameters<typeof fundingSources>[0];
    const accounts = fundingSources(balances).map(a => ({ ...a, held: 0 }));
    const book = { accounts, pilot: true, revision: 2, holds: [], openedAt: null };
    expect(accounts.map(a => a.source)).toEqual(['stock', 'cash:one']);
    expect(fundingMatches(balances, book)).toBe(true);
    expect(fundingMatches({ ...balances, usdt: 0.29 }, book)).toBe(false);
    accounts[1].held = 21;
    expect(fundingMatches(balances, book)).toBe(false);
  });
});
