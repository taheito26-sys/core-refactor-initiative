import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, BellRing, ChevronDown, History, Play, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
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

/** One compact strip on the Orders page: alert switch, alarm sound, test and the order history. */
export function P2POrderAlertsToggle() {
  const t = useT();
  const { data: creds } = useExchangeCredentials();
  const { data: watch } = useP2POrderWatch();
  const setWatch = useSetP2POrderWatch();
  const [now, setNow] = useState(() => Date.now());
  const [soundName, setSoundName] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const { data: historyRows } = useP2POrderHistory();
  const rows = historyRows ?? [];
  const [nativePermissions, setNativePermissions] = useState<P2PAlertPermissions | null>(null);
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
  if (!hasBinance && !watch?.enabled && rows.length === 0) return null;

  const health = p2pWatchHealth(watch, now);
  const status =
    health === 'ok' ? t('p2pWatchOk')
    : health === 'starting' ? t('p2pWatchStarting')
    : health === 'error' ? `${t('p2pWatchError')}: ${watch?.last_error ?? ''}`
    : health === 'stale' ? t('p2pWatchStale')
    : t('p2pWatchOff');

  const onChange = (enabled: boolean) => {
    setWatch.mutate(enabled, {
      onSuccess: (result) => {
        if (!enabled) return;
        if (result && result.ok === false) toast.error(`${t('p2pWatchError')}: ${result.error ?? ''}`);
        else toast.success(t('p2pWatchEnabled'));
      },
      onError: (err: any) => toast.error(err?.message ?? String(err)),
    });
  };

  const dot = health === 'ok' ? 'bg-emerald-500'
    : health === 'starting' ? 'bg-amber-400'
    : health === 'error' || health === 'stale' ? 'bg-destructive'
    : 'bg-muted-foreground/40';
  const bad = health === 'error' || health === 'stale';
  const runTest = () => {
    if (isAndroid()) {
      void testNativeP2PAlert().then((ok) => {
        if (!ok) toast.error(t('p2pAlarmTestFailed'));
      });
      return;
    }
    if (!testing) void unlockP2PAlarmAudio();
    setTesting((v) => !v);
  };

  return (
    <div className="rounded-xl border bg-card text-sm shadow-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
        <BellRing className={cn('h-5 w-5 shrink-0', watch?.enabled ? 'text-primary' : 'text-muted-foreground')} />
        <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', dot)} aria-hidden />
        <div className="min-w-0 flex-1 basis-40 truncate" title={status}>
          <span className="font-bold">{t('p2pAlertShort')}</span>
          <span className={cn('ms-1.5', bad ? 'text-destructive' : 'text-muted-foreground')}>
            · {health === 'ok' ? t('p2pAlertEvery') : status}
          </span>
        </div>
        <Switch
          checked={Boolean(watch?.enabled)}
          disabled={setWatch.isPending || (!hasBinance && !watch?.enabled)}
          onCheckedChange={onChange}
          aria-label={t('p2pWatchLabel')}
        />
        {watch?.enabled && (
          <>
            <span className="hidden h-6 w-px bg-border sm:block" aria-hidden />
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
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">{t('p2pAlarmSoundShort')}</span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" className="h-8 max-w-[9rem] gap-1 px-2 text-xs">
                    <span className="truncate">{soundName ?? t('p2pAlarmDefault')}</span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem onSelect={() => void resetSound()}>{t('p2pAlarmDefault')}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => fileRef.current?.click()}>{t('p2pAlarmChoose')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <Button size="sm" variant="outline" className="h-8 gap-1 px-3 text-xs" onClick={runTest}>
              {!isAndroid() && testing ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {!isAndroid() && testing ? t('p2pAlarmStop') : t('p2pAlarmTest')}
            </Button>
          </>
        )}
        {rows.length > 0 && (
          <>
            <span className="hidden h-6 w-px bg-border sm:block" aria-hidden />
            <button
              type="button"
              onClick={() => setHistoryOpen((v) => !v)}
              aria-expanded={historyOpen}
              className="ms-auto inline-flex items-center gap-1.5 font-semibold sm:ms-0"
            >
              <History className="h-4 w-4 text-muted-foreground" />
              {t('p2pHistoryShort')} ({rows.length})
              <ChevronDown className={cn('h-4 w-4 transition-transform', historyOpen && 'rotate-180')} />
            </button>
          </>
        )}
      </div>

      {watch?.enabled && isAndroid() && nativePermissions
        && (!nativePermissions.overlay || !nativePermissions.fullScreenIntent) && (
        <div className="mx-3 mb-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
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

      {historyOpen && rows.length > 0 && (
        <div className="border-t px-3 py-2">
          <P2POrderHistoryList rows={rows} />
        </div>
      )}
    </div>
  );
}
