import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { watchPerformance } from './watch-dashboard';
import { WatchLookup } from './WatchLookup';
import type { Deal } from './watch-deals';
vi.mock('@/lib/i18n', () => ({ useT: () => ({ isRTL: false }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const buy = {
  watch_id: 'w',
  side: 'buy',
  total_qar: 39000,
  paid_qar: 35000,
  fee_qar: 1000,
  delivered_at: '2026-11-12',
} as Deal;
const sale = {
  watch_id: 'w',
  side: 'sell',
  total_qar: 50000.51,
  cost_qar: 40000,
  fee_qar: 250.13,
  paid_qar: 30000,
  delivered_at: '2026-11-30T22:00:00Z',
} as Deal;
describe('Watch dashboard', () => {
  it('keeps reserved inventory at cost without recognizing an undelivered sale', () => {
    const stats = watchPerformance([buy, { ...sale, delivered_at: null }], '2026-12');
    expect(stats).toMatchObject({
      stockCost: 4000000,
      payable: 400000,
      outstanding: 2000051,
      awaiting: 1,
      period: { revenue: 0, profit: 0 },
    });
  });
  it('tracks handover in Qatar time and reverses a later return exactly once', () => {
    const stats = watchPerformance([buy, sale], '2026-12');
    expect(stats.stockCost).toBe(0);
    expect(stats.months[4].revenue).toBe(0);
    expect(stats.period).toMatchObject({ sold: 1, revenue: 5000051, profit: 975038 });
    const returned = watchPerformance([buy, { ...sale, reversed_at: '2027-01-04' }], '2027-01');
    expect(returned.months[4]).toEqual(stats.period);
    expect(returned.period).toMatchObject({ sold: 0, returns: 1, revenue: -5000051, profit: -975038 });
    expect(returned).toMatchObject({ stockCost: 4000000, outstanding: 0 });
  });
  it('selects catalog entries and clears dependent fields when switching brands', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: true,
        json: async () =>
          url.endsWith('index.json')
            ? { brands: [{ brand: 'Rolex', file: 'r', count: 1 }] }
            : [['Daytona', [['126500LN', 'Daytona steel']]]],
      })),
    );
    render(<WatchLookup />);
    const [brand, model, reference] = screen.getAllByRole('combobox');
    fireEvent.focus(brand);
    fireEvent.change(brand, { target: { value: 'Ro' } });
    fireEvent.click(await screen.findByRole('option', { name: /Rolex/ }));
    fireEvent.focus(model);
    fireEvent.click(await screen.findByRole('option', { name: /Daytona/ }));
    fireEvent.focus(reference);
    fireEvent.click(await screen.findByRole('option', { name: /126500LN/ }));
    expect(reference).toHaveValue('126500LN');
    fireEvent.change(brand, { target: { value: 'Independent' } });
    expect(model).toHaveValue('');
    expect(reference).toHaveValue('');
    expect(brand).toHaveValue('Independent');
  });
});
