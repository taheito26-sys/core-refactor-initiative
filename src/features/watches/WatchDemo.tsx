import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { WatchCrm } from './WatchCrm';
import { sampleDirectory } from './watch-directory';
import { Users, Boxes, LayoutDashboard, ShoppingCart } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { DealSummary, SalesTotals, StockTotals, WatchSort } from './WatchInsights';
import { ageDays, costOf, highest, rankDeal, type SortKey } from './watch-insights';
import { WatchPortal, WatchTabs, type WatchPortalProps } from './WatchPortal';
import { WatchDashboard } from './WatchDashboard';
import { fmt, qar, type Deal } from './watch-deals';
import { watchPage, type WatchPage } from './watch-dashboard';
import { demoBase, watchDemo } from './watch-demo';

export function WatchDemo({ controls }: Pick<WatchPortalProps, 'controls'>) {
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const route = useLocation(),
    navigate = useNavigate();
  const page = watchPage(route.pathname);
  const [data] = useState(() => watchDemo());
  const directory = sampleDirectory(data.deals);
  const watch = new URLSearchParams(route.search).get('watch');
  const selected = new URLSearchParams(route.search).get('q');
  const city = (s: string) => (ar ? ({ Dubai: 'دبي', Doha: 'الدوحة', 'Hong Kong': 'هونغ كونغ' }[s] ?? s) : s);
  const orders = page === 'orders';
  const available = data.cycles.filter((c) => !c.order);
  const [sort, setSort] = useState<SortKey>('recent');
  const [query, setQuery] = useState('');
  const cycles = (orders ? data.cycles.filter((c) => c.order) : available)
    .filter(({ item, purchase, order }) =>
      [
        item.brand,
        item.model,
        item.reference,
        item.serial_number,
        purchase.location_id,
        city(purchase.location_id),
        order?.party,
        order && city(order.location_id),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => highest(rankDeal(a.order ?? a.purchase, sort), rankDeal(b.order ?? b.purchase, sort)));
  const costs = cycles.map((c) => costOf(c.purchase)!);
  const total = costs.reduce((a, b) => a + b, 0);
  const target =
    sort === 'recent' &&
    !query &&
    cycles.find((c) => c.order?.id === selected || c.item.id === watch || c.purchase.id === selected);
  useEffect(() => {
    document.querySelector('.watch-portal')?.scrollIntoView?.({ block: 'start' });
  }, [route.pathname, route.search]);

  const method = (source: string) =>
    source === 'bank' ? t('Bank transfer', 'تحويل بنكي') : source === 'cash' ? t('Cash', 'نقداً') : 'USDT';
  const labels = {
    dashboard: t('Dashboard', 'الرئيسية'),
    orders: t('Orders', 'الطلبات'),
    stock: t('Stock', 'المخزون'),
    crm: t('CRM', 'العلاقات'),
  };
  function event(d: Deal) {
    const p = d.payments[0],
      buy = d.side === 'buy';
    return (
      <li>
        <strong>
          {buy ? t('Purchased & received', 'شراء واستلام') : t('Sold & delivered', 'بيع وتسليم')} ·{' '}
          {city(d.location_id)}
        </strong>
        <small>
          {d.deal_date} · {ar && buy ? d.party.replace('Supplier', 'مورّد') : d.party}
        </small>
        <div className="wd-line">
          <span>
            {method(p.source)} · {buy ? t('Paid', 'مدفوع') : t('Collected', 'محصّل')}
          </span>
          <bdi dir="ltr">
            {fmt(p.amount)} {p.currency}
          </bdi>
        </div>
        {p.currency === 'USDT' && (
          <small>
            <bdi dir="ltr">
              1 USDT = {p.rate} QAR · {qar(d.total_qar)}
            </bdi>
          </small>
        )}
      </li>
    );
  }
  return (
    <WatchPortal
      controls={controls}
      name={t('Sample collection', 'مجموعة تجريبية')}
      title={page === 'dashboard' ? t('Luxury Watches', 'الساعات الفاخرة') : labels[page]}
      subtitle={t('Demo · Read only', 'تجريبي · للعرض فقط')}
      count={available.length}
      countLabel={t('In stock', 'في المخزون')}
    >
      <div className="wd-line wd-demo-banner">
        <span>{t('Demo data · No real funds', 'بيانات تجريبية · أرصدة وهمية')}</span>
        <Link to="/c/watches">{t('Exit demo', 'إنهاء العرض')}</Link>
      </div>
      {!controls && (
        <WatchTabs<WatchPage>
          label={t('Demo pages', 'صفحات العرض')}
          active={page}
          change={(k) => navigate(demoBase + (k === 'dashboard' ? '' : '/' + k))}
          tabs={[
            ['dashboard', labels.dashboard, LayoutDashboard],
            ['orders', labels.orders, ShoppingCart],
            ['stock', labels.stock, Boxes],
            ['crm', labels.crm, Users],
          ]}
        />
      )}
      {page === 'crm' ? (
        <WatchCrm
          key={route.search}
          base={demoBase}
          deals={data.deals}
          items={data.items}
          directory={directory}
        />
      ) : page === 'dashboard' ? (
        <>
          <WatchDashboard deals={data.deals} items={data.items} locations={directory.locations} demo />
          <section className="ch-card watch-panel">
            <h2>{t('Sample balances', 'الأرصدة التجريبية')}</h2>
            {(['USDT', 'bank', 'cash'] as const).map((key) => (
              <div key={key} className="wd-line">
                <span>{method(key)}</span>
                <bdi dir="ltr">
                  {fmt(data.opening[key])} → {fmt(data.balances[key])} {key === 'USDT' ? 'USDT' : 'QAR'}
                </bdi>
              </div>
            ))}
            <small>
              {t(
                'Opening → Closing after all sample transactions',
                'الرصيد الافتتاحي والختامي بعد كل العمليات التجريبية',
              )}
            </small>
          </section>
        </>
      ) : (
        <>
          {orders ? (
            <SalesTotals rows={cycles.map((c) => c.order!)} />
          ) : (
            <StockTotals costs={costs} ages={cycles.map((c) => ageDays(c.purchase.delivered_at))} />
          )}
          <div className="wi-tools">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={t('Search watches', 'بحث عن ساعة')}
              placeholder={t('Watch, ref, city…', 'ساعة، مرجع، مدينة…')}
            />
            <WatchSort orders={orders} value={sort} change={setSort} />
          </div>
          {!cycles.length && <p>{t('No matching watches', 'لا توجد ساعات مطابقة')}</p>}
          {(target ? [target, ...cycles.filter((c) => c !== target)] : cycles).map(
            ({ item, purchase, order }, index) => (
              <details
                className="ch-card watch-panel wd-cycle wi-card"
                key={item.id + route.search}
                open={!!target && index === 0}
              >
                <DealSummary
                  deal={order ?? purchase}
                  item={item}
                  city={city((order ?? purchase).location_id)}
                  stockTotal={order ? undefined : total}
                  received={purchase.delivered_at}
                />{' '}
                <ol>
                  {event(purchase)}
                  {order && event(order)}
                </ol>
                <div className="wd-line wf-summary">
                  <strong>
                    {order ? t('Realized profit', 'الربح المحقق') : t('Stock at cost', 'التكلفة')}
                  </strong>
                  <bdi dir="ltr">{qar(order?.profit_qar ?? purchase.total_qar)}</bdi>
                </div>
              </details>
            ),
          )}
        </>
      )}
    </WatchPortal>
  );
}
