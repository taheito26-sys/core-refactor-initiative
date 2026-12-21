import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, BellRing, ChevronDown, History, Music, Play, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { useT } from '@/lib/i18n';
import {
  getNativeP2PAlertPermissions,
  requestNativeP2PFullScreenPermission,
  requestNativeP2POverlayPermission,
  testNativeP2PAlert,
  type P2PAlertPermissions,
} from '@/lib/native-p2p-alert';
import { isAndroid } from '@/platform/runtime';
import { useExchangeCredentials } from '../hooks/useExchangeCredentials';
import { useP2POrderHistory, useP2POrderWatch, useSetP2POrderWatch } from '../hooks/useP2POrderAlerts';
import { P2POrderHistoryList } from './P2POrderHistory';
import { p2pWatchHealth } from '../p2p-order-alerts';
import { clearAlarmSound, loadAlarmSound, MAX_ALARM_SOUND_BYTES, saveAlarmSound } from '../p2p-alarm-sound';
import { unlockP2PAlarmAudio, useAlarm } from '../p2p-alarm-sound';

/** One slim row on the Orders page for the Binance P2P order alert; sound and permission options expand on demand. */
export function P2POrderAlertsToggle() {
  const t = useT();
  const { data: creds } = useExchangeCredentials();
  const { data: watch } = useP2POrderWatch();
  const setWatch = useSetP2POrderWatch();
  const [now, setNow] = useState(() => Date.now());
  const [soundName, setSoundName] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [nativePermissions, setNativePermissions] = useState<P2PAlertPermissions | null>(null);
  const { data: history } = useP2POrderHistory();
  const [open, setOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useAlarm(testing);

  useEffect(() => {
    void loadAlarmSound().then((sound) => setSoundName(sound?.name ?? null));
  }, []);

  const pickSound = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_ALARM_SOUND_BYTES) {
      toast.error(t('p2pAlarmTooBig'));
      return;
    }
    const saved = await saveAlarmSound({ name: file.name, blob: file });
    if (saved === null) {
      toast.error(t('p2pAlarmSaveFailed'));
      return;
    }
    setSoundName(file.name);
    toast.success(t('p2pAlarmSaved'));
  };

  const resetSound = async () => {
    setTesting(false);
    await clearAlarmSound();
    setSoundName(null);
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!watch?.enabled || !isAndroid()) {
      setNativePermissions(null);
      return;
    }
    let active = true;
    const refresh = async () => {
      const next = await getNativeP2PAlertPermissions();
      if (active) setNativePermissions(next);
    };
    void refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [watch?.enabled]);

  const hasBinance = (creds ?? []).some((c) => c.exchange === 'binance');
  const historyCount = history?.length ?? 0;
  if (!hasBinance && !watch?.enabled && historyCount === 0) return null;

  const blocked = Boolean(watch?.enabled && isAndroid() && nativePermissions
    && (!nativePermissions.overlay || !nativePermissions.fullScreenIntent));
  const health = p2pWatchHealth(watch, now);
  const status =
    health === 'ok' ? t('p2pWatchOk')
    : health === 'starting' ? t('p2pWatchStarting')
    : health === 'error' ? `${t('p2pWatchError')}: ${watch?.last_error ?? ''}`
    : health === 'stale' ? t('p2pWatchStale')
    : t('p2pWatchOff');

  const onChange = (enabled: boolean) => {
    setWatch.mutate(enabled, {
      onSuccess: (check) => {
        if (!enabled || !check) return;
        void check.then((result) => {
          if (result && result.ok === false) toast.error(`${t('p2pWatchError')}: ${result.error ?? ''}`);
          else toast.success(t('p2pWatchEnabled'));
        });
      },
      onError: (err: any) => toast.error(err?.message ?? String(err)),
    });
  };

  return (
    <div className="flex flex-col gap-2 rounded-md border bg-card px-3 py-1.5 text-sm">
    <div className="flex items-center gap-2">
      <BellRing className={cn('h-4 w-4 shrink-0', watch?.enabled ? 'text-primary' : 'text-muted-foreground')} />
      <div className="min-w-0 flex-1 truncate" title={status}>
        <span className="font-medium">{t('p2pWatchLabel')}</span>
        <span
          className={cn(
            'ms-2 text-xs',
            (health === 'ok' || health === 'starting') && 'hidden sm:inline',
            health === 'error' || health === 'stale' ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {status}
        </span>
      </div>
      {historyCount > 0 && (
        <button
          type="button"
          className="flex shrink-0 items-center gap-1 rounded p-1 text-xs text-muted-foreground hover:bg-muted"
          aria-expanded={historyOpen}
          aria-label={t('p2pHistoryTitle')}
          onClick={() => setHistoryOpen((v) => !v)}
        >
          <History className="h-4 w-4" />
          <span>{historyCount}</span>
        </button>
      )}
      {watch?.enabled && (
        <button
          type="button"
          className="relative shrink-0 rounded p-1 text-muted-foreground hover:bg-muted"
          aria-expanded={open || blocked}
          aria-label={t('p2pAlarmSound')}
          onClick={() => setOpen((v) => !v)}
        >
          <ChevronDown className={cn('h-4 w-4 transition-transform', (open || blocked) && 'rotate-180')} />
          {blocked && <span className="absolute end-0.5 top-0.5 h-2 w-2 rounded-full bg-amber-500" />}
        </button>
      )}
      <Switch
        checked={Boolean(watch?.enabled)}
        disabled={setWatch.isPending || (!hasBinance && !watch?.enabled)}
        onCheckedChange={onChange}
        aria-label={t('p2pWatchLabel')}
      />
    </div>
    {watch?.enabled && (open || blocked) && (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {blocked && (
          <div className="w-full rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{t('p2pFullScreenBlocked')}</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {!nativePermissions.overlay && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 border-amber-400 bg-white px-2 text-xs text-amber-900"
                      onClick={() => void requestNativeP2POverlayPermission()}
                    >
                      {t('p2pFullScreenOverlay')}
                    </Button>
                  )}
                  {!nativePermissions.fullScreenIntent && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 border-amber-400 bg-white px-2 text-xs text-amber-900"
                      onClick={() => void requestNativeP2PFullScreenPermission()}
                    >
                      {t('p2pFullScreenAllow')}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
        <Music className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {t('p2pAlarmSound')}: {soundName ?? t('p2pAlarmDefault')}
        </span>
        <input
          ref={fileRef}
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={(e) => {
            void pickSound(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => fileRef.current?.click()}>
          {t('p2pAlarmChoose')}
        </Button>
        {soundName && (
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => void resetSound()}>
            {t('p2pAlarmDefault')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          onClick={() => {
            if (isAndroid()) {
              void testNativeP2PAlert().then((ok) => {
                if (!ok) toast.error(t('p2pAlarmTestFailed'));
              });
              return;
            }
            if (!testing) void unlockP2PAlarmAudio();
            setTesting((v) => !v);
          }}
        >
          {!isAndroid() && testing ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {!isAndroid() && testing ? t('p2pAlarmStop') : t('p2pAlarmTest')}
        </Button>
      </div>
    )}
    {historyOpen && history && <P2POrderHistoryList rows={history} />}
    </div>
  );
}
