import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Fingerprint, Loader2, LockKeyhole, ScanFace } from 'lucide-react';
import { useAuth } from '@/features/auth/auth-context';
import { useT } from '@/lib/i18n';
import { isNativeApp } from '@/platform/runtime';
import {
  authenticateWithNativeBiometrics,
  getNativeBiometry,
  isNativeBiometricUnlockEnabled,
  NATIVE_BIOMETRIC_LOCK_GRACE_MS,
  type NativeBiometryKind,
} from '@/platform/native-biometrics';
import { clearNativeRefreshCredential } from '@/platform/native-keychain';

/** Supabase persists its session as `sb-<project-ref>-auth-token`. */
function hasStoredSupabaseSession(): boolean {
  try {
    return Object.keys(localStorage).some(
      key => /^sb-.+-auth-token$/.test(key) && Boolean(localStorage.getItem(key)),
    );
  } catch {
    return false;
  }
}

/**
 * Native app lock. When Face ID is switched on in Settings, the already
 * signed-in app is covered until the sensor (or the device passcode) approves
 * the person holding the phone.
 *
 * The lock is deliberately not a login: the Supabase session stays intact
 * underneath, so unlocking is instant. Signing out ends the visible session
 * but keeps the Keychain token when Face ID sign-in is on.
 */
export function NativeBiometricGate() {
  const { isAuthenticated, logout } = useAuth();
  const t = useT();
  const isRTL = t.isRTL;

  const [locked, setLocked] = useState(false);
  const [prompting, setPrompting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState('');
  const [kind, setKind] = useState<NativeBiometryKind>('faceId');

  const authRef = useRef(isAuthenticated);
  const bootHandled = useRef(false);
  const hiddenAt = useRef<number | null>(null);
  const activePrompt = useRef(false);

  useEffect(() => {
    authRef.current = isAuthenticated;
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isNativeApp()) return;
    let alive = true;
    void getNativeBiometry().then(state => {
      if (alive) setKind(state.kind);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Cold launch: Supabase keeps its session in localStorage, so the cover can
  // go up before the auth provider finishes restoring — no dashboard flash.
  useEffect(() => {
    if (!isNativeApp() || bootHandled.current) return;
    bootHandled.current = true;
    if (!isNativeBiometricUnlockEnabled()) {
      // A token can outlive the setting (reinstall, cleared storage); drop it
      // rather than leave a usable credential with the feature switched off.
      void clearNativeRefreshCredential();
      return;
    }
    if (hasStoredSupabaseSession()) setLocked(true);
  }, []);

  // Returning from the background after the grace period locks again.
  useEffect(() => {
    if (!isNativeApp()) return;
    let remove: (() => void) | undefined;
    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) {
        hiddenAt.current = Date.now();
        return;
      }
      const since = hiddenAt.current;
      hiddenAt.current = null;
      if (since === null) return;
      if (Date.now() - since < NATIVE_BIOMETRIC_LOCK_GRACE_MS) return;
      if (!authRef.current) return;
      if (!isNativeBiometricUnlockEnabled()) return;
      setLocked(true);
    }).then(handle => {
      remove = () => void handle.remove();
    });
    return () => remove?.();
  }, []);

  const unlock = useCallback(async () => {
    if (activePrompt.current) return;
    activePrompt.current = true;
    setPrompting(true);
    setMessage('');
    const result = await authenticateWithNativeBiometrics(
      isRTL ? 'افتح TRACKER للمتابعة' : 'Unlock TRACKER to continue',
      isRTL,
    );
    activePrompt.current = false;
    setPrompting(false);
    if (result.ok) {
      setLocked(false);
      setMessage('');
      return;
    }
    if (!result.cancelled) setMessage(result.message ?? '');
  }, [isRTL]);

  // Prompt as soon as the cover appears, and again on "Try again".
  useEffect(() => {
    if (!locked) return;
    void unlock();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locked, attempt]);

  if (!locked) return null;

  const label = kind === 'touchId' ? 'Touch ID' : kind === 'fingerprint'
    ? (isRTL ? 'بصمة الإصبع' : 'Fingerprint')
    : 'Face ID';
  const Icon = kind === 'touchId' || kind === 'fingerprint' ? Fingerprint : ScanFace;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isRTL ? 'التطبيق مقفل' : 'App locked'}
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#0a0a0f] px-8 text-center"
      dir={isRTL ? 'rtl' : 'ltr'}
    >
      <div className="absolute inset-0" style={{
        background:
          'radial-gradient(ellipse 90% 60% at 50% 0%, rgba(212,175,55,0.10), transparent 60%), radial-gradient(ellipse 70% 50% at 50% 100%, rgba(212,175,55,0.05), transparent 60%)',
      }} />

      <div className="relative z-10 flex w-full max-w-xs flex-col items-center">
        <img src="/favicon.png?v=2" alt="TRACKER" className="h-20 w-20 rounded-2xl shadow-2xl shadow-[#d4af37]/20" />
        <div className="mt-4 text-xl font-black tracking-tight text-white">TRACKER</div>
        <div className="mt-1 text-[9px] font-semibold uppercase tracking-[0.25em] text-[#d4af37]">P2P Intelligence</div>

        <div className="mt-10 flex items-center gap-2 text-white/70">
          <LockKeyhole className="h-4 w-4" />
          <span className="text-sm font-semibold">
            {isRTL ? 'التطبيق مقفل' : 'TRACKER is locked'}
          </span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-white/45">
          {isRTL
            ? `استخدم ${label} لفتح التطبيق والمتابعة.`
            : `Use ${label} to open the app and continue.`}
        </p>

        <button
          type="button"
          onClick={() => setAttempt(n => n + 1)}
          disabled={prompting}
          className="mt-7 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#d4af37] text-sm font-semibold text-black transition-opacity disabled:opacity-70"
        >
          {prompting ? <Loader2 className="h-5 w-5 animate-spin" /> : <Icon className="h-5 w-5" />}
          {isRTL ? `فتح بـ ${label}` : `Unlock with ${label}`}
        </button>

        {message && <p className="mt-3 text-[11px] leading-snug text-red-400">{message}</p>}

        <button
          type="button"
          onClick={() => {
            setLocked(false);
            void logout();
          }}
          className="mt-6 text-[11px] font-medium text-white/40 underline-offset-4 hover:text-white/70 hover:underline"
        >
          {isRTL ? 'تسجيل الخروج بدلاً من ذلك' : 'Sign out instead'}
        </button>
      </div>
    </div>
  );
}

export default NativeBiometricGate;
