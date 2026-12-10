import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { Check, Save, RotateCcw, Download, Trash2, Cloud, Camera, Upload, RefreshCw, Loader2, FileJson, FileSpreadsheet, FileText, AlertTriangle, CheckCircle2, XCircle, Fingerprint, ShieldCheck } from 'lucide-react';
import { NotificationPreferencesPanel } from '@/components/notifications/NotificationPreferencesPanel';
import { ExchangeConnectionsCard } from '@/features/exchanges/components/ExchangeConnectionsCard';
import { ExchangeBalancesCard } from '@/features/exchanges/components/ExchangeBalancesCard';
import { toast } from 'sonner';
import { useT } from '@/lib/i18n';
import { localCur } from '@/lib/currency-locale';
import { useAuth } from '@/features/auth/auth-context';
import { BiometricsService } from '@/platform/biometrics';
import { PasskeyLoginCard } from '@/features/auth/PasskeyLoginCard';
import { NativeBiometricUnlockCard } from '@/features/auth/NativeBiometricUnlockCard';
import { triggerHapticSelection } from '@/platform/haptics';
import { buildStateFrom } from '@/lib/tracker-state';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  uploadVaultBackup, listVaultBackups, downloadVaultBackup,
  deleteVaultBackup, fmtBytes as sbFmtBytes,
  type VaultBackup,
} from '@/lib/supabase-vault';
import {
  clearTrackerStorage,
  getCurrentTrackerState,
  hasMeaningfulTrackerData,
  activateTrackerClearBarrier,
  markTrackerClearInProgress,
  loadAutoBackupFromStorage,
  normalizeImportedTrackerState,
  saveAutoBackupToStorage,
} from '@/lib/tracker-backup';
import { saveTrackerStateNow, loadTrackerStateFromCloud } from '@/lib/tracker-sync';
import type { TrackerState } from '@/lib/tracker-helpers';
import { mergeLocalAndCloud } from '@/lib/tracker-state';
import {
  useTheme,
  LAYOUTS,
  THEME_NAMES,
  FONTS,
  FONT_SIZES,
  VISION_PROFILES,
  FONT_CONFIG,
  detectOptimalFontSize,
  type ThemeDef,
} from '@/lib/theme-context';
import { resolveThemeForLayout } from '@/lib/theme/utils';
import { PRESET_NAMES, PRESET_THEMES } from '@/lib/theme/presets';
import type { AppSettings } from '@/lib/theme/types';

