import { WatchReports } from './WatchReports';
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/auth-context';
import { useT } from '@/lib/i18n';
import type { WatchItem, WatchLocation } from './watch-inventory';
import type { loadWatchBalances } from './watch-balances';
import { fundingMatches } from './watch-funding';
import { useFundingStatus } from './useFundingStatus';
import { WatchExchangeForm, type ExchangeEditor } from './WatchExchangeForm';
import { WatchDealForm, type Editor } from './WatchDealForm';
import { watchName, readDeals, dealTotals, postDeal, fmt, qar } from './watch-deals';

export function WatchDeals({
  alertsOnly = false,
  merchantId,
  items,
  locations,
  balances,
  reload,
}: {
  alertsOnly?: boolean;
  merchantId: string;
  items: WatchItem[];
  locations: WatchLocation[];
  balances: Awaited<ReturnType<typeof loadWatchBalances>>;
  reload: () => Promise<void>;
}) {
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const client = useQueryClient();
  const { userId } = useAuth();
  const funding = useFundingStatus(merchantId);
  const book = useQuery({
    queryKey: ['watch-deals', userId, merchantId],
    queryFn: readDeals,
    enabled: funding.data?.revision != null,
    refetchInterval: 30000,
    retry: 1,
    gcTime: 0,
  });
  const [editor, setEditor] = useState<Editor | ExchangeEditor | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const pending = useRef<{ key: string; op: string }>();
  const top = useRef<HTMLElement>(null);
  const status = funding.data;
  if (status?.revision == null || funding.isError) return null;
  if (!book.data || book.isError)
    return (
      <p className="border-t p-4">
        {book.isError
          ? t('Cannot retrieve watch deals.', 'تعذر استرجاع الصفقات.')
          : t('Loading deals…', 'تحميل الصفقات…')}
      </p>
    );
  const { deals } = book.data;
  const enabled = status.pilot && fundingMatches(balances, status);
  const totals = dealTotals(deals);
  const begin = (next: Editor | ExchangeEditor | null) => {
    setError('');
    setEditor(next);
    top.current?.scrollIntoView?.({ block: 'start' });
  };
  async function save(payload: object) {
    if (busy || !enabled) return;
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
        ['watch-deals', 'watch-funds', 'funding-status', 'watch-receipts', 'watch-reconciliation'].map((q) =>
          client.invalidateQueries({ queryKey: [q] }),
        ),
      );
      setBusy(false);
    }
  }
  return (
    <section ref={top} className={alertsOnly ? 'contents' : 'space-y-4 border-t p-4 text-sm'}>
      <div hidden={alertsOnly} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">{t('Purchases & sales', 'المشتريات والمبيعات')}</h2>
          {!editor && (
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy || !enabled || !locations.length}
                onClick={() => begin({ action: 'buy' })}
              >
                {t('Buy watch', 'شراء ساعة')}
              </Button>
              <Button
                variant="outline"
                disabled={busy || !enabled || !locations.length}
                onClick={() => begin({ action: 'sell' })}
              >
                {t('Sell watch', 'بيع ساعة')}
              </Button>
              <Button
                variant="outline"
                disabled={busy || !enabled || !locations.length}
                onClick={() => begin({ action: 'swap' })}
              >
                {t('Swap watches', 'مبادلة الساعات')}
              </Button>
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {[
            [t('Purchased stock at cost', 'المخزون بسعر التكلفة'), totals.cost],
            [t('Payable', 'دائنون'), totals.payable],
            [t('Receivable', 'مدينون'), totals.receivable],
            [t('Realized watch profit', 'ربح الساعات المحقق'), totals.profit],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg bg-muted p-3">
              <div className="text-xs text-muted-foreground">{label}</div>
              <bdi dir="ltr" className="mt-1 block break-words font-bold">
                {qar(Number(value))}
              </bdi>
            </div>
          ))}
        </div>
      </div>
      <WatchReports
        alertsOnly={alertsOnly}
        merchantId={merchantId}
        revision={status.revision}
        matches={fundingMatches(balances, status)}
        profit={totals.profit}
        items={items}
        locations={locations}
        deals={deals}
        reload={reload}
      />
      <div hidden={alertsOnly} className="space-y-4">
        {!locations.length && (
          <p>{t('Add a location in Inventory to start trading.', 'أضف موقعاً في المخزون للبدء.')}</p>
        )}
        {!enabled && (
          <p>
            {t(
              'Trading paused. Verify pilot access and shared balances.',
              'التداول متوقف. تحقق من الصلاحيات والأرصدة.',
            )}
          </p>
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
              book={book.data}
              funding={status}
              items={items}
              locations={locations}
              busy={busy}
              save={save}
              cancel={() => begin(null)}
            />
          ) : (
            <WatchDealForm
              editor={editor as Editor}
              book={book.data}
              funding={status}
              items={items}
              locations={locations}
              busy={busy}
              save={save}
              cancel={() => begin(null)}
            />
          ))}
        {deals.length > 0 && (
          <input
            className="w-full rounded-lg border bg-background p-2"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t(
              'Search watches, parties, cities or dates',
              'البحث بالساعة أو الطرف أو المدينة أو التاريخ',
            )}
          />
        )}
        {deals.map((d) => {
          const watch = items.find((i) => i.id === d.watch_id);
          const title = watch ? watchName(watch) : d.watch_id;
          const city = locations.find((l) => l.id === d.location_id)?.city;
          const pair = d.exchange_id
            ? deals.find((x) => x.exchange_id === d.exchange_id && x.id !== d.id)
            : null;
          if (
            ![title, d.party, city, d.deal_date, d.id, d.exchange_id]
              .join(' ')
              .toLowerCase()
              .includes(search.trim().toLowerCase())
          )
            return null;
          const buy = d.side === 'buy';
          const due = d.total_qar - d.paid_qar;
          const pendingTotal = d.payments
            .filter((p) => p.status === 'pending')
            .reduce((sum, p) => sum + p.value_qar, 0);
          const shipping = !buy && watch?.status === 'in_transit';
          const blocked = busy || !!editor || !enabled || !!d.reversed_at;
          return (
            <article key={d.id} className="space-y-2 rounded-xl border p-3">
              <div className="flex flex-wrap justify-between gap-2">
                <b>
                  {buy ? t('Purchase', 'شراء') : t('Sale', 'بيع')} · {title}
                </b>
                <bdi>
                  {fmt(d.price)} {d.currency}
                </bdi>
              </div>
              <p className="text-xs text-muted-foreground">
                {d.party} · {city} · {d.deal_date} · {d.id.slice(0, 8)}
              </p>
              {d.exchange_id && (
                <button
                  type="button"
                  className="text-start font-medium text-primary underline"
                  onClick={() => setSearch(search === d.exchange_id ? '' : d.exchange_id!)}
                >
                  {d.exchange_mode === 'swap' ? t('Swap', 'مبادلة') : t('Linked trade', 'صفقة مرتبطة')} #
                  {d.exchange_id.slice(0, 8)} · {pair && items.find((i) => i.id === pair.watch_id)?.model}
                  {!!d.trade_in_qar && ' · ' + t('Trade-in', 'قيمة المبادلة') + ' ' + qar(d.trade_in_qar)}
                </button>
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
                    ? t('Realized margin', 'الربح المحقق') + ' ' + qar(d.profit_qar)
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
                    {status.accounts.find((a) => a.source === p.source)?.name} · {fmt(p.amount)} {p.currency}{' '}
                    · {qar(p.value_qar)} · {p.reference}{' '}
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
            </article>
          );
        })}
      </div>
    </section>
  );
}
