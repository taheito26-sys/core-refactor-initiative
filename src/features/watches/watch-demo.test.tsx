import { describe, it, expect, vi, afterEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, render, screen } from '@testing-library/react';
import { WatchDemo } from './WatchDemo';
import { watchDemo, demoBase, demoRoute } from './watch-demo';
import { watchPerformance } from './watch-dashboard';

vi.mock('@/lib/i18n', () => ({ useT: () => ({ isRTL: false }) }));
const db = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: db }));
afterEach(cleanup);
describe('Watch demo', () => {
  it('reconciles inventory, payments and profit even at a month boundary', () => {
    const { cycles, deals, balances } = watchDemo('2027-01-01');
    expect(cycles.filter((c) => c.item.status === 'in_stock')).toHaveLength(6);
    expect(deals).toHaveLength(14);
    for (const { purchase, order } of cycles) {
      expect(purchase.delivered_at).toBeTruthy();
      if (order) expect(order.deal_date >= purchase.deal_date).toBe(true);
    }
    expect(watchPerformance(deals, '2027-01')).toMatchObject({
      period: { sold: 4, revenue: 37340000, profit: 4912500 },
      stockCost: 26013750,
      payable: 0,
      outstanding: 0,
      awaiting: 0,
    });
    expect(balances).toEqual({ USDT: 90750, bank: 244600, cash: 53400 });
  });
  it.each(['', '/stock', '/orders', '/orders?q=demo-3-sale'])(
    'renders %s without account access or transaction forms',
    (page) => {
      const { container } = render(
        <MemoryRouter initialEntries={[demoBase + page]}>
          <WatchDemo />
        </MemoryRouter>,
      );
      expect(screen.getByText('Exit demo')).toBeVisible();
      expect(container.querySelector('form')).toBeNull();
      for (const a of screen.getAllByRole('link')) {
        if (a.textContent !== 'Exit demo')
          expect(a.getAttribute('href')).toMatch(/^\/c\/watches\/demo(\/|$)/);
      }
      if (page.includes('?')) expect(container.querySelector('details[open]')).toHaveTextContent('Cartier');
      expect(db.from).not.toHaveBeenCalled();
      expect(db.rpc).not.toHaveBeenCalled();
      expect(demoRoute('/c/watches/orders')).toBe(demoBase + '/orders');
    },
  );
});
