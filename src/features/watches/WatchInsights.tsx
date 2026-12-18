import { useRef } from 'react';
import { ChevronDown, Clock3, ArrowUpDown } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { WatchItem } from './watch-inventory';
import { knownWatchPhoto } from './watch-photo';
import { fmt, type Deal } from './watch-deals';
import { ageDays, costOf, percent, rateText, realized, salesStats, type SortKey } from './watch-insights';

function useLabels() {
  const ar = useT().isRTL;
  return (en: string, arabic: string) => (ar ? arabic : en);
}
const money = (n: number | null) =>
  n == null
    ? '—'
    : n.toLocaleString('en-US', {
        minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
        maximumFractionDigits: 2,
      });
function Metrics({ values }: { values: [string, string][] }) {
  return (
    <span className="wi-metrics">
      {values.map(([label, value]) => (
        <span key={label} data-negative={value.startsWith('-')}>
          <small>{label}</small>
          <bdi dir="ltr">{value}</bdi>
        </span>
      ))}
    </span>
  );
}
export function WatchSort({
  orders,
  filter,
  onFilter,
  value,
  change,
}: {
  orders: boolean;
  filter?: string;
  onFilter?: (key: string) => void;
  value: SortKey;
  change: (k: SortKey) => void;
}) {
  const t = useLabels();
  const photo = item ? item.photo_url ?? knownWatchPhoto(item.brand, item.model) : null;
  const dlg = useRef<HTMLDialogElement>(null);
  const label = t('Sort & filter', 'ترتيب وتصفية');
  return (
    <>
      <button
        className="lw-filter"
        aria-label={label}
        onClick={() => dlg.current?.showModal()}
        data-active={value !== 'recent' || !!filter}
      >
        <ArrowUpDown size={17} />
        {label}
      </button>
      <dialog
        className="lw-sheet"
        ref={dlg}
        aria-label={label}
        onClick={(e) => {
          if (e.target === dlg.current) dlg.current.close();
        }}
      >
        <div className="grid gap-4">
          <h2>{label}</h2>
          <label>
            {t('Sort by', 'ترتيب حسب')}

            <select
              aria-label={t('Sort by', 'ترتيب حسب')}
              value={value}
              onChange={(e) => change(e.target.value as SortKey)}
            >
              <option value="recent">{t('Newest first', 'الأحدث أولاً')}</option>
              {orders ? (
                <>
                  <option value="profit">{t('Highest profit', 'الأعلى ربحاً')}</option>
                  <option value="margin">{t('Highest margin', 'أعلى هامش')}</option>
                  <option value="due">{t('Most to collect', 'الأكثر استحقاقاً')}</option>
                </>
              ) : (
                <option value="age">{t('Oldest first', 'الأقدم أولاً')}</option>
              )}
              <option value="cost">{t('Highest cost', 'الأعلى تكلفة')}</option>
            </select>
          </label>
          {onFilter && (
            <label>
              {orders ? t('Order status', 'حالة الطلب') : t('Inventory', 'المخزون')}
              <select value={filter} onChange={(e) => onFilter(e.target.value)}>
                <option value="">{t('All', 'الكل')}</option>
                {orders ? (
                  <>
                    <option value="due">{t('To collect', 'للتحصيل')}</option>
                    <option value="open">{t('Awaiting handover', 'بانتظار التسليم')}</option>
                    <option value="done">{t('Delivered', 'تم التسليم')}</option>
                  </>
                ) : (
                  <>
                    <option value="available">{t('Available', 'متاحة')}</option>
                    <option value="reserved">{t('Reserved', 'محجوزة')}</option>
                    <option value="aged">{t('Held 60+ days', 'منذ ٦٠ يوماً أو أكثر')}</option>
                  </>
                )}
              </select>
            </label>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => {
                change('recent');
                onFilter?.('');
                dlg.current?.close();
              }}
            >
              {t('Reset', 'إعادة ضبط')}
            </button>
            <button className="wf-primary" onClick={() => dlg.current?.close()}>
              {t('Done', 'تم')}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
export function SalesTotals({ rows }: { rows: Deal[] }) {
  const t = useLabels();
  const { count, revenue, profit, margin } = salesStats(rows);
  return (
    <div className="wi-totals lw-sales-summary">
      <div className="wd-line">
        <strong>
          {t('Delivered sales', 'مبيعات مسلّمة')} · {count}
        </strong>
        <small>QAR</small>
      </div>
      <Metrics
        values={[
          [t('Revenue', 'الإيرادات'), money(revenue)],
          [t('Realized profit', 'الربح المحقق'), money(profit)],
          [t('Margin', 'الهامش'), rateText(margin)],
        ]}
      />
    </div>
  );
}

export function StockTotals({
  costs,
  ages,
  sites,
}: {
  costs: (number | null)[];
  ages: (number | null)[];
  sites: string[];
}) {
  const t = useLabels();
  const known = costs.filter((n): n is number => n !== null);
  const days = ages.filter((n): n is number => n !== null);
  const amounts = new Map<string, number>();
  costs.forEach((c, i) => {
    if (c != null) amounts.set(sites[i], (amounts.get(sites[i]) ?? 0) + Math.round(c * 100));
  });
  const rows = [...amounts].sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((sum, [, value]) => sum + value, 0);
  const colors = ['var(--th-ad)', 'var(--watch-muted)', 'var(--lw-gold)', '#485e75', '#976c5d'];
  return (
    <section className="lw-capital ch-card watch-panel">
      <div>
        <small>
          {t('Stock capital', 'رأس مال المخزون')} · {costs.length}{' '}
          {t(costs.length === 1 ? 'watch' : 'watches', 'ساعة')}
        </small>
        <strong dir="ltr">{known.length ? money(total / 100) + ' QAR' : '—'}</strong>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <small>{t('Average cost', 'متوسط التكلفة')}</small>
          <bdi>{known.length ? money(total / 100 / known.length) + ' QAR' : '—'}</bdi>
        </div>
        <div>
          <small>{t('Average holding', 'متوسط الاحتفاظ')}</small>
          <bdi>
            {days.length
              ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) + ' ' + t('days', 'يوم')
              : '—'}
          </bdi>
        </div>
      </div>
      {total>0&&<details className="lw-split"><summary>{t('Capital by location','رأس المال حسب الموقع')}<ChevronDown size={16}/></summary>
          <div className="lw-segments" aria-label={t('Capital distribution', 'توزيع رأس المال')}>
            {rows.map(([site, value], i) => (
              <i
                key={site}
                style={{ background: colors[i % colors.length], width: (value / total) * 100 + '%' }}
              />
            ))}
          </div>
          {rows.map(([site, value], i) => (
            <div className="wd-line" key={site}>
              <span>
                <i className="wa-dot" style={{ background: colors[i % colors.length] }} />
                {site}
              </span>
              <bdi>{money(value / 100)}</bdi>
            </div>
          ))}
        </details>}{known.length < costs.length && (
        <small>
          {t('Missing costs excluded', 'التكاليف المفقودة مستبعدة')} · {costs.length - known.length}
        </small>
      )}
    </section>
  );
}
function Strip({ value }: { value: number | null }) {
  return value == null ? null : (
    <span aria-hidden className="wi-strip">
      <i style={{ width: Math.min(100, Math.abs(value)) + '%' }} />
    </span>
  );
}
export function StockFigures({
  cost,
  total,
  date,
}: {
  cost: number | null;
  total: number;
  date?: string | null;
}) {
  const t = useLabels();
  const days = ageDays(date);
  const share = percent(cost, total);
  return (
    <span className="wi-record" data-aged={days!=null&&days>=60} data-old={days!=null&&days>=90}>
      <Metrics
        values={[
          [t('Cost · QAR', 'التكلفة · ر.ق'), money(cost)],
          [t('Days held', 'أيام الحيازة'), days == null ? '—' : String(days)],
          [t('Cost share', 'نسبة التكلفة'), rateText(share)],
        ]}
      />
      <Strip value={share} />
    </span>
  );
}
export function DealSummary({
  deal: d,
  item,
  city,
  swapDelta,
  reserved = false,
  stockTotal,
  bankSources = [],
  received,
}: {
  deal: Deal;
  item?: WatchItem;
  city?: string;
  swapDelta?: number;
  reserved?: boolean;
  stockTotal?: number;
  bankSources?: string[];
  received?: string | null;
}) {
  const t = useLabels();
  const sale = d.side === 'sell';
  const gain = realized(d);
  const margin = percent(gain, d.total_qar);
  const due = Math.round((d.total_qar - d.paid_qar) * 100) / 100;
  const age = received && d.delivered_at ? ageDays(received, d.delivered_at) : null;
  const status = d.reversed_at
    ? t('Reversed', 'معكوسة')
    : d.delivered_at
      ? sale
        ? t('Delivered', 'تم التسليم')
        : stockTotal != null
          ? reserved
            ? t('Reserved', 'محجوزة')
            : t('In stock', 'متوفرة')
          : t('Received', 'تم الاستلام')
      : d.failed_at
        ? t('Handover failed', 'تعذّر التسليم')
        : sale
          ? t('Reserved', 'محجوزة')
          : t('Awaiting receipt', 'بانتظار الاستلام');
  const methods = [
    ...new Set(
      d.payments
        .filter((p) => !p.is_fee && p.status !== 'cancelled')
        .map((p) =>
          p.currency === 'USDT'
            ? 'USDT'
            : p.source === 'bank' || bankSources.includes(p.source)
              ? t('Bank', 'بنك')
              : t('Cash', 'نقد'),
        ),
    ),
  ];
  if (d.trade_in_qar) methods.push(t('Trade-in', 'مبادلة'));
  const pending =
    d.payments
      .filter((p) => p.status === 'pending')
      .reduce((sum, p) => sum + Math.round(p.value_qar * 100), 0) / 100;
  const tone = d.reversed_at ? 'void' : gain == null ? 'neutral' : gain < 0 ? 'loss' : 'gain';
  return (
    <summary className="wi-summary" data-tone={tone}>
      <span className="wi-top">
        {photo && <img className="wi-photo" src={photo} alt={`${item!.brand} ${item!.model} reference photo`} title="Reference photo · Wikimedia Commons" loading="lazy" />}
        <strong>
          <bdi>{item ? item.brand + ' ' + item.model : d.watch_id}</bdi>
        </strong>
        <ChevronDown size={16} />
      </span>
      <span className="wi-meta">
        {(item?.reference || item?.serial_number) && (
          <bdi dir="ltr">{item.reference || item.serial_number}</bdi>
        )}
        {city && <span>{city}</span>}
        <time dir="ltr">{d.deal_date}</time>
      </span>
      {sale ? (
        <>
          <Metrics
            values={[
              [t('Cost · QAR', 'التكلفة · ر.ق'), money(d.cost_qar)],
              [t('Sale · QAR', 'البيع · ر.ق'), money(d.total_qar)],
              [t('Realized profit', 'الربح المحقق'), money(gain)],
            ]}
          />
          <span className="wi-ratio">
            <span>{t('Margin', 'الهامش')}</span>
            <Strip value={margin} />
            <bdi dir="ltr">{rateText(margin)}</bdi>
          </span>
        </>
      ) : stockTotal != null ? (
        <StockFigures cost={costOf(d)} total={stockTotal} date={d.delivered_at} />
      ) : (
        <Metrics
          values={[
            [t('Cost · QAR', 'التكلفة · ر.ق'), money(costOf(d))],
            [t('Fees', 'الرسوم'), money(d.fee_qar)],
            [t('Due', 'المتبقي'), d.reversed_at ? '—' : money(due)],
          ]}
        />
      )}
      <span className="wi-foot">
        <span className="wi-state" data-ok={!!d.delivered_at && !d.reversed_at}>
          {status}
        </span>
        <span>
          {swapDelta != null ? (
            <>
              {t('Swap', 'مبادلة')} ·{' '}
              <bdi dir="ltr">
                {swapDelta > 0 ? '+' : ''}
                {fmt(swapDelta)} USDT
              </bdi>
            </>
          ) : (
            <>
              {methods.filter((m) => m !== d.currency).join(' + ')}{' '}
              {d.currency !== 'QAR' && (
                <bdi dir="ltr">
                  {fmt(d.price)} {d.currency}
                </bdi>
              )}
            </>
          )}
        </span>
        {!d.reversed_at && (
          <strong data-due={due > 0}>
            {due > 0 ? (
              <>
                {t('Due', 'مستحق')} <bdi dir="ltr">{money(due)} QAR</bdi>
              </>
            ) : (
              t('Paid', 'مدفوع')
            )}
          </strong>
        )}
      </span>
      {!d.reversed_at && pending > 0 && (
        <span className="wi-meta">
          {t('Pending clearance', 'بانتظار التأكيد')} · <bdi dir="ltr">{money(pending)} QAR</bdi>
        </span>
      )}
      {sale && (
        <span className="wi-meta wi-buyer">
          <span>
            {d.party}
            {d.fee_qar > 0 && ' · ' + t('Fees', 'رسوم') + ' ' + money(d.fee_qar) + ' QAR'}
          </span>
          {age != null && !d.reversed_at && (
            <span>
              <Clock3 size={12} />
              {age} {t('days to sell', 'يوم للبيع')}
            </span>
          )}
        </span>
      )}
    </summary>
  );
}
