import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { fmtTotal } from '@/lib/tracker-helpers';
import { useT } from '@/lib/i18n';
import { localCur } from '@/lib/currency-locale';
import {
  bestScenarioId, CALC_CURRENCIES, evaluateScenario, quotePair, roundBreakEven,
  type CalcCurrency, type PriceScenario,
} from '../price-scenarios';

const FIELD = 'mt-1 w-full rounded-lg border border-input bg-background px-2 py-2 text-base text-foreground';
const LABEL = 'text-[11px] font-semibold text-muted-foreground';

/**
 * "What if I sell at this price": several options side by side, in any of the calculator's
 * currencies. USDT options start from the stock on hand and its average cost, and nothing typed
 * here is saved or changes any figure in the app.
 */
export function PriceCalculator({ open, onOpenChange, available, averageCost, currency }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  available: number;
  averageCost: number | null;
  /** The account's base currency, which purchase prices are in. */
  currency: 'QAR' | 'EGP';
}) {
  const t = useT();
  const [edited, setEdited] = useState<PriceScenario[] | null>(null);

  const start = (id: number, unit: CalcCurrency): PriceScenario => {
    const priced = unit !== currency ? currency : currency === 'QAR' ? 'EGP' : 'QAR';
    const fromStock = unit === 'USDT';
    return {
      id,
      unit,
      amount: fromStock && available > 0 ? String(Math.floor(available)) : '',
      costCurrency: priced,
      cost: fromStock && averageCost ? String(Number(averageCost.toFixed(4))) : '',
      saleCurrency: priced,
      sell: '',
      rate: '',
      fee: '',
    };
  };
  const options = edited ?? [start(1, 'USDT'), start(2, 'USDT')];
  const patch = (id: number, next: Partial<PriceScenario>) =>
    setEdited(options.map(o => (o.id === id ? { ...o, ...next } : o)));
  const add = () => {
    const last = options[options.length - 1];
    setEdited([...options, { ...last, id: last.id + 1, sell: '' }]);
  };
  // A figure typed for one currency means nothing in another, so changing a currency clears it.
  const setCost = (o: PriceScenario, costCurrency: CalcCurrency) =>
    patch(o.id, { costCurrency, cost: '', rate: '', fee: '' });
  const best = bestScenarioId(options);

  // Arabic calls both USD and USDT "dollar", so USDT keeps its code to stay distinct.
  const name = (c: CalcCurrency) => (c === 'USDT' ? 'USDT' : localCur(c, t.lang));
  const perOne = (a: CalcCurrency, b: CalcCurrency) => {
    const pair = quotePair(a, b);
    return `1 ${name(pair.one)} = ? ${name(pair.in)}`;
  };
  const picker = (label: string, value: CalcCurrency, onChange: (c: CalcCurrency) => void, not?: CalcCurrency) => (
    <label className={LABEL}>
      {label}
      <select value={value} onChange={e => onChange(e.target.value as CalcCurrency)} className={FIELD}>
        {CALC_CURRENCIES.filter(c => c !== not).map(c => <option key={c} value={c}>{name(c)}</option>)}
      </select>
    </label>
  );
  const figure = (o: PriceScenario, key: 'amount' | 'cost' | 'sell' | 'rate' | 'fee', label: string) => (
    <label className={LABEL}>
      {label}
      <input type="text" inputMode="decimal" dir="ltr" value={o[key]} onChange={e => patch(o.id, { [key]: e.target.value })} className={FIELD} />
    </label>
  );
  const money = (value: number, c: CalcCurrency) => <><bdi dir="ltr">{fmtTotal(value)}</bdi> {name(c)}</>;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={t.isRTL ? 'rtl' : 'ltr'} className="max-h-[90dvh] max-w-2xl overflow-y-auto p-4">
        <DialogTitle className="rtl:pr-8">{t('pcTitle')}</DialogTitle>
        <DialogDescription>{t('pcHint')}</DialogDescription>
        <div className="grid gap-3 sm:grid-cols-2">
          {options.map((o, index) => {
            const r = evaluateScenario(o);
            const cross = o.costCurrency !== o.saleCurrency;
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
                  {picker(t('pcUnit'), o.unit, unit => patch(o.id, { ...start(o.id, unit) }))}
                  {figure(o, 'amount', t('pcAmount'))}
                  {picker(t('pcCostIn'), o.costCurrency, c => setCost(o, c), o.unit)}
                  {figure(o, 'cost', `${t('pcCost')} (${perOne(o.unit, o.costCurrency)})`)}
                  {picker(t('pcSaleIn'), o.saleCurrency, saleCurrency => patch(o.id, { saleCurrency, sell: '', rate: '' }), o.unit)}
                  {figure(o, 'sell', `${t('pcSell')} (${perOne(o.unit, o.saleCurrency)})`)}
                  {cross && figure(o, 'rate', `${t('pcRate')} (${perOne(o.costCurrency, o.saleCurrency)})`)}
                  {figure(o, 'fee', `${t('pcFee')} (${name(o.costCurrency)})`)}
                </div>
                {r ? (
                  <dl className="mt-3 space-y-1 border-t border-border pt-2 text-sm">
                    {cross && <div className="flex justify-between gap-2"><dt>{t('pcRevenue')}</dt><dd className="font-bold">{money(r.revenueInSale, o.saleCurrency)}</dd></div>}
                    <div className="flex justify-between gap-2"><dt>{t('pcRevenue')}</dt><dd className="font-bold">{money(r.revenue, o.costCurrency)}</dd></div>
                    <div className="flex justify-between gap-2"><dt>{t('pcSpent')}</dt><dd>{money(r.spent, o.costCurrency)}</dd></div>
                    <div className={`flex justify-between gap-2 text-base font-extrabold ${r.profit < 0 ? 'text-destructive' : 'text-primary'}`}>
                      <dt>{r.profit < 0 ? t('pcLoss') : t('pcProfit')}</dt>
                      <dd>{money(Math.abs(r.profit), o.costCurrency)}</dd>
                    </div>
                    {cross && <div className="flex justify-between gap-2 text-xs"><dt>{r.profit < 0 ? t('pcLoss') : t('pcProfit')}</dt><dd>{money(Math.abs(r.profitInSale), o.saleCurrency)}</dd></div>}
                    <div className="flex justify-between gap-2 text-xs text-muted-foreground"><dt>{t('pcReturn')}</dt><dd><bdi dir="ltr">{r.returnPct.toFixed(2)}%</bdi></dd></div>
                    <div className="flex justify-between gap-2 text-xs text-muted-foreground"><dt>{t('pcBreakEven')}</dt><dd><bdi dir="ltr">{roundBreakEven(o, r.breakEven)}</bdi></dd></div>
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
