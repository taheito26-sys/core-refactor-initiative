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
import type { TrackerState } from '@/lib/tracker-helpers';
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
});
