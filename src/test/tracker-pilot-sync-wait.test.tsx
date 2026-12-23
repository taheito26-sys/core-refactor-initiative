import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { loadSnapshot, saveNow, toastError } = vi.hoisted(() => ({ loadSnapshot: vi.fn(), saveNow: vi.fn(), toastError: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/tracker-sync', () => ({
  loadTrackerStateFromCloud: loadSnapshot,
  saveTrackerState: vi.fn(),
  saveTrackerStateNow: saveNow,
}));
vi.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('@/lib/cash-sync', () => ({ loadCashFromCloud: async () => ({ accounts: [], ledger: [] }), saveCashToCloud: async () => {} }));
vi.mock('@/lib/vault-auto-trigger', () => ({ triggerVaultBackup: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
    channel: () => {
      const channel = { on: () => channel, subscribe: () => channel };
      return channel;
    },
    removeChannel: vi.fn(),
  },
}));

import { useTrackerState } from '@/lib/useTrackerState';

describe('shared-funds merchant saving while another save is running', () => {
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks();
  });

  it('queues the second change, applies both, and shows no warning', async () => {
    loadSnapshot.mockResolvedValue({ state: { watchFundingCursor: 5 } });
    let release: () => void = () => {};
    saveNow.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    saveNow.mockResolvedValue(undefined);
    const { result } = renderHook(() => useTrackerState());
    await waitFor(() => expect(result.current.cloudLoaded).toBe(true));
    expect(result.current.state.watchFundingCursor).toBe(5);
    const base = result.current.state;
    const buyer = { id: 'b1', name: 'Buyer', phone: '', tier: 'C', dailyLimitUSDT: 0, notes: '', createdAt: 1 };
    act(() => result.current.applyState({ ...base, customers: [buyer] } as typeof base));
    act(() => result.current.applyState({ ...base, lowStockThreshold: 77 }));
    await waitFor(() => expect(saveNow).toHaveBeenCalledTimes(1));
    await act(async () => { release(); });
    await waitFor(() => expect(saveNow).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.state.lowStockThreshold).toBe(77));
    expect(result.current.state.customers.map(c => c.id)).toEqual(['b1']);
    expect(toastError).not.toHaveBeenCalled();
  });

  it('saves when the phone wrongly reports that it is offline', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    loadSnapshot.mockResolvedValue({ state: { watchFundingCursor: 5 } });
    saveNow.mockResolvedValue(undefined);
    const { result } = renderHook(() => useTrackerState());
    await waitFor(() => expect(result.current.cloudLoaded).toBe(true));
    await act(async () => {
      await result.current.applyStateAndCommit({ ...result.current.state, lowStockThreshold: 77 });
    });
    expect(saveNow).toHaveBeenCalledTimes(1);
    expect(result.current.state.lowStockThreshold).toBe(77);
    onLine.mockRestore();
  });
});
