import { useMemo, useState } from 'react';
import { CustomerShareSheet } from '@/features/customer/share/CustomerShareSheet';
import type { ShareLang } from '@/features/customer/share/customerShareDocuments';
import {
  PERFORMANCE_PERIODS, buildCustomerPerformanceHtml, customerPerformance, tradeEntries,
} from './customer-performance';

export function CustomerPerformanceSheet({
  name, ids, trades, appLang, onClose,
}: {
  name: string;
  /** Every record of this buyer. */
  ids: Set<string>;
  trades: Parameters<typeof tradeEntries>[0];
  appLang: ShareLang;
  onClose: () => void;
}) {
  const [months, setMonths] = useState<number>(3);
  // The card can go out in the customer's language, whatever the app is set to.
  const [lang, setLang] = useState<ShareLang>(appLang);
  const [now] = useState(() => Date.now());
  const html = useMemo(
    () => buildCustomerPerformanceHtml(customerPerformance(tradeEntries(trades, ids), months, now), name, lang),
    [trades, ids, months, now, name, lang],
  );
  const L = (en: string, ar: string) => (appLang === 'ar' ? ar : en);
  const chip = (active: boolean) => `min-h-10 rounded-full border px-4 text-sm font-bold ${active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background'}`;

  return (
    <CustomerShareSheet
      open
      onOpenChange={open => { if (!open) onClose(); }}
      lang={appLang}
      title={`${L('Performance', 'الأداء')} — ${name}`}
      filename={`performance-${months}m.png`}
      html={html}
    >
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={L('Period', 'الفترة')}>
        {PERFORMANCE_PERIODS.map(n => (
          <button key={n} type="button" aria-pressed={months === n} className={chip(months === n)} onClick={() => setMonths(n)}>
            {L(`${n} months`, `${n} أشهر`)}
          </button>
        ))}
        <button type="button" className={`${chip(false)} ms-auto`} onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>
          {lang === 'ar' ? 'English' : 'العربية'}
        </button>
      </div>
    </CustomerShareSheet>
  );
}
