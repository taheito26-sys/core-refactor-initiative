import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { render, cleanup, waitFor, within } from '@testing-library/react';
import { fireEvent, screen } from '@testing-library/dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { applyOrderCashDeposit } from '@/features/orders/utils/cashDeposit';
import { CashManagement } from '@/features/stock/components/CashManagement';
import type { TrackerState } from '@/lib/tracker-helpers';

vi.mock('@/lib/theme-context', () => ({ useTheme: () => ({ settings: { range: 'all', language: 'en' }, update: vi.fn() }) }));

const custodyRequests = vi.hoisted(() => ({ incoming: [] as { id: string; requesterMerchantId: string; amount: number; currency: string }[] }));
vi.mock('@/hooks/useCashCustodyRequests', () => ({ useCashCustodyRequests: () => ({ pendingIncoming: custodyRequests.incoming, pendingOutgoing: [], createRequest: vi.fn(), respondRequest: vi.fn(), cancelRequest: vi.fn() }) }));

vi.mock('@/features/net-position/api', () => ({ useNetPositionDays: () => ({ days: [] }), useNetPositionSettings: () => ({ loaded: false, settings: null }), usePersonalLoans: () => ({ loans: [], loaded: false }) }));
vi.mock('@/features/exchanges/hooks/useExchangeBalances', () => ({ useExchangeBalances: () => ({ isSuccess: false }) }));

vi.mock('@/lib/i18n', () => ({
  useT: () => (key: string) => key,
}));

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({
    user: null,
    merchantProfile: null,
  }),
}));

function makeState(overrides: Partial<TrackerState> = {}): TrackerState {
  return {
    currency: 'QAR',
    range: 'all',
    batches: [],
    trades: [],
    customers: [],
    suppliers: [],
    cashQAR: 0,
    cashOwner: 'owner',
    cashHistory: [],
    cashAccounts: [],
    cashLedger: [],
    settings: { lowStockThreshold: 0, priceAlertThreshold: 0 },
    cal: { year: 2026, month: 2, selectedDay: null },
    ...overrides,
  };
}

describe('order cash deposit integration', () => {
  it('applies full deposit into selected active QAR account', () => {
    const state = makeState({
      cashAccounts: [
        { id: 'acc-1', name: 'Hand', type: 'hand', currency: 'QAR', status: 'active', createdAt: 1 },
      ],
    });
    const next = applyOrderCashDeposit({
      nextState: state,
      cashDepositMode: 'full',
      cashDepositAmountRaw: '',
      cashDepositAccountId: 'acc-1',
      sell: 3.5,
      amountUSDT: 100,
      note: 'sale',
      now: 1000,
    });

    expect(next.cashLedger).toHaveLength(1);
    expect(next.cashLedger[0]).toMatchObject({
      type: 'sale_deposit',
      accountId: 'acc-1',
      direction: 'in',
      amount: 350,
      currency: 'QAR',
    });
    expect(next.cashQAR).toBe(350);
  });

  it('does not credit a bank that already received the payment (linked to its SMS)', () => {
    const linked = { id: 'bank', name: 'Masraf Al Rayan', type: 'bank' as const, currency: 'QAR' as const, status: 'active' as const, createdAt: 1, smsLink: { sender: 'AL-RAYAN', last4: '', currency: 'QAR' } };
    const state = makeState({ cashAccounts: [linked] });
    const input = { nextState: state, cashDepositMode: 'full' as const, cashDepositAmountRaw: '', cashDepositAccountId: 'bank', sell: 3.82, amountUSDT: 3934, note: 'sale', now: 1000 };
    expect(applyOrderCashDeposit({ ...input, alreadyCreditedByBank: true })).toBe(state);
    expect(applyOrderCashDeposit(input).cashLedger).toHaveLength(1);
  });

  it('still credits an account that does not follow a bank SMS', () => {
    const state = makeState({ cashAccounts: [{ id: 'acc-1', name: 'Hand', type: 'hand', currency: 'QAR', status: 'active', createdAt: 1 }] });
    const next = applyOrderCashDeposit({ nextState: state, cashDepositMode: 'full', cashDepositAmountRaw: '', cashDepositAccountId: 'acc-1', sell: 3.5, amountUSDT: 100, note: 'sale', now: 1000, alreadyCreditedByBank: true });
    expect(next.cashLedger).toHaveLength(1);
  });

  it('applies partial deposit and caps at revenue', () => {
    const state = makeState({
      cashAccounts: [
        { id: 'acc-1', name: 'Hand', type: 'hand', currency: 'QAR', status: 'active', createdAt: 1 },
      ],
    });
    const next = applyOrderCashDeposit({
      nextState: state,
      cashDepositMode: 'partial',
      cashDepositAmountRaw: '1000',
      cashDepositAccountId: 'acc-1',
      sell: 2,
      amountUSDT: 100,
      note: 'sale',
      now: 1000,
    });

    expect(next.cashLedger).toHaveLength(1);
    expect(next.cashLedger[0].amount).toBe(200);
    expect(next.cashQAR).toBe(200);
  });

  it('falls back to first active QAR account when selected account is invalid', () => {
    const state = makeState({
      cashAccounts: [
        { id: 'acc-a', name: 'Primary', type: 'hand', currency: 'QAR', status: 'active', createdAt: 1 },
        { id: 'acc-b', name: 'USDT Wallet', type: 'vault', currency: 'USDT', status: 'active', createdAt: 1 },
      ],
    });
    const next = applyOrderCashDeposit({
      nextState: state,
      cashDepositMode: 'full',
      cashDepositAmountRaw: '',
      cashDepositAccountId: 'missing-account',
      sell: 1,
      amountUSDT: 50,
      note: 'sale',
      now: 1000,
    });

    expect(next.cashLedger[0].accountId).toBe('acc-a');
    expect(next.cashQAR).toBe(50);
  });

  it('uses the saved default sale account when no account was passed', () => {
    const state = makeState({
      cashAccounts: [
        { id: 'acc-a', name: 'Primary', type: 'hand', currency: 'QAR', status: 'active', createdAt: 1 },
        { id: 'acc-b', name: 'Second', type: 'bank', currency: 'QAR', status: 'active', createdAt: 1 },
      ],
      defaultSaleCashAccountId: 'acc-b',
    });
    const next = applyOrderCashDeposit({
      nextState: state,
      cashDepositMode: 'full',
      cashDepositAmountRaw: '',
      cashDepositAccountId: '',
      sell: 1,
      amountUSDT: 50,
      note: 'sale',
      now: 1000,
    });

    expect(next.cashLedger[0].accountId).toBe('acc-b');
    expect(next.cashQAR).toBe(50);
  });

  it('auto-creates a QAR cash account when no active QAR account exists', () => {
    const state = makeState({
      cashQAR: 10,
      cashAccounts: [
        { id: 'acc-usdt', name: 'USDT', type: 'vault', currency: 'USDT', status: 'active', createdAt: 1 },
      ],
    });
    const next = applyOrderCashDeposit({
      nextState: state,
      cashDepositMode: 'partial',
      cashDepositAmountRaw: '25',
      cashDepositAccountId: 'acc-usdt',
      sell: 2,
      amountUSDT: 20,
      note: 'sale',
      now: 1000,
    });

    expect(next.cashAccounts.some(a => a.currency === 'QAR' && a.status === 'active')).toBe(true);
    expect(next.cashLedger).toHaveLength(2);
    expect(next.cashLedger[0].type).toBe('opening');
    expect(next.cashLedger[1].type).toBe('sale_deposit');
    expect(next.cashHistory).toHaveLength(1);
    expect(next.cashHistory[0].type).toBe('sale_deposit');
    expect(next.cashQAR).toBe(35);
  });
});

