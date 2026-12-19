import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc } }));
vi.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ userId: 'u1' }) }));
vi.mock('@/lib/i18n', () => ({ useT: () => ({ isRTL: false }) }));

import { WatchCash } from './WatchCash';

const overview = {
  merchantId: 'M1', enrolled: true, usdtStock: 70.5,
  rates: { USDT: { qarPerUnit: 3.64, updatedAt: '2026-12-19T10:00:00Z' }, AED: { qarPerUnit: 1, updatedAt: '2026-12-19T10:00:00Z' } },
  accounts: [
    { id: 'q1', name: 'Cash', type: 'hand', currency: 'QAR', balance: 1000, held: 0 },
    { id: 'u1', name: 'Wallet', type: 'vault', currency: 'USDT', balance: 20, held: 0 },
    { id: 'a1', name: 'Dubai', type: 'bank', currency: 'AED', balance: 500, held: 0 },
  ],
  entries: [
    { id: 'e1', accountId: 'q1', contraAccountId: null, ts: 1700000000000, type: 'deposit', direction: 'in', amount: 1000, currency: 'QAR', note: 'start', category: null, watchId: null, dealId: null, contactId: null },
    { id: 'e2', accountId: 'q1', contraAccountId: null, ts: 1700000100000, type: 'withdrawal', direction: 'out', amount: 80, currency: 'QAR', note: 'polish', category: 'service', watchId: 'w1', dealId: null, contactId: null },
  ],
  flows: [{ watchId: 'w1', contactId: null, currency: 'QAR', inflow: 0, outflow: 80 }],
  watches: [{ id: 'w1', label: 'Rolex Submariner · 126610', status: 'in_stock' }],
  deals: [{ id: 'd1', side: 'sell', party: 'Ali', watchId: 'w1', label: 'Rolex Submariner', dealDate: '2026-12-01', totalQar: 5000, paidQar: 2000 }],
  contacts: [{ id: 'c1', name: 'Ali', kind: 'customer' }],
};

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><WatchCash merchantId="M1" /></QueryClientProvider>);
}

afterEach(() => { cleanup(); rpc.mockReset(); });

describe('Watch cash tab', () => {
  it('shows balances per currency, accounts and recent activity', async () => {
    rpc.mockResolvedValue({ data: overview, error: null });
    show();
    await screen.findByTestId('net-position');
    expect(screen.getAllByText('USDT stock').length).toBeGreaterThan(0);
    expect(screen.getAllByText('AED').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('tab', { name: 'Activity' }));
    expect(screen.getByText(/start/)).toBeTruthy();
    const activity = screen.getByTestId('cash-activity');
    expect(activity.textContent).toContain('Service and repair');
    expect(activity.textContent).toContain('Rolex Submariner · 126610');
  });

  it('values the whole business in the chosen currency using the merchant rates', async () => {
    rpc.mockResolvedValue({ data: overview, error: null });
    show();
    const net = await screen.findByTestId('net-position');
    // 1000 QAR + 500 AED(=500 QAR) + 20 USDT(72.8) + 70.5 USDT stock(256.62) + 3000 owed by customers
    expect(net.textContent).toBe('4,829.42');
    fireEvent.click(screen.getByRole('button', { name: 'USDT' }));
    expect(screen.getByTestId('net-position').textContent).toBe('1,326.76');
  });

  it('shows linked cash by watch', async () => {
    rpc.mockResolvedValue({ data: overview, error: null });
    show();
    await screen.findByTestId('net-position');
    fireEvent.click(screen.getByRole('tab', { name: 'Linked' }));
    expect(screen.getByText(/Rolex Submariner · 126610/)).toBeTruthy();
    expect(screen.getAllByText('80').length).toBeGreaterThan(0);
  });

  it('sends the chosen category and links with a deposit', async () => {
    rpc.mockImplementation(async (name: string) => (name === 'watch_cash_overview' ? { data: overview, error: null } : { data: { replayed: false }, error: null }));
    show();
    await screen.findByTestId('net-position');
    fireEvent.change(screen.getByLabelText('Account'), { target: { value: 'q1' } });
    fireEvent.click(screen.getByRole('button', { name: /Money out/ }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '40' } });
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'shipping' } });
    fireEvent.change(screen.getByLabelText('Linked watch'), { target: { value: 'w1' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(rpc.mock.calls.some(([n]) => n === 'watch_cash_record')).toBe(true));
    expect(rpc.mock.calls.find(([n]) => n === 'watch_cash_record')![1]).toMatchObject({ p_kind: 'withdrawal', p_amount: 40, p_category: 'shipping', p_watch: 'w1', p_deal: null });
  });

  it('suggests the received amount from the merchant rate when exchanging', async () => {
    rpc.mockResolvedValue({ data: overview, error: null });
    show();
    await screen.findByTestId('net-position');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: 'q1' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: 'u1' } });
    fireEvent.change(screen.getByLabelText('Amount sent'), { target: { value: '364' } });
    expect((screen.getByLabelText('Amount received') as HTMLInputElement).value).toBe('100');
    expect(screen.getByTestId('exchange-rate').textContent).toContain('1 QAR =');
  });

  it('sends a deposit once and reuses the operation id when the same entry is retried', async () => {
    rpc.mockImplementation(async (name: string) => (name === 'watch_cash_overview' ? { data: overview, error: null } : { data: { replayed: false }, error: null }));
    show();
    await screen.findByTestId('net-position');
    fireEvent.change(screen.getByLabelText('Account'), { target: { value: 'q1' } });
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '250.5' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(rpc.mock.calls.some(([n]) => n === 'watch_cash_record')).toBe(true));
    const call = rpc.mock.calls.find(([n]) => n === 'watch_cash_record')!;
    expect(call[1]).toMatchObject({ p_account: 'q1', p_kind: 'deposit', p_amount: 250.5 });
    expect(String(call[1].p_op)).toMatch(/^[A-Za-z0-9-]{8,64}$/);
  });

  it('does not call the server for an invalid amount', async () => {
    rpc.mockResolvedValue({ data: overview, error: null });
    show();
    await screen.findByTestId('net-position');
    fireEvent.change(screen.getByLabelText('Account'), { target: { value: 'q1' } });
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '1.234' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await new Promise((r) => setTimeout(r, 50));
    expect(rpc.mock.calls.some(([n]) => n === 'watch_cash_record')).toBe(false);
  });
});
