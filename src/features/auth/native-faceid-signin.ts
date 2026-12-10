import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { isNativeApp } from '@/platform/runtime';
import {
  authenticateWithNativeBiometrics,
  getNativeBiometry,
  isNativeBiometricUnlockEnabled,
} from '@/platform/native-biometrics';
import {
  clearNativeRefreshCredential,
  readNativeRefreshCredential,
  saveNativeRefreshCredential,
} from '@/platform/native-keychain';

/**
 * Passwordless sign-in for the native app: Face ID unlocks a refresh token
 * kept in the Keychain, and Supabase exchanges it for a fresh session.
 *
 * The token is deliberately stored outside Supabase's localStorage session, so
 * a sign-out can clear the visible session while leaving the credential for
 * the next Face ID sign-in.
 */

export type FaceIdSignInState = {
  available: boolean;
  label: string;
  email: string | null;
};

const UNAVAILABLE: FaceIdSignInState = { available: false, label: 'Face ID', email: null };

export async function getFaceIdSignInState(): Promise<FaceIdSignInState> {
  if (!isNativeApp() || !isNativeBiometricUnlockEnabled()) return UNAVAILABLE;
  const biometry = await getNativeBiometry();
  if (!biometry.available) return UNAVAILABLE;
  const credential = await readNativeRefreshCredential();
  if (!credential) return UNAVAILABLE;
  return { available: true, label: biometry.label, email: credential.email };
}

export type FaceIdSignInResult = {
  ok: boolean;
  /** The sheet was dismissed; no error copy needed. */
  cancelled?: boolean;
  /** The stored token is gone or rejected, so only the password can help now. */
  needsPassword?: boolean;
  message?: string;
};

function rejectedToken(message: string | undefined, status: number | undefined): boolean {
  if (status === 400 || status === 401 || status === 403) return true;
  return /invalid refresh token|refresh token not found|already used|revoked/i.test(message ?? '');
}

async function storeSessionCredential(session: Session | null): Promise<boolean> {
  if (!session?.refresh_token || !session.user?.id) return false;
  return saveNativeRefreshCredential({
    refreshToken: session.refresh_token,
    userId: session.user.id,
    email: session.user.email ?? null,
  });
}

/**
 * Keeps the stored token in step with Supabase's rotation. Called on every
 * auth event while Face ID sign-in is on, so the Keychain copy is never one
 * rotation behind the session that is actually in use.
 */
export async function rememberFaceIdCredential(session: Session | null): Promise<void> {
  if (!isNativeApp() || !isNativeBiometricUnlockEnabled()) return;
  await storeSessionCredential(session);
}

/** Stores the session in use right now, for the moment the toggle is switched on. */
export async function rememberCurrentFaceIdCredential(): Promise<boolean> {
  if (!isNativeApp() || !isNativeBiometricUnlockEnabled()) return false;
  const { data } = await supabase.auth.getSession();
  return storeSessionCredential(data.session);
}

export async function forgetFaceIdCredential(): Promise<void> {
  await clearNativeRefreshCredential();
}

/** Supabase persists its session as `sb-<project-ref>-auth-token`. */
function clearStoredSupabaseSession(): boolean {
  try {
    const keys = Object.keys(localStorage).filter(key => /^sb-.+-auth-token$/.test(key));
    keys.forEach(key => localStorage.removeItem(key));
    return keys.length > 0;
  } catch {
    return false;
  }
}

/**
 * Signs this device out without revoking the refresh token Face ID needs.
 *
 * `signOut({ scope: 'local' })` still calls GoTrue's logout endpoint, which
 * revokes the current refresh token — the exact credential being kept. So the
 * persisted session is dropped here and the app reloads, leaving the server
 * session alive until the next Face ID sign-in rotates it.
 */
export async function signOutLocallyKeepingFaceId(): Promise<boolean> {
  try {
    await supabase.auth.stopAutoRefresh();
  } catch {
    // Auto-refresh was not running; nothing to stop.
  }
  if (!clearStoredSupabaseSession()) return false;
  window.location.reload();
  return true;
}

export async function signInWithNativeFaceId(isRTL = false): Promise<FaceIdSignInResult> {
  if (!isNativeApp()) {
    return { ok: false, needsPassword: true, message: 'Face ID sign-in is only available in the installed app.' };
  }

  const credential = await readNativeRefreshCredential();
  if (!credential) {
    return {
      ok: false,
      needsPassword: true,
      message: isRTL
        ? 'انتهت صلاحية الدخول بـ Face ID. سجّل الدخول بكلمة المرور.'
        : 'Face ID sign-in has expired. Sign in with your password.',
    };
  }

  const check = await authenticateWithNativeBiometrics(
    isRTL ? 'تسجيل الدخول إلى TRACKER' : 'Sign in to TRACKER',
    isRTL,
  );
  if (!check.ok) {
    return { ok: false, cancelled: check.cancelled, message: check.message };
  }

  let error: { message?: string; status?: number } | null = null;
  let session: Session | null = null;
  try {
    const result = await supabase.auth.refreshSession({ refresh_token: credential.refreshToken });
    error = result.error;
    session = result.data.session;
  } catch (thrown) {
    // Offline or a dropped request: the token itself was never judged, so it
    // stays in the Keychain for the next attempt.
    return {
      ok: false,
      message: isRTL
        ? 'تعذّر الاتصال. تحقّق من الشبكة وحاول مرة أخرى.'
        : 'Could not reach the server. Check your connection and try again.',
    };
  }

  if (error || !session) {
    if (rejectedToken(error?.message, error?.status)) {
      await clearNativeRefreshCredential();
      return {
        ok: false,
        needsPassword: true,
        message: isRTL
          ? 'انتهت صلاحية الدخول بـ Face ID. سجّل الدخول بكلمة المرور.'
          : 'Face ID sign-in has expired. Sign in with your password.',
      };
    }
    return {
      ok: false,
      message: isRTL
        ? 'تعذّر إكمال الدخول. حاول مرة أخرى.'
        : 'Could not complete sign-in. Try again.',
    };
  }

  // Supabase already rotated the token; store the new one before anything else
  // can fail, so the next cold launch has a usable credential.
  await saveNativeRefreshCredential({
    refreshToken: session.refresh_token,
    userId: session.user.id,
    email: session.user.email ?? credential.email,
  });

  return { ok: true };
}