describe('cash management sale_deposit visibility', () => {
  it('saves sale and stock defaults from the accounts tab', () => {
    cleanup();
    const applyState = vi.fn();
    const state = makeState({
      cashAccounts: [
        { id: 'acc-qar', name: 'QAR Hand', type: 'hand', currency: 'QAR', status: 'active', createdAt: 1 },
        { id: 'acc-egp', name: 'EGP Bank', type: 'bank', currency: 'EGP', status: 'active', createdAt: 1 },
      ],
    });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><CashManagement redesigned state={state} applyState={applyState} baseFiat="QAR" /></MemoryRouter></QueryClientProvider>);

    fireEvent.click(screen.getByLabelText('defaultSaleAccountLbl'));
    expect(screen.queryByRole('option', { name: /EGP Bank/ })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /QAR Hand/ }));
    expect(applyState).toHaveBeenLastCalledWith(expect.objectContaining({ defaultSaleCashAccountId: 'acc-qar' }));
    fireEvent.click(screen.getByLabelText('defaultStockAccountLbl'));
    fireEvent.click(screen.getByRole('option', { name: /QAR Hand/ }));
    expect(applyState).toHaveBeenLastCalledWith(expect.objectContaining({ defaultStockCashAccountId: 'acc-qar' }));
  });

  it('renders sale_deposit rows and summary totals', () => {
    const queryClient = new QueryClient();
    const state = makeState({
      cashAccounts: [
        { id: 'acc-1', name: 'Hand', type: 'hand', currency: 'QAR', status: 'active', createdAt: 1 },
      ],
      cashQAR: 150,
      cashLedger: [
        {
          id: 'entry-1',
          ts: 1000,
          type: 'sale_deposit',
          accountId: 'acc-1',
          direction: 'in',
          amount: 150,
          currency: 'QAR',
          note: 'Order sale',
        },
      ],
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter><CashManagement redesigned state={state} applyState={() => undefined} /></MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getAllByText('150').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'cmViewLedger' }));
    expect(screen.getAllByText('Sale deposit').length).toBeGreaterThan(0);
  });
});


it('opens and highlights the custody request from its notification URL', async () => {
  cleanup();
  const scroll = vi.fn();
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scroll;
  custodyRequests.incoming = [{ id: 'custody-focus', requesterMerchantId: 'zack', amount: 1, currency: 'QAR' }];
  try {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/trading/cash?tab=accounts&focusCustodyId=custody-focus']}><CashManagement redesigned state={makeState()} applyState={() => undefined} /></MemoryRouter></QueryClientProvider>);
    expect(document.getElementById('cash-custody-custody-focus')).toHaveClass('cm-custody-focused');
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' }));
  } finally {
    cleanup();
    custodyRequests.incoming = [];
    Element.prototype.scrollIntoView = original;
  }
});

it('routes Add Cash on a custody card into the shared request workflow without a local-only deposit', () => {
  cleanup();
  const applyState = vi.fn();
  const state = makeState({ cashAccounts: [{ id: 'zakaria', name: 'Zakaria', type: 'merchant_custody', merchantId: 'zakaria', currency: 'QAR', status: 'active', createdAt: 1 }] });
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><CashManagement redesigned state={state} applyState={applyState} /></MemoryRouter></QueryClientProvider>);
  const card = screen.getByRole('article', { name: 'Zakaria' });
  // Add Cash is in the account's ⋯ menu.
  fireEvent.click(within(card).getByRole('button', { name: 'cmManageAccount · Zakaria' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'cmAddCash' }));
  expect(screen.getByText('custodyRequestDesc')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'sendCustodyRequest' })).toBeTruthy();
  expect(applyState).not.toHaveBeenCalled();
  cleanup();
});
