import { describe, it, expect, vi, afterEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { watchDemo, demoBase } from './watch-demo';
import { WatchDemo } from './WatchDemo';
import { DealSummary } from './WatchInsights';
import { salesStats, realized, ageDays } from './watch-insights';
vi.mock('@/lib/i18n', () => ({ useT: () => ({ isRTL: false }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
afterEach(cleanup);
const { deals, cycles } = watchDemo('2026-12-18');
const sale = cycles[0].order!;
describe('Watch list insights', () => {
  it('weights margin by delivered revenue and excludes reversals and reservations', () => {
    const rows = [...deals, { ...sale, delivered_at: null }, { ...sale, reversed_at: '2026-12-19' }];
    expect(salesStats(rows)).toEqual({
      count: 4,
      profit: 49125,
      revenue: 373400,
      margin: (49125 * 100) / 373400,
    });
    expect(realized(rows.at(-1)!)).toBeNull();
    expect(realized(rows.at(-2)!)).toBeNull();
    expect(ageDays('2026-11-30T22:00:00Z', '2026-12-09')).toBe(8);
  });
  it('shows losses and partial bank clearance separately from total due', () => {
    const loss = {
      ...sale,
      paid_qar: 100000,
      profit_qar: -11800,
      cost_qar: 129800,
      payments: [{ ...sale.payments[0], status: 'pending' as const, value_qar: 3000 }],
    };
    const { container } = render(
      <details>
        <DealSummary deal={loss} />
      </details>,
    );
    const card = container.querySelector('summary')!;
    expect(card).toHaveTextContent('-11,800');
    expect(card).toHaveTextContent('-10.0%');
    expect(card).toHaveTextContent('Due 18,000 QAR');
    expect(card).toHaveTextContent('Pending clearance · 3,000 QAR');
  });
  it('compares collapsed cards, sorts by profit and recalculates totals on search', () => {
    const { container } = render(
      <MemoryRouter initialEntries={[demoBase + '/orders']}>
        <WatchDemo />
      </MemoryRouter>,
    );
    const first = () => container.querySelector('summary')!;
    expect(container.querySelector('details[open]')).toBeNull();
    for (const text of ['102,200', '118,000', '15,800', '13.4%'])
      expect(within(first()).getByText(text)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'profit' } });
    expect(first()).toHaveTextContent('Aquanaut');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Cartier' } });
    expect(container.querySelector('.wi-totals')).toHaveTextContent('4,500');
    expect(container.querySelectorAll('summary')).toHaveLength(1);
  });
  it('sorts by stock cost and shows the share of recorded inventory', () => {
    const { container } = render(
      <MemoryRouter initialEntries={[demoBase + '/stock']}>
        <WatchDemo />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'cost' } });
    expect(container.querySelector('.wi-card summary')).toHaveTextContent('Royal Oak');
    expect(container.querySelector('.wi-card summary')).toHaveTextContent('53.4%');
  });
});

it('keeps stock capital aligned with search and restores the list after closing a swap', () => {
  const { container } = render(
    <MemoryRouter initialEntries={[demoBase + '/stock']}>
      <WatchDemo scope="stock-capital" />
    </MemoryRouter>,
  );
  const capital = () => container.querySelector('.lw-capital')!;
  expect(capital()).toHaveTextContent('260,137.50 QAR');
  expect(capital()).toHaveTextContent('61,137.5');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Dubai' } });
  expect(capital()).toHaveTextContent('61,137.50 QAR');
  expect(capital()).not.toHaveTextContent('Hong Kong');
  fireEvent.click(screen.getByRole('link', { name: 'Swap watches' }));
  const panel = container.querySelector('.lw-panel')!;
  expect(panel).toHaveAttribute('open');
  fireEvent.click(within(panel as HTMLElement).getByText('Cancel'));
  expect(screen.getByRole('searchbox')).toHaveValue('Dubai');
  expect(container.querySelectorAll('.wi-card')).toHaveLength(2);
});
