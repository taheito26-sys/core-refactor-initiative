import { isNativeApp } from '@/platform/runtime';

/**
 * Keychain storage for the one secret that lets Face ID replace the password:
 * the Supabase refresh token.
 *
 * The item is written with `whenPasscodeSetThisDeviceOnly`, so iOS encrypts it
 * with a key bound to this device, excludes it from iCloud and encrypted
 * backups, and deletes it if the user removes the device passcode. Reading it
 * is gated in the app by LocalAuthentication (see native-faceid-signin.ts);
 * the Keychain itself has no per-item biometric ACL, because Supabase rotates
 * the token on every refresh and a biometry-protected item would prompt on
 * every write.
 *
 * The plugin is imported dynamically on purpose. A static import evaluates it
 * while the app bundle is starting; if that module ever fails to evaluate on a
 * device, the whole entry chunk dies before React paints and the app shows a
 * blank screen. Loading it on first use keeps the app bootable even when the
 * Keychain is unavailable.
 */

const REFRESH_KEY = 'tracker.faceid.refresh.v1';

type SecureStorageModule = typeof import('@aparajita/capacitor-secure-storage');

let modulePromise: Promise<SecureStorageModule | null> | null = null;

function loadPlugin(): Promise<SecureStorageModule | null> {
  if (!isNativeApp()) return Promise.resolve(null);
  if (!modulePromise) {
    modulePromise = import('@aparajita/capacitor-secure-storage').catch(() => null);
  }
  return modulePromise;
}

export type NativeRefreshCredential = {
  refreshToken: string;
  userId: string;
  email: string | null;
  savedAt: string;
};

function isCredential(value: unknown): value is NativeRefreshCredential {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<NativeRefreshCredential>;
  return typeof candidate.refreshToken === 'string' && candidate.refreshToken.length > 0;
}

export async function saveNativeRefreshCredential(
  input: Omit<NativeRefreshCredential, 'savedAt'>,
): Promise<boolean> {
  if (!input.refreshToken) return false;
  const plugin = await loadPlugin();
  if (!plugin) return false;
  try {
    await plugin.SecureStorage.set(
      REFRESH_KEY,
      { ...input, savedAt: new Date().toISOString() },
      false,
      false,
      plugin.KeychainAccess.whenPasscodeSetThisDeviceOnly,
    );
    return true;
  } catch {
    // No device passcode, locked keychain, or plugin failure — Face ID sign-in
    // simply stays unavailable rather than storing the token somewhere weaker.
    return false;
  }
}

export async function readNativeRefreshCredential(): Promise<NativeRefreshCredential | null> {
  const plugin = await loadPlugin();
  if (!plugin) return null;
  try {
    const value = await plugin.SecureStorage.get(REFRESH_KEY);
    return isCredential(value) ? value : null;
  } catch {
    return null;
  }
}

export async function clearNativeRefreshCredential(): Promise<void> {
  const plugin = await loadPlugin();
  if (!plugin) return;
  try {
    await plugin.SecureStorage.remove(REFRESH_KEY);
  } catch {
    // Nothing stored, or the keychain is unavailable; either way there is
    // nothing left for the app to read.
  }
}

export async function hasNativeRefreshCredential(): Promise<boolean> {
  return (await readNativeRefreshCredential()) !== null;
}
