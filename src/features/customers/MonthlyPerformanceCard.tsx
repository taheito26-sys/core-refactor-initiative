import { useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { PERFORMANCE_PERIODS, customerPerformance, monthLabel, type PerformanceEntry } from './customer-performance';
import './monthly-performance-card.css';

/** The customer's own QAR volume, month against month, on their dashboard. */
export function MonthlyPerformanceCard({
  entries, lang, fmt,
}: {
  entries: PerformanceEntry[];
  lang: 'en' | 'ar';
  fmt: (value: number) => string;
}) {
  const [months, setMonths] = useState<number>(3);
  const data = customerPerformance(entries, months, Date.now());
  const top = Math.max(1, ...data.months.map(m => m.qar));
  const L = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const unit = L('QAR', 'ر.ق');

  return (
    <section className="ch-card ch-perf">
      <div className="ch-head">
        <div className="ch-head-t"><TrendingUp strokeWidth={2.2} /><span>{L('Monthly performance', 'الأداء الشهري')}</span></div>
      </div>
      <div className="ch-perf-periods" role="group" aria-label={L('Period', 'الفترة')}>
        {PERFORMANCE_PERIODS.map(n => (
          <button key={n} type="button" aria-pressed={months === n} onClick={() => setMonths(n)}>
            {L(`${n}M`, `${n} أشهر`)}
          </button>
        ))}
      </div>
      <div className="ch-perf-total">
        <b><bdi>{fmt(data.qar)}</bdi></b> {unit} · {L('Orders', 'الطلبات')} <bdi>{fmt(data.orders)}</bdi>
      </div>
      {/* Newest month first, so this month is in view without scrolling. */}
      {[...data.months].reverse().map(m => (
        <div key={m.start} className="ch-perf-row">
          <div className="ch-perf-line">
            <span>{monthLabel(m.start, lang)}{m.current && <small> {L('(so far)', '(حتى الآن)')}</small>}</span>
            <span>
              {m.change != null && (
                <em className={m.change < 0 ? 'down' : 'up'}><bdi>{m.change < 0 ? '▼' : '▲'} {Math.abs(Math.round(m.change))}%</bdi></em>
              )}
              <b><bdi>{fmt(m.qar)}</bdi></b>
            </span>
          </div>
          <div className="ch-perf-bar"><i style={{ width: `${(m.qar / top) * 100}%` }} /></div>
        </div>
      ))}
    </section>
  );
}
