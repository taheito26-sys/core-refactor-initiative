import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isNative: true,
  set: vi.fn(),
  get: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('@/platform/runtime', () => ({ isNativeApp: () => mocks.isNative }));

vi.mock('@aparajita/capacitor-secure-storage', () => ({
  SecureStorage: { set: mocks.set, get: mocks.get, remove: mocks.remove },
  KeychainAccess: { whenPasscodeSetThisDeviceOnly: 4 },
}));

import {
  clearNativeRefreshCredential,
  hasNativeRefreshCredential,
  readNativeRefreshCredential,
  saveNativeRefreshCredential,
} from '@/platform/native-keychain';

const credential = {
  refreshToken: 'refresh-1',
  userId: 'user-1',
  email: 'merchant@example.com',
};

beforeEach(() => {
  mocks.isNative = true;
  vi.clearAllMocks();
  mocks.set.mockResolvedValue(undefined);
  mocks.remove.mockResolvedValue(undefined);
});

describe('native refresh credential', () => {
  it('writes to the Keychain with a device-only, passcode-bound class', async () => {
    await expect(saveNativeRefreshCredential(credential)).resolves.toBe(true);
    expect(mocks.set).toHaveBeenCalledWith(
      'tracker.faceid.refresh.v1',
      expect.objectContaining(credential),
      false,
      false,
      4,
    );
  });

  it('never falls back to localStorage when the Keychain write fails', async () => {
    mocks.set.mockRejectedValue(new Error('keychain locked'));
    await expect(saveNativeRefreshCredential(credential)).resolves.toBe(false);
    expect(localStorage.length).toBe(0);
  });

  it('reads a stored credential back', async () => {
    mocks.get.mockResolvedValue({ ...credential, savedAt: '2026-12-10T00:00:00.000Z' });
    await expect(readNativeRefreshCredential()).resolves.toEqual({
      ...credential,
      savedAt: '2026-12-10T00:00:00.000Z',
    });
  });

  it('ignores a malformed item instead of handing an empty token to Supabase', async () => {
    mocks.get.mockResolvedValue({ userId: 'user-1' });
    await expect(readNativeRefreshCredential()).resolves.toBeNull();
  });

  it('reports whether a credential exists', async () => {
    mocks.get.mockResolvedValue({ ...credential, savedAt: '2026-12-10T00:00:00.000Z' });
    await expect(hasNativeRefreshCredential()).resolves.toBe(true);
    mocks.get.mockResolvedValue(null);
    await expect(hasNativeRefreshCredential()).resolves.toBe(false);
  });

  it('removes the item on sign-out for good', async () => {
    await clearNativeRefreshCredential();
    expect(mocks.remove).toHaveBeenCalledWith('tracker.faceid.refresh.v1');
  });

  it('never touches the plugin on the web build', async () => {
    mocks.isNative = false;
    await expect(saveNativeRefreshCredential(credential)).resolves.toBe(false);
    await expect(readNativeRefreshCredential()).resolves.toBeNull();
    await clearNativeRefreshCredential();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
