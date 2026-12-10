import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isNative: true,
  enabled: true,
  checkBiometry: vi.fn(),
  authenticate: vi.fn(),
  read: vi.fn(),
  save: vi.fn(),
  clear: vi.fn(),
  refreshSession: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock('@/platform/runtime', () => ({ isNativeApp: () => mocks.isNative }));

vi.mock('@/platform/native-biometrics', () => ({
  authenticateWithNativeBiometrics: mocks.authenticate,
  getNativeBiometry: mocks.checkBiometry,
  isNativeBiometricUnlockEnabled: () => mocks.enabled,
}));

vi.mock('@/platform/native-keychain', () => ({
  readNativeRefreshCredential: mocks.read,
  saveNativeRefreshCredential: mocks.save,
  clearNativeRefreshCredential: mocks.clear,
  hasNativeRefreshCredential: vi.fn(async () => (await mocks.read()) !== null),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { refreshSession: mocks.refreshSession, getSession: mocks.getSession } },
}));

import {
  getFaceIdSignInState,
  rememberCurrentFaceIdCredential,
  rememberFaceIdCredential,
  signInWithNativeFaceId,
} from '@/features/auth/native-faceid-signin';

const stored = {
  refreshToken: 'refresh-old',
  userId: 'user-1',
  email: 'merchant@example.com',
  savedAt: '2026-12-10T00:00:00.000Z',
};

const session = {
  refresh_token: 'refresh-new',
  user: { id: 'user-1', email: 'merchant@example.com' },
};

beforeEach(() => {
  mocks.isNative = true;
  mocks.enabled = true;
  vi.clearAllMocks();
  mocks.checkBiometry.mockResolvedValue({ available: true, kind: 'faceId', label: 'Face ID' });
  mocks.authenticate.mockResolvedValue({ ok: true });
  mocks.read.mockResolvedValue(stored);
  mocks.save.mockResolvedValue(true);
  mocks.clear.mockResolvedValue(undefined);
  mocks.refreshSession.mockResolvedValue({ data: { session }, error: null });
  mocks.getSession.mockResolvedValue({ data: { session }, error: null });
});

describe('Face ID sign-in availability', () => {
  it('offers the button when the feature is on, Face ID is enrolled, and a token is stored', async () => {
    await expect(getFaceIdSignInState()).resolves.toEqual({
      available: true,
      label: 'Face ID',
      email: 'merchant@example.com',
    });
  });

  it('hides the button when the user turned the feature off', async () => {
    mocks.enabled = false;
    await expect(getFaceIdSignInState()).resolves.toMatchObject({ available: false });
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it('hides the button when no token is stored', async () => {
    mocks.read.mockResolvedValue(null);
    await expect(getFaceIdSignInState()).resolves.toMatchObject({ available: false });
  });

  it('hides the button on the web build', async () => {
    mocks.isNative = false;
    await expect(getFaceIdSignInState()).resolves.toMatchObject({ available: false });
  });
});

describe('signing in with Face ID', () => {
  it('exchanges the stored token and keeps the rotated one', async () => {
    await expect(signInWithNativeFaceId()).resolves.toEqual({ ok: true });

    expect(mocks.authenticate).toHaveBeenCalled();
    expect(mocks.refreshSession).toHaveBeenCalledWith({ refresh_token: 'refresh-old' });
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ refreshToken: 'refresh-new', userId: 'user-1' }),
    );
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  it('does not read or exchange anything when the sheet is dismissed', async () => {
    mocks.authenticate.mockResolvedValue({ ok: false, cancelled: true });
    await expect(signInWithNativeFaceId()).resolves.toEqual({
      ok: false,
      cancelled: true,
      message: undefined,
    });
    expect(mocks.refreshSession).not.toHaveBeenCalled();
  });

  it('drops a rejected token so the password form is the only way forward', async () => {
    mocks.refreshSession.mockResolvedValue({
      data: { session: null },
      error: { message: 'Invalid Refresh Token: Already Used', status: 400 },
    });
    const result = await signInWithNativeFaceId();
    expect(result.ok).toBe(false);
    expect(result.needsPassword).toBe(true);
    expect(mocks.clear).toHaveBeenCalled();
  });

  it('keeps the token after a network failure so the next attempt can work', async () => {
    mocks.refreshSession.mockRejectedValue(new Error('Failed to fetch'));
    const result = await signInWithNativeFaceId();
    expect(result.ok).toBe(false);
    expect(result.needsPassword).toBeUndefined();
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  it('asks for the password when there is no stored credential at all', async () => {
    mocks.read.mockResolvedValue(null);
    const result = await signInWithNativeFaceId();
    expect(result.needsPassword).toBe(true);
    expect(mocks.authenticate).not.toHaveBeenCalled();
  });
});

describe('keeping the stored token in step with Supabase', () => {
  it('writes every rotated token while the feature is on', async () => {
    await rememberFaceIdCredential(session as never);
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ refreshToken: 'refresh-new' }),
    );
  });

  it('writes nothing once the feature is off', async () => {
    mocks.enabled = false;
    await rememberFaceIdCredential(session as never);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('writes nothing on the web build', async () => {
    mocks.isNative = false;
    await rememberFaceIdCredential(session as never);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('stores the session in use when the toggle is switched on', async () => {
    await expect(rememberCurrentFaceIdCredential()).resolves.toBe(true);
    expect(mocks.getSession).toHaveBeenCalled();
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ refreshToken: 'refresh-new' }),
    );
  });
});
