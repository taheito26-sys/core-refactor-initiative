import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/i18n', () => ({ useT: () => Object.assign((k: string) => k, { lang: 'en', isRTL: false }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn(async () => ({ data: { fetchedAt: '2026-12-20T09:40:00Z', banks: [{ name: 'KFH', buy: 14.8, sell: 14.9, updatedAt: null }, { name: 'NBE', buy: 13.7, sell: 14.9, updatedAt: null }, { name: 'CIB', buy: 13.8, sell: 14.9, updatedAt: null }], cbe: { name: 'CBE', buy: 14.8, sell: 14.9, updatedAt: null }, dohaBank: { name: 'QIIB', egpPerQarSell: 14.1 }, errors: [] }, error: null })) } } }));
vi.mock('@/lib/tracker-backup', () => ({ getCurrentTrackerState: () => null }));

import { EgpSellingRateAdvisor } from '@/features/fx/EgpSellingRateAdvisor';
import { SETTINGS_KEY } from '@/features/fx/useAdvisorSettings';

const answer = (ok: boolean) =>
  vi.stubGlobal('fetch', vi.fn(async () => ok
    ? { ok: true, status: 200, json: async () => ({ result: 'success', time_last_update_unix: 1797724951, rates: { EGP: 14.875285 } }) }
    : { ok: false, status: 503, json: async () => ({}) }));

function show(snapshot?: React.ComponentProps<typeof EgpSellingRateAdvisor>['snapshot']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><EgpSellingRateAdvisor snapshot={snapshot} /></QueryClientProvider>);
}

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('EGP selling rate advisor', () => {
  it('shows 56.69 for a 3.82 target and a manual 14.84 rate', async () => {
    answer(false);
    show();
    fireEvent.change(screen.getByLabelText('Reference source'), { target: { value: 'manual' } });
    fireEvent.change(screen.getByLabelText('Manual rate'), { target: { value: '14.84' } });
    expect(screen.getByTestId('required-price').textContent).toBe('56.69');
  });

  it('uses the live mid-market rate when it loads', async () => {
    answer(true);
    show();
    await waitFor(() => expect(screen.getByTestId('required-price').textContent).toBe('56.82'));
  });

  it('falls back to the manual rate and says so when the chosen source has no live rate', async () => {
    answer(true);
    show();
    await screen.findByTestId('required-price');
    fireEvent.change(screen.getByLabelText('Manual rate'), { target: { value: '14.84' } });
    fireEvent.change(screen.getByLabelText('Reference source'), { target: { value: 'doha_best' } });
    expect(screen.getByTestId('required-price').textContent).toBe('56.69');
    expect(screen.getByRole('status').textContent).toContain('no live rate');
  });

  it('asks for a manual rate instead of inventing one when live data fails', async () => {
    answer(false);
    show();
    expect(await screen.findByTestId('no-rate')).toBeTruthy();
  });

  it('judges an offered price against the required one', async () => {
    answer(false);
    show();
    fireEvent.change(screen.getByLabelText('Reference source'), { target: { value: 'manual' } });
    fireEvent.change(screen.getByLabelText('Manual rate'), { target: { value: '14.84' } });
    fireEvent.change(screen.getByLabelText('Offered price'), { target: { value: '57' } });
    expect(screen.getByTestId('price-check').textContent).toContain('Above your required price');
    expect(screen.getByTestId('price-check').textContent).toContain('+310.00 EGP on 1,000 USDT');
    fireEvent.change(screen.getByLabelText('Offered price'), { target: { value: '56' } });
    expect(screen.getByTestId('price-check').textContent).toContain('Below your required price');
  });

  it('keeps the inputs after a reload', async () => {
    answer(false);
    const first = show();
    fireEvent.change(screen.getByLabelText('Manual rate'), { target: { value: '14.84' } });
    fireEvent.click(screen.getByRole('button', { name: '3.85' }));
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toMatchObject({ target: 3.85, manualRate: 14.84 });
    first.unmount();
    show();
    expect((screen.getByLabelText('Manual rate') as HTMLInputElement).value).toBe('14.84');
    expect((screen.getByLabelText('Target selling rate') as HTMLInputElement).value).toBe('3.85');
  });

  it('shows the connected bank rates in the comparison table', async () => {
    answer(true);
    show();
    await waitFor(() => expect(screen.getAllByText('14.8000').length).toBeGreaterThan(1));
    fireEvent.change(screen.getByLabelText('Reference source'), { target: { value: 'cbe_buy' } });
    expect(screen.getByTestId('required-price').textContent).toBe('56.54');
  });

  it('works out best and average Doha house rates from the merchant entries', async () => {
    answer(false);
    show();
    for (const [name, rate] of [['Alpha', '14.80'], ['Beta', '14.86']]) {
      fireEvent.change(screen.getByLabelText('Exchange house name'), { target: { value: name } });
      fireEvent.change(screen.getByLabelText('Exchange house rate'), { target: { value: rate } });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    }
    fireEvent.change(screen.getByLabelText('Reference source'), { target: { value: 'doha_best' } });
    expect(screen.getByTestId('required-price').textContent).toBe('56.77');
    fireEvent.change(screen.getByLabelText('Reference source'), { target: { value: 'doha_avg' } });
    expect(screen.getByTestId('required-price').textContent).toBe('56.65');
  });

  it('compares the Banque Misr buy-tab average with the required price', async () => {
    answer(false);
    const offer = (price: number, nick: string, methods: string[]) => ({ price, nick, methods, min: 0, max: 0, available: nick === 'small' ? 500 : 5000, trades: 0, completion: 1 });
    show({ ts: 1797760000000, buyOffers: [], banqueMisrSellOffers: [offer(56.1, 'a', ['Banque Misr']), offer(56.14, 'b', ['Instapay', 'Banque Misr']), offer(56.18, 'c', ['Banque Misr']), offer(50, 'small', ['Banque Misr'])] });
    fireEvent.change(screen.getByLabelText('Reference source'), { target: { value: 'manual' } });
    fireEvent.change(screen.getByLabelText('Manual rate'), { target: { value: '14.84' } });
    expect(screen.getByTestId('misr-average').textContent).toBe('56.14');
    expect(screen.getByTestId('misr-compare').textContent).toContain('pays 0.55 EGP');
  });

  it('says so when the market scan has no Banque Misr ads', async () => {
    answer(false);
    show({ ts: 1, buyOffers: [], banqueMisrSellOffers: [] });
    expect(screen.getByTestId('no-misr')).toBeTruthy();
  });
});
