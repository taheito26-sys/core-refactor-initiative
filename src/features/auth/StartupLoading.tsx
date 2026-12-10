import { useEffect, useState } from 'react';
import { Loader2, LogOut, RefreshCw } from 'lucide-react';
import { useT } from '@/lib/i18n';

/**
 * Drops the persisted Supabase session without asking the network, then reloads
 * into the login screen.
 *
 * The loader this button lives on appears when startup is already stuck, so the
 * escape route cannot depend on the auth client, a sign-out request, or the
 * service worker: removing the stored session and navigating is the one thing
 * that still works when every request is hanging.
 */
function signOutLocally() {
  try {
    Object.keys(localStorage)
      .filter(key => /^sb-.+-auth-token$/.test(key))
      .forEach(key => localStorage.removeItem(key));
  } catch {
    // Storage unavailable: the reload still clears the in-memory session.
  }
  window.location.replace('/login');
}

/** Keep protected routes closed while offering recovery from stalled startup. */
export function StartupLoading() {
  const t = useT();
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(true), 12000);
    return () => clearTimeout(timer);
  }, []);
  return <div className="flex min-h-screen w-full items-center justify-center bg-background p-6">
    <div className="flex max-w-sm flex-col items-center gap-4 text-center" role="status" aria-live="polite">
      <Loader2 className="h-7 w-7 animate-spin text-primary" aria-hidden="true" />
      <p className="text-sm text-foreground">{t(delayed ? 'startupDelayed' : 'loading')}</p>
      {delayed && <>
        <p className="text-xs text-muted-foreground">
          {typeof navigator !== 'undefined' && navigator.onLine === false ? t('startupOffline') : t('startupRetryHint')}
        </p>
        <button type="button" className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-medium text-primary-foreground" onClick={() => window.location.reload()}>
          <RefreshCw size={16} />{t('startupRetry')}
        </button>
        <button type="button" className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-border px-5 text-sm font-medium text-foreground" onClick={signOutLocally}>
          <LogOut size={16} />{t('startupSignOut')}
        </button>
      </>}
    </div>
  </div>;
}
