import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

import WatchInventoryPage from './WatchInventoryPage';

const { auth, rpc, inventory } = vi.hoisted(() => ({
  auth: vi.fn(),
  rpc: vi.fn(),
  inventory: vi.fn(),
}));
vi.mock('@/features/auth/auth-context', () => ({ useAuth: auth }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc } }));
vi.mock('@/lib/i18n', () => ({ useT: () => ({ isRTL: false }) }));
vi.mock('./watch-inventory', () => ({
  listWatchInventory: inventory,
  listWatchShareRecipients: async () => [],
}));
vi.mock('./WatchFunds', () => ({ WatchFunds: () => <div>Dealer balances</div> }));

function show(path = '/c/watches') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} initialEntries={[path]}>
        <WatchInventoryPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const account = {
  userId: 'u',
  profile: { user_id: 'u', role: 'customer', status: 'approved' },
  customerProfile: { user_id: 'u' },
  merchantProfile: null,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
});

describe('watch workspace access', () => {
  it('refuses an ordinary customer connection', async () => {
    auth.mockReturnValue(account);
    rpc.mockResolvedValue({ data: null, error: null });
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
    expect(rpc).toHaveBeenCalledWith('watch_portal_merchant');
    expect(inventory).not.toHaveBeenCalled();
  });
  it('does not infer access from a merchant profile', async () => {
    auth.mockReturnValue({ ...account, customerProfile: null, merchantProfile: { merchant_id: 'M' } });
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('loads only the authorized inventory and filters by custody location', async () => {
    auth.mockReturnValue(account);
    rpc.mockResolvedValue({ data: 'M', error: null });
    inventory.mockResolvedValue({
      locations: [{ id: 'site', name: 'Store', city: 'Dubai' }],
      items: [
        {
          id: '1',
          brand: 'Test',
          model: 'Chronograph',
          category: 'new',
          condition: 'new',
          current_location_id: 'site',
        },
      ],
      documents: [],
      events: [],
      shares: [],
    });
    show();
    expect(await screen.findByText('Net revenue')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Luxury Watches' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Stock' }));
    expect(screen.getByText('Test Chronograph')).toBeVisible();
    expect(inventory).toHaveBeenCalledWith('M');
    expect(screen.getByText('Dealer balances')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Unassigned/ }));
    expect(screen.queryByText('Test Chronograph')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Dubai/ }));
    expect(screen.getByText('Test Chronograph')).toBeVisible();

    const trade = screen.getByRole('button', { name: 'Orders' });
    fireEvent.click(trade);
    expect(trade).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Test Chronograph')).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Stock' }));
    expect(screen.getByText('Test Chronograph')).toBeVisible();
  });

  it('blocks access when the authenticated identity and customer profile differ', () => {
    auth.mockReturnValue({ ...account, userId: 'other' });
    show();
    expect(screen.getByRole('alert')).toBeVisible();
    expect(inventory).not.toHaveBeenCalled();
  });
});
