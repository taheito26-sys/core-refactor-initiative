import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { CashAccount, CashLedgerEntry } from '@/lib/tracker-helpers';
import type { ExchangeBalance } from '@/features/exchanges/types';

vi.mock('@/lib/theme-context', () => ({ useTheme: () => ({ settings: { language: 'en' } }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const apply = vi.fn().mockResolvedValue(undefined);
let hook: Record<string, unknown> = {};
let exchangeBalances: ExchangeBalance[] | undefined = [];
vi.mock('@/features/cash/useCashShares', () => ({ useCashShares: () => hook }));
vi.mock('@/features/exchanges/hooks/useExchangeBalances', () => ({ useExchangeBalances: () => ({ data: exchangeBalances }) }));
import { SharedCashCard } from '@/features/cash/SharedCashCard';

const acc = (id: string, over: Partial<CashAccount> = {}): CashAccount => ({ id, name: `Acc ${id}`, type: 'hand', currency: 'QAR', status: 'active', createdAt: 0, ...over });
const accounts = [acc('a1'), acc('a2', { type: 'bank' }), acc('a3', { type: 'merchant_custody' })];
const ledger: CashLedgerEntry[] = [{ id: 'l1', ts: 1, type: 'deposit', accountId: 'a1', direction: 'in', amount: 1000, currency: 'QAR' }, { id: 'l2', ts: 1, type: 'deposit', accountId: 'a2', direction: 'in', amount: 50, currency: 'QAR' }];
const connections = [{ merchantId: 'M-B', name: 'Partner B' }, { merchantId: 'M-C', name: 'Partner C' }];
const share = (recipient: string, accountId: string, over: Record<string, unknown> = {}) => ({ id: `${recipient}-${accountId}`, owner_merchant_id: 'M-ME', recipient_merchant_id: recipient, account_id: accountId, account_name: `Acc ${accountId}`, account_type: 'hand', currency: 'QAR', balance: 1000, ...over });
const setup = (over: Record<string, unknown> = {}) => { hook = { myId: 'M-ME', isLoading: false, tableMissing: false, mine: [], received: [], connections, nameOf: (id: string) => id, apply, isSaving: false, ...over }; };
const balance = (exchange: 'binance' | 'okx', account_type: 'spot' | 'funding', free: number, locked = 0): ExchangeBalance =>
  ({ id: `${exchange}-${account_type}`, exchange, account_type, asset: 'USDT', free, locked, updated_at: '2026-01-01' });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); exchangeBalances = []; });

describe('sharing cash account by account', () => {
  it('shares nothing until the merchant chooses', () => {
    setup();
    render(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    expect(screen.getByText('You are not sharing any account.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Manage sharing' }));
    expect(screen.getAllByRole('checkbox').every(b => b.getAttribute('aria-checked') === 'false')).toBe(true);
    expect(apply).not.toHaveBeenCalled();
  });

  it('offers every connected merchant and only shareable accounts (no custody)', () => {
    setup();
    render(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    fireEvent.click(screen.getByRole('button', { name: 'Manage sharing' }));
    expect(screen.getAllByRole('checkbox').map(b => b.getAttribute('aria-label'))).toEqual(['Partner B: Acc a1', 'Partner B: Acc a2', 'Partner C: Acc a1', 'Partner C: Acc a2']);
  });

  it('saves one account for one merchant and all accounts for another', async () => {
    setup();
    render(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    fireEvent.click(screen.getByRole('button', { name: 'Manage sharing' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Partner B: Acc a1' }));
    fireEvent.click(within(screen.getByText('Partner C').closest('fieldset') as HTMLElement).getByRole('button', { name: 'Select all' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    const plan = apply.mock.calls[0][0];
    expect(plan.writes.map((w: { recipient_merchant_id: string; account_id: string }) => `${w.recipient_merchant_id}:${w.account_id}`).sort()).toEqual(['M-B:a1', 'M-C:a1', 'M-C:a2']);
    expect(plan.removeIds).toEqual([]);
  });

  it('unticking removes that share only', async () => {
    setup({ mine: [share('M-B', 'a1'), share('M-C', 'a1')] });
    render(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    fireEvent.click(screen.getByRole('button', { name: 'Manage sharing' }));
    expect(screen.getByRole('checkbox', { name: 'Partner B: Acc a1' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Partner B: Acc a1' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(apply.mock.calls[0][0]).toEqual({ writes: [], removeIds: ['M-B-a1'] });
  });

  it('says so when there are no connected merchants', () => {
    setup({ connections: [] });
    render(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    fireEvent.click(screen.getByRole('button', { name: 'Manage sharing' }));
    expect(screen.getByText('You have no connected merchants yet.')).toBeTruthy();
  });
});

describe('keeping partners up to date', () => {
  it('pushes a changed balance after a short delay', async () => {
    vi.useFakeTimers();
    setup({ mine: [share('M-B', 'a1', { balance: 900 })] });
    render(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply.mock.calls[0][0].writes[0]).toMatchObject({ recipient_merchant_id: 'M-B', account_id: 'a1', balance: 1000 });
  });

  it('does nothing before the cloud state is loaded, or when already current', async () => {
    vi.useFakeTimers();
    setup({ mine: [share('M-B', 'a1', { balance: 900 })] });
    const view = render(<SharedCashCard accounts={accounts} ledger={ledger} loaded={false} />);
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(apply).not.toHaveBeenCalled();
    setup({ mine: [share('M-B', 'a1', { balance: 1000 })] });
    view.rerender(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(apply).not.toHaveBeenCalled();
  });

  it('stops sharing an account that was closed', async () => {
    vi.useFakeTimers();
    setup({ mine: [share('M-B', 'a2')] });
    render(<SharedCashCard accounts={[acc('a1'), acc('a2', { status: 'inactive' })]} ledger={ledger} loaded />);
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(apply.mock.calls[0][0].removeIds).toEqual(['M-B-a2']);
  });

  it('waits for exchange balances before judging an exchange share gone', async () => {
    vi.useFakeTimers();
    exchangeBalances = undefined;
    setup({ mine: [share('M-B', 'exchange:binance', { account_name: 'Binance — USDT', account_type: 'exchange', currency: 'USDT' })] });
    const view = render(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(apply).not.toHaveBeenCalled();
    exchangeBalances = [];
    view.rerender(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(apply.mock.calls[0][0].removeIds).toEqual(['M-B-exchange:binance']);
  });
});

describe('sharing exchange USDT', () => {
  it('offers the exchange balance next to the cash accounts', () => {
    exchangeBalances = [balance('binance', 'spot', 100.456), balance('binance', 'funding', 50, 10)];
    setup();
    render(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    fireEvent.click(screen.getByRole('button', { name: 'Manage sharing' }));
    expect(screen.getAllByRole('checkbox').map(b => b.getAttribute('aria-label'))).toEqual([
      'Partner B: Acc a1', 'Partner B: Acc a2', 'Partner B: Binance — USDT',
      'Partner C: Acc a1', 'Partner C: Acc a2', 'Partner C: Binance — USDT',
    ]);
    const field = screen.getByText('Partner B').closest('fieldset') as HTMLElement;
    expect(within(field).getByText('USDT · Spot + funding')).toBeTruthy();
    expect(within(field).getByText('160')).toBeTruthy();
  });

  it('saves the exchange balance with account_type exchange', async () => {
    exchangeBalances = [balance('binance', 'spot', 250)];
    setup();
    render(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    fireEvent.click(screen.getByRole('button', { name: 'Manage sharing' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Partner B: Binance — USDT' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(apply.mock.calls[0][0].writes).toEqual([expect.objectContaining({
      recipient_merchant_id: 'M-B', account_id: 'exchange:binance', account_name: 'Binance — USDT', account_type: 'exchange', currency: 'USDT', balance: 250,
    })]);
  });

  it('keeps a shared exchange balance current', async () => {
    vi.useFakeTimers();
    exchangeBalances = [balance('binance', 'spot', 250)];
    setup({ mine: [share('M-B', 'exchange:binance', { account_name: 'Binance — USDT', account_type: 'exchange', currency: 'USDT', balance: 200 })] });
    render(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(apply.mock.calls[0][0].writes[0]).toMatchObject({ account_id: 'exchange:binance', balance: 250, currency: 'USDT' });
  });
});

describe('cash shared with me', () => {
  it('lists each merchant with a total and their accounts', () => {
    setup({
      nameOf: (id: string) => (id === 'M-X' ? 'Merchant X' : id),
      received: [
        { id: 'r1', owner_merchant_id: 'M-X', recipient_merchant_id: 'M-ME', account_id: 'x1', account_name: 'X Safe', account_type: 'hand', currency: 'QAR', balance: '125000', updated_at: new Date().toISOString() },
        { id: 'r2', owner_merchant_id: 'M-X', recipient_merchant_id: 'M-ME', account_id: 'x2', account_name: 'X CIB', account_type: 'bank', currency: 'EGP', balance: '900000.5', updated_at: new Date().toISOString() },
        { id: 'r3', owner_merchant_id: 'M-X', recipient_merchant_id: 'M-ME', account_id: 'exchange:binance', account_name: 'Binance — USDT', account_type: 'exchange', currency: 'USDT', balance: '2268.55', updated_at: new Date().toISOString() },
      ],
    });
    render(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    expect(screen.getByText('Merchant X')).toBeTruthy();
    expect(screen.getByText('X Safe')).toBeTruthy();
    expect(screen.getByText('X CIB')).toBeTruthy();
    expect(screen.getByText('Binance — USDT')).toBeTruthy();
    expect(screen.getByText(/Exchange · Updated/)).toBeTruthy();
    expect(document.querySelector('.lx-share-type.is-exchange')).toBeTruthy();
    expect(screen.getByText(/125,000 QAR/)).toBeTruthy();
  });

  it('says when nobody shares, and renders nothing when the feature table is missing', () => {
    setup();
    const view = render(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    expect(screen.getByText('No connected merchant is sharing cash with you.')).toBeTruthy();
    cleanup();
    setup({ tableMissing: true });
    const empty = render(<SharedCashCard accounts={accounts} ledger={ledger} loaded />);
    expect(empty.container.innerHTML).toBe('');
    view.unmount();
  });
});
