import { useState } from 'react';
import { Calculator, Plus, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { fmtTotal } from '@/lib/tracker-helpers';
import { useT } from '@/lib/i18n';
import { localCur } from '@/lib/currency-locale';
import { bestScenarioId, evaluateScenario, roundPriceUp, type PriceScenario } from '../price-scenarios';

/**
 * "What if I sell at this price": several options side by side. It starts from the stock on hand and
 * its average cost, and nothing typed here is saved or changes any figure in the app.
 */
export function PriceCalculator({ available, averageCost, currency }: {
  available: number;
  averageCost: number | null;
  /** The account's base currency, which purchase and selling prices are in. */
  currency: 'QAR' | 'EGP';
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<PriceScenario[]>([]);

  const blank = (id: number): PriceScenario => ({
    id,
    amount: available > 0 ? String(Math.floor(available)) : '',
    cost: averageCost ? String(Number(averageCost.toFixed(4))) : '',
    sell: '',
    fee: '',
  });
  const show = () => {
    if (options.length === 0) setOptions([blank(1), blank(2)]);
    setOpen(true);
  };
  const add = () => setOptions(list => {
    const last = list[list.length - 1];
    const id = (last?.id ?? 0) + 1;
    return [...list, last ? { ...last, id, sell: '' } : blank(id)];
  });
  const change = (id: number, field: keyof PriceScenario, value: string) =>
    setOptions(list => list.map(o => (o.id === id ? { ...o, [field]: value } : o)));
  const best = bestScenarioId(options);

  const fields = [
    { key: 'amount', label: t('pcAmount') },
    { key: 'cost', label: t('pcCost') },
    { key: 'sell', label: t('pcSell') },
    { key: 'fee', label: t('pcFee') },
  ] as const;
  const money = (value: number) => <bdi dir="ltr">{fmtTotal(value)}</bdi>;

  return (
    <>
      <button
        type="button"
        onClick={show}
        className="inline-flex min-h-10 items-center justify-center gap-2 rounded-full border border-primary/40 bg-primary/10 px-4 text-xs font-bold text-primary"
      >
        <Calculator className="h-4 w-4" />{t('pcTitle')}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir={t.isRTL ? 'rtl' : 'ltr'} className="max-h-[90dvh] max-w-2xl overflow-y-auto">
          <DialogTitle className="rtl:pr-8">{t('pcTitle')}</DialogTitle>
          <DialogDescription>{t('pcHint').replace('{currency}', localCur(currency, t.lang))}</DialogDescription>
          <div className="grid gap-3 sm:grid-cols-2">
            {options.map((o, index) => {
              const r = evaluateScenario(o);
              return (
                <section key={o.id} aria-label={`${t('pcOption')} ${index + 1}`} className={`rounded-xl border p-3 ${best === o.id ? 'border-primary ring-1 ring-primary' : 'border-border'}`}>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold">{t('pcOption')} {index + 1}</h3>
                    {best === o.id && <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">{t('pcBest')}</span>}
                    {options.length > 1 && (
                      <button type="button" aria-label={t('pcRemove')} className="ms-auto p-2 text-muted-foreground" onClick={() => setOptions(list => list.filter(x => x.id !== o.id))}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {fields.map(f => (
                      <label key={f.key} className="text-[11px] font-semibold text-muted-foreground">
                        {f.label}
                        <input
                          type="text"
                          inputMode="decimal"
                          dir="ltr"
                          value={o[f.key]}
                          onChange={e => change(o.id, f.key, e.target.value)}
                          className="mt-1 w-full rounded-lg border border-input bg-background px-2 py-2 text-base text-foreground"
                        />
                      </label>
                    ))}
                  </div>
                  {r ? (
                    <dl className="mt-3 space-y-1 border-t border-border pt-2 text-sm">
                      <div className="flex justify-between gap-2"><dt>{t('pcRevenue')}</dt><dd className="font-bold">{money(r.revenue)}</dd></div>
                      <div className="flex justify-between gap-2"><dt>{t('pcSpent')}</dt><dd>{money(r.spent)}</dd></div>
                      <div className={`flex justify-between gap-2 text-base font-extrabold ${r.profit < 0 ? 'text-destructive' : 'text-primary'}`}>
                        <dt>{r.profit < 0 ? t('pcLoss') : t('pcProfit')}</dt>
                        <dd><bdi dir="ltr">{r.profit < 0 ? '−' : '+'}{fmtTotal(Math.abs(r.profit))}</bdi></dd>
                      </div>
                      <div className="flex justify-between gap-2 text-xs text-muted-foreground"><dt>{t('pcReturn')}</dt><dd><bdi dir="ltr">{r.returnPct.toFixed(2)}%</bdi></dd></div>
                      <div className="flex justify-between gap-2 text-xs text-muted-foreground"><dt>{t('pcBreakEven')}</dt><dd><bdi dir="ltr">{roundPriceUp(r.breakEven)}</bdi></dd></div>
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
    </>
  );
}
