import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  checkBiometry: vi.fn(),
  authenticate: vi.fn(),
  isNative: true,
}));

vi.mock('@/platform/runtime', () => ({ isNativeApp: () => mocks.isNative }));

vi.mock('@aparajita/capacitor-biometric-auth', () => ({
  BiometricAuth: { checkBiometry: mocks.checkBiometry, authenticate: mocks.authenticate },
  BiometryType: {
    none: 0,
    touchId: 1,
    faceId: 2,
    fingerprintAuthentication: 3,
    faceAuthentication: 4,
    irisAuthentication: 5,
  },
}));

import {
  authenticateWithNativeBiometrics,
  getNativeBiometry,
  isNativeBiometricUnlockEnabled,
  nativeBiometryLabel,
  setNativeBiometricUnlockEnabled,
} from '@/platform/native-biometrics';

beforeEach(() => {
  localStorage.clear();
  mocks.isNative = true;
  vi.clearAllMocks();
});

describe('native biometric availability', () => {
  it('maps Face ID to a usable state', async () => {
    mocks.checkBiometry.mockResolvedValue({ isAvailable: true, biometryType: 2 });
    await expect(getNativeBiometry()).resolves.toEqual({ available: true, kind: 'faceId', label: 'Face ID' });
  });

  it('reports unavailable when the user has not enrolled', async () => {
    mocks.checkBiometry.mockResolvedValue({ isAvailable: false, biometryType: 2 });
    await expect(getNativeBiometry()).resolves.toEqual({ available: false, kind: 'faceId', label: 'Face ID' });
  });

  it('never probes the plugin outside the native shell', async () => {
    mocks.isNative = false;
    await expect(getNativeBiometry()).resolves.toEqual({ available: false, kind: 'none', label: 'Face ID' });
    expect(mocks.checkBiometry).not.toHaveBeenCalled();
  });

  it('labels Touch ID and Arabic fingerprints', () => {
    expect(nativeBiometryLabel('touchId', false)).toBe('Touch ID');
    expect(nativeBiometryLabel('fingerprint', true)).toBe('بصمة الإصبع');
  });
});

describe('native biometric prompt', () => {
  it('resolves ok when the sensor approves', async () => {
    mocks.authenticate.mockResolvedValue(undefined);
    await expect(authenticateWithNativeBiometrics('Unlock TRACKER')).resolves.toEqual({ ok: true });
    expect(mocks.authenticate).toHaveBeenCalledWith(expect.objectContaining({ reason: 'Unlock TRACKER' }));
  });

  it('treats a dismissed sheet as a cancellation without an error', async () => {
    mocks.authenticate.mockRejectedValue({ code: 'userCancel' });
    await expect(authenticateWithNativeBiometrics('Unlock')).resolves.toEqual({
      ok: false,
      cancelled: true,
      message: undefined,
    });
  });

  it('explains a temporary lockout instead of failing silently', async () => {
    mocks.authenticate.mockRejectedValue({ code: 'biometryLockout' });
    const result = await authenticateWithNativeBiometrics('Unlock');
    expect(result.ok).toBe(false);
    expect(result.cancelled).toBe(false);
    expect(result.message).toMatch(/temporarily locked/i);
  });
});

describe('native unlock preference', () => {
  it('persists and clears the setting', () => {
    expect(isNativeBiometricUnlockEnabled()).toBe(false);
    setNativeBiometricUnlockEnabled(true);
    expect(isNativeBiometricUnlockEnabled()).toBe(true);
    setNativeBiometricUnlockEnabled(false);
    expect(isNativeBiometricUnlockEnabled()).toBe(false);
  });
});
