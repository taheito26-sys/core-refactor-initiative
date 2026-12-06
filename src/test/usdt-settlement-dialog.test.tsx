import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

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
    isLoading: false,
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
      {
        id: 'tagged1', exchange: 'binance', kind: 'pay', direction: 'out', asset: 'USDT', amount: 1000, status: 'SUCCESS',
        reference: 'r5', counterparty: null, network: null, transfer_time: '2026-12-01T10:00:00Z',
        linked_entity_type: null, linked_entity_id: null, linked_at: null, dismissed_at: null, created_at: '',
      },
    ],
  }),
}));
vi.mock('@/features/stock/hooks/useLoanMerchantNames', () => ({
  useLoanMerchantNames: () => [{ name: 'Zack', connected: false }],
}));
vi.mock('@/features/stock/components/MerchantTransferDialog', () => ({
  MerchantTransferDialog: ({ source, fixedAccountId }: { source: { id: string } | null; fixedAccountId?: string }) => (
    <div>form:{source?.id ?? 'manual'}:{fixedAccountId}</div>
  ),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { UsdtSettlementDialog } from '@/features/cash/UsdtSettlementDialog';
import type { CashAccount, TrackerState } from '@/lib/tracker-helpers';

const account: CashAccount = {
  id: 'cash-zack', name: 'Cash Zack', type: 'hand', currency: 'QAR', status: 'active', createdAt: 1,
};

function state(): TrackerState {
  return {
    batches: [], trades: [],
    usdtTransfers: [
      {
        id: 'tagged-source', ts: 1, kind: 'borrow_in', amountUSDT: 1000, counterpartyName: 'Sami',
        source: { type: 'exchange', exchange: 'binance', transferIds: ['tagged1'], reference: 'r5' },
        createdAt: 1, updatedAt: 1,
      },
      {
        id: 'mtx1', ts: Date.now() - 1000, kind: 'borrow_in', amountUSDT: 8000, counterpartyName: 'Zack',
        merchantTransfer: { priceQAR: 3.79, cashEntryId: 'mtx-cash-mtx1', merchantName: 'Zack' },
        createdAt: Date.now() - 1000, updatedAt: Date.now() - 1000,
      },
      {
        id: 'mtx2', ts: Date.now() - 2000, kind: 'borrow_in', amountUSDT: 500, counterpartyName: 'Sami',
        merchantTransfer: { priceQAR: 3.79, cashEntryId: 'mtx-cash-mtx2', merchantName: 'Sami' },
        createdAt: Date.now() - 2000, updatedAt: Date.now() - 2000,
      },
    ],
    cashAccounts: [account],
    cashLedger: [
      { id: 'open-zack', ts: 1, type: 'opening', accountId: 'cash-zack', direction: 'in', amount: 200000, currency: 'QAR' },
      { id: 'mtx-cash-mtx1', ts: 1, type: 'merchant_settlement_out', accountId: 'cash-zack', direction: 'out', amount: 30320, currency: 'QAR' },
      { id: 'mtx-cash-mtx2', ts: 1, type: 'merchant_settlement_out', accountId: 'cash1', direction: 'out', amount: 1895, currency: 'QAR' },
    ],
    cashHistory: [], cashQAR: 0,
  } as unknown as TrackerState;
}

const renderDialog = () => render(
  <UsdtSettlementDialog open account={account} state={state()} applyStateAndCommit={vi.fn(async () => {})} onClose={vi.fn()} />,
);

describe('UsdtSettlementDialog', () => {
  beforeEach(() => commitSpy.mockClear());

  it('shows pending transfers and hides linked, dismissed and already tagged ones', () => {
    renderDialog();
    expect(screen.getAllByText(/8,000/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/500/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/700/)).toBeNull();
    expect(screen.queryByText(/900/)).toBeNull();
    expect(screen.queryByText(/1,000/)).toBeNull();
  });

  it('filters sent, received and all transfers', () => {
    renderDialog();
    fireEvent.click(screen.getByText('cashUsdtSent'));
    expect(screen.getByText(/Taheito/)).toBeTruthy();
    expect(screen.queryByText(/Sami/)).toBeNull();
    fireEvent.click(screen.getByText('cashUsdtReceived'));
    expect(screen.getByText(/Sami/)).toBeTruthy();
    expect(screen.queryByText(/Taheito/)).toBeNull();
    fireEvent.click(screen.getByText('cashUsdtAll'));
    expect(screen.getByText(/Taheito/)).toBeTruthy();
    expect(screen.getByText(/Sami/)).toBeTruthy();
  });

  it('opens the merchant transfer form with the picked transfer and this account fixed', () => {
    renderDialog();
    fireEvent.click(screen.getAllByText(/8,000/)[0]);
    expect(screen.getByText('form:out1:cash-zack')).toBeTruthy();
  });

  it('offers a manual entry on this account when no exchange transfer fits', () => {
    renderDialog();
    fireEvent.click(screen.getByText('cashUsdtRecordManual'));
    expect(screen.getByText('form:manual:cash-zack')).toBeTruthy();
  });

  it('lists only the merchant transfers recorded on this account and undoes one', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderDialog();
    expect(screen.getByText(/Zack · 8,000/)).toBeTruthy();
    expect(screen.queryByText(/Sami · 500/)).toBeNull();
    fireEvent.click(screen.getByText('merchantTransferUndo'));
    expect(confirmSpy).toHaveBeenCalled();
    const saved = commitSpy.mock.calls[0][0] as { state: TrackerState; undismiss: string[] };
    expect(saved.state.usdtTransfers?.find(t => t.id === 'mtx1')?.voided).toBe(true);
    expect(saved.state.cashLedger?.at(-1)).toMatchObject({ direction: 'in', amount: 30320 });
    confirmSpy.mockRestore();
  });
});