export default function SettingsPage() {
  const { email, userId } = useAuth();
  const navigate = useNavigate();
  const {
    settings: draft,
    update,
    save,
    discard,
    isDirty: dirty,
    currentLayout,
    logs,
    clearLogs,
    downloadLogs,
  } = useTheme();
  const t = useT();

  const commitSettings = () => {
    save();
    toast.success(t('settingsSaved'));
  };

  const discardSettings = () => {
    discard();
    toast(t('discardedChanges'));
  };

  const curLayoutDef = LAYOUTS.find(l => l.id === draft.layout) || LAYOUTS[0];
  // The layout's own colour sets, then the featured sets offered with every layout (also in the top bar's colour button).
  const curThemeEntries = [...Object.entries(curLayoutDef.themes), ...Object.entries(PRESET_THEMES)] as [string, ThemeDef][];

  // ── Vault / Backup state ──
  const [cloudBackups, setCloudBackups] = useState<VaultBackup[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudLabel, setCloudLabel] = useState('');
  const [autoBackup, setAutoBackup] = useState(() => loadAutoBackupFromStorage(localStorage));
  const [previewData, setPreviewData] = useState<{ label: string; summary: string } | null>(null);
  const cloudImportRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [exportStatus, setExportStatus] = useState<'idle' | 'success'>('idle');

  // ── Biometrics & Security state ──
  const [biometricsEnabled, setBiometricsEnabledState] = useState(() => BiometricsService.isBiometricsEnabled());
  const [bioThreshold, setBioThresholdState] = useState(() => BiometricsService.getHighValueThreshold());
  const [bioSupported, setBioSupported] = useState(false);

  useEffect(() => {
    void BiometricsService.isHardwareSupported().then(setBioSupported);
  }, []);

  const handleToggleBiometrics = async (checked: boolean) => {
    triggerHapticSelection();
    if (checked) {
      const res = await BiometricsService.authenticate("Enable Biometric Security for App Approvals");
      if (res.success) {
        BiometricsService.setBiometricsEnabled(true);
        setBiometricsEnabledState(true);
        toast.success("Biometric security enabled for order approvals");
      } else {
        toast.error(res.error || "Biometric verification failed");
      }
    } else {
      BiometricsService.setBiometricsEnabled(false);
      setBiometricsEnabledState(false);
      toast.info("Biometric security disabled");
    }
  };

  function getCurrentState(): Record<string, unknown> { return getCurrentTrackerState(localStorage); }
  async function resolveVaultState(): Promise<Record<string, unknown>> {
    const local = getCurrentState();
    if (hasMeaningfulTrackerData(local)) return local;
    try {
      const cloudSnapshot = await loadTrackerStateFromCloud();
      if (cloudSnapshot?.cleared) return buildStateFrom({}, { currency: 'QAR' }).state;
      const cloud = cloudSnapshot?.state ?? null;
      const merged = mergeLocalAndCloud(local as Partial<TrackerState> | null, cloud);
      if (merged && hasMeaningfulTrackerData(merged)) return merged;
      if (cloud && hasMeaningfulTrackerData(cloud)) return cloud;
    } catch { /* fall through */ }
    return local;
  }
  function downloadBlob(content: string, filename: string, mime = 'application/json') { const blob = new Blob([content], { type: mime }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(a.href); }

  const loadCloudBackups = useCallback(async () => { if (!userId) return; setCloudLoading(true); try { setCloudBackups(await listVaultBackups(userId)); } catch { setCloudBackups([]); } finally { setCloudLoading(false); } }, [userId]);
  useEffect(() => { void loadCloudBackups(); }, [loadCloudBackups]);

  const cloudBackupNow = async () => { if (!userId) return; setCloudLoading(true); try { const state = await resolveVaultState(); const res = await uploadVaultBackup(userId, state, cloudLabel || 'Manual'); if (!res.ok) throw new Error(res.error); setCloudLabel(''); toast.success('☁ Backed up'); await loadCloudBackups(); } catch (e: unknown) { toast.error(e instanceof Error ? e.message : 'Failed'); } finally { setCloudLoading(false); } };
  const restoreCloudBackup = async (fn: string) => {
    if (!userId || !confirm(t.lang === 'ar' ? 'استعادة؟ سيتم استبدال البيانات.' : 'Restore? This overwrites all data.')) return;
    setCloudLoading(true);
    try {
      const state = await downloadVaultBackup(userId, fn);
      if (!state) { toast.error('No content'); return; }
      await saveTrackerStateNow(state as unknown as TrackerState, { replaceExisting: true, allowDuringClear: true });
      toast.success('✓ Restored');
      window.location.reload();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Failed');
    } finally {
      setCloudLoading(false);
    }
  };
  const extractCloudBackup = async (fn: string) => { if (!userId) return; setCloudLoading(true); try { const state = await downloadVaultBackup(userId, fn); if (!state) { toast.error('No content'); return; } downloadBlob(JSON.stringify(state, null, 2), `backup-${fn}`); toast.success('Extracted'); } catch { toast.error('Failed'); } finally { setCloudLoading(false); } };
  const previewCloudBackup = async (fn: string, label: string) => { if (!userId) return; setCloudLoading(true); try { const state = await downloadVaultBackup(userId, fn); if (!state) return; const lines = (['batches','trades','customers','cashAccounts','cashLedger'] as const).map(k => { const arr = Array.isArray((state as Record<string,unknown>)[k]) ? (state as Record<string,unknown>)[k] as unknown[] : []; return arr.length > 0 ? `${k}: ${arr.length}` : null; }).filter(Boolean); setPreviewData({ label, summary: lines.join('\n') || 'No data' }); } catch { toast.error('Failed'); } finally { setCloudLoading(false); } };
  const deleteCloudBackup = async (fn: string) => { if (!userId || !confirm(t.lang === 'ar' ? 'حذف؟' : 'Delete?')) return; const res = await deleteVaultBackup(userId, fn); if (res.ok) { toast('Deleted'); await loadCloudBackups(); } else toast.error(res.error || 'Failed'); };
  const handleCloudImportFile = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; if (!f) return; const reader = new FileReader(); reader.onload = async () => { try { const data = JSON.parse(reader.result as string); if (!userId) return; const res = await uploadVaultBackup(userId, data, f.name.replace('.json', '')); if (res.ok) { toast.success('Uploaded'); await loadCloudBackups(); } else toast.error(res.error || 'Failed'); } catch { toast.error('Invalid JSON'); } }; reader.readAsText(f); e.target.value = ''; };
  const handleAutoBackupToggle = (v: boolean) => { setAutoBackup(v); saveAutoBackupToStorage(localStorage, v); toast(v ? 'Auto-backup ON' : 'Auto-backup OFF'); };
  const exportJSON = async () => { const state = await resolveVaultState(); downloadBlob(JSON.stringify(state, null, 2), `p2p-tracker-${new Date().toISOString().slice(0, 10)}.json`); setExportStatus('success'); toast.success('JSON exported'); setTimeout(() => setExportStatus('idle'), 3000); };
  const clearAll = async () => {
    if (!confirm(t.lang === 'ar' ? '⚠ مسح جميع البيانات؟' : '⚠ Clear ALL data?')) return;
    activateTrackerClearBarrier(localStorage);
    markTrackerClearInProgress();
    const empty = buildStateFrom({}, { currency: 'QAR' }).state;
    try {
      await saveTrackerStateNow(empty, { replaceExisting: true, preserveDataCleared: true, allowDuringClear: true });
      clearTrackerStorage(localStorage, true);
      activateTrackerClearBarrier(localStorage);
      toast.success(t.lang === 'ar' ? 'تم مسح البيانات — جاري إعادة التحميل…' : 'Data cleared — reloading…');
      window.location.reload();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Clear failed');
    }
  };

  return (
    <div className="tracker-page" dir={t.isRTL ? 'rtl' : 'ltr'}>
      <PageHeader title={t('settings')} description={t('layoutThemesData')}>
        {dirty && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={discardSettings}><RotateCcw className="w-3 h-3 mr-1" /> {t('discardBtn')}</Button>
            <Button size="sm" onClick={commitSettings}><Save className="w-3 h-3 mr-1" /> {t('saveSettings')}</Button>
          </div>
        )}
      </PageHeader>

      <div className="p-6 space-y-4">
        {/* ── Layout Templates ── */}
        <Card className="glass">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-display">{t('layoutTemplates')}</CardTitle>
              <Badge variant="outline" className="text-xs">{currentLayout.name} · {currentLayout.font}</Badge>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 xl:grid-cols-5 gap-3 mb-6">
              {LAYOUTS.map(l => (
                <button
                  key={l.id}
                  onClick={() => update({ layout: l.id, theme: resolveThemeForLayout(l.id, draft.theme) })}
                  className={cn(
                    'relative rounded-lg border p-3 text-left transition-all hover:border-primary/50',
                    draft.layout === l.id ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border'
                  )}
                >
                  {draft.layout === l.id && (
                    <div className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-primary flex items-center justify-center">
                      <Check className="w-2.5 h-2.5 text-primary-foreground" />
                    </div>
                  )}
                  <div className="text-xs font-bold">{l.name}</div>
                  <div className="text-[10px] text-muted-foreground mt-0.5">{l.desc}</div>
                  <div className="flex gap-0.5 mt-2">
                    {l.swatches.map((c, i) => (
                      <div key={i} className="w-3 h-3 rounded-sm" style={{ background: c }} />
                    ))}
                  </div>
                </button>
              ))}
            </div>

            {/* Theme Colors */}
            <div>
              <Label className="text-xs mb-2 block">{t('colorThemes')} {currentLayout.name}</Label>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                {curThemeEntries.map(([tid, themeDef]) => {
                  const swatchColors = [themeDef.brand, themeDef.brand2, themeDef.good, themeDef.bad, themeDef.warn, themeDef.muted];
                  return (
                    <button
                      key={tid}
                      onClick={() => update({ theme: tid })}
                      className={cn(
                        'rounded-lg border p-2.5 transition-all hover:border-primary/50',
                        draft.theme === tid ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border'
                      )}
                    >
                      <div className="flex gap-0.5 mb-1">
                        <div className="w-5 h-5 rounded-sm border" style={{ background: themeDef.bg }} title="Background" />
                        <div className="w-5 h-5 rounded-sm" style={{ background: themeDef.panel }} title="Panel" />
                        {swatchColors.map((c, i) => (
                          <div key={i} className="w-3 h-3 rounded-sm flex-1" style={{ background: c }} />
                        ))}
                      </div>
                      <div className="text-[10px] text-center font-medium">{THEME_NAMES[tid] || PRESET_NAMES[tid]?.[t.lang === 'ar' ? 'ar' : 'en'] || tid}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ── Language / Currency / Period ── */}
        <Card className="glass">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-display">🌐 {t('language')} · {t('currency')} · {t('dateRange')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label className="text-xs mb-2 block">{t('language')}</Label>
              <div className="flex gap-1.5">
                {(['en', 'ar'] as const).map(lang => (
                  <button
                    key={lang}
                    onClick={() => update({ language: lang })}
                    className={cn(
                      'px-3 py-1.5 rounded text-xs border transition-all',
                      draft.language === lang ? 'border-primary bg-primary/10 text-primary font-bold' : 'border-border hover:border-primary/30'
                    )}
                  >
                    {lang === 'en' ? t('english') : t('arabic')}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label className="text-xs mb-2 block">Base Fiat Currency</Label>
              <div className="flex gap-1.5">
                {(['QAR', 'EGP'] as const).map(c => (
                  <button
                    key={c}
                    onClick={() => update({ baseFiatCurrency: c, currency: c })}
                    className={cn(
                      'px-3 py-1.5 rounded text-xs border transition-all',
                      draft.baseFiatCurrency === c ? 'border-primary bg-primary/10 text-primary font-bold' : 'border-border hover:border-primary/30'
                    )}
                  >
                    {c === 'QAR' ? `🇶🇦 ${localCur('QAR', t.lang)}` : `🇪🇬 ${localCur('EGP', t.lang)}`}
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-muted-foreground mt-1">New orders and stock will default to this fiat currency</p>
            </div>
            <div>
              <Label className="text-xs mb-2 block">{t('currency')}</Label>
              <div className="flex gap-1.5">
                {(['QAR', 'EGP', 'USDT'] as const).map(c => (
                  <button
                    key={c}
                    onClick={() => update({ currency: c })}
                    className={cn(
                      'px-3 py-1.5 rounded text-xs border transition-all',
                      draft.currency === c ? 'border-primary bg-primary/10 text-primary font-bold' : 'border-border hover:border-primary/30'
                    )}
                  >
                    {localCur(c, t.lang)}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label className="text-xs mb-2 block">{t('dateRange')}</Label>
              <div className="flex gap-1.5">
                {([{ id: 'today', labelKey: 'oneDay2' as const }, { id: '7d', labelKey: 'sevenDays2' as const }, { id: '30d', labelKey: 'thirtyDays' as const }, { id: 'this_month', labelKey: 'thisMonth' as const }, { id: 'last_month', labelKey: 'lastMonth' as const }, { id: 'all', labelKey: 'allLabel' as const }]).map(r => (
                  <button
                    key={r.id}
                    onClick={() => update({ range: r.id as AppSettings['range'] })}
                    className={cn(
                      'px-3 py-1.5 rounded text-xs border transition-all',
                      draft.range === r.id ? 'border-primary bg-primary/10 text-primary font-bold' : 'border-border hover:border-primary/30'
                    )}
                  >
                    {t(r.labelKey)}
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-muted-foreground mt-1">{t('defaultSevenDays')}</p>
            </div>
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* ── Trading Config ── */}
          <Card className="glass">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-display">{t('tradingConfig')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label className="text-xs">{t('lowStockThreshold')}</Label>
                <Input
                  type="number" step={100} min={0}
                  value={draft.lowStockThreshold}
                  onChange={e => update({ lowStockThreshold: Number(e.target.value) || 0 })}
                  className="max-w-[180px]"
                />
              </div>
              <div className="space-y-2">
                <Label className="text-xs">{t('priceAlertThreshold')}</Label>
                <Input
                  type="number" step={0.5} min={0}
                  value={draft.priceAlertThreshold}
                  onChange={e => update({ priceAlertThreshold: Number(e.target.value) || 0 })}
                  className="max-w-[180px]"
                />
              </div>
              <div className="flex items-center justify-between">
                <Label className="text-xs">{t('allowInvalidTrades')}</Label>
                <Switch checked={draft.allowInvalidTrades} onCheckedChange={v => update({ allowInvalidTrades: v })} />
              </div>
              <p className="text-[10px] text-muted-foreground leading-relaxed">
                {t('allowInvalidTradesDesc')}
              </p>
            </CardContent>
          </Card>

          {/* ── Biometrics & Security ── */}
          <Card className="glass">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-display flex items-center gap-2">
                <Fingerprint className="h-4 w-4 text-primary" />
                Biometric & Native Security
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label className="text-xs font-semibold">Require Biometrics / Face ID</Label>
                  <p className="text-[10px] text-muted-foreground">
                    Prompt for Face ID / Fingerprint / WebAuthn on order approvals
                  </p>
                </div>
                <Switch
                  checked={biometricsEnabled}
                  onCheckedChange={(checked) => {
                    triggerHapticSelection();
                    if (checked) {
                      void BiometricsService.authenticate("Enable Biometric Security for App Approvals").then(res => {
                        if (res.success) {
                          BiometricsService.setBiometricsEnabled(true);
                          setBiometricsEnabledState(true);
                          toast.success("Biometric security enabled for order approvals");
                        } else {
                          toast.error(res.error || "Biometric verification failed");
                        }
                      });
                    } else {
                      BiometricsService.setBiometricsEnabled(false);
                      setBiometricsEnabledState(false);
                      toast.info("Biometric security disabled");
                    }
                  }}
                />
              </div>

              {biometricsEnabled && (
                <div className="space-y-2 pt-2 border-t border-border/40">
                  <Label className="text-xs">High-Value Approval Threshold</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      step={100}
                      min={0}
                      value={bioThreshold}
                      onChange={(e) => {
                        const val = Number(e.target.value) || 0;
                        setBioThresholdState(val);
                        BiometricsService.setHighValueThreshold(val);
                      }}
                      className="max-w-[140px]"
                    />
                    <span className="text-xs text-muted-foreground">{draft.currency}</span>
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    Orders at or above this amount require biometric authorization
                  </p>
                </div>
              )}

              <div className="flex items-center gap-2 rounded-lg bg-muted/20 p-2 text-[11px] text-muted-foreground">
                <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
                <span>
                  {bioSupported
                    ? "Device hardware biometrics / WebAuthn supported"
                    : "Standard security confirmation active"}
                </span>
              </div>
            </CardContent>
          </Card>

          {/* ── Face ID / Touch ID sign-in (WebAuthn passkey) ── */}
          <PasskeyLoginCard />

          {/* ── Face ID app lock (Capacitor shell only) ── */}
          <NativeBiometricUnlockCard />

          {/* ── Fonts & Accessibility ── */}
          <Card className="glass">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-display">{t('fontsAccessibility')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label className="text-xs mb-2 block">{t('ledgerFont')}</Label>
                <div className="flex flex-wrap gap-1.5">
                  {FONTS.map(f => (
                    <button
                      key={f}
                      onClick={() => update({ ledgerFont: f })}
                      className={cn(
                        'px-2 py-1 rounded text-[10px] border transition-all',
                        draft.ledgerFont === f ? 'border-primary bg-primary/10 text-primary font-bold' : 'border-border hover:border-primary/30'
                      )}
                      style={{ fontFamily: `'${f}', sans-serif` }}
                    >
                      {f.split(' ')[0]}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <Label className="text-xs mb-2 block">{t('fontSize')}</Label>
                <div className="flex gap-1.5">
                  {FONT_SIZES.map(s => (
                    <button
                      key={s}
                      onClick={() => update({ ledgerFontSize: s })}
                      className={cn(
                        'px-2.5 py-1 rounded text-[10px] border transition-all',
                        draft.ledgerFontSize === s ? 'border-primary bg-primary/10 text-primary font-bold' : 'border-border hover:border-primary/30'
                      )}
                    >
                      {s}px
                    </button>
                  ))}
                </div>
              </div>

              <div className="border-t pt-3">
                <Label className="text-xs mb-2 block">{t('accessibilityProfile')}</Label>
                <div className="flex gap-1.5 mb-3">
                  {VISION_PROFILES.map(p => (
                    <button
                      key={p}
                      onClick={() => update({ fontVisionProfile: p })}
                      className={cn(
                        'px-2.5 py-1 rounded text-[10px] border transition-all capitalize',
                        draft.fontVisionProfile === p ? 'border-primary bg-primary/10 text-primary font-bold' : 'border-border hover:border-primary/30'
                      )}
                    >
                      {p}
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between">
                  <Label className="text-xs">{t('autoAdjustFont')}</Label>
                  <Switch checked={!draft.autoFontDisable} onCheckedChange={v => update({ autoFontDisable: !v })} />
                </div>
                <p className="text-[9px] text-muted-foreground mt-2">
                  {t('autoSize')}: <span className="font-mono">{detectOptimalFontSize(Number(draft.ledgerFontSize || FONT_CONFIG.baseSize), draft.fontVisionProfile)}px</span> (width {typeof window !== 'undefined' ? window.innerWidth : '?'}px)
                </p>
              </div>
            </CardContent>
          </Card>

          {/* ── Exchange Integrations ── */}
          <ExchangeConnectionsCard />
          <ExchangeBalancesCard />

          {/* ── Notification Preferences ── */}
          <NotificationPreferencesPanel />

          {/* ── Logs ── */}
          <Card className="glass">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-display">{t('logs')}</CardTitle>
                <Badge variant="outline" className="text-[10px]">{logs.length}</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <Label className="text-xs">{t('enableLogs')}</Label>
                <Switch checked={draft.logsEnabled} onCheckedChange={v => update({ logsEnabled: v })} />
              </div>
              <div className="space-y-2">
                <Label className="text-xs">{t('level')}</Label>
                <div className="flex gap-1.5">
                  {(['error','warn','info'] as const).map(lvl => (
                    <button
                      key={lvl}
                      onClick={() => update({ logLevel: lvl })}
                      className={cn(
                        'px-3 py-1 rounded text-[10px] border transition-all',
                        draft.logLevel === lvl ? 'border-primary bg-primary/10 text-primary font-bold' : 'border-border hover:border-primary/30'
                      )}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <Button variant="outline" size="sm" className="text-xs" onClick={downloadLogs}>
                  <Download className="w-3 h-3 mr-1" /> {t('download')}
                </Button>
                <Button variant="destructive" size="sm" className="text-xs" onClick={() => { clearLogs(); toast(t('logsCleared')); }}>
                  <Trash2 className="w-3 h-3 mr-1" /> {t('clear')}
                </Button>
              </div>

              {logs.length > 0 && (
                <ScrollArea className="h-40 border rounded-md p-2">
                  {logs.slice(0, 50).map(entry => (
                    <div key={entry.id} className="flex gap-2 items-start py-0.5 border-b border-border/30 last:border-0">
                      <span className={cn(
                        'text-[9px] font-mono shrink-0 w-10 text-center rounded px-1',
                        entry.level === 'error' ? 'text-destructive bg-destructive/10' :
                        entry.level === 'warn' ? 'text-warning bg-warning/10' :
                        'text-muted-foreground bg-muted'
                      )}>
                        {entry.level}
                      </span>
                      <span className="text-[9px] text-muted-foreground shrink-0">
                        {new Date(entry.ts).toLocaleTimeString()}
                      </span>
                      <span className="text-[10px] truncate">{entry.message}</span>
                    </div>
                  ))}
                </ScrollArea>
              )}

              <p className="text-[10px] text-muted-foreground">
                {t('clientSideLogs')}
              </p>
            </CardContent>
          </Card>

          {/* ── 🔒 Backup & Recovery ── */}
          <Card className="glass">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-display">🔒 {t.lang === 'ar' ? 'النسخ الاحتياطي' : 'Backup & Recovery'}</CardTitle>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="text-[10px]">{cloudBackups.length} {t.lang === 'ar' ? 'نسخة' : 'backups'}</Badge>
                  {userId ? <Badge variant="outline" className="text-[10px] text-green-500 border-green-500/30">✓</Badge> : <Badge variant="outline" className="text-[10px] text-yellow-500 border-yellow-500/30">⚠</Badge>}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex gap-2">
                <Input value={cloudLabel} onChange={e => setCloudLabel(e.target.value)} placeholder={t.lang === 'ar' ? 'وصف (اختياري)' : 'Label (optional)'} className="flex-1 text-[11px]" />
                <Button size="sm" onClick={cloudBackupNow} disabled={cloudLoading || !userId} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                  {cloudLoading ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : <Cloud className="w-3 h-3 mr-1" />}
                  {t.lang === 'ar' ? 'نسخ' : 'Backup'}
                </Button>
              </div>
              <div className="flex items-center justify-between">
                <Label className="text-xs">{t.lang === 'ar' ? 'نسخ تلقائي' : 'Auto-backup'}</Label>
                <Switch checked={autoBackup} onCheckedChange={handleAutoBackupToggle} />
              </div>
              <div className="max-h-[200px] overflow-y-auto space-y-1">
                {cloudBackups.length === 0 ? (
                  <p className="text-[10px] text-muted-foreground text-center py-3">{t.lang === 'ar' ? 'لا توجد نسخ' : 'No backups yet'}</p>
                ) : cloudBackups.map((b, idx) => {
                  const vn = cloudBackups.length - idx;
                  const dt = b.createdAt ? new Date(b.createdAt).toLocaleString() : '—';
                  const sz = b.sizeBytes > 0 ? sbFmtBytes(b.sizeBytes) : '';
                  return (
                    <div key={b.id} className="flex justify-between items-center gap-2 p-2 rounded-lg border border-border/50 bg-card/50">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1"><span className="font-bold text-[11px]">V{vn}</span>{idx === 0 && <Badge variant="outline" className="text-[8px] text-green-500 border-green-500/30">LATEST</Badge>}</div>
                        <div className="text-[9px] text-muted-foreground">{dt}{sz ? ` · ${sz}` : ''}{b.label ? ` · ${b.label}` : ''}</div>
                      </div>
                      <div className="flex gap-1 shrink-0">
                        <Button variant="outline" size="sm" className="h-5 text-[8px] px-1.5" onClick={() => restoreCloudBackup(b.name)}>Restore</Button>
                        <Button variant="outline" size="sm" className="h-5 text-[8px] px-1.5" onClick={() => extractCloudBackup(b.name)}>Extract</Button>
                        <Button variant="outline" size="sm" className="h-5 text-[8px] px-1.5" onClick={() => previewCloudBackup(b.name, `V${vn}`)}>Preview</Button>
                        <Button variant="ghost" size="sm" className="h-5 text-[8px] px-1.5 text-destructive" onClick={() => deleteCloudBackup(b.name)}>Del</Button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {previewData && (
                <div className="rounded-lg border border-primary/30 bg-primary/5 p-2 space-y-1">
                  <div className="flex items-center justify-between"><span className="text-xs font-bold">{previewData.label}</span><Button variant="ghost" size="sm" className="h-5 text-[9px] px-1" onClick={() => setPreviewData(null)}>✕</Button></div>
                  <pre className="text-[10px] text-muted-foreground whitespace-pre-wrap font-mono bg-muted/30 rounded p-2">{previewData.summary}</pre>
                </div>
              )}
              <div className="flex gap-2 border-t pt-2">
                <Button variant="secondary" size="sm" onClick={loadCloudBackups} disabled={cloudLoading}><RefreshCw className={`w-3 h-3 mr-1 ${cloudLoading ? 'animate-spin' : ''}`} /> Refresh</Button>
                <Button variant="outline" size="sm" onClick={exportJSON}><FileJson className="w-3 h-3 mr-1" /> Export JSON</Button>
                <label className="cursor-pointer"><Button variant="outline" size="sm" asChild><span><Upload className="w-3 h-3 mr-1" /> Import</span></Button><input ref={cloudImportRef} type="file" accept=".json" className="hidden" onChange={handleCloudImportFile} /></label>
              </div>
              <div className="border-t pt-2">
                <Button variant="destructive" size="sm" onClick={clearAll}><AlertTriangle className="w-3 h-3 mr-1" /> {t.lang === 'ar' ? 'مسح الكل' : 'Clear All Data'}</Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
