import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { fmtTotal } from '@/lib/tracker-helpers';
import { useT } from '@/lib/i18n';
import { localCur } from '@/lib/currency-locale';
import {
  bestScenarioId, CALC_CURRENCIES, evaluateScenario, plainFigure, roundPriceUp,
  type CalcCurrency, type CalcUnit, type PriceScenario,
} from '../price-scenarios';

const FIELD = 'mt-1 w-full rounded-lg border border-input bg-background px-2 py-2 text-base text-foreground';
const LABEL = 'text-[11px] font-semibold text-muted-foreground';

/**
 * "What if I sell at this price": several options side by side, with money in the account's
 * currency. An amount in that currency is what a USDT sale comes to; any other amount is what is
 * sold, priced for one or as a total. USDT options start from the stock on hand and its average cost, and nothing typed here
 * is saved or changes any figure in the app.
 */
export function PriceCalculator({ open, onOpenChange, available, averageCost, currency }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  available: number;
  averageCost: number | null;
  /** The account's base currency, which purchase and selling prices are in. */
  currency: 'QAR' | 'EGP';
}) {
  const t = useT();
  const [edited, setEdited] = useState<PriceScenario[] | null>(null);

  const start = (id: number, unit: CalcUnit): PriceScenario => ({
    id,
    unit,
    amount: unit === 'USDT' && available > 0 ? String(Math.floor(available)) : '',
    cost: unit === 'CASH' ? '1' : (unit === 'USDT' || unit === currency) && averageCost ? String(Number(averageCost.toFixed(4))) : '',
    sell: '',
    total: '',
    fee: '',
  });
  const options = edited ?? [start(1, 'USDT'), start(2, 'USDT')];
  const patch = (id: number, next: Partial<PriceScenario>) =>
    setEdited(options.map(o => (o.id === id ? { ...o, ...next } : o)));
  const add = () => {
    const last = options[options.length - 1];
    setEdited([...options, { ...last, id: last.id + 1, sell: '', total: '' }]);
  };
  const best = bestScenarioId(options, currency);

  // USDT keeps its code: Arabic would otherwise call it "dollar", the same as USD.
  const name = (c: CalcCurrency) => (c === 'USDT' ? 'USDT' : localCur(c, t.lang));
  const figure = (o: PriceScenario, label: string, value: string, onChange: (v: string) => void) => (
    <label className={LABEL}>
      {label}
      <input type="text" inputMode="decimal" dir="ltr" value={value} onChange={e => onChange(e.target.value)} className={FIELD} />
    </label>
  );
  const money = (value: number) => <><bdi dir="ltr">{fmtTotal(value)}</bdi> {name(currency)}</>;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={t.isRTL ? 'rtl' : 'ltr'} className="max-h-[90dvh] max-w-2xl overflow-y-auto p-4">
        <DialogTitle className="rtl:pr-8">{t('pcTitle')}</DialogTitle>
        <DialogDescription>{t('pcHint').replace('{currency}', name(currency))}</DialogDescription>
        <div className="grid gap-3 sm:grid-cols-2">
          {options.map((o, index) => {
            const r = evaluateScenario(o, currency);
            const inMoney = o.unit === currency;
            const byTotal = o.total.trim() !== '';
            return (
              <section key={o.id} aria-label={`${t('pcOption')} ${index + 1}`} className={`rounded-xl border p-3 ${best === o.id ? 'border-primary ring-1 ring-primary' : 'border-border'}`}>
                <div className="mb-2 flex items-center gap-2">
                  <h3 className="text-sm font-bold">{t('pcOption')} {index + 1}</h3>
                  {best === o.id && <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">{t('pcBest')}</span>}
                  {options.length > 1 && (
                    <button type="button" aria-label={t('pcRemove')} className="ms-auto p-1 text-muted-foreground" onClick={() => setEdited(options.filter(x => x.id !== o.id))}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className={LABEL}>
                    {t('pcUnit')}
                    <select value={o.unit} onChange={e => patch(o.id, start(o.id, e.target.value as CalcUnit))} className={FIELD}>
                      {CALC_CURRENCIES.map(c => <option key={c} value={c}>{name(c)}</option>)}
                      <option value="CASH">{t('pcCash').replace('{currency}', name(currency))}</option>
                    </select>
                  </label>
                  {figure(o, t('pcAmount'), o.amount, amount => patch(o.id, { amount }))}
                  {figure(o, inMoney || o.unit === 'USDT' ? t('pcCostUsdt') : t('pcCost'), o.cost, cost => patch(o.id, { cost }))}
                  {figure(o, t('pcFee'), o.fee, fee => patch(o.id, { fee }))}
                  {figure(o, inMoney || o.unit === 'USDT' ? t('pcSellUsdt') : t('pcSell'), byTotal && !inMoney ? (r ? plainFigure(r.price, 6) : '') : o.sell, sell => patch(o.id, { sell, total: '' }))}
                  {!inMoney && figure(o, t('pcTotal'), byTotal ? o.total : (r ? plainFigure(r.total, 2) : ''), total => patch(o.id, { total, sell: '' }))}
                </div>
                {r ? (
                  <dl className="mt-3 space-y-1 border-t border-border pt-2 text-sm">
                    {inMoney && <div className="flex justify-between gap-2"><dt>{t('pcQty')}</dt><dd><bdi dir="ltr">{fmtTotal(r.quantity)}</bdi> USDT</dd></div>}
                    <div className="flex justify-between gap-2"><dt>{t('pcRevenue')}</dt><dd className="font-bold">{money(r.total)}</dd></div>
                    <div className="flex justify-between gap-2"><dt>{t('pcNet')}</dt><dd>{money(r.net)}</dd></div>
                    <div className="flex justify-between gap-2"><dt>{t('pcSpent')}</dt><dd>{money(r.spent)}</dd></div>
                    <div className={`flex justify-between gap-2 text-base font-extrabold ${r.profit < 0 ? 'text-destructive' : 'text-primary'}`}>
                      <dt>{r.profit < 0 ? t('pcLoss') : t('pcProfit')}</dt>
                      <dd>{money(Math.abs(r.profit))}</dd>
                    </div>
                    <div className="flex justify-between gap-2 text-xs text-muted-foreground"><dt>{t('pcReturn')}</dt><dd><bdi dir="ltr">{r.returnPct.toFixed(2)}%</bdi></dd></div>
                    <div className="flex justify-between gap-2 text-xs text-muted-foreground"><dt>{t('pcBreakEven')}</dt><dd><bdi dir="ltr">{Number.isFinite(r.breakEven) ? roundPriceUp(r.breakEven) : '—'}</bdi></dd></div>
                  </dl>
                ) : (
                  <p className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">{t('pcFill')}</p>
                )}
              </section>
            );
          })}
        </div>
        <button type="button" onClick={add} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-dashed border-border text-sm font-bold">
          <Plus className="h-4 w-4" />{t('pcAdd')}
        </button>
      </DialogContent>
    </Dialog>
  );
}
