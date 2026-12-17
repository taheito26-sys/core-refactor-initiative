import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WatchDealForm } from './WatchDealForm';
import { cents, dealTotals, preview, type Deal } from './watch-deals';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/lib/i18n', () => ({ useT: () => ({ isRTL: false }) }));
afterEach(cleanup);

describe('watch purchase and sale', () => {
  it('rounds settlement amounts in cents and leaves pending bank transfers unpaid', () => {
    expect(cents('1.005', '1')).toBe(101);
    const leg = { source: 'stock', rate: '3.65', amount: '10', fee: false, pending: false, reference: '' };
    expect(preview(5000, [leg, { ...leg, fee: true }, { ...leg, pending: true }])).toEqual({
      paid: 3650,
      pending: 3650,
      fees: 3650,
      due: 1350,
      over: true,
    });
  });

  it('distinguishes pending handover, realized profit and unpaid installments', () => {
    const purchase = {
      watch_id: 'w',
      side: 'buy',
      delivered_at: 'today',
      fee_qar: 5,
      total_qar: 100,
      paid_qar: 80,
    } as Deal;
    const sale = {
      watch_id: 'w',
      side: 'sell',
      delivered_at: null,
      total_qar: 160,
      paid_qar: 70,
      profit_qar: null,
    } as Deal;
    expect(dealTotals([purchase, sale])).toEqual({ cost: 105, profit: 0, payable: 20, receivable: 90 });
    expect(dealTotals([purchase, { ...sale, delivered_at: 'today', profit_qar: 52 }])).toEqual({
      cost: 0,
      profit: 52,
      payable: 20,
      receivable: 90,
    });
  });

  it('submits the selected location, fee-free stock payment and receipt separately', () => {
    const save = vi.fn();
    render(
      <WatchDealForm
        editor={{ action: 'buy' }}
        items={[]}
        funding={{
          pilot: true,
          revision: 1,
          holds: [],
          openedAt: 'today',
          accounts: [{ source: 'stock', balance: 100, currency: 'USDT', held: 0, name: 'USDT' }],
        }}
        book={{ bankSources: [], buyers: [], deals: [] }}
        locations={[
          { id: 'a', name: 'Vault', city: 'Dubai', country: 'UAE', location_type: 'vault', active: true },
        ]}
        busy={false}
        save={save}
        cancel={() => {}}
      />,
    );
    const fill = (name: RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(name), { target: { value } });
    fill(/^Brand/, 'Brand');
    fill(/^Model/, 'Model');
    fill(/^Supplier/, 'Supplier');
    fill(/^Deal location/, 'a');
    fill(/^Agreed price/, '36.50');
    fireEvent.click(screen.getByText('Add payment'));
    fill(/^Amount/, '10');
    fill(/^QAR \/ USDT/, '3.65');
    expect(screen.getByText('Payable 0.00 QAR')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'buy',
        location: 'a',
        delivered: false,
        party: 'Supplier',
        brand: 'Brand',
        legs: [expect.objectContaining({ source: 'stock', amount: '10', rate: '3.65' })],
      }),
    );
  });
});
