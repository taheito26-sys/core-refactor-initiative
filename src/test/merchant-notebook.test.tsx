import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { MerchantNote } from '@/lib/tracker-helpers';

vi.mock('@/lib/i18n', () => ({
  useT: () => {
    const t = (key: string) => key;
    t.lang = 'en';
    t.isRTL = false;
    return t;
  },
}));

vi.mock('@/lib/theme-context', () => ({
  useTheme: () => ({
    settings: { language: 'en', currency: 'QAR', layout: 'flux' },
    update: vi.fn(),
  }),
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { MerchantNotebook } from '@/features/notes/components/MerchantNotebook';
import { MobileBottomNav, tradingNav } from '@/components/layout/AppSidebar';

const notes: MerchantNote[] = [
  {
    id: 'merchant-note:month:2026-12',
    kind: 'month',
    period: '2026-12',
    body: 'December plan',
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'merchant-note:day:2026-12-08',
    kind: 'day',
    period: '2026-12-08',
    body: 'Sent Mohamed 20,000 USDT at 3.77',
    createdAt: 2,
    updatedAt: 2,
  },
  {
    id: 'merchant-note:day:2026-12-09',
    kind: 'day',
    period: '2026-12-09',
    body: 'Follow up with Ali',
    createdAt: 3,
    updatedAt: 3,
  },
  {
    id: 'merchant-note:day:2026-11-30',
    kind: 'day',
    period: '2026-11-30',
    body: 'November note',
    createdAt: 4,
    updatedAt: 4,
  },
];

describe('MerchantNotebook', () => {
  it('shows the selected month, its month note, and only that month\'s day notes', () => {
    render(
      <MerchantNotebook
        notes={notes}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    expect(screen.getByDisplayValue('December plan')).toBeInTheDocument();
    expect(screen.getByText('Sent Mohamed 20,000 USDT at 3.77')).toBeInTheDocument();
    expect(screen.getByText('Follow up with Ali')).toBeInTheDocument();
    expect(screen.queryByText('November note')).not.toBeInTheDocument();
  });

  it('opens today\'s note in the editor from the quick-capture action', async () => {
    render(
      <MerchantNotebook
        notes={notes}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'noteAddToday' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(await screen.findByDisplayValue('Follow up with Ali')).toBeInTheDocument();
  });

  it('searches across months and filters the visible results', async () => {
    render(
      <MerchantNotebook
        notes={notes}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    fireEvent.change(screen.getByLabelText('noteSearch'), { target: { value: 'Mohamed' } });

    await waitFor(() => {
      expect(screen.getByText('Sent Mohamed 20,000 USDT at 3.77')).toBeInTheDocument();
      expect(screen.queryByText('Follow up with Ali')).not.toBeInTheDocument();
      expect(screen.queryByDisplayValue('December plan')).not.toBeInTheDocument();
    });
  });
});

describe('merchant navigation', () => {
  it('keeps the normal five-tab bottom navigation while adding Notebook to the sidebar', () => {
    expect(tradingNav.map(item => item.path)).toEqual([
      '/dashboard',
      '/trading/orders',
      '/trading/stock',
      '/trading/cash',
      '/chat',
      '/notes',
      '/trading/p2p',
    ]);

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <MobileBottomNav onMoreClick={vi.fn()} />
      </MemoryRouter>,
    );

    expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      '/dashboard',
      '/trading/orders',
      '/trading/stock',
      '/trading/cash',
      '/chat',
    ]);
    expect(screen.queryByText('notebook')).not.toBeInTheDocument();
  });
});
