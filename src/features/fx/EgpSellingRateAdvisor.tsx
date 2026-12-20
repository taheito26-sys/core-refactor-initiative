import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useT } from '@/lib/i18n';
import { getCurrentTrackerState } from '@/lib/tracker-backup';
import { computeFIFO, getWACOP, type TrackerState } from '@/lib/tracker-helpers';
import { loadRates, UNCONNECTED_SOURCES, type RateSnapshot } from '@/lib/fx/qarEgpRates';
import {
  checkPrice, compareEffectiveRate, isPositive, profitFigures, requiredEgpPrice, resolveReference, sensitivity, SOURCE_IDS, TARGET_MAX, TARGET_MIN,
  TARGET_PRESETS, type SourceId,
} from '@/lib/fx/sellingRate';
import { useAdvisorSettings } from './useAdvisorSettings';

const num = (n: number, digits = 2) => n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const parse = (text: string) => {
  const n = Number(text.replace(/,/g, '').trim());
  return text.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null;
};

/** Weighted average cost of the USDT still in stock, from the merchant's own tracker data. */
function stockAverageCost(): number | null {
  try {
    const raw = getCurrentTrackerState(localStorage);
    if (!raw || !Array.isArray(raw.batches) || !raw.batches.length) return null;
    const st = raw as unknown as TrackerState;
    return getWACOP(computeFIFO(st.batches, st.trades || [], st.usdtTransfers));
  } catch {
    return null;
  }
}

