import { it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { WatchCrm } from './WatchCrm';
import { WatchDemo } from './WatchDemo';
import { watchDemo, demoBase } from './watch-demo';
import { directoryRpc, stockRows, profitLeaders, capitalGroups, sampleDirectory } from './watch-directory';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc } }));
vi.mock('@/lib/i18n', () => ({ useT: () => ({ isRTL: false }) }));
afterEach(() => {
  cleanup();
  rpc.mockReset();
});
const { items, deals } = watchDemo('2026-12-18');
it('uses current custody, keeps unassigned capital and excludes sold, unknown and reserved stock from the appropriate totals', () => {
  const rows = stockRows(items, deals, '2026-12-18');
  expect(rows.length).toBe(6);
  expect(capitalGroups(rows).map((g) => g.value)).toEqual([15890000, 6113750, 4010000]);
  const moved = { ...rows[0].item, current_location_id: null, status: 'in_transit' };
  expect(stockRows([moved], deals)[0].site).toBe('transit');
  expect(stockRows([moved], [])[0].cost).toBeNull();
  expect(
    stockRows(
      [moved],
      [{ ...deals.find((d) => d.side === 'sell')!, watch_id: moved.id, delivered_at: null }],
    )[0].reserved,
  ).toBe(true);
});
it('ranks realized profit, omitting a reversed sale and respecting month selection', () => {
  const top = profitLeaders(deals, '2026-12');
  expect(top.map((d) => d.profit_qar)).toEqual([24400, 15800, 4500, 4425]);
  expect(profitLeaders([{ ...top[0], reversed_at: '2026-12-19' }], '2026-12')).toHaveLength(0);
  expect(profitLeaders(deals, '2026-11')).toHaveLength(0);
});
it('keeps dashboard and CRM demo links isolated', () => {
  const { container } = render(
    <MemoryRouter initialEntries={[demoBase + '/crm?kind=supplier']}>
      <WatchDemo />
    </MemoryRouter>,
  );
  expect(screen.getByText('Crescent Time')).toBeVisible();
  expect(container.querySelectorAll('.wc-summary')).toHaveLength(3);
  for (const link of container.querySelectorAll('details a'))
    expect(link.getAttribute('href')).toMatch(/^\/c\/watches\/demo\//);
  expect(container.querySelector('form')).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
});
it('saves a supplier and refreshes the shared directory without submitting payments', async () => {
  rpc.mockResolvedValue({ data: 'new-id', error: null });
  const reload = vi.fn(async () => {});
  render(
    <MemoryRouter initialEntries={['/c/watches/crm?kind=supplier']}>
      <WatchCrm
        deals={deals}
        items={items}
        directory={sampleDirectory(deals)}
        saveRecord={(args, link) =>
          directoryRpc<string>(link ? 'link_watch_contact' : 'save_watch_directory', args)
        }
        reload={reload}
        base="/c/watches"
      />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText('New supplier'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Test supplier' } });
  fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '+123' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(rpc).toHaveBeenCalledExactlyOnceWith('save_watch_directory', {
    entry: expect.objectContaining({ kind: 'supplier', phone: '+123', name: 'Test supplier' }),
  });
});
