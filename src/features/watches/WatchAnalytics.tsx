import { dashboardMoney as money } from './watch-directory';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChartNoAxesColumn, MapPin, Clock3, ArrowUpRight } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { type Deal } from './watch-deals';
import type { WatchItem, WatchLocation } from './watch-inventory';
import { stockRows, capitalGroups, profitLeaders } from './watch-directory';
import { percent, rateText } from './watch-insights';

const colors = [
  'hsl(var(--chart-2))',
  'hsl(var(--chart-1))',
  'hsl(var(--chart-3))',
  'hsl(var(--chart-4))',
  'hsl(var(--chart-5))',
  'var(--brand)',
];
export function WatchAnalytics({
  items,
  deals,
  locations,
  month,
  caption,
  base,
}: {
  items: WatchItem[];
  deals: Deal[];
  locations: WatchLocation[];
  month: string;
  caption: string;
  base: string;
}) {
  const ar = useT().isRTL,
    t = (en: string, arabic: string) => (ar ? arabic : en);
  const [limit, setLimit] = useState(60);
  const [all, setAll] = useState(false);
  const profit = profitLeaders(deals, month);
  const byId = new Map(items.map((w) => [w.id, w]));
  const peak = profit.reduce((m, d) => Math.max(m, Math.abs(d.profit_qar!)), 1);
  const rows = stockRows(items, deals);
  const groups = capitalGroups(rows);
  const total = groups.reduce((n, g) => n + g.value, 0);
  let cursor = 0;
  const gradient = groups
    .map(({ value }, i) => {
      const start = cursor;
      cursor += total ? (value / total) * 100 : 0;
      return colors[i % colors.length] + ' ' + start + '% ' + cursor + '%';
    })
    .join(',');
  const aging = rows
    .filter((r) => !r.reserved && r.item.status === 'in_stock' && r.days != null && r.days >= limit)
    .sort((a, b) => b.days! - a.days!);
  const place = (id: string) => {
    const loc = locations.find((l) => l.id === id);
    return loc
      ? [loc.city, loc.name].join(' · ')
      : id === 'transit'
        ? t('In transit', 'قيد النقل')
        : t('Unassigned', 'غير محدد');
  };
  return (
    <>
      <section className="ch-card watch-panel wa">
        <h2>
          <ChartNoAxesColumn />
          {t('Profit by watch', 'الربح حسب الساعة')}
        </h2>
        <div className="wd-line">
          <small>{caption} · QAR</small>
          <small>{t('Profit / margin', 'الربح / الهامش')}</small>
        </div>
        {!profit.length && (
          <p>{t('No completed sales for this month.', 'لا توجد مبيعات مكتملة هذا الشهر.')}</p>
        )}
        {profit.slice(0, all ? undefined : 4).map((d, i) => {
          const w = byId.get(d.watch_id);
          return (
            <Link key={d.id} className="wa-row" data-loss={d.profit_qar! < 0} to={base + '/orders?q=' + d.id}>
              <span className="wa-rank">{i + 1}</span>
              <span>
                <strong>{w ? w.brand + ' ' + w.model : d.party}</strong>
                <small>
                  {w?.reference || d.party} · {d.deal_date}
                </small>
                <i>
                  <em style={{ width: (Math.abs(d.profit_qar!) / peak) * 100 + '%' }} />
                </i>
              </span>
              <span>
                <bdi dir="ltr">{money(d.profit_qar!)}</bdi>
                <small>{rateText(percent(d.profit_qar, d.total_qar))}</small>
              </span>
            </Link>
          );
        })}
        {profit.length > 4 && (
          <button onClick={() => setAll(!all)}>
            {all
              ? t('Show top four', 'أعلى أربع ساعات')
              : t('View all', 'عرض الكل') + ' (' + profit.length + ')'}
          </button>
        )}
      </section>
      <section className="ch-card watch-panel wa">
        <h2>
          <MapPin />
          {t('Stock capital by location', 'رأس المال حسب الموقع')}
        </h2>
        <div className="wa-capital">
          <div
            className="wa-ring"
            aria-hidden
            style={{ background: total ? 'conic-gradient(' + gradient + ')' : undefined }}
          >
            <strong>{rows.length}</strong>
          </div>
          <div>
            <small>{t('Current stock at cost', 'تكلفة المخزون الحالي')}</small>
            <strong dir="ltr">{money(total / 100)} QAR</strong>
            <Link to={base + '/crm?kind=location'}>
              {t('View locations', 'عرض المواقع')} <ArrowUpRight size={15} />
            </Link>
          </div>
        </div>
        {groups.map((g, i) => (
          <Link
            key={g.site}
            className="wa-row"
            to={
              locations.some((l) => l.id === g.site)
                ? base + '/crm?kind=location&id=' + encodeURIComponent(g.site)
                : base + '/stock'
            }
          >
            <span className="wa-dot" style={{ background: colors[i % colors.length] }} />
            <span>
              {place(g.site)}
              <small>
                {t('Watches', 'الساعات')} · {g.count}
                {!!g.missing && ' · ' + t('Unpriced', 'بلا تكلفة') + ' ' + g.missing}
              </small>
            </span>
            <span>
              <bdi dir="ltr">{money(g.value / 100)}</bdi>
              <small>{rateText(percent(g.value, total))}</small>
            </span>
          </Link>
        ))}
        {groups.some((g) => g.missing > 0) && (
          <small>
            {t(
              'Watches without a recorded purchase cost are excluded from value.',
              'لا تشمل القيمة الساعات التي لم تُسجل تكلفتها.',
            )}
          </small>
        )}
      </section>
      <section className="ch-card watch-panel wa">
        <h2>
          <Clock3 />
          {t('Slow-moving stock', 'المخزون بطيء البيع')}
        </h2>
        <div className="wa-days">
          {[30, 60, 90].map((n) => (
            <button key={n} aria-pressed={limit === n} onClick={() => setLimit(n)}>
              {n}+ {t('days', 'يوم')}
            </button>
          ))}
        </div>
        <div className="wd-line">
          <strong>
            {aging.length} {t('available', 'متاحة')}
          </strong>
          <bdi dir="ltr">{money(aging.reduce((n, r) => n + (r.cost ?? 0), 0))} QAR</bdi>
        </div>
        {aging.map((r) => (
          <Link
            className="wa-row"
            key={r.item.id}
            to={base + '/stock?watch=' + encodeURIComponent(r.item.id)}
          >
            <span className="wa-age">
              {r.days}
              <small>{t('days', 'يوم')}</small>
            </span>
            <span>
              <strong>
                {r.item.brand} {r.item.model}
              </strong>
              <small>{place(r.site)}</small>
              <i>
                <em
                  style={{
                    width: Math.min(100, (r.days! / (limit * 2)) * 100) + '%',
                    background: r.days! >= 90 ? 'var(--bad)' : 'hsl(var(--warning))',
                  }}
                />
              </i>
            </span>
            <bdi dir="ltr">{r.cost == null ? '—' : money(r.cost)}</bdi>
          </Link>
        ))}
        <small>
          {t(
            'Available, unreserved watches only. Age starts at receipt or the recorded acquisition date.',
            'الساعات المتاحة غير المحجوزة فقط. تُحسب المدة من الاستلام أو تاريخ الاقتناء المسجل.',
          )}
        </small>
      </section>
    </>
  );
}
