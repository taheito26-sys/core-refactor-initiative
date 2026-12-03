import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const saveProfile = vi.fn().mockResolvedValue(undefined);
let liquidity: Record<string, unknown> = {};
vi.mock('@/integrations/supabase/client', () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return { supabase: { channel: () => channel, removeChannel: vi.fn() } };
});
vi.mock('@/lib/theme-context', () => ({ useTheme: () => ({ settings: { language: 'en' } }) }));
vi.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ merchantProfile: { merchant_id: 'M-ME' } }) }));
vi.mock('@/features/merchants/liquidity/useMerchantLiquidity', () => ({ useMerchantLiquidity: () => liquidity }));
import { SharedCashCard } from '@/features/cash/SharedCashCard';

const profile = (over: Record<string, unknown> = {}) => ({
  merchantId: 'M-ME', publishCashEnabled: false, publishUsdtEnabled: false, publishedCashAmount: null, publishedUsdtAmount: 5,
  cashPublishMode: 'status', usdtPublishMode: 'exact', cashRangeMin: null, cashRangeMax: null, usdtRangeMin: null, usdtRangeMax: null,
  cashStatus: 'unavailable', usdtStatus: 'available', reserveBufferCash: 0, reserveBufferUsdt: 0, visibilityScope: 'network', autoSyncEnabled: true,
  lastPublishedAt: null, expiresAt: null, status: 'active', ...over,
});
const partner = (over: Record<string, unknown> = {}) => ({
  merchantId: 'M-PARTNER', relationshipId: 'r1', merchantName: 'Partner Exchange', relationshipStatus: 'active', region: null,
  cash: { enabled: true, mode: 'exact', exactAmount: 125000, rangeMin: null, rangeMax: null, status: 'available', reserveBuffer: 0 },
  usdt: { enabled: false, mode: 'status', exactAmount: null, rangeMin: null, rangeMax: null, status: 'unavailable', reserveBuffer: 0 },
  updatedAt: new Date().toISOString(), expiresAt: null, isStale: false, ...over,
});
const setup = (myProfile: unknown, boardEntries: unknown[] = []) => {
  liquidity = { myProfile: myProfile, boardEntries, isLoading: false, isSaving: false, liquidityTableMissing: false, saveProfile };
};
const show = (props: { totalCash: number; loaded: boolean }) => render(<QueryClientProvider client={new QueryClient()}><SharedCashCard {...props} /></QueryClientProvider>);
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); });

describe('sharing cash with connected merchants', () => {
  it('turning sharing on publishes the total to relationships only, keeping the USDT settings', async () => {
    setup(profile());
    show({ totalCash: 171100.456, loaded: true });
    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: 'Share my total cash' })); });
    expect(saveProfile).toHaveBeenCalledTimes(1);
    expect(saveProfile.mock.calls[0][0]).toMatchObject({
      publishCashEnabled: true, cashPublishMode: 'exact', publishedCashAmount: 171100.46, cashStatus: 'available',
      visibilityScope: 'relationships', autoSyncEnabled: false, publishedUsdtAmount: 5, usdtPublishMode: 'exact',
    });
  });

  it('status-only sharing never stores the amount', async () => {
    setup(profile({ publishCashEnabled: true, cashPublishMode: 'exact', publishedCashAmount: 1000, cashStatus: 'available' }));
    show({ totalCash: 1000, loaded: true });
    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: 'Show exact amount' })); });
    expect(saveProfile.mock.calls[0][0]).toMatchObject({ publishCashEnabled: true, cashPublishMode: 'status', publishedCashAmount: null });
  });

  it('turning sharing off clears the published amount', async () => {
    setup(profile({ publishCashEnabled: true, cashPublishMode: 'exact', publishedCashAmount: 1000, cashStatus: 'available' }));
    show({ totalCash: 1000, loaded: true });
    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: 'Share my total cash' })); });
    expect(saveProfile.mock.calls[0][0]).toMatchObject({ publishCashEnabled: false, publishedCashAmount: null, cashStatus: 'unavailable' });
  });

  it('republishes when the balance changes, but never before the cloud state is loaded', async () => {
    vi.useFakeTimers();
    setup(profile({ publishCashEnabled: true, cashPublishMode: 'exact', publishedCashAmount: 1000, cashStatus: 'available' }));
    const view = show({ totalCash: 0, loaded: false });
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(saveProfile).not.toHaveBeenCalled();
    view.rerender(<QueryClientProvider client={new QueryClient()}><SharedCashCard totalCash={1500} loaded /></QueryClientProvider>);
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(saveProfile).toHaveBeenCalledTimes(1);
    expect(saveProfile.mock.calls[0][0]).toMatchObject({ publishedCashAmount: 1500, publishCashEnabled: true });
  });

  it('does not republish when the shared amount is already current', async () => {
    vi.useFakeTimers();
    setup(profile({ publishCashEnabled: true, cashPublishMode: 'exact', publishedCashAmount: 1000, cashStatus: 'available' }));
    show({ totalCash: 1000, loaded: true });
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it('lists what connected merchants share and hides own, pending, stale, unshared and unconnected rows', () => {
    setup(profile(), [
      partner(),
      partner({ merchantId: 'M-ME', merchantName: 'Myself' }),
      partner({ merchantId: 'M-P', merchantName: 'Pending Co', relationshipStatus: 'pending' }),
      partner({ merchantId: 'M-S', merchantName: 'Stale Co', isStale: true }),
      partner({ merchantId: 'M-N', merchantName: 'Network Co', relationshipId: null, relationshipStatus: 'network' }),
      partner({ merchantId: 'M-O', merchantName: 'Off Co', cash: { ...partner().cash, enabled: false } }),
      partner({ merchantId: 'M-H', merchantName: 'Hidden Co', cash: { ...partner().cash, mode: 'status', status: 'limited' } }),
    ]);
    show({ totalCash: 0, loaded: true });
    expect(screen.getByText('Partner Exchange')).toBeTruthy();
    expect(screen.getByText(/125,000/)).toBeTruthy();
    expect(screen.getByText('Hidden Co')).toBeTruthy();
    expect(screen.getByText('Limited')).toBeTruthy();
    for (const name of ['Myself', 'Pending Co', 'Stale Co', 'Network Co', 'Off Co']) expect(screen.queryByText(name)).toBeNull();
  });

  it('shows an empty message when nobody shares', () => {
    setup(profile(), []);
    show({ totalCash: 0, loaded: true });
    expect(screen.getByText('No connected merchant is sharing cash right now.')).toBeTruthy();
  });
});
