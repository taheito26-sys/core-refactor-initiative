import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CustomKpis } from '@/features/dashboard/components/CustomKpis';
import { useKpiLayout, recommended } from '@/features/dashboard/useKpiLayout';
import { trackerKpis } from '@/features/dashboard/tracker-kpis';

const auth = vi.hoisted(() => ({
  user: { id: 'one', user_metadata: {} },
  updateUser: vi.fn(async () => ({ error: null })),
}));
vi.mock('@/features/auth/auth-context', () => ({ useAuth: () => auth }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth } }));
vi.mock('@/features/p2p/merchant-watch/useMerchantWatch', () => ({ useMerchantWatch: () => ({ watched: [] }) }));
afterEach(() => {
  cleanup();
  localStorage.clear();
  auth.user = { id: 'one', user_metadata: {} };
  auth.updateUser.mockClear();
});

const stats = { rev: 100, net: 11, qty: 20, fee: 2, count: 2, avgMgn: 11 };
const options = trackerKpis(false, String, true, stats, stats, stats, 10, 30, 40, {
  lead: { remaining: 30, currency: 'QAR' },
  others: [{ remaining: 20, currency: 'EGP' }], debtorCount: 2, openCount: 3,
});

function Dashboard() {
  const { current, visible, save, saving } = useKpiLayout(false);
  return <>
    {visible('net') && <span>Monthly profit</span>}
    <CustomKpis key={auth.user.id} layout={current} save={save} saving={saving}
      overview={[{ key: 'net', label: 'Profit card' }]} trackerOptions={options}
      lang="en" period="today" onPeriod={() => {}} />
  </>;
}

const click = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));
it('saves card visibility and extra metrics per user, supports search and cancellation', async () => {
  const view = render(<Dashboard />);
  click(/Customize/);
  click(/Profit card/);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Open loans' } });
  click(/Open loans/);
  click(/Save KPIs/);
  await waitFor(() => expect(screen.getByRole('button', { name: /Customize/ })).toBeEnabled());
  expect(auth.updateUser).toHaveBeenCalledOnce();
  expect(screen.queryByText('Monthly profit')).toBeNull();
  expect(screen.getByText('Open loans')).toBeTruthy();
  auth.user.id = 'two';
  view.rerender(<Dashboard />);
  expect(screen.getByText('Monthly profit')).toBeTruthy();
  expect(screen.queryByText('Open loans')).toBeNull();
  view.unmount();
  auth.user.id = 'one';
  render(<Dashboard />);
  click(/Customize/);
  click(/Restore defaults/);
  click(/Cancel/);
  expect(screen.getByText('Open loans')).toBeTruthy();
});

it('preserves deliberately empty account layouts and restores recommended cards', async () => {
  auth.user.user_metadata = { merchant_dashboard_v1: { overview: [], pinned: [] } };
  render(<Dashboard />);
  expect(screen.getByText(/Pick any/)).toBeTruthy();
  click(/Customize/);
  click(/Restore defaults/);
  click(/Save KPIs/);
  await waitFor(() => expect(screen.getByRole('button', { name: /Customize/ })).toBeEnabled());
  expect(screen.getByText('Monthly profit')).toBeTruthy();
  expect(screen.getByText('Fees · this month')).toBeTruthy();
});

it('migrates legacy pins and never adds distinct currencies', () => {
  localStorage.setItem('dashboard-pinned-kpis:one', JSON.stringify(['tracker:loans']));
  render(<Dashboard />);
  expect(screen.getByText(/30.*QAR/)).toBeTruthy();
  expect(screen.getByText(/20.*EGP/)).toBeTruthy();
});

it('resolves defaults in both layouts and masks every profit and margin', () => {
  expect(recommended.pinned.every(id => options.some(o => o.id === id))).toBe(true);
  expect(options.filter(o => /profit|margin/.test(o.id)).map(o => o.value)).toEqual(Array(6).fill('••••••'));
});

it('can remove all cards and persist an empty selection without losing the picker', async () => {
  render(<Dashboard />);
  click(/Customize/);
  click(/Clear all/);
  click(/Save KPIs/);
  await waitFor(() => expect(screen.getByRole('button', { name: /Customize/ })).toBeEnabled());
  expect(auth.updateUser).toHaveBeenCalledWith({
    data: { merchant_dashboard_v1: { overview: [], pinned: [], updatedAt: expect.any(Number) } },
  });
  expect(screen.queryByText('Monthly profit')).toBeNull();
  expect(screen.getByText(/Pick any/)).toBeTruthy();
});
