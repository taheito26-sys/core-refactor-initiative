import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claimLocalScope, releaseLocalScope } from '@/lib/session-scope';
import { useBankSmsBalances } from '@/features/bank-sms/useBankSmsBalances';

const native = vi.hoisted(() => ({
  fetchBalanceSms: vi.fn(),
  getSmsPermission: vi.fn(),
  requestSmsPermission: vi.fn(),
  retireSmsQueue: vi.fn(),
  isSmsBalanceSupported: () => true,
  onSmsReceived: vi.fn(async () => ({ remove: vi.fn() })),
}));
const app = vi.hoisted(() => ({ addListener: vi.fn() }));
vi.mock('@capacitor/app', () => ({ App: app }));
vi.mock('@/features/bank-sms/native', () => native);

const messages = [{ address: 'QNB', body: 'Available balance QAR 50.00', date: 12345 }];
const smsKeys = () => Object.keys(localStorage).filter(k => k.startsWith('bank-sms-'));

describe('bank SMS privacy on a shared device', () => {
  beforeEach(() => {
    localStorage.clear();
    claimLocalScope('alice');
    vi.clearAllMocks();
    app.addListener.mockResolvedValue({ remove: vi.fn() });
    native.getSmsPermission.mockResolvedValue('granted');
    native.requestSmsPermission.mockResolvedValue('granted');
    native.fetchBalanceSms.mockResolvedValue(messages);
  });
  afterEach(() => { cleanup(); localStorage.clear(); });

  it('requires account opt-in even when Android already permits SMS reads', async () => {
    localStorage.setItem('bank-sms-tx-cache:v1', 'legacy');
    const { result, unmount } = renderHook(() => useBankSmsBalances('alice', ['QNB']));
    await waitFor(() => expect(result.current.permission).toBe('prompt'));
    expect(native.fetchBalanceSms).not.toHaveBeenCalled();
    expect(smsKeys()).toEqual([]);
    await act(() => result.current.requestAccess());
    expect(result.current.balances[0]?.balance).toBe(50);
    expect(smsKeys().length).toBeGreaterThan(0);
    unmount();
    claimLocalScope('bob');
    expect(smsKeys()).toEqual([]);
    native.fetchBalanceSms.mockClear();
    const bob = renderHook(() => useBankSmsBalances('bob', ['QNB']));
    await waitFor(() => expect(bob.result.current.permission).toBe('prompt'));
    expect(bob.result.current.balances).toEqual([]);
    expect(native.fetchBalanceSms).not.toHaveBeenCalled();
  });

  it('discards a delayed read after logout and a change of account', async () => {
    const { result } = renderHook(() => useBankSmsBalances('alice', []));
    await waitFor(() => expect(result.current.permission).toBe('prompt'));
    let finish!: (rows: typeof messages) => void;
    native.fetchBalanceSms.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await act(async () => {
      const pending = result.current.requestAccess();
      await vi.waitFor(() => expect(finish).toBeDefined());
      releaseLocalScope();
      expect(smsKeys()).toEqual([]);
      claimLocalScope('bob');
      finish(messages);
      await pending;
    });
    expect(smsKeys()).toEqual([]);
    expect(result.current.balances).toEqual([]);
  });

  it('clears existing data when permission is withdrawn while away', async () => {
    const { result } = renderHook(() => useBankSmsBalances('alice', []));
    await waitFor(() => expect(result.current.permission).toBe('prompt'));
    await act(() => result.current.requestAccess());
    expect(result.current.balances).toHaveLength(1);
    native.getSmsPermission.mockResolvedValue('denied');
    act(() => app.addListener.mock.lastCall![1]());
    await waitFor(() => expect(result.current.permission).toBe('denied'));
    expect(result.current.balances).toEqual([]);
    expect(smsKeys()).toEqual([]);
  });
});
