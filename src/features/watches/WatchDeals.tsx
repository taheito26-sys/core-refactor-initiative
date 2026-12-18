import { TransactionPanel } from './TransactionPanel';
import { DealSummary, SalesTotals, WatchSort } from './WatchInsights';
import { highest, rankDeal, type SortKey } from './watch-insights';
import { WatchReports } from './WatchReports';
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Link, useSearchParams } from 'react-router-dom';
import { useT } from '@/lib/i18n';
import type { WatchItem, WatchLocation } from './watch-inventory';
import type { loadWatchBalances } from './watch-balances';
import { fundingMatches, fundingSources } from './watch-funding';
import { useFundingStatus } from './useFundingStatus';
import { WatchExchangeForm, type ExchangeEditor } from './WatchExchangeForm';
import { WatchDealForm, type Editor } from './WatchDealForm';
import { watchName, type DealBook, dealTotals, postDeal, fmt, qar } from './watch-deals';

export function WatchDeals({
  tab,
  book,
  merchantId,
  items,
  locations,
  balances,
  reload,
}: {
  tab: import('./watch-dashboard').WatchPage;
  book?: DealBook;
  merchantId: string;
  items: WatchItem[];
  locations: WatchLocation[];
  balances: Awaited<ReturnType<typeof loadWatchBalances>>;
  reload: () => Promise<void>;
}) {
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const client = useQueryClient();
  const [params] = useSearchParams();
  const orders = tab === 'orders';
  const action = orders ? 'sell' : 'buy';
  const funding = useFundingStatus(merchantId);
  const [requested, setEditor] = useState<Editor | ExchangeEditor | null>(() =>
    params.get('new') === 'swap' && tab === 'stock'
      ? { action: 'swap' }
      : params.get('new') === action
        ? { action, item: params.get('item') ?? '', contact: params.get('contact') ?? '' }
        : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, onFilter] = useState('');
  const [sort, setSort] = useState<SortKey>('recent');
  const [history, setHistory] = useState(params.has('q'));
  const [showAll, setShowAll] = useState(false);
  const [search, setSearch] = useState(params.get('q') ?? '');
  const pending = useRef<{ key: string; op: string }>();
  const top = useRef<HTMLElement>(null);
  const status = funding.data;
  if (!book) return null;
  const { deals } = book;
  const sellable = items.some(
    (w) =>
      w.status === 'in_stock' &&
      !deals.some((d) => d.watch_id === w.id && d.side === 'sell' && !d.reversed_at),
  );
  const editor =
    requested &&
    ((requested.action === 'sell' && !sellable) || (requested.action === 'buy' && !locations.length))
      ? null
      : requested;
  const visible = deals.filter((d) => d.side === action);
  const byId = new Map(items.map((w) => [w.id, w]));
  const cities = new Map(locations.map((l) => [l.id, l.city]));
  const receipts = new Map(
    deals.filter((d) => d.side === 'buy' && !d.reversed_at).map((d) => [d.watch_id, d.delivered_at]),
  );
  const filtered = visible
    .filter(
      (d) =>
        !filter ||
        (filter === 'due'
          ? d.paid_qar < d.total_qar
          : filter === 'done'
            ? !!d.delivered_at
            : !d.delivered_at),
    )
    .filter((d) => {
      const w = byId.get(d.watch_id);
      return [
        w && watchName(w),
        w?.reference,
        d.watch_id,
        d.party,
        cities.get(d.location_id),
        d.deal_date,
        d.id,
        d.exchange_id,
      ]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase());
    })
    .sort((a, b) => highest(rankDeal(a, sort), rankDeal(b, sort)));
  const enabled =
    !!status &&
    status.revision != null &&
    !funding.isError &&
    status.pilot &&
    fundingMatches(balances, status);
  const formFunding =
    status?.revision != null
      ? status
      : {
          pilot: false,
          revision: null,
          openedAt: null,
          accounts: fundingSources(balances).map((a) => ({ ...a, held: 0 })),
          holds: [],
        };
  const totals = dealTotals(deals);
  const begin = (next: Editor | ExchangeEditor | null) => {
    setError('');
    setEditor(next);
  };
  async function save(payload: object) {
    if (busy || !enabled || status?.revision == null) return;
    setBusy(true);
    setError('');
    try {
      const key = JSON.stringify(payload);
      if (pending.current?.key !== key) pending.current = { key, op: crypto.randomUUID() };
      await postDeal(pending.current.op, status.revision, payload);
      pending.current = undefined;
      setEditor(null);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh and retry');
      top.current?.scrollIntoView?.();
    } finally {
      await Promise.all(
        [
          'watch-directory',
          'watch-deals',
          'watch-funds',
          'funding-status',
          'watch-receipts',
          'watch-reconciliation',
        ].map((q) => client.invalidateQueries({ queryKey: [q] })),
      );
      setBusy(false);
    }
  }
  return (
    <section ref={top} className="text-sm">
      {status?.revision != null && (
        <WatchReports
          alertsOnly={tab !== 'dashboard'}
          merchantId={merchantId}
          revision={status.revision}
          matches={fundingMatches(balances, status)}
          profit={totals.profit}
          items={items}
          locations={locations}
          deals={deals}
          reload={reload}
        />
      )}
      <div hidden={tab === 'dashboard'} className={orders ? 'lw-sales' : 'lw-purchases'}>
        <>
          <div className="wd-line">
            <h2>
              {orders ? t('Sales', 'المبيعات') : t('Purchases', 'المشتريات')} · {filtered.length}
            </h2>
            <span>
              {orders ? t('To collect', 'للتحصيل') : t('To pay', 'للدفع')}{' '}
              <bdi dir="ltr">
                {qar(orders ? dealTotals(filtered).receivable : dealTotals(filtered).payable)}
              </bdi>
            </span>
          </div>
          {orders && !sellable ? (
            <div className="wf-open">
              <p>{t('Receive a watch into stock before selling it.', 'استلم ساعة في المخزون قبل بيعها.')}</p>
              <Link className="wf-primary" to="/c/watches/stock">
                {t('Go to stock', 'عرض المخزون')}
              </Link>
            </div>
          ) : (
            locations.length > 0 && (
              <div className="lw-actions flex gap-2">
                <Button className="flex-1" disabled={busy} onClick={() => begin({ action })}>
                  {orders ? t('Sell watch', 'بيع ساعة') : t('Buy watch', 'شراء ساعة')}
                </Button>
                {sellable && (
                  <Button variant="outline" disabled={busy} onClick={() => begin({ action: 'swap' })}>
                    {t('Swap watches', 'مبادلة الساعات')}
                  </Button>
                )}
              </div>
            )
          )}
        </>
        <TransactionPanel active={!!editor} cancel={() => begin(null)} busy={busy}>
          {!enabled && !funding.isLoading && (
            <div className="wf-notice">
              {status?.pilot && status.revision === null
                ? t('Confirm your balances before saving a transaction.', 'أكد أرصدتك قبل حفظ العملية.')
                : status && !status.pilot
                  ? t('Watch payments are disabled for this merchant.', 'دفع الساعات غير مفعّل لهذا التاجر.')
                  : t('Review your shared balances before saving.', 'راجع الأرصدة المشتركة قبل الحفظ.')}{' '}
              <Link to="/c/watches">{t('Review balances', 'مراجعة الأرصدة')}</Link>
            </div>
          )}
          {error && (
            <p className="text-destructive" role="alert">
              {error}
            </p>
          )}
          {editor &&
            (editor.action === 'swap' || editor.action === 'return' || editor.action === 'fail' ? (
              <WatchExchangeForm
                editor={editor}
                book={book}
                canPost={enabled}
                funding={formFunding}
                items={items}
                locations={locations}
                busy={busy}
                save={save}
                cancel={() => begin(null)}
              />
            ) : (
              <WatchDealForm
                editor={editor as Editor}
                book={book}
                canPost={enabled}
                funding={formFunding}
                items={items}
                locations={locations}
                busy={busy}
                save={save}
                cancel={() => begin(null)}
              />
            ))}
        </TransactionPanel>
        <>
          {!orders && visible.length > 0 && (
            <button
              type="button"
              className="wi-history"
              aria-expanded={history}
              onClick={() => setHistory(!history)}
            >
              {history
                ? t('Hide purchase history', 'إخفاء سجل المشتريات')
                : t('View purchase history', 'عرض سجل المشتريات')}{' '}
              · {visible.length}
              {visible.some((d) => !d.delivered_at && !d.reversed_at) && (
                <span>
                  {t('Awaiting receipt', 'بانتظار الاستلام')} ·{' '}
                  {visible.filter((d) => !d.delivered_at && !d.reversed_at).length}
                </span>
              )}
            </button>
          )}
          {(orders || history) && (
            <>
              {orders && visible.length > 0 && <SalesTotals rows={filtered} />}
              {visible.length > 0 && (
                <div className="wi-tools">
                  <input
                    aria-label={t('Search deals', 'بحث في الصفقات')}
                    className="w-full rounded-lg border bg-background p-2"
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t('Watch, buyer, city…', 'ساعة، اسم، مدينة…')}
                  />
                  <WatchSort
                    filter={filter}
                    onFilter={orders ? onFilter : undefined}
                    orders={orders}
                    value={sort}
                    change={setSort}
                  />
                </div>
              )}
              {visible.length > 0 && !filtered.length && (
                <p>{t('No matching deals', 'لا توجد صفقات مطابقة')}</p>
              )}
              {!visible.length && (!orders || sellable) && locations.length > 0 && (
                <p>
                  {orders
                    ? t('No orders yet.', 'لا توجد طلبات بعد.')
                    : t('No purchases yet.', 'لا توجد مشتريات بعد.')}
                </p>
              )}
              {filtered.slice(0, orders || showAll || search ? undefined : 2).map((d) => {
                const watch = byId.get(d.watch_id);

                const city = cities.get(d.location_id);
                const pair = d.exchange_id
                  ? deals.find((x) => x.exchange_id === d.exchange_id && x.id !== d.id)
                  : null;
                const buy = d.side === 'buy';
                const due = d.total_qar - d.paid_qar;
                const pendingTotal = d.payments
                  .filter((p) => p.status === 'pending')
                  .reduce((sum, p) => sum + p.value_qar, 0);
                const shipping = !buy && watch?.status === 'in_transit';
                const blocked = busy || !!editor || !enabled || !!d.reversed_at;
                return (
                  <details
                    key={d.id}
                    className="wi-card rounded-xl border p-3"
                    open={params.get('q') === d.id}
                  >
                    <DealSummary
                      deal={d}
                      item={watch}
                      city={city}
                      received={receipts.get(d.watch_id)}
                      bankSources={book.bankSources}
                    />
                    <div className="space-y-2 border-t pt-3">
                      <p className="text-xs text-muted-foreground">
                        {d.party} · {d.id.slice(0, 8)} · {fmt(d.price)} {d.currency}
                        {watch?.serial_number ? ' · ' + watch.serial_number : ''}
                      </p>
                      {book.contactLinks?.[d.id] && (
                        <Link
                          className="block underline"
                          to={
                            '/c/watches/crm?kind=' +
                            (buy ? 'supplier' : 'customer') +
                            '&id=' +
                            book.contactLinks[d.id]
                          }
                        >
                          {t('View contact', 'عرض جهة الاتصال')}
                        </Link>
                      )}
                      {d.exchange_id && (
                        <Link
                          to={'/c/watches/' + (buy ? 'orders' : 'stock') + '?q=' + d.exchange_id}
                          className="text-start font-medium text-primary underline"
                        >
                          {d.exchange_mode === 'swap'
                            ? t('Swap', 'مبادلة')
                            : t('Linked trade', 'صفقة مرتبطة')}{' '}
                          #{d.exchange_id.slice(0, 8)} ·{' '}
                          {pair && items.find((i) => i.id === pair.watch_id)?.model}
                          {!!d.trade_in_qar &&
                            ' · ' + t('Trade-in', 'قيمة المبادلة') + ' ' + qar(d.trade_in_qar)}
                        </Link>
                      )}
                      {d.failed_at && (
                        <p className="text-amber-700">
                          {d.delivered_at
                            ? t('Previous failed handover', 'تعذر تسليم سابق')
                            : t('Handover failed', 'تعذر التسليم')}{' '}
                          · {d.failure_reason}
                        </p>
                      )}
                      {d.reversed_at ? (
                        <p>
                          {t('Reversed', 'معكوسة')} · {new Date(d.reversed_at).toLocaleDateString()} ·{' '}
                          {d.reversal_reason}
                        </p>
                      ) : (
                        <div>
                          {d.delivered_at
                            ? buy
                              ? t('Received', 'مستلمة')
                              : t('Delivered', 'تم التسليم')
                            : buy
                              ? t('Awaiting receipt', 'بانتظار الاستلام')
                              : t('Reserved for buyer', 'محجوزة للمشتري')}{' '}
                          · {t('Paid', 'المدفوع')} {qar(d.paid_qar)} · {t('Due', 'المتبقي')} {qar(due)}
                        </div>
                      )}
                      <p>
                        {buy
                          ? t('Total cost', 'إجمالي التكلفة') + ' ' + qar(d.total_qar + d.fee_qar)
                          : d.profit_qar != null
                            ? t('Realized profit', 'الربح المحقق') + ' ' + qar(d.profit_qar)
                            : ''}
                      </p>
                      {d.reversed_at && d.fee_qar > 0 && (
                        <p>
                          {t('Non-refundable fees', 'الرسوم غير المستردة')} · {qar(d.fee_qar)}
                        </p>
                      )}
                      {d.credit_terms && (
                        <p>
                          {t('Credit terms', 'شروط الائتمان')} · {d.credit_terms}
                        </p>
                      )}
                      {d.payments.map((p) => (
                        <div
                          key={p.id}
                          className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs"
                        >
                          <span>
                            {p.is_fee ? t('Fee · ', 'رسوم · ') : ''}
                            {formFunding.accounts.find((a) => a.source === p.source)?.name} · {fmt(p.amount)}{' '}
                            {p.currency} · {qar(p.value_qar)} · {p.reference}{' '}
                            {p.status === 'pending'
                              ? t('Pending', 'معلق')
                              : p.status === 'cleared'
                                ? t('Cleared', 'مؤكد')
                                : t('Cancelled', 'ملغى')}
                          </span>
                          {d.reversed_at && p.status === 'cleared' && !p.is_fee && (
                            <span>{t('Refunded', 'مستردة')}</span>
                          )}
                          {p.status === 'pending' && (
                            <div className="flex gap-2">
                              {['clear', 'cancel'].map((action) => (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  key={action}
                                  disabled={blocked}
                                  onClick={() =>
                                    void save({ action, dealId: d.id, version: d.version, payment: p.id })
                                  }
                                >
                                  {action === 'clear'
                                    ? t('Confirm cleared', 'تأكيد التحويل')
                                    : t('Void pending', 'إلغاء المعلّق')}
                                </Button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                      {!d.reversed_at && (
                        <div className="flex flex-wrap gap-2">
                          {due - pendingTotal > 0.005 && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={blocked}
                              onClick={() => begin({ action: 'pay', deal: d })}
                            >
                              {t('Add payment', 'إضافة دفعة')}
                            </Button>
                          )}
                          {!d.delivered_at && (
                            <Button
                              size="sm"
                              disabled={blocked || shipping || (!buy && due > 0 && !d.credit_terms)}
                              onClick={() => begin({ action: 'deliver', deal: d })}
                            >
                              {shipping
                                ? t('In transit', 'قيد الشحن')
                                : buy
                                  ? t('Receive watch', 'استلام الساعة')
                                  : t('Hand over', 'تسليم')}
                            </Button>
                          )}
                          {!d.delivered_at && !d.failed_at && (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={blocked}
                              onClick={() => begin({ action: 'fail', deal: d })}
                            >
                              {t('Handover failed', 'تعذر التسليم')}
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={blocked}
                            onClick={() => begin({ action: 'return', deal: d })}
                          >
                            {d.exchange_mode === 'swap'
                              ? t('Reverse swap', 'عكس المبادلة')
                              : d.delivered_at
                                ? t('Return', 'إرجاع')
                                : t('Cancel deal', 'إلغاء الصفقة')}
                          </Button>
                        </div>
                      )}
                    </div>
                  </details>
                );
              })}
              {!orders && !search && visible.length > 2 && (
                <button type="button" className="underline" onClick={() => setShowAll(!showAll)}>
                  {showAll ? t('Show less', 'عرض أقل') : t('Show all purchases', 'عرض جميع المشتريات')}
                </button>
              )}
            </>
          )}{' '}
        </>
      </div>
    </section>
  );
}
