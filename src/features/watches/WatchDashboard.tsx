import { WatchAnalytics } from './WatchAnalytics';
import { realized, percent, rateText } from './watch-insights';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Boxes,
  ShoppingBag,
  TrendingUp,
  ReceiptText,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useT } from '@/lib/i18n';
import { qar, type Deal } from './watch-deals';
import { reportingDay } from './watch-reports';
import { demoBase } from './watch-demo';
import { watchPerformance } from './watch-dashboard';
import type { WatchItem } from './watch-inventory';

export function WatchDashboard({
  deals,
  items,
  locations = [],
  demo = false,
}: {
  deals: Deal[];
  items: WatchItem[];
  locations?: import('./watch-inventory').WatchLocation[];
  demo?: boolean;
}) {
  const base = demo ? demoBase : '/c/watches';
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const now = reportingDay().slice(0, 7);
  const [month, setMonth] = useState(now);
  const { months, period, stockCost, outstanding, payable, awaiting } = watchPerformance(deals, month);
  const peak = Math.max(1, ...months.map((m) => Math.abs(m.revenue)));
  const money = (value: number) => qar(value / 100);
  const label = (key: string, full = false) =>
    new Date(key + '-01T12:00:00Z').toLocaleDateString(ar ? 'ar-QA' : 'en-GB', {
      month: full ? 'long' : 'short',
      year: full ? 'numeric' : undefined,
      timeZone: 'UTC',
    });
  const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1))
    .toISOString()
    .slice(0, 7);
  const recent = deals
    .filter((d) => d.side === 'sell')
    .sort((a, b) => b.deal_date.localeCompare(a.deal_date))
    .slice(0, 4);
  const unknown = items.filter(
    (w) =>
      w.status === 'in_stock' &&
      !deals.some((d) => d.watch_id === w.id && d.side === 'buy' && !d.reversed_at),
  ).length;
  return (
    <>
      <section className="wd-hero">
        <div className="wd-line">
          <span>
            <TrendingUp size={17} /> {t('Net revenue', 'صافي الإيرادات')}
          </span>
          <div className="wd-month">
            <button aria-label={t('Previous month', 'الشهر السابق')} onClick={() => setMonth(months[4].key)}>
              <ChevronLeft size={16} />
            </button>
            {label(month, true)}
            <button
              aria-label={t('Next month', 'الشهر التالي')}
              disabled={month === now}
              onClick={() => setMonth(next)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
        <bdi dir="ltr" className="wd-value">
          {money(period.revenue)}
        </bdi>
        <div className="wd-totals">
          <div>
            {t('Realized profit', 'الربح المحقق')}
            <bdi dir="ltr">{money(period.profit)}</bdi>
          </div>
          <div>
            {t('Margin', 'هامش الربح')}
            <bdi>{period.revenue > 0 ? ((period.profit / period.revenue) * 100).toFixed(1) + '%' : '—'}</bdi>
          </div>
          <div>
            {t('Delivered', 'تم التسليم')}
            <bdi>{period.sold}</bdi>
          </div>
        </div>
        {!months.some((m) => m.sold || m.returns) ? (
          <p className="my-4 rounded-xl bg-white/10 p-3 text-sm">
            {t(
              'No deliveries or returns in these six months. Hand over a sold watch to record revenue.',
              'لا توجد تسليمات أو مرتجعات في هذه الأشهر الستة. سلّم الساعة المباعة لتسجيل الإيرادات.',
            )}
          </p>
        ) : (
          <div
            dir="ltr"
            className="wd-chart"
            aria-label={t('Six months of net revenue', 'صافي الإيرادات لستة أشهر')}
          >
            {months.map((m) => (
              <button
                aria-pressed={month === m.key}
                title={money(m.revenue)}
                aria-label={label(m.key, true) + ' ' + money(m.revenue)}
                key={m.key}
                onClick={() => setMonth(m.key)}
              >
                <span>
                  <i
                    style={{
                      height: (Math.abs(m.revenue) * 100) / peak + '%',
                      background: m.revenue < 0 ? '#ff94a6' : undefined,
                    }}
                  />
                </span>
                {label(m.key)}
              </button>
            ))}
          </div>
        )}
        <details>
          <summary>{t('Revenue breakdown', 'تفاصيل الإيرادات')}</summary>
          {[
            [t('Delivered sales', 'المبيعات المسلمة'), period.revenue + period.refundValue],
            [t('Returns', 'المرتجعات'), period.refundValue],
            [t('Net cost of goods sold', 'صافي تكلفة المبيعات'), period.cost],
            [t('Selling fees', 'رسوم البيع'), period.fees],
          ].map(([k, v]) => (
            <div key={k} className="wd-line">
              <span>{k}</span>
              <bdi dir="ltr">{money(Number(v))}</bdi>
            </div>
          ))}
          <p>
            {t(
              'Sales count at handover. Returns offset the month of return. Profit excludes shipping, fees on reversed deals and USDT trading gains.',
              'تُحتسب المبيعات عند التسليم وتُخصم المرتجعات في شهر الإرجاع. الربح لا يشمل الشحن أو رسوم الصفقات المعكوسة أو أرباح تداول USDT.',
            )}
          </p>
        </details>
      </section>
      <div className="wd-actions">
        {items.some(
          (w) =>
            w.status === 'in_stock' &&
            !deals.some((d) => d.side === 'sell' && !d.reversed_at && d.watch_id === w.id),
        ) && (
          <Link to={base + (demo ? '/orders' : '/orders?new=sell')}>
            <ShoppingBag />
            {demo ? t('View sales', 'عرض المبيعات') : t('Sell watch', 'بيع ساعة')}
          </Link>
        )}
        <Link to={base + (demo ? '/stock' : '/stock?new=buy')}>
          <Boxes />
          {demo ? t('View stock', 'عرض المخزون') : t('Buy stock', 'شراء مخزون')}
        </Link>
      </div>
      <WatchAnalytics
        deals={deals}
        items={items}
        locations={locations}
        base={base}
        month={month}
        caption={label(month, true)}
      />
      <section className="ch-card watch-panel">
        <div className="wd-line">
          <h2>{t('Business today', 'النشاط الحالي')}</h2>
          <small>{t('All open deals', 'كل الصفقات المفتوحة')}</small>
        </div>
        <div className="wd-stats">
          {[
            [t('Stock at cost', 'قيمة المخزون بالتكلفة'), money(stockCost), 'stock'],
            [t('Awaiting handover', 'بانتظار التسليم'), awaiting, 'orders'],
            [t('Customer balances due', 'مستحقات العملاء'), money(outstanding), 'orders'],
            [t('Supplier balances due', 'مستحقات الموردين'), money(payable), 'stock'],
          ].map(([key, value, path]) => (
            <Link key={key} to={base + '/' + path}>
              {key}
              <bdi dir="ltr">{value}</bdi>
            </Link>
          ))}
        </div>
        {!!unknown && (
          <small>
            {t('Watches without a recorded cost excluded', 'ساعات بلا تكلفة مسجلة مستبعدة')} · {unknown}
          </small>
        )}
      </section>
      <section className="ch-card watch-panel">
        <div className="wd-line">
          <h2>{t('Latest orders', 'أحدث الطلبات')}</h2>
          <Link to={base + '/orders'}>
            {t('All orders', 'كل الطلبات')} <ArrowUpRight size={15} />
          </Link>
        </div>
        {!recent.length && <p>{t('Your first sale will appear here.', 'ستظهر أول عملية بيع هنا.')}</p>}
        {recent.map((d) => {
          const w = items.find((i) => i.id === d.watch_id);
          return (
            <Link className="wd-order" key={d.id} to={base + '/orders?q=' + d.id}>
              <ReceiptText size={18} />
              <span>
                {w ? [w.brand, w.model].join(' ') : d.party}
                <small>
                  {d.deal_date} ·{' '}
                  {d.reversed_at
                    ? t('Returned', 'مرتجع')
                    : d.delivered_at
                      ? t('Delivered', 'تم التسليم')
                      : t('Awaiting handover', 'بانتظار التسليم')}
                </small>
              </span>
              <div className="wi-last">
                <bdi>{qar(d.total_qar)}</bdi>
                {realized(d) != null && (
                  <small data-loss={realized(d)! < 0}>
                    {t('Profit', 'الربح')}{' '}
                    <bdi dir="ltr">
                      {qar(realized(d)!)} · {rateText(percent(realized(d), d.total_qar))}
                    </bdi>
                  </small>
                )}
              </div>
            </Link>
          );
        })}
      </section>
    </>
  );
}
