import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, RefreshCw, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import {
  AppUpdater, fetchAndroidRelease, isAndroidApp,
  type AndroidRelease, type NativeDownloadProgress,
} from '@/lib/native-app-update';

const VERSION_CODE_LONG_OFFSET = 2 ** 32;

type Phase = 'idle' | 'available' | 'downloading' | 'ready' | 'installing' | 'error';

/**
 * Android-only update prompt. It never downloads anything until the merchant
 * taps Update; the APK then downloads in the background. Android itself always
 * asks for the final install confirmation, which is the one step an app
 * distributed outside the Play Store cannot skip.
 */
export function NativeUpdateGate() {
  const t = useT();
  const [phase, setPhase] = useState<Phase>('idle');
  const [release, setRelease] = useState<AndroidRelease | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const dismissed = useRef(false);
  const busy = useRef(false);

  useEffect(() => {
    if (!isAndroidApp()) return;
    let alive = true;
    const check = async () => {
      if (!alive || dismissed.current || busy.current) return;
      try {
        const [version, pending] = await Promise.all([
          AppUpdater.getVersion(),
          AppUpdater.getPendingUpdate(),
        ]);
        if (!alive) return;
        if (pending.status === 'ready') {
          setRelease({ versionCode: 0, versionName: pending.versionName || '', apkUrl: '' });
          setPhase('ready');
          return;
        }
        const available = await fetchAndroidRelease(version.variant === 'lite' ? 'lite' : 'full');
        if (!alive || !available || available.versionCode <= version.versionCode) return;
        setRelease(available);
        setPhase('available');
      } catch {
        // An update check must never stop the app from opening.
      }
    };
    const timer = window.setTimeout(check, 1500);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (!isAndroidApp()) return;
    let alive = true;
    const handles: Array<{ remove: () => Promise<void> }> = [];
    void (async () => {
      handles.push(await AppUpdater.addListener('downloadProgress', (event: NativeDownloadProgress) => {
        if (!alive) return;
        setProgress(event.progress);
        setPhase('downloading');
      }));
      handles.push(await AppUpdater.addListener('downloadComplete', () => {
        if (alive) setPhase('ready');
      }));
      handles.push(await AppUpdater.addListener('installStarted', () => {
        if (alive) setPhase('installing');
      }));
      handles.push(await AppUpdater.addListener('downloadFailed', () => {
        if (!alive) return;
        busy.current = false;
        setError('');
        setPhase('error');
      }));
    })();
    return () => {
      alive = false;
      handles.forEach(handle => void handle.remove());
    };
  }, []);

  if (!isAndroidApp() || !release) return null;

  const percent = Math.max(0, Math.min(100, Math.round(progress)));
  const title = phase === 'ready' ? t('appUpdateReady') : t('appUpdateAvailableTitle');
  const description = phase === 'downloading'
    ? `${t('appUpdateDownloading')} ${percent}%`
    : phase === 'ready'
      ? t('appUpdateReadyDescription')
      : phase === 'installing'
        ? t('appUpdateInstalling')
        : phase === 'error'
          ? (error || t('appUpdateFailed'))
          : t('appUpdateAvailableDescription');

  const start = async () => {
    busy.current = true;
    setError('');
    setPhase('downloading');
    setProgress(0);
    try {
      const result = await AppUpdater.downloadAndInstall({
        url: release.apkUrl,
        // Raseed 1.9 and older read this with PluginCall.getLong, which only
        // accepts values that arrive as Java longs; a small number arrives as
        // an Integer and was rejected as invalid. Adding 2^32 makes it a long;
        // 2.1+ reads the low 32 bits, so both get the real version code.
        versionCode: release.versionCode + VERSION_CODE_LONG_OFFSET,
        versionName: release.versionName,
        sha256: release.sha256,
      });
      if (result.status === 'permission_required') {
        busy.current = false;
        setPhase('error');
        setError(t('appUpdatePermission'));
      } else if (result.status === 'up_to_date') {
        busy.current = false;
        setRelease(null);
        setPhase('idle');
      } else if (result.status === 'installing') {
        setPhase('installing');
      }
    } catch (cause) {
      busy.current = false;
      setPhase('error');
      setError(cause instanceof Error ? cause.message : t('appUpdateFailed'));
    }
  };

  const install = async () => {
    try {
      const result = await AppUpdater.install();
      if (result.status === 'permission_required') {
        busy.current = false;
        setPhase('error');
        setError(t('appUpdatePermission'));
      } else {
        setPhase('installing');
      }
    } catch (cause) {
      busy.current = false;
      setPhase('error');
      setError(cause instanceof Error ? cause.message : t('appUpdateFailed'));
    }
  };

  const later = () => {
    dismissed.current = true;
    setRelease(null);
    setPhase('idle');
  };

  return createPortal(
    <section
      dir={t.isRTL ? 'rtl' : 'ltr'}
      role="dialog"
      aria-label={title}
      className="fixed inset-x-3 z-[10000]"
      style={{ bottom: 'calc(76px + env(safe-area-inset-bottom))' }}
    >
      <div className="rounded-2xl border border-border bg-background p-4 text-foreground shadow-2xl">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            {phase === 'installing' || phase === 'downloading'
              ? <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" />
              : <RefreshCw aria-hidden="true" className="h-5 w-5" />}
          </span>
          <div className="min-w-0 flex-1" role="status" aria-live="polite">
            <p className="text-sm font-semibold">
              {title}
              {release.versionName && <span className="ms-1 font-normal text-muted-foreground">v{release.versionName}</span>}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
            {phase === 'downloading' && (
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${percent}%` }} />
              </div>
            )}
          </div>
          {(phase === 'available' || phase === 'error') && (
            <button type="button" aria-label={t('appUpdateLater')} onClick={later} className="rounded-lg p-1 text-muted-foreground hover:bg-muted">
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {phase === 'available' && (
            <button type="button" onClick={() => void start()} className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">
              {t('appUpdateNow')}
            </button>
          )}
          {phase === 'ready' && (
            <button type="button" onClick={() => void install()} className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">
              {t('appUpdateInstall')}
            </button>
          )}
          {phase === 'error' && (
            <button type="button" onClick={() => void start()} className="rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">
              {t('appUpdateRetry')}
            </button>
          )}
          {(phase === 'available' || phase === 'error' || phase === 'ready') && (
            <button type="button" onClick={later} className="rounded-xl border border-border px-4 py-2 text-xs font-semibold">
              {t('appUpdateLater')}
            </button>
          )}
        </div>
      </div>
    </section>,
    document.body,
  );
}
