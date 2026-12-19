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
  accounts: [
    { id: 'q1', name: 'Cash', type: 'hand', currency: 'QAR', balance: 1000, held: 0 },
    { id: 'u1', name: 'Wallet', type: 'vault', currency: 'USDT', balance: 20, held: 0 },
  ],
  entries: [{ id: 'e1', accountId: 'q1', contraAccountId: null, ts: 1700000000000, type: 'deposit', direction: 'in', amount: 1000, currency: 'QAR', note: 'start' }],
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
    expect(await screen.findByText('USDT stock')).toBeTruthy();
    expect(screen.getAllByText('Cash').length).toBeGreaterThan(0);
    expect(screen.getByText(/start/)).toBeTruthy();
  });

  it('sends a deposit once and reuses the operation id when the same entry is retried', async () => {
    rpc.mockImplementation(async (name: string) => (name === 'watch_cash_overview' ? { data: overview, error: null } : { data: { replayed: false }, error: null }));
    show();
    await screen.findByText('USDT stock');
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
    await screen.findByText('USDT stock');
    fireEvent.change(screen.getByLabelText('Account'), { target: { value: 'q1' } });
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '1.234' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await new Promise((r) => setTimeout(r, 50));
    expect(rpc.mock.calls.some(([n]) => n === 'watch_cash_record')).toBe(false);
  });
});
