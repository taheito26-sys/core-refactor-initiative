import { BiometricAuth, BiometryType } from '@aparajita/capacitor-biometric-auth';
import { isNativeApp } from '@/platform/runtime';

/**
 * Face ID / Touch ID for the Capacitor app.
 *
 * A native app cannot use the WebAuthn passkeys the web build relies on: the
 * WebView runs on https://localhost, so no passkey can be bound to the
 * production domain. iOS exposes the same sensor through LocalAuthentication
 * instead, which is what this module wraps. It is a *device* check — the
 * private key never leaves the Secure Enclave either way, but there is no
 * server-side credential, so it guards the already-signed-in app rather than
 * replacing the password.
 */

const ENABLED_KEY = 'tracker.native-faceid.enabled.v1';

/** How long the app may sit in the background before it locks again. */
export const NATIVE_BIOMETRIC_LOCK_GRACE_MS = 60_000;

export type NativeBiometryKind = 'faceId' | 'touchId' | 'fingerprint' | 'none';

export type NativeBiometryState = {
  available: boolean;
  kind: NativeBiometryKind;
  /** "Face ID", "Touch ID", "Fingerprint" — for buttons and copy. */
  label: string;
};

export function isNativeBiometricUnlockEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setNativeBiometricUnlockEnabled(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(ENABLED_KEY, '1');
    else localStorage.removeItem(ENABLED_KEY);
  } catch {
    // Storage unavailable; the setting simply will not persist.
  }
}

function kindFromType(type: BiometryType | undefined): NativeBiometryKind {
  switch (type) {
    case BiometryType.faceId:
      return 'faceId';
    case BiometryType.touchId:
      return 'touchId';
    case BiometryType.fingerprintAuthentication:
    case BiometryType.faceAuthentication:
    case BiometryType.irisAuthentication:
      return 'fingerprint';
    default:
      return 'none';
  }
}

function labelForKind(kind: NativeBiometryKind): string {
  switch (kind) {
    case 'faceId':
      return 'Face ID';
    case 'touchId':
      return 'Touch ID';
    case 'fingerprint':
      return 'Fingerprint';
    default:
      return 'Face ID';
  }
}

export function nativeBiometryLabel(kind: NativeBiometryKind, isRTL: boolean): string {
  if (kind === 'faceId') return isRTL ? 'Face ID' : 'Face ID';
  if (kind === 'touchId') return isRTL ? 'Touch ID' : 'Touch ID';
  if (kind === 'fingerprint') return isRTL ? 'بصمة الإصبع' : 'Fingerprint';
  return isRTL ? 'Face ID' : 'Face ID';
}

export async function getNativeBiometry(): Promise<NativeBiometryState> {
  if (!isNativeApp()) {
    return { available: false, kind: 'none', label: 'Face ID' };
  }
  try {
    const result = await BiometricAuth.checkBiometry();
    const kind = kindFromType(result.biometryType);
    return {
      available: Boolean(result.isAvailable) && kind !== 'none',
      kind,
      label: labelForKind(kind),
    };
  } catch {
    return { available: false, kind: 'none', label: 'Face ID' };
  }
}

export type NativeBiometricResult = {
  ok: boolean;
  /** The user dismissed the sheet; do not show an error for this. */
  cancelled?: boolean;
  message?: string;
};

type BiometryErrorLike = { code?: string; message?: string };

function messageForCode(code: string | undefined, label: string, isRTL: boolean): string {
  switch (code) {
    case 'biometryLockout':
      return isRTL
        ? `${label} مقفلة مؤقتاً. افتح قفل الجهاز برمز الدخول ثم حاول مرة أخرى.`
        : `${label} is temporarily locked. Unlock your device with its passcode, then try again.`;
    case 'biometryNotEnrolled':
      return isRTL
        ? `لم يتم إعداد ${label} على هذا الجهاز. أعدّها من إعدادات iPhone.`
        : `${label} is not set up on this device. Set it up in iPhone Settings first.`;
    case 'biometryNotAvailable':
      return isRTL
        ? 'هذا الجهاز لا يدعم المصادقة بالبصمة.'
        : 'This device does not support biometric authentication.';
    case 'passcodeNotSet':
      return isRTL
        ? 'عيّن رمز دخول للجهاز أولاً.'
        : 'Set a device passcode first.';
    case 'authenticationFailed':
      return isRTL
        ? `لم يتم التعرف عليك. حاول مرة أخرى.`
        : `${label} did not recognise you. Try again.`;
    default:
      return isRTL
        ? 'تعذّر التحقق بالبصمة. حاول مرة أخرى.'
        : 'Biometric verification failed. Try again.';
  }
}

/**
 * Shows the system Face ID / Touch ID sheet. Resolves rather than throwing so
 * callers can treat a cancellation as a normal outcome.
 */
export async function authenticateWithNativeBiometrics(
  reason: string,
  isRTL = false,
): Promise<NativeBiometricResult> {
  if (!isNativeApp()) {
    return { ok: false, message: 'Biometric authentication is only available in the installed app.' };
  }
  try {
    await BiometricAuth.authenticate({
      reason,
      cancelTitle: isRTL ? 'إلغاء' : 'Cancel',
      // Let the user fall back to the device passcode after Face ID fails;
      // iOS only offers it when the device actually has one set.
      allowDeviceCredential: true,
      iosFallbackTitle: isRTL ? 'استخدام رمز الدخول' : 'Use Passcode',
      androidTitle: 'TRACKER',
      androidSubtitle: reason,
    });
    return { ok: true };
  } catch (error) {
    const code = (error as BiometryErrorLike | undefined)?.code;
    const cancelled =
      code === 'userCancel' ||
      code === 'appCancel' ||
      code === 'systemCancel' ||
      code === 'userFallback';
    return {
      ok: false,
      cancelled,
      message: cancelled ? undefined : messageForCode(code, 'Face ID', isRTL),
    };
  }
}
