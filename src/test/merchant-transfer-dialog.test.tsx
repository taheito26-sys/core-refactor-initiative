import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const commitSpy = vi.fn(async () => true);

vi.mock('@/lib/i18n', () => {
  const t = Object.assign((key: string) => key, { lang: 'en', isRTL: false });
  return { useT: () => t };
});
vi.mock('@/features/stock/hooks/useBorrowLendCommit', () => ({
  useBorrowLendCommit: () => ({ commit: commitSpy, busy: false }),
}));
vi.mock('@/features/stock/hooks/useLoanMerchantNames', () => ({
  useLoanMerchantNames: () => [{ name: 'Zack', connected: false }],
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { MerchantTransferDialog } from '@/features/stock/components/MerchantTransferDialog';
import { computeFIFO, totalStock, type TrackerState } from '@/lib/tracker-helpers';
import { getUsdtTransferBalances } from '@/lib/usdt-transfers';
import { buildMerchantStatements } from '@/features/stock/loan-ledger';
import type { ExchangeTransfer } from '@/features/exchanges/types';

const source: ExchangeTransfer = {
  id: 'x1',
  exchange: 'binance',
  kind: 'pay',
  direction: 'out',
  asset: 'USDT',
  amount: 8000,
  status: 'SUCCESS',
  reference: 'ref1',
  counterparty: 'Zack',
  network: null,
  transfer_time: '2026-12-05T13:40:00Z',
  linked_entity_type: null,
  linked_entity_id: null,
  linked_at: null,
  dismissed_at: null,
  created_at: '',
};

function state(): TrackerState {
  return {
    batches: [{ id: 'b1', ts: 1, source: '', note: '', buyPriceQAR: 3.7, initialUSDT: 50000, revisions: [] }],
    trades: [],
    usdtTransfers: [],
    cashAccounts: [{ id: 'cash1', name: 'QAR cash', type: 'hand', currency: 'QAR', status: 'active', createdAt: 1 }],
    cashLedger: [{ id: 'open1', ts: 1, type: 'opening', accountId: 'cash1', direction: 'in', amount: 200000, currency: 'QAR' }],
    cashHistory: [],
    cashQAR: 200000,
  } as unknown as TrackerState;
}

const incoming: ExchangeTransfer = { ...source, id: 'in1', direction: 'in', reference: 'ref2', counterparty: 'Zack' };

function custodyState(): TrackerState {
  const base = state();
  return {
    ...base,
    cashAccounts: [
      { id: 'cash-zack', name: 'Cash Zack', type: 'merchant_custody', currency: 'QAR', status: 'active', createdAt: 1, merchantId: 'zakaria' },
      { id: 'cash1', name: 'QAR cash', type: 'hand', currency: 'QAR', status: 'active', createdAt: 1 },
    ],
    cashLedger: [{ id: 'open-zack', ts: 1, type: 'opening', accountId: 'cash-zack', direction: 'in', amount: 200000, currency: 'QAR' }],
    cashQAR: 0,
  } as unknown as TrackerState;
}

const accountBalance = (s: TrackerState, id: string) => (s.cashLedger || [])
  .filter(e => e.accountId === id)
  .reduce((sum, e) => sum + (e.direction === 'in' ? Number(e.amount) : -Number(e.amount)), 0);

describe('MerchantTransferDialog', () => {
  beforeEach(() => commitSpy.mockClear());

  it('prefills an outgoing exchange transfer and records it at cost with the cash entry', async () => {
    const applyStateAndCommit = vi.fn(async () => {});
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MerchantTransferDialog open state={state()} applyStateAndCommit={applyStateAndCommit} source={source} onClose={vi.fn()} />
      </QueryClientProvider>,
    );

    expect((screen.getByLabelText('merchantTransferAmount') as HTMLInputElement).value).toBe('8000');
    fireEvent.change(screen.getByLabelText('merchantTransferPrice'), { target: { value: '3.79' } });
    fireEvent.click(screen.getByText('merchantTransferSave'));

    await waitFor(() => expect(commitSpy).toHaveBeenCalledTimes(1));
    const saved = commitSpy.mock.calls[0][0] as { state: TrackerState; dismiss: string[] };
    expect(saved.dismiss).toEqual(['x1']);
    const transfer = saved.state.usdtTransfers![0];
    expect(transfer).toMatchObject({ kind: 'lend_out', amountUSDT: 8000, counterpartyName: 'Zack' });
    expect(transfer.merchantTransfer?.priceQAR).toBe(3.79);
    const cash = saved.state.cashLedger!.find(e => e.id === transfer.merchantTransfer?.cashEntryId)!;
    expect(cash).toMatchObject({ direction: 'in', amount: 30320, type: 'merchant_settlement_in' });
  });

  it('receives USDT into stock at cost and takes the cash out of the merchant custody account', async () => {
    const applyStateAndCommit = vi.fn(async () => {});
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MerchantTransferDialog open state={custodyState()} applyStateAndCommit={applyStateAndCommit} source={incoming} fixedAccountId="cash-zack" onClose={vi.fn()} />
      </QueryClientProvider>,
    );

    // The incoming transfer is read as received: USDT in, cash out.
    expect((screen.getByLabelText('merchantTransferAmount') as HTMLInputElement).value).toBe('8000');
    expect(screen.getByLabelText('merchantTransferCashAccount').textContent).toContain('Cash Zack');
    fireEvent.change(screen.getByLabelText('merchantTransferPrice'), { target: { value: '3.79' } });
    fireEvent.click(screen.getByText('merchantTransferSave'));

    await waitFor(() => expect(commitSpy).toHaveBeenCalledTimes(1));
    const saved = commitSpy.mock.calls[0][0] as { state: TrackerState; dismiss: string[] };
    expect(saved.dismiss).toEqual(['in1']);
    const transfer = saved.state.usdtTransfers![0];
    expect(transfer).toMatchObject({ kind: 'borrow_in', amountUSDT: 8000, counterpartyName: 'Zack' });
    expect(transfer.merchantTransfer?.priceQAR).toBe(3.79);

    const cash = saved.state.cashLedger!.find(e => e.id === transfer.merchantTransfer?.cashEntryId)!;
    expect(cash).toMatchObject({ accountId: 'cash-zack', direction: 'out', amount: 30320, type: 'merchant_settlement_out' });
    expect(accountBalance(saved.state, 'cash-zack')).toBe(169680);

    // Stock goes from 50,000 to 58,000 and the new 8,000 layer carries the
    // entered 3.79, so stock value rises by exactly the cash that left.
    const derived = computeFIFO(saved.state.batches, saved.state.trades, saved.state.usdtTransfers);
    expect(totalStock(derived)).toBeCloseTo(58000, 6);
    expect(derived.batches.find(b => b.id === transfer.id)?.buyPriceQAR).toBe(3.79);
    const stockValue = derived.batches.reduce((sum, b) => sum + b.remainingUSDT * b.buyPriceQAR, 0);
    expect(stockValue).toBeCloseTo(215320, 6); // 50,000 × 3.70 + 8,000 × 3.79
    expect(derived.tradeCalc.size).toBe(0); // no sale, no order, no profit
    expect(getUsdtTransferBalances(saved.state.usdtTransfers)).toEqual([]);
    expect(buildMerchantStatements(saved.state.usdtTransfers)).toEqual([]);
  });
});
