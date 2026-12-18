import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { exchangePreview, refundPreview } from './watch-exchanges';
import { dealTotals, type Deal } from './watch-deals';
import { WatchExchangeForm } from './WatchExchangeForm';
import type { WatchItem } from './watch-inventory';

vi.mock('@/lib/i18n', () => ({ useT: () => ({ isRTL: false }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
afterEach(cleanup);
const funding = {
  pilot: true,
  revision: 1,
  openedAt: 'now',
  holds: [],
  accounts: [{ source: 'stock', name: 'Stock', currency: 'USDT', balance: 7000, held: 100 }],
};
const watch = { id: 'a', brand: 'A', model: 'Model', status: 'in_stock', serial_number: '123' } as WatchItem;
const purchase = {
  id: 'a1',
  watch_id: 'a',
  side: 'buy',
  total_qar: 36500,
  paid_qar: 36500,
  fee_qar: 0,
  delivered_at: 'today',
  payments: [],
} as Deal;
const sale = {
  id: 'a2',
  watch_id: 'a',
  side: 'sell',
  total_qar: 43800,
  paid_qar: 43800,
  fee_qar: 0,
  delivered_at: 'today',
  profit_qar: 7300,
  payments: [{ status: 'cleared', source: 'stock', amount: 7000 }],
} as Deal;
describe('Watch exchanges', () => {
  it('nets only same-counterparty valuations and never applies the credit twice', () => {
    expect(exchangePreview(12000, 14000, true, [])).toMatchObject({
      credit: 0,
      payable: 14000,
      receivable: 12000,
    });
    expect(exchangePreview(12000, 12000, false, [])).toMatchObject({
      credit: 12000,
      payable: 0,
      receivable: 0,
    });
    expect(exchangePreview(14000, 12000, false, [])).toMatchObject({
      credit: 12000,
      payable: 0,
      receivable: 2000,
    });
  });
  it('restores acquisition cost and removes reversed profit, respecting active holds', () => {
    expect(dealTotals([purchase, { ...sale, reversed_at: 'now' }])).toEqual({
      cost: 36500,
      payable: 0,
      receivable: 0,
      profit: 0,
    });
    expect(refundPreview([sale], funding)).toMatchObject({
      blocked: true,
      rows: [{ delta: -7000, after: -100 }],
    });
  });
  it('saves a 2,000 USDT difference and two locations without confirming custody', () => {
    const save = vi.fn();
    render(
      <WatchExchangeForm
        editor={{ action: 'swap' }}
        book={{ buyers: [], bankSources: [], deals: [purchase] }}
        items={[watch]}
        locations={['Dubai', 'Doha'].map((city) => ({
          id: city,
          name: city,
          city,
          country: null,
          location_type: 'store',
          active: true,
        }))}
        funding={funding}
        save={save}
        busy={false}
        cancel={() => {}}
      />,
    );
    const fill = (name: RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(name), { target: { value } });
    fill(/^Inventory/, 'a');
    fill(/^Trading partner/, 'Dealer');
    fill(/^Sale location/, 'Dubai');
    fill(/^Purchase location/, 'Doha');
    fill(/^Brand/, 'B');
    fill(/^Model/, 'Second');
    fill(/^Valuation currency/, 'USDT');
    fill(/^QAR \/ USDT/, '3.65');
    fill(/^Outgoing value/, '12000');
    fill(/^Incoming value/, '14000');
    fireEvent.click(screen.getByText('Next · Incoming watch'));
    fireEvent.click(screen.getByText('Review swap'));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByText('You pay 7,300.00 QAR')).toBeVisible();
    fireEvent.click(screen.getByText('Add cleared payment'));
    fill(/^Amount/, '2000');
    expect(screen.getByText('Remaining 0.00 QAR')).toBeVisible();
    fireEvent.click(screen.getByText('Save agreement'));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'swap',
        outgoing: expect.objectContaining({ watchId: 'a', location: 'Dubai', price: '12000' }),
        incoming: expect.objectContaining({ brand: 'B', location: 'Doha', price: '14000' }),
        legs: [expect.objectContaining({ source: 'stock', amount: '2000', rate: '3.65' })],
      }),
    );
  });
});
