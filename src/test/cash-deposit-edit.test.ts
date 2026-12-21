import { describe, expect, it } from 'vitest';
import type { TrackerState } from '@/lib/tracker-helpers';
import { applyOrderCashDeposit, applyOrderCashDepositEdit, orderCashDeposits } from '@/features/orders/utils/cashDeposit';

const empty = {
  cashAccounts: [{ id: 'acc', name: 'Bank', type: 'bank', currency: 'QAR', status: 'active', createdAt: 0 }],
  cashLedger: [], cashHistory: [], cashQAR: 0,
} as unknown as TrackerState;
const input = { cashDepositAmountRaw: '', cashDepositAccountId: 'acc', sell: 4, tradeId: 't', note: 'sale', adjustmentNote: 'edit' };
const saved = applyOrderCashDeposit({ ...input, nextState: empty, cashDepositMode: 'full', amountUSDT: 100 });
const edit = (state: TrackerState, mode: 'none' | 'full', amountUSDT: number) =>
  applyOrderCashDepositEdit({ ...input, nextState: state, cashDepositMode: mode, amountUSDT, previousRevenue: 400 });

describe('cash on order edit', () => {
  it('posts nothing when "full" is chosen again for an unchanged order', () => {
    expect(edit(saved, 'full', 100).cashLedger).toHaveLength(1);
  });

  it.each(['none', 'full'] as const)('posts only the difference with "%s"', mode => {
    const next = edit(saved, mode, 150);
    expect(next.cashLedger.map(e => e.amount)).toEqual([400, 200]);
    expect(orderCashDeposits(next.cashLedger, 't').total).toBe(600);
  });

  it('takes a duplicated deposit back out', () => {
    const doubled = applyOrderCashDeposit({ ...input, nextState: saved, cashDepositMode: 'full', amountUSDT: 100 });
    expect(orderCashDeposits(edit(doubled, 'full', 100).cashLedger, 't').total).toBe(400);
  });
});
