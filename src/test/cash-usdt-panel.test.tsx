import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const commitSpy = vi.fn(async () => true);

vi.mock('@/lib/i18n', () => {
  const t = Object.assign((key: string) => key, { lang: 'en', isRTL: false });
  return { useT: () => t };
});
vi.mock('@/features/stock/hooks/useBorrowLendCommit', () => ({
  useBorrowLendCommit: () => ({ commit: commitSpy, busy: false }),
}));
vi.mock('@/features/exchanges/hooks/useExchangeTransfers', () => ({
  useExchangeTransfers: () => ({
    isFetching: false,
    data: [
      {
        id: 'out1', exchange: 'binance', kind: 'pay', direction: 'out', asset: 'USDT', amount: 8000, status: 'SUCCESS',
        reference: 'r1', counterparty: 'Taheito', network: null, transfer_time: '2026-12-05T13:40:00Z',
        linked_entity_type: null, linked_entity_id: null, linked_at: null, dismissed_at: null, created_at: '',
      },
      {
        id: 'in1', exchange: 'binance', kind: 'pay', direction: 'in', asset: 'USDT', amount: 500, status: 'SUCCESS',
        reference: 'r2', counterparty: 'Sami', network: null, transfer_time: '2026-12-04T10:00:00Z',
        linked_entity_type: null, linked_entity_id: null, linked_at: null, dismissed_at: null, created_at: '',
      },
      {
        id: 'linked1', exchange: 'binance', kind: 'pay', direction: 'out', asset: 'USDT', amount: 700, status: 'SUCCESS',
        reference: 'r3', counterparty: null, network: null, transfer_time: '2026-12-03T10:00:00Z',
        linked_entity_type: 'trade', linked_entity_id: 't1', linked_at: '2026-12-03T10:00:00Z', dismissed_at: null, created_at: '',
      },
      {
        id: 'hidden1', exchange: 'binance', kind: 'pay', direction: 'out', asset: 'USDT', amount: 900, status: 'SUCCESS',
        reference: 'r4', counterparty: null, network: null, transfer_time: '2026-12-02T10:00:00Z',
        linked_entity_type: null, linked_entity_id: null, linked_at: null, dismissed_at: '2026-12-02T10:00:00Z', created_at: '',
      },
    ],
  }),
}));
vi.mock('@/features/exchanges/hooks/useExchangeCredentials', () => ({
  useExchangeCredentials: () => ({ data: [{ exchange: 'binance' }] }),
}));
vi.mock('@/features/exchanges/api', () => ({ syncExchange: vi.fn(async () => ({})) }));
vi.mock('@/features/stock/components/MerchantTransferDialog', () => ({
  MerchantTransferDialog: ({ source }: { source: { id: string } | null }) => <div>dialog:{source?.id ?? 'manual'}</div>,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { CashUsdtPanel } from '@/features/cash/CashUsdtPanel';
import type { TrackerState } from '@/lib/tracker-helpers';

function state(): TrackerState {
  return {
    batches: [], trades: [],
    usdtTransfers: [{
      id: 'mtx1', ts: Date.now() - 1000, kind: 'borrow_in', amountUSDT: 8000, counterpartyName: 'Zack',
      merchantTransfer: { priceQAR: 3.79, cashEntryId: 'mtx-cash-mtx1', merchantName: 'Zack' },
      createdAt: Date.now() - 1000, updatedAt: Date.now() - 1000,
    }],
    cashAccounts: [{ id: 'cash1', name: 'QAR cash', type: 'hand', currency: 'QAR', status: 'active', createdAt: 1 }],
    cashLedger: [{
      id: 'mtx-cash-mtx1', ts: 1, type: 'merchant_settlement_out', accountId: 'cash1', direction: 'out', amount: 30320, currency: 'QAR',
    }],
    cashHistory: [], cashQAR: 0,
  } as unknown as TrackerState;
}

const renderPanel = () => render(
  <QueryClientProvider client={new QueryClient()}>
    <CashUsdtPanel state={state()} applyStateAndCommit={vi.fn(async () => {})} />
  </QueryClientProvider>,
);

describe('CashUsdtPanel', () => {
  beforeEach(() => commitSpy.mockClear());

  it('lists pending exchange transfers, hiding linked, dismissed and tagged ones', () => {
    renderPanel();
    expect(screen.getAllByText(/8,000/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/500/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/700/)).toBeNull();
    expect(screen.queryByText(/900/)).toBeNull();
  });

  it('opens the merchant transfer dialog with the picked outgoing transfer', () => {
    renderPanel();
    fireEvent.click(screen.getAllByText('merchantTransferButton')[0]);
    expect(screen.getByText('dialog:out1')).toBeTruthy();
  });

  it('offers the incoming transfer too, so it can be recorded as received', () => {
    renderPanel();
    fireEvent.click(screen.getAllByText('merchantTransferButton')[1]);
    expect(screen.getByText('dialog:in1')).toBeTruthy();
  });

  it('filters to sent transfers', () => {
    renderPanel();
    fireEvent.click(screen.getByText('cashUsdtSent'));
    expect(screen.getAllByText(/8,000/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/500/)).toBeNull();
  });

  it('shows recorded merchant transfers and undoes one as a unit', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPanel();
    expect(screen.getByText(/Zack · 8,000/)).toBeTruthy();
    fireEvent.click(screen.getByText('merchantTransferUndo'));
    expect(confirmSpy).toHaveBeenCalled();
    const saved = commitSpy.mock.calls[0][0] as { state: TrackerState; undismiss: string[] };
    expect(saved.state.usdtTransfers?.[0].voided).toBe(true);
    expect(saved.state.cashLedger?.at(-1)).toMatchObject({ direction: 'in', amount: 30320 });
    confirmSpy.mockRestore();
  });
});
