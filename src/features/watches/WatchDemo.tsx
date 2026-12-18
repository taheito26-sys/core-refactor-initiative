import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { TransactionPanel } from './TransactionPanel';
import { DemoSwap } from './DemoSwap';
import { WatchCrm } from './WatchCrm';
import { WatchDealForm, type Editor } from './WatchDealForm';
import { demoCycles, demoFunding, changeDirectory, postDemo } from './demo-ledger';
import { useDemoLedger } from './useDemoLedger';
import { Users, Boxes, LayoutDashboard, ShoppingCart } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { DealSummary, SalesTotals, StockTotals, WatchSort } from './WatchInsights';
import { ageDays, costOf, highest, rankDeal, type SortKey } from './watch-insights';
import { WatchPortal, WatchTabs, type WatchPortalProps } from './WatchPortal';
import { WatchDashboard } from './WatchDashboard';
import { fmt, qar, type Deal } from './watch-deals';
import { watchPage, type WatchPage } from './watch-dashboard';
import { demoBase } from './watch-demo';

export function WatchDemo({
  controls,
  scope = 'local',
}: Pick<WatchPortalProps, 'controls'> & { scope?: string }) {
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const route = useLocation(),
    navigate = useNavigate();
  const page = watchPage(route.pathname);
  const { data, save } = useDemoLedger(scope);
  const [error, setError] = useState('');
  const [filter, onFilter] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [sort, setSort] = useState<SortKey>('recent');
  const [query, setQuery] = useState('');
  useEffect(() => {
    document.querySelector('.watch-portal')?.scrollIntoView?.({ block: 'start' });
  }, [route.pathname]);
  if (!data)
    return (
      <p role="alert">
        {t(
          'Enable browser storage and reload to use the demo.',
          'فعّل التخزين في المتصفح وأعد تحميل الصفحة لاستخدام التجربة.',
        )}
      </p>
    );
  const { directory } = data;
  const funding = demoFunding(data, ar);
  const all = demoCycles(data);
  const params = new URLSearchParams(route.search);
  const watch = params.get('watch'),
    selected = params.get('q');
  const action = params.get('new');
  const existing = data.deals.find((d) => d.id === selected);
  const editor: Editor | null =
    action === 'buy' || action === 'sell'
      ? { action, item: watch ?? undefined, contact: params.get('contact') ?? undefined }
      : existing && (action === 'pay' || action === 'deliver')
        ? { action, deal: existing }
        : null;
  const back = () => {
    setError('');
    navigate(route.pathname + (selected ? '?q=' + selected : ''), { replace: true });
  };
  function submit(payload: object) {
    try {
      const id = save((draft) => postDemo(draft, payload));
      setError('');
      document.querySelector('.watch-portal')?.scrollIntoView?.({ block: 'start' });
      setSort('recent');
      onFilter('');
      setQuery('');
      const list =
        action === 'swap' || (existing?.side === 'sell' && action === 'deliver')
          ? demoBase + '/orders'
          : route.pathname;
      navigate(
        list +
          '?q=' +
          (selected && action !== 'swap' && action !== 'buy' && action !== 'sell' ? selected : id),
        {
          replace: true,
        },
      );
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      const reasons: Record<string, string> = {
        'Duplicate serial number': 'الرقم التسلسلي مستخدم بالفعل',
        'Sale predates purchase': 'تاريخ البيع يسبق تاريخ الشراء',
        'Insufficient demo funds': 'الرصيد التجريبي غير كافٍ',
        'Watch unavailable': 'الساعة غير متوفرة',
        'Collect the balance before handover': 'حصّل المبلغ قبل التسليم',
        'Demo changed in another tab. Please retry.': 'تغيرت بيانات التجربة في علامة تبويب أخرى. حاول مجدداً.',
      };
      setError(
        reasons[message]
          ? t(message, reasons[message])
          : t(
              'Could not save demo. Check the fields and browser storage.',
              'تعذر حفظ التجربة. راجع الحقول وتخزين المتصفح.',
            ),
      );
      document.querySelector('.lw-panel')?.scrollTo?.(0, 0);
    }
  }
  const place = (id: string) => {
    const l = directory.locations.find((l) => l.id === id);
    return l ? city(l.city) + ' · ' + l.name : city(id);
  };
  const city = (s: string) => (ar ? ({ Dubai: 'دبي', Doha: 'الدوحة', 'Hong Kong': 'هونغ كونغ' }[s] ?? s) : s);
  const orders = page === 'orders';
  const available = all.filter((c) => !c.order?.delivered_at);
  const cycles = (orders ? all.filter((c) => c.order) : available)
    .filter(
      ({ item, purchase, order }) =>
        !filter ||
        (orders
          ? filter === 'due'
            ? order!.paid_qar < order!.total_qar
            : filter === 'done'
              ? !!order!.delivered_at
              : !order!.delivered_at
          : filter === 'available'
            ? item.status === 'in_stock' && !order
            : filter === 'reserved'
              ? !!order
              : (ageDays(purchase.delivered_at) ?? 0) >= 60),
    )
    .filter(({ item, purchase, order }) =>
      [
        item.brand,
        item.model,
        item.reference,
        item.serial_number,
        purchase.location_id,
        place(purchase.location_id),
        purchase.party,
        item.current_location_id && place(item.current_location_id),
        order?.party,
        order && place(order.location_id),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) =>
      highest(rankDeal(orders ? a.order! : a.purchase, sort), rankDeal(orders ? b.order! : b.purchase, sort)),
    );
  const held = cycles.filter((c) => c.purchase.delivered_at);
  const costs = held.map((c) => costOf(c.purchase)!);
  const total = costs.reduce((a, b) => a + b, 0);
  const target =
    sort === 'recent' &&
    !query &&
    cycles.find((c) => c.order?.id === selected || c.item.id === watch || c.purchase.id === selected);

  const method = (source: string) =>
    source === 'bank' ? t('Bank transfer', 'تحويل بنكي') : source === 'cash' ? t('Cash', 'نقداً') : 'USDT';
  const labels = {
    dashboard: t('Dashboard', 'الرئيسية'),
    orders: t('Orders', 'الطلبات'),
    stock: t('Stock', 'المخزون'),
    crm: t('CRM', 'العلاقات'),
  };
  const swapDeltas = new Map<string, number>();
  for (const d of data.deals) {
    if (!d.exchange_id) continue;
    const delta = d.payments.reduce((sum, p) => sum + (d.side === 'buy' ? -p.amount : p.amount), 0);
    swapDeltas.set(d.exchange_id, (swapDeltas.get(d.exchange_id) ?? 0) + delta);
  }
  function swapLink(d: Deal) {
    if (!d.exchange_id || !data) return null;
    const peer = data.deals.find((x) => x.exchange_id === d.exchange_id && x.id !== d.id);
    if (!peer) return null;
    const w = data.items.find((i) => i.id === peer.watch_id);
    const sale = d.side === 'sell' ? d : peer;
    const diff = swapDeltas.get(d.exchange_id)!;
    const resale = data.deals.find((x) => x.side === 'sell' && x.watch_id === peer.watch_id);
    const path = peer.side === 'sell' || resale ? '/orders' : '/stock';
    return (
      <Link className="wf-summary block space-y-1" to={demoBase + path + '?q=' + peer.id}>
        <strong>
          {t('Swap', 'مبادلة')} · {peer.side === 'buy' ? t('Received', 'استلام') : t('Gave', 'تسليم')} ·{' '}
          {place(peer.location_id)}
        </strong>
        <div className="underline">
          {w?.brand} {w?.model} · {qar(peer.total_qar)} ›
        </div>
        <div className="wd-line">
          {diff < 0
            ? t('Paid difference', 'الفرق المدفوع')
            : diff > 0
              ? t('Received difference', 'الفرق المستلم')
              : t('Equal exchange', 'مبادلة متساوية')}
          <bdi dir="ltr">{fmt(Math.abs(diff))} USDT</bdi>
        </div>
        <div className="wd-line">
          {t('Swap profit', 'ربح المبادلة')}
          <bdi>{qar(sale.profit_qar!)}</bdi>
        </div>
      </Link>
    );
  }
  function event(d: Deal) {
    const buy = d.side === 'buy';
    const due = Math.round((d.total_qar - d.paid_qar) * 100) / 100;
    const pending = d.payments.filter((p) => p.status === 'pending').reduce((n, p) => n + p.value_qar, 0);
    return (
      <li>
        <strong>
          {buy ? t('Purchase', 'شراء') : t('Sale', 'بيع')} · {place(d.location_id)}
        </strong>
        <small>
          {d.deal_date} · {d.party} · {qar(d.total_qar)}
        </small>
        {!!d.trade_in_qar && (
          <div className="wd-line">
            {t('Trade-in credit', 'قيمة المبادلة')}
            <bdi>{qar(d.trade_in_qar)}</bdi>
          </div>
        )}
        {d.payments.map((p) => (
          <div key={p.id}>
            <div className="wd-line">
              <span>
                {method(p.source)} ·{' '}
                {p.status === 'pending'
                  ? t('Pending', 'معلق')
                  : p.status === 'cancelled'
                    ? t('Cancelled', 'ملغى')
                    : p.is_fee
                      ? t('Fee', 'رسوم')
                      : buy
                        ? t('Paid', 'مدفوع')
                        : t('Collected', 'محصّل')}
              </span>
              <bdi dir="ltr">
                {fmt(p.amount)} {p.currency}
              </bdi>
            </div>
            {p.currency === 'USDT' && (
              <small dir="ltr">
                1 USDT = {p.rate} QAR · {qar(p.value_qar)}
              </small>
            )}
            {p.status === 'pending' && (
              <div className="wd-line">
                {(['clear', 'cancel'] as const).map((a) => (
                  <button
                    className="underline"
                    key={a}
                    onClick={() => submit({ action: a, dealId: d.id, version: d.version, payment: p.id })}
                  >
                    {a === 'clear'
                      ? t('Clear transfer', 'تأكيد التحويل')
                      : t('Cancel transfer', 'إلغاء التحويل')}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {due > 0 && (
          <div className="wd-line">
            <strong>
              {t('Due', 'المتبقي')} · {qar(due)}
            </strong>
            {due - pending > 0.005 && (
              <Link className="underline" to={route.pathname + '?new=pay&q=' + d.id}>
                {buy ? t('Pay', 'دفع') : t('Collect', 'تحصيل')}
              </Link>
            )}
          </div>
        )}
        {d.delivered_at ? (
          <small>
            {buy ? t('Received', 'تم الاستلام') : t('Delivered', 'تم التسليم')} ·{' '}
            {place(d.delivery_location_id || d.location_id)}
          </small>
        ) : buy || !due || d.credit_terms ? (
          <Link className="wf-primary" to={route.pathname + '?new=deliver&q=' + d.id}>
            {buy ? t('Receive watch', 'استلام الساعة') : t('Hand over watch', 'تسليم الساعة')}
          </Link>
        ) : (
          <small>{t('Collect payment before handover', 'حصّل المبلغ قبل التسليم')}</small>
        )}
      </li>
    );
  }
  return (
    <WatchPortal
      controls={controls}
      name={t('Sample collection', 'مجموعة تجريبية')}
      title={page === 'dashboard' ? t('Luxury Watches', 'الساعات الفاخرة') : labels[page]}
      subtitle={t('Interactive demo · This browser', 'تجربة تفاعلية · هذا المتصفح')}
      count={available.filter((c) => c.purchase.delivered_at).length}
      countLabel={t('In stock', 'في المخزون')}
    >
      <div className="wd-line wd-demo-banner">
        <span>{t('Demo data · No real funds', 'بيانات تجريبية · أرصدة وهمية')}</span>
        <button
          className="underline"
          onClick={() => {
            if (
              window.confirm(
                t(
                  'Discard all demo changes and restore the original samples?',
                  'حذف التغييرات التجريبية واستعادة الأمثلة؟',
                ),
              )
            )
              try {
                save();
                setError('');
                setQuery('');
                navigate(demoBase, { replace: true });
              } catch {
                setError(t('Could not reset demo', 'تعذر إعادة التجربة'));
              }
          }}
        >
          {t('Reset demo', 'إعادة ضبط')}
        </button>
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
      {error && !editor && action !== 'swap' && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <section className="lw-balances">
        {page !== 'dashboard' && (
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <span>
              {t('Demo balances', 'الأرصدة التجريبية')} {expanded ? '−' : '+'}
            </span>
            <bdi dir="ltr">{fmt(funding.accounts[0].balance)} USDT</bdi>
          </button>
        )}
        <div hidden={page !== 'dashboard' && !expanded}>
          <div className="lw-wallets">
            {funding.accounts.map((a) => (
              <div key={a.source}>
                <small>
                  {a.source === 'stock' ? 'USDT' : a.source === 'cash' ? t('Cash', 'نقد') : t('Bank', 'بنك')}
                </small>
                <strong className="block text-sm break-all" dir="ltr">
                  {fmt(a.balance)}
                </strong>
                <small>{a.currency}</small>
              </div>
            ))}
          </div>
          <small>
            {t(
              'Saved in this browser only. Use fictional details.',
              'محفوظ في هذا المتصفح فقط. استخدم بيانات وهمية.',
            )}
          </small>
        </div>
      </section>
      {(editor || action === 'swap') && (
        <TransactionPanel demo error={error} cancel={back}>
          {action === 'swap' ? (
            <DemoSwap
              key={data.revision}
              initial={watch}
              data={data}
              place={place}
              save={submit}
              cancel={back}
            />
          ) : (
            editor && (
              <section className="ch-card watch-panel">
                <WatchDealForm
                  key={route.search + data.revision}
                  demo
                  editor={editor}
                  items={data.items}
                  funding={funding}
                  locations={directory.locations.filter((l) => l.active)}
                  book={{
                    deals: data.deals,
                    contacts: directory.contacts.filter((c) => c.active),
                    contactLinks: directory.links,
                    bankSources: ['bank'],
                    buyers: [],
                  }}
                  busy={false}
                  cancel={back}
                  save={submit}
                />
              </section>
            )
          )}
        </TransactionPanel>
      )}
      {page === 'crm' ? (
        <WatchCrm
          key={params.get('kind') ?? 'customer'}
          base={demoBase}
          saveRecord={async (args) => save((draft) => changeDirectory(draft, args))}
          deals={data.deals}
          items={data.items}
          directory={directory}
        />
      ) : page === 'dashboard' ? (
        <>
          <WatchDashboard deals={data.deals} items={data.items} locations={directory.locations} demo />
        </>
      ) : (
        <>
          <div className="lw-actions grid grid-cols-2 items-center gap-2">
            <Link className="wf-primary" to={route.pathname + (orders ? '?new=sell' : '?new=buy')}>
              {orders ? t('Sell watch', 'بيع ساعة') : t('Buy stock', 'شراء مخزون')}
            </Link>
            <Link className="rounded-xl border py-3 text-center font-bold" to={route.pathname + '?new=swap'}>
              {t('Swap watches', 'مبادلة الساعات')}
            </Link>
          </div>
          {orders ? (
            <SalesTotals rows={cycles.map((c) => c.order!)} />
          ) : (
            <StockTotals
              sites={held.map((c) =>
                city(
                  directory.locations.find((l) => l.id === c.item.current_location_id)?.city ??
                    t('Unassigned', 'بدون موقع'),
                ),
              )}
              costs={costs}
              ages={held.map((c) => ageDays(c.purchase.delivered_at))}
            />
          )}
          <div className="wi-tools">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={t('Search watches', 'بحث عن ساعة')}
              placeholder={t('Watch, ref, city…', 'ساعة، مرجع، مدينة…')}
            />
            <WatchSort filter={filter} onFilter={onFilter} orders={orders} value={sort} change={setSort} />
          </div>
          {!cycles.length && <p>{t('No matching watches', 'لا توجد ساعات مطابقة')}</p>}
          {(target ? [target, ...cycles.filter((c) => c !== target)] : cycles).map(
            ({ item, purchase, order }, index) => (
              <details
                className="ch-card watch-panel wd-cycle wi-card"
                key={item.id}
                open={!!target && index === 0}
              >
                <DealSummary
                  swapDelta={swapDeltas.get((orders ? order : purchase)?.exchange_id ?? '')}
                  reserved={!orders && !!order}
                  deal={orders ? order! : purchase}
                  item={item}
                  city={place(
                    orders ? order!.location_id : (item.current_location_id ?? purchase.location_id),
                  )}
                  stockTotal={orders || !purchase.delivered_at ? undefined : total}
                  received={purchase.delivered_at}
                />{' '}
                {!orders &&
                  purchase.delivered_at &&
                  (order ? (
                    <Link className="underline" to={demoBase + '/orders?q=' + order.id}>
                      {t('Reserved · View order', 'محجوزة · عرض الطلب')}
                    </Link>
                  ) : (
                    <>
                      <Link className="wf-primary" to={demoBase + '/orders?new=sell&watch=' + item.id}>
                        {t('Sell this watch', 'بيع هذه الساعة')}
                      </Link>
                      <Link
                        className="block text-center font-bold underline py-2"
                        to={demoBase + '/stock?new=swap&watch=' + item.id}
                      >
                        {t('Swap this watch', 'مبادلة هذه الساعة')}
                      </Link>
                      <form
                        className="wd-line"
                        onSubmit={(e) => {
                          e.preventDefault();
                          submit({
                            action: 'move',
                            watchId: item.id,
                            location: new FormData(e.currentTarget).get('location'),
                          });
                        }}
                      >
                        <select
                          required
                          className="min-w-0 bg-background"
                          aria-label={t('Move to', 'نقل إلى')}
                          name="location"
                          defaultValue=""
                        >
                          <option value="">{t('Move to…', 'نقل إلى…')}</option>
                          {directory.locations
                            .filter((l) => l.active && l.id !== item.current_location_id)
                            .map((l) => (
                              <option key={l.id} value={l.id}>
                                {place(l.id)}
                              </option>
                            ))}
                        </select>
                        <button>{t('Move', 'نقل')}</button>
                      </form>
                    </>
                  ))}
                {order && swapLink(order)}
                {swapLink(purchase)}
                <ol>
                  {event(purchase)}
                  {order && event(order)}
                </ol>
                <div className="wd-line wf-summary">
                  <strong>
                    {order?.delivered_at
                      ? t('Realized profit', 'الربح المحقق')
                      : t('Stock at cost', 'التكلفة')}
                  </strong>
                  <bdi dir="ltr">{qar(order?.profit_qar ?? costOf(purchase)!)}</bdi>
                </div>
              </details>
            ),
          )}
        </>
      )}
    </WatchPortal>
  );
}