export function EgpSellingRateAdvisor() {
  const t = useT();
  const L = (en: string, ar: string) => (t.lang === 'ar' ? ar : en);
  const client = useQueryClient();
  const { settings, update } = useAdvisorSettings();
  const [targetText, setTargetText] = useState(String(settings.target));
  const [manualText, setManualText] = useState(settings.manualRate ? String(settings.manualRate) : '');
  const [costText, setCostText] = useState(settings.avgBuyCost ? String(settings.avgBuyCost) : '');
  const [offerText, setOfferText] = useState('');
  const [qtyText, setQtyText] = useState('1000');
  const [refreshing, setRefreshing] = useState(false);

  const rates = useQuery<RateSnapshot>({ queryKey: ['qar-egp-rates'], queryFn: () => loadRates(), staleTime: 45 * 60 * 1000, refetchOnWindowFocus: false });
  const snapshot = rates.data;
  const refresh = async () => {
    setRefreshing(true);
    try {
      client.setQueryData(['qar-egp-rates'], await loadRates({ force: true }));
    } finally {
      setRefreshing(false);
    }
  };

  const stockCost = useMemo(stockAverageCost, []);
  const target = settings.target;
  const manual = settings.manualRate;
  const cost = settings.avgBuyCost ?? stockCost;

  const sourceName: Record<SourceId, string> = {
    doha_best: L('Best Doha exchange-house rate', 'أفضل سعر في شركات الصرافة بالدوحة'),
    doha_avg: L('Average Doha exchange-house rate', 'متوسط أسعار شركات الصرافة بالدوحة'),
    egypt_bank_buy: L('Egypt banks, buy rate (average)', 'البنوك المصرية، سعر الشراء (المتوسط)'),
    cbe_buy: L('Central Bank of Egypt, buy rate', 'البنك المركزي المصري، سعر الشراء'),
    mid_market: L('Mid-market reference rate', 'السعر المرجعي للسوق'),
    manual: L('Manual rate', 'سعر يدوي'),
  };
  const live: Partial<Record<SourceId, number>> = {};
  for (const id of SOURCE_IDS) if (snapshot?.quotes[id]) live[id] = snapshot.quotes[id]!.rate;
  const choice = resolveReference(settings.source, live, manual);
  const rate = choice.rate;
  const required = rate ? requiredEgpPrice(target, rate) : null;

  const offer = parse(offerText);
  const qty = parse(qtyText) ?? 0;
  const priceCheck = offer && required ? checkPrice(offer, required, qty) : null;
  const effective = offer && rate ? compareEffectiveRate(offer, target, rate) : null;
  const profit = cost ? profitFigures(target, cost, rate) : null;

  const ageMinutes = snapshot?.fetchedAt ? Math.max(0, Math.round((Date.now() - snapshot.fetchedAt) / 60000)) : null;
  const age = ageMinutes === null ? '' : ageMinutes < 1 ? L('just now', 'الآن') : L(`${ageMinutes} min ago`, `منذ ${ageMinutes} دقيقة`);

  const changeTarget = (text: string) => {
    setTargetText(text);
    const n = parse(text);
    if (n && n >= TARGET_MIN && n <= TARGET_MAX) update({ target: n });
  };
  const targetInvalid = parse(targetText) === null || parse(targetText)! < TARGET_MIN || parse(targetText)! > TARGET_MAX;
  const usedSource = choice.sourceId ? sourceName[choice.sourceId] : '';

  return (
    <section className="space-y-4 text-sm" data-testid="egp-advisor" dir={t.isRTL ? 'rtl' : 'ltr'}>
      <p className="text-[11px] text-muted-foreground">
        {L('Advice only. It does not create or change any order.', 'للاسترشاد فقط. لا تُنشئ أي طلب ولا تعدّله.')}
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          <span className="font-semibold">{L('Target selling rate (QAR per USDT)', 'سعر البيع المستهدف (ريال لكل USDT)')}</span>
          <Input aria-label={L('Target selling rate', 'سعر البيع المستهدف')} type="number" inputMode="decimal" step="0.01" min={TARGET_MIN} max={TARGET_MAX} value={targetText} onChange={(e) => changeTarget(e.target.value)} aria-invalid={targetInvalid} className="font-mono" />
          <span className="flex gap-1">
            {TARGET_PRESETS.map((p) => (
              <Button key={p} type="button" size="sm" variant={target === p ? 'default' : 'outline'} onClick={() => { setTargetText(String(p)); update({ target: p }); }}>{p.toFixed(2)}</Button>
            ))}
          </span>
          {targetInvalid && <span className="text-destructive text-[11px]">{L(`Enter a rate between ${TARGET_MIN} and ${TARGET_MAX}.`, `أدخل سعراً بين ${TARGET_MIN} و${TARGET_MAX}.`)}</span>}
        </label>

        <label className="grid gap-1">
          <span className="font-semibold">{L('QAR to EGP reference (EGP per 1 QAR)', 'مرجع الريال إلى الجنيه (جنيه لكل ريال)')}</span>
          <select aria-label={L('Reference source', 'مصدر المرجع')} className="h-9 rounded-md border bg-background px-2" value={settings.source} onChange={(e) => update({ source: e.target.value as SourceId })}>
            {SOURCE_IDS.map((id) => (
              <option key={id} value={id}>{sourceName[id]}{UNCONNECTED_SOURCES.includes(id) ? ' — ' + L('not connected', 'غير متصل') : ''}</option>
            ))}
          </select>
        </label>

        <label className="grid gap-1">
          <span className="font-semibold">{L('Manual QAR to EGP rate', 'سعر يدوي للريال إلى الجنيه')}</span>
          <Input aria-label={L('Manual rate', 'السعر اليدوي')} type="number" inputMode="decimal" step="0.01" placeholder="14.84" value={manualText} onChange={(e) => { setManualText(e.target.value); update({ manualRate: parse(e.target.value) }); }} className="font-mono" />
          <span className="text-[11px] text-muted-foreground">{L('Used when Manual is selected, and when the chosen source has no live rate.', 'يُستخدم عند اختيار اليدوي، وعند غياب سعر مباشر للمصدر المختار.')}</span>
        </label>

        <label className="grid gap-1">
          <span className="font-semibold">{L('My average buy cost (QAR per USDT), optional', 'متوسط تكلفة الشراء (ريال لكل USDT)، اختياري')}</span>
          <Input aria-label={L('Average buy cost', 'متوسط تكلفة الشراء')} type="number" inputMode="decimal" step="0.001" placeholder={stockCost ? stockCost.toFixed(3) : '3.70'} value={costText} onChange={(e) => { setCostText(e.target.value); update({ avgBuyCost: parse(e.target.value) }); }} className="font-mono" />
          {stockCost && !settings.avgBuyCost && <span className="text-[11px] text-muted-foreground">{L('Prefilled from your stock average.', 'مأخوذ من متوسط مخزونك.')}</span>}
        </label>
      </div>

      <div className="rounded-xl border bg-muted/20 p-4 text-center" aria-live="polite">
        <div className="text-[11px] uppercase tracking-widest text-muted-foreground">{L('Required EGP selling price', 'سعر البيع المطلوب بالجنيه')}</div>
        {required && !targetInvalid ? (
          <>
            <div className="text-4xl font-black font-mono" dir="ltr" data-testid="required-price">{num(required)}</div>
            <div className="text-[11px] text-muted-foreground" dir="ltr">EGP / USDT = {num(target)} × {num(rate!, 4)}</div>
            <div className="text-[11px] text-muted-foreground">{usedSource}</div>
          </>
        ) : (
          <div className="py-3 text-muted-foreground" data-testid="no-rate">{L('No rate yet. Type a manual QAR to EGP rate above.', 'لا يوجد سعر بعد. اكتب سعراً يدوياً للريال إلى الجنيه بالأعلى.')}</div>
        )}
      </div>

      {(choice.fellBack || snapshot?.error || rates.isError) && (
        <p role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px]">
          {choice.fellBack
            ? L(`${sourceName[settings.source]} has no live rate here, so the ${choice.rate ? 'manual' : 'manual (not set)'} rate is used.`, `لا يتوفر سعر مباشر لـ ${sourceName[settings.source]}، لذلك يُستخدم السعر اليدوي${choice.rate ? '' : ' (غير محدد)'}.`)
            : L('Live data unavailable. Showing the last saved rate.', 'البيانات المباشرة غير متاحة. يُعرض آخر سعر محفوظ.')}
          {snapshot?.error ? ' ' + L('Live refresh failed.', 'فشل التحديث المباشر.') : ''}
        </p>
      )}

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-bold">{L('Compare sources', 'مقارنة المصادر')}</h3>
          <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
            {rates.isLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : age && <span>{L('Updated', 'تحديث')} {age}</span>}
            <Button type="button" size="sm" variant="outline" disabled={refreshing} onClick={() => void refresh()} aria-label={L('Refresh rates', 'تحديث الأسعار')}>
              <RefreshCw className={'h-3 w-3' + (refreshing ? ' animate-spin' : '')} />
            </Button>
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start text-[12px]">
            <thead>
              <tr className="text-muted-foreground"><th className="py-1 text-start font-semibold">{L('Source', 'المصدر')}</th><th className="text-end font-semibold">EGP/QAR</th><th className="text-end font-semibold">EGP/USDT</th></tr>
            </thead>
            <tbody>
              {SOURCE_IDS.map((id) => {
                const r = id === 'manual' ? manual : snapshot?.quotes[id]?.rate ?? null;
                const price = r ? requiredEgpPrice(target, r) : null;
                const quote = snapshot?.quotes[id];
                return (
                  <tr key={id} className={'border-t' + (choice.sourceId === id ? ' bg-primary/10 font-semibold' : '')}>
                    <td className="py-1">
                      {sourceName[id]}
                      {quote && <div className="text-[10px] font-normal text-muted-foreground">{quote.provider} · {new Date(quote.updatedAt).toLocaleString(t.lang === 'ar' ? 'ar-QA' : 'en-GB', { timeZone: 'Asia/Qatar', dateStyle: 'short', timeStyle: 'short' })}</div>}
                    </td>
                    <td className="text-end font-mono" dir="ltr">{r ? num(r, 4) : <span className="text-muted-foreground">{id === 'manual' ? '—' : L('not connected', 'غير متصل')}</span>}</td>
                    <td className="text-end font-mono" dir="ltr">{price ? num(price) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-[10px] text-muted-foreground">{L('All rates are EGP per 1 QAR. For Egyptian banks only the buy rate matters here: it is what you get for QAR.', 'كل الأسعار جنيه لكل ريال. للبنوك المصرية يهمك سعر الشراء فقط: ما تحصل عليه مقابل الريال.')}</p>
      </div>

      {rate && (
        <div className="space-y-1">
          <h3 className="font-bold">{L('If the target changes', 'إذا تغيّر السعر المستهدف')}</h3>
          <div className="grid grid-cols-3 gap-1 sm:grid-cols-6">
            {sensitivity(rate).map(({ target: tg, price }) => (
              <div key={tg} className={'rounded-md border p-2 text-center' + (tg === target ? ' border-primary bg-primary/10' : '')}>
                <div className="text-[10px] text-muted-foreground" dir="ltr">{tg.toFixed(2)} QAR</div>
                <div className="font-mono font-bold" dir="ltr">{price ? num(price) : '—'}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {profit && (
        <div className="space-y-1">
          <h3 className="font-bold">{L('Your profit at the target', 'ربحك عند السعر المستهدف')}</h3>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-md border p-2"><div className="text-[10px] text-muted-foreground">{L('Per USDT, QAR', 'لكل USDT، ريال')}</div><b className="font-mono" dir="ltr">{num(profit.profitQar, 3)}</b></div>
            <div className="rounded-md border p-2"><div className="text-[10px] text-muted-foreground">{L('Margin', 'الهامش')}</div><b className="font-mono" dir="ltr">{num(profit.marginPct)}%</b></div>
            <div className="rounded-md border p-2"><div className="text-[10px] text-muted-foreground">{L('Per USDT, EGP', 'لكل USDT، جنيه')}</div><b className="font-mono" dir="ltr">{profit.profitEgp === null ? '—' : num(profit.profitEgp)}</b></div>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <h3 className="flex items-center gap-1 font-bold"><ArrowRightLeft className="h-4 w-4" />{L('Check a price', 'تحقق من سعر')}</h3>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1"><span className="text-[11px]">{L('Buyer offers (EGP per USDT)', 'عرض المشتري (جنيه لكل USDT)')}</span>
            <Input aria-label={L('Offered price', 'السعر المعروض')} type="number" inputMode="decimal" step="0.01" value={offerText} onChange={(e) => setOfferText(e.target.value)} className="font-mono" /></label>
          <label className="grid gap-1"><span className="text-[11px]">{L('Quantity (USDT)', 'الكمية (USDT)')}</span>
            <Input aria-label={L('Quantity', 'الكمية')} type="number" inputMode="decimal" value={qtyText} onChange={(e) => setQtyText(e.target.value)} className="font-mono" /></label>
        </div>
        {priceCheck && (
          <div className={'rounded-md border p-3 ' + (priceCheck.verdict === 'below' ? 'border-destructive/50 bg-destructive/10' : 'border-emerald-600/40 bg-emerald-600/10')} data-testid="price-check">
            <b>{priceCheck.verdict === 'above' ? L('Above your required price', 'أعلى من سعرك المطلوب') : priceCheck.verdict === 'below' ? L('Below your required price', 'أقل من سعرك المطلوب') : L('Exactly your required price', 'يساوي سعرك المطلوب')}</b>
            <div className="font-mono" dir="ltr">{priceCheck.perUsdt > 0 ? '+' : ''}{num(priceCheck.perUsdt)} EGP / USDT · {priceCheck.total > 0 ? '+' : ''}{num(priceCheck.total)} EGP {L('on', 'على')} {num(qty, 0)} USDT</div>
            {effective && (
              <div className="text-[11px]" dir="ltr">
                {num(effective.effectiveRate, 4)} EGP/QAR · {effective.diffPct > 0 ? '+' : ''}{num(effective.diffPct)}% {effective.verdict === 'better' ? L('better than the reference', 'أفضل من المرجع') : effective.verdict === 'worse' ? L('worse than the reference', 'أسوأ من المرجع') : L('same as the reference', 'مثل المرجع')}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
