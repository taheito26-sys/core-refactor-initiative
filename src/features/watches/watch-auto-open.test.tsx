import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const openFunding = vi.fn();
let status: unknown;
vi.mock('./watch-funding', async (orig) => ({ ...(await orig<object>()), openFunding: (...a: unknown[]) => openFunding(...a) }));
vi.mock('./useFundingStatus', () => ({ useFundingStatus: () => status }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/lib/i18n', () => ({ useT: () => ({ isRTL: false }) }));

import { WatchReservations } from './WatchReservations';

const balances = { generation: 7, usdt: 1000, qar: 5000, accounts: [{ id: 'q1', name: 'Cash', type: 'hand', currency: 'QAR', amount: 5000 }] };
const view = () => {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <WatchReservations merchantId="M-A" balances={balances as never} items={[]} />
    </QueryClientProvider>,
  );
};

describe('watch funding opens without asking the merchant to confirm balances', () => {
  beforeEach(() => {
    openFunding.mockReset().mockResolvedValue(1);
    status = { isError: false, isFetching: false, data: { pilot: true, revision: null, openedAt: null, accounts: [], holds: [] } };
  });

  it('opens the book itself, once, from the synced balances', async () => {
    view();
    await waitFor(() => expect(openFunding).toHaveBeenCalledTimes(1));
    expect(openFunding.mock.calls[0][1]).toBe(7);
  });

  it('shows no checkbox, no confirmation button and no "check your balances" step', async () => {
    view();
    await waitFor(() => expect(openFunding).toHaveBeenCalled());
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText(/confirm balances/i)).toBeNull();
    expect(screen.queryByText(/check your shared balances/i)).toBeNull();
    expect(screen.getByText(/setting up your balances/i)).toBeInTheDocument();
  });

  it('does nothing while stock has not synced yet', async () => {
    const synced = { ...balances, generation: null };
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><WatchReservations merchantId="M-A" balances={synced as never} items={[]} /></QueryClientProvider>);
    expect(openFunding).not.toHaveBeenCalled();
    expect(screen.getByText(/sync merchant stock first/i)).toBeInTheDocument();
  });

  it('does not open anything when watch funding is disabled for the merchant', () => {
    status = { isError: false, isFetching: false, data: { pilot: false, revision: null, openedAt: null, accounts: [], holds: [] } };
    view();
    expect(openFunding).not.toHaveBeenCalled();
  });

  it('shows the failure and offers a retry instead of a confirmation', async () => {
    openFunding.mockRejectedValue(new Error('Reload and reconcile stock'));
    view();
    expect(await screen.findByRole('alert')).toHaveTextContent('Reload and reconcile stock');
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
