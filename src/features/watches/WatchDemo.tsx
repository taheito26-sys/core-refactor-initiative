import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Boxes, ChevronDown, LayoutDashboard, ShoppingCart } from 'lucide-react';
import { useT } from '@/lib/i18n';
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
  const selected = new URLSearchParams(route.search).get('q');
  const orders = page === 'orders';
  const available = data.cycles.filter((c) => !c.order);
  const cycles = orders ? data.cycles.filter((c) => c.order) : available;
  const target = cycles.find((c) => c.order?.id === selected);
  useEffect(() => {
    document.querySelector('.watch-portal')?.scrollIntoView?.({ block: 'start' });
  }, [route.pathname, route.search]);
  const city = (s: string) => (ar ? ({ Dubai: 'دبي', Doha: 'الدوحة', 'Hong Kong': 'هونغ كونغ' }[s] ?? s) : s);
  const method = (source: string) =>
    source === 'bank' ? t('Bank transfer', 'تحويل بنكي') : source === 'cash' ? t('Cash', 'نقداً') : 'USDT';
  const labels = {
    dashboard: t('Dashboard', 'الرئيسية'),
    orders: t('Orders', 'الطلبات'),
    stock: t('Stock', 'المخزون'),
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
          ]}
        />
      )}
      {page === 'dashboard' ? (
        <>
          <WatchDashboard deals={data.deals} items={data.items} demo />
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
          <section className="ch-card watch-panel">
            <div className="wd-line">
              <h2>
                {orders
                  ? t('Completed sales', 'المبيعات المكتملة')
                  : t('Available watches', 'الساعات المتاحة')}{' '}
                · {cycles.length}
              </h2>
              <bdi dir="ltr">
                {qar(cycles.reduce((sum, c) => sum + (c.order ?? c.purchase).total_qar, 0))}
              </bdi>
            </div>
            <p>
              {orders
                ? t(
                    'Open a sale to trace its purchase, payment and profit.',
                    'افتح عملية البيع لمراجعة الشراء والدفع والربح.',
                  )
                : t(
                    'Open a watch to see where it was bought and how it was paid for.',
                    'افتح الساعة لمراجعة موقع الشراء وطريقة الدفع.',
                  )}
            </p>
          </section>
          {(target ? [target, ...cycles.filter((c) => c !== target)] : cycles).map(
            ({ item, purchase, order }, index) => (
              <details
                className="ch-card watch-panel wd-cycle"
                key={item.id + route.search}
                open={index === 0}
              >
                <summary>
                  <span>
                    <bdi>
                      {item.brand} · {item.model}
                    </bdi>
                    <small>
                      {city((order ?? purchase).location_id)} · <bdi>{item.reference}</bdi>
                    </small>
                  </span>
                  <ChevronDown size={18} />
                </summary>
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
