import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isAuthenticated: true,
  logout: vi.fn(),
  authenticate: vi.fn(),
  enabled: true,
  isNative: true,
}));

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({ isAuthenticated: mocks.isAuthenticated, logout: mocks.logout }),
}));

vi.mock('@/lib/i18n', () => ({ useT: () => Object.assign((key: string) => key, { isRTL: false }) }));

vi.mock('@/platform/runtime', () => ({ isNativeApp: () => mocks.isNative }));

vi.mock('@/platform/native-biometrics', () => ({
  isNativeBiometricUnlockEnabled: () => mocks.enabled,
  getNativeBiometry: vi.fn().mockResolvedValue({ available: true, kind: 'faceId', label: 'Face ID' }),
  authenticateWithNativeBiometrics: mocks.authenticate,
  NATIVE_BIOMETRIC_LOCK_GRACE_MS: 60_000,
}));

vi.mock('@capacitor/app', () => ({
  App: { addListener: vi.fn().mockResolvedValue({ remove: vi.fn() }) },
}));

import { NativeBiometricGate } from '@/features/auth/NativeBiometricGate';

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem('sb-test-auth-token', JSON.stringify({ access_token: 't' }));
  mocks.isAuthenticated = true;
  mocks.enabled = true;
  mocks.isNative = true;
  mocks.authenticate.mockResolvedValue({ ok: true });
});

afterEach(cleanup);

describe('native Face ID gate', () => {
  it('covers the app and prompts Face ID on launch', async () => {
    let approve: (value: { ok: boolean }) => void = () => {};
    mocks.authenticate.mockImplementation(() => new Promise(resolve => { approve = resolve; }));
    render(<NativeBiometricGate />);
    expect(await screen.findByText('TRACKER is locked')).toBeInTheDocument();
    expect(mocks.authenticate).toHaveBeenCalledTimes(1);
    approve({ ok: true });
    await waitFor(() => expect(screen.queryByText('TRACKER is locked')).not.toBeInTheDocument());
  });

  it('uncovers the app once Face ID approves', async () => {
    render(<NativeBiometricGate />);
    await screen.findByText('TRACKER is locked');
    await waitFor(() => expect(screen.queryByText('TRACKER is locked')).not.toBeInTheDocument());
  });

  it('stays locked and explains a failed attempt', async () => {
    mocks.authenticate.mockResolvedValue({ ok: false, cancelled: false, message: 'Face ID did not recognise you. Try again.' });
    render(<NativeBiometricGate />);
    expect(await screen.findByText('Face ID did not recognise you. Try again.')).toBeInTheDocument();
    expect(screen.getByText('TRACKER is locked')).toBeInTheDocument();
  });

  it('does nothing when the setting is off or the app is not native', async () => {
    mocks.enabled = false;
    const { rerender } = render(<NativeBiometricGate />);
    expect(screen.queryByText('TRACKER is locked')).not.toBeInTheDocument();

    mocks.enabled = true;
    mocks.isNative = false;
    rerender(<NativeBiometricGate />);
    expect(screen.queryByText('TRACKER is locked')).not.toBeInTheDocument();
    expect(mocks.authenticate).not.toHaveBeenCalled();
  });
});
