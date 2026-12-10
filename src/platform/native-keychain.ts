import { KeychainAccess, SecureStorage } from '@aparajita/capacitor-secure-storage';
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
 */

const REFRESH_KEY = 'tracker.faceid.refresh.v1';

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

/** Never touch the plugin outside the native shell: its web build writes plain localStorage. */
function usable(): boolean {
  return isNativeApp();
}

export async function saveNativeRefreshCredential(
  input: Omit<NativeRefreshCredential, 'savedAt'>,
): Promise<boolean> {
  if (!usable() || !input.refreshToken) return false;
  try {
    await SecureStorage.set(
      REFRESH_KEY,
      { ...input, savedAt: new Date().toISOString() },
      false,
      false,
      KeychainAccess.whenPasscodeSetThisDeviceOnly,
    );
    return true;
  } catch {
    // No device passcode, locked keychain, or plugin failure — Face ID sign-in
    // simply stays unavailable rather than storing the token somewhere weaker.
    return false;
  }
}

export async function readNativeRefreshCredential(): Promise<NativeRefreshCredential | null> {
  if (!usable()) return null;
  try {
    const value = await SecureStorage.get(REFRESH_KEY);
    return isCredential(value) ? value : null;
  } catch {
    return null;
  }
}

export async function clearNativeRefreshCredential(): Promise<void> {
  if (!usable()) return;
  try {
    await SecureStorage.remove(REFRESH_KEY);
  } catch {
    // Nothing stored, or the keychain is unavailable; either way there is
    // nothing left for the app to read.
  }
}

export async function hasNativeRefreshCredential(): Promise<boolean> {
  return (await readNativeRefreshCredential()) !== null;
}
