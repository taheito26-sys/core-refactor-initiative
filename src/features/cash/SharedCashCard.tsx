import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Share2, Users } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/features/auth/auth-context';
import { useT } from '@/lib/i18n';
import { fmtTotal } from '@/lib/tracker-helpers';
import { Switch } from '@/components/ui/switch';
import { useMerchantLiquidity } from '@/features/merchants/liquidity/useMerchantLiquidity';
import type { LiquidityPublishMode, LiquidityStatus } from '@/features/merchants/liquidity/liquidity-model';

interface Props {
  /** The merchant's total cash in QAR, as shown in the In Hand (Total) tile. */
  totalCash: number;
  /** True once the cloud snapshot has been read, so an empty local state is never published. */
  loaded: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const STATUS_KEYS: Record<LiquidityStatus, string> = { available: 'cashShareStAvailable', limited: 'cashShareStLimited', unavailable: 'cashShareStUnavailable' };

/**
 * Lets a merchant share the cash they hold with connected merchants, and shows what those
 * merchants share back. It rides on merchant_liquidity_profiles, whose policies already limit
 * reads to the owner and to merchants with a relationship.
 */
export function SharedCashCard({ totalCash, loaded }: Props) {
  const t = useT();
  const qc = useQueryClient();
  const { merchantProfile } = useAuth();
  const liq = useMerchantLiquidity();
  const myId = merchantProfile?.merchant_id || null;
  const mine = liq.myProfile;
  const enabled = !!mine?.publishCashEnabled && mine.status === 'active';
  const showAmount = !enabled || mine?.cashPublishMode === 'exact';
  const total = Math.max(0, round2(totalCash || 0));
  const channelId = useRef(Math.random().toString(36).slice(2));

  const publish = async (on: boolean, mode: LiquidityPublishMode, quiet = false) => {
    if (!mine) return;
    try {
      await liq.saveProfile({
        ...mine,
        publishCashEnabled: on,
        cashPublishMode: mode,
        // Status-only sharing never stores the amount: partners can read the row itself.
        publishedCashAmount: on && mode === 'exact' ? total : null,
        cashStatus: on && total > 0 ? 'available' : 'unavailable',
        autoSyncEnabled: false,
        visibilityScope: 'relationships',
        status: 'active',
        expiresAt: null,
      });
      if (!quiet) toast.success(t(on ? 'cashShareOn' : 'cashShareOff'));
    } catch {
      if (!quiet) toast.error(t('cashShareFailed'));
    }
  };

  // Keep the shared figure current while sharing is on.
  const outOfDate = enabled && !!mine && (
    (mine.cashPublishMode === 'exact' && (mine.publishedCashAmount == null || Math.abs(mine.publishedCashAmount - total) >= 0.01))
    || mine.cashStatus !== (total > 0 ? 'available' : 'unavailable')
  );
  useEffect(() => {
    if (!loaded || !outOfDate || liq.isLoading) return;
    const timer = setTimeout(() => { void publish(true, mine!.cashPublishMode === 'exact' ? 'exact' : 'status', true); }, 2500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, outOfDate, total, liq.isLoading]);

  // A partner's change shows up here without a reload.
  useEffect(() => {
    if (!myId) return;
    const channel = supabase.channel(`cash-share-${myId}-${channelId.current}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'merchant_liquidity_profiles' }, () => { void qc.invalidateQueries({ queryKey: ['merchant-liquidity'] }); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [myId, qc]);

  if (!myId || liq.liquidityTableMissing) return null;

  const shared = liq.boardEntries.filter(e => e.merchantId !== myId && e.relationshipId && e.relationshipStatus === 'active' && e.cash.enabled && !e.isStale);
  const amountOf = (e: (typeof shared)[number]) => e.cash.mode === 'exact'
    ? <>{fmtTotal(e.cash.exactAmount ?? 0)} <small>QAR</small></>
    : e.cash.mode === 'range' ? <>{fmtTotal(e.cash.rangeMin ?? 0)}–{fmtTotal(e.cash.rangeMax ?? 0)} <small>QAR</small></>
      : <>{t(STATUS_KEYS[e.cash.status])}</>;
  const time = (iso: string) => new Date(iso).toLocaleString(t.lang === 'ar' ? 'ar-QA' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

  return <>
    <section className="lx-card lx-share" aria-label={t('cashShareTitle')}>
      <h2><Share2 />{t('cashShareTitle')}</h2>
      <p className="lx-share-hint">{t('cashShareDesc')}</p>
      <label className="lx-share-row"><span><b>{t('cashShareToggle')}</b><small>{fmtTotal(total)} QAR</small></span>
        <Switch checked={enabled} disabled={!mine || liq.isSaving || (!loaded && !enabled)} onCheckedChange={on => void publish(on, 'exact')} aria-label={t('cashShareToggle')} /></label>
      {enabled && <label className="lx-share-row"><span><b>{t('cashShareExact')}</b><small>{t(showAmount ? 'cashShareExactOn' : 'cashShareExactOff')}</small></span>
        <Switch checked={showAmount} disabled={liq.isSaving} onCheckedChange={on => void publish(true, on ? 'exact' : 'status')} aria-label={t('cashShareExact')} /></label>}
      {enabled && mine?.lastPublishedAt && <small className="lx-share-time">{t('cashShareUpdated')} {time(mine.lastPublishedAt)}</small>}
    </section>
    <section className="lx-card lx-share" aria-label={t('cashSharedWithMe')}>
      <h2><Users />{t('cashSharedWithMe')}</h2>
      {shared.length ? shared.map(e => <div className="lx-share-row" key={e.merchantId}>
        <span><b>{e.merchantName}</b><small>{t('cashShareUpdated')} {time(e.updatedAt)}</small></span>
        <strong className="lx-good">{amountOf(e)}</strong>
      </div>) : <p className="lx-none">{t('cashSharedEmpty')}</p>}
    </section>
  </>;
}
