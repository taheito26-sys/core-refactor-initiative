import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/auth-context';
import { useT } from '@/lib/i18n';
import type { WatchItem, WatchLocation } from './watch-inventory';
import { useFundingStatus } from './useFundingStatus';
import { listShipments, postShipment } from './watch-exchanges';
import { watchName, qar } from './watch-deals';
import { fundingMatches } from './watch-funding';
import type { loadWatchBalances } from './watch-balances';

const input = 'mt-1 w-full min-w-0 rounded-lg border bg-background p-2 text-sm';
const localTime = () =>
  new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19);
export function WatchShipments({
  merchantId,
  items,
  locations,
  reload,
  balances,
}: {
  merchantId: string;
  items: WatchItem[];
  locations: WatchLocation[];
  reload: () => Promise<void>;
  balances?: Awaited<ReturnType<typeof loadWatchBalances>>;
}) {
  const { userId } = useAuth();
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const client = useQueryClient();
  const funding = useFundingStatus(merchantId);
  const charges =
    balances && funding.isSuccess && funding.data.pilot && fundingMatches(balances, funding.data)
      ? funding.data
      : null;
  const routes = useQuery({
    queryKey: ['watch-shipments', merchantId, userId],
    queryFn: () => listShipments(merchantId),
    refetchInterval: 30000,
    gcTime: 0,
    retry: 1,
  });
  const [open, setOpen] = useState(false);
  const [item, setItem] = useState('');
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<{ key: string; op: string }>();
  const site = (id: string) => {
    const l = locations.find((l) => l.id === id);
    return l ? [l.city, l.country, l.name].filter(Boolean).join(' · ') : id;
  };
  const watch = items.find((w) => w.id === item);
  const label = (id: string) => {
    const w = items.find((x) => x.id === id);
    return w ? watchName(w) : id;
  };
  const account = charges?.accounts.find((a) => a.source === source);
  async function save(payload: object) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const key = JSON.stringify(payload);
      if (pending.current?.key !== key) pending.current = { key, op: crypto.randomUUID() };
      await postShipment(pending.current.op, payload);
      pending.current = undefined;
      setOpen(false);
      setItem('');
      setSource('');
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh and retry');
    } finally {
      await Promise.all(
        ['watch-shipments', 'watch-funds', 'funding-status'].map((q) =>
          client.invalidateQueries({ queryKey: [q] }),
        ),
      );
      setBusy(false);
    }
  }
  const rows = routes.data ?? [];
  const active = rows.filter((r) => !r.finished_at);
  const completed = rows.filter((r) => r.finished_at);
  return (
    <section className="space-y-3 border-t p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold">
          {t('Shipments', 'الشحنات')} · {active.length} {t('in transit', 'قيد الشحن')}
        </h2>
        <Button
          type="button"
          variant="outline"
          disabled={busy || routes.isError}
          onClick={() => setOpen(!open)}
        >
          {open ? t('Cancel', 'إلغاء') : t('Dispatch watch', 'شحن ساعة')}
        </Button>
      </div>
      {routes.isError && <p role="alert">{t('Could not load shipments.', 'تعذر استرجاع الشحنات.')}</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {open && (
        <form
          className="grid min-w-0 gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const f = Object.fromEntries(new FormData(e.currentTarget));
            void save({
              ...f,
              action: 'dispatch',
              watchId: item,
              origin: watch?.current_location_id,
              at: f.at ? new Date(String(f.at)).toISOString() : undefined,
              source: account?.source,
              revision: charges?.revision,
            });
          }}
        >
          <label>
            {t('Watch and current custodian', 'الساعة والموقع الحالي')}
            <select required className={input} value={item} onChange={(e) => setItem(e.target.value)}>
              <option value="">{t('Select a watch with a location', 'اختر ساعة بموقع محدد')}</option>
              {items
                .filter((w) => w.status === 'in_stock' && w.current_location_id)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {watchName(w)} · {site(w.current_location_id!)}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {t('Destination', 'الوجهة')}
            <select name="destination" required className={input}>
              <option value="">{t('Select location', 'اختر الموقع')}</option>
              {locations
                .filter((l) => l.id !== watch?.current_location_id)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {site(l.id)}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {t('Courier', 'شركة الشحن')}
            <input className={input} name="courier" required maxLength={150} />
          </label>
          <label>
            {t('Tracking number', 'رقم التتبع')}
            <input className={input} name="tracking" required maxLength={150} />
          </label>
          <label>
            {t('Dispatched at · blank for now', 'وقت الشحن · فارغ للوقت الحالي')}
            <input className={input} type="datetime-local" step="1" name="at" max={localTime()} />
          </label>
          {charges && (
            <label>
              {t('Transport expense', 'تكلفة الشحن')}
              <select className={input} value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="">{t('No payment', 'لا دفعة')}</option>
                {charges.accounts.map((a) => (
                  <option key={a.source} value={a.source}>
                    {a.name} · {a.currency}
                  </option>
                ))}
              </select>
            </label>
          )}
          {account && (
            <>
              <label>
                {t('Already paid', 'المدفوع فعلياً')} · {account.currency}
                <input
                  type="number"
                  className={input}
                  name="fee"
                  required
                  min={source === 'stock' ? 1e-8 : 0.01}
                  max={account.balance - account.held}
                  step={source === 'stock' ? 1e-8 : 0.01}
                />
              </label>
              <label>
                QAR / {account.currency}
                <input
                  key={source}
                  className={input}
                  name="rate"
                  type="number"
                  required
                  min="0.00000001"
                  step="0.00000001"
                  readOnly={account.currency === 'QAR'}
                  defaultValue={account.currency === 'QAR' ? 1 : undefined}
                />
              </label>
            </>
          )}
          <Button disabled={busy || !item}>{t('Confirm dispatch', 'تأكيد الشحن')}</Button>
        </form>
      )}
      {active.map((s) => (
        <article className="space-y-2 rounded-xl border p-3" key={s.id}>
          <strong>{label(s.watch_id)}</strong>
          <p>
            {site(s.origin)} → {site(s.destination)}
          </p>
          <p>
            {s.courier} · {s.tracking} · {new Date(s.dispatched_at).toLocaleString()}
          </p>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const action = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)?.value;
              const f = new FormData(e.currentTarget);
              if (action)
                void save({
                  action,
                  watchId: s.watch_id,
                  shipmentId: s.id,
                  note: f.get('note'),
                  at: f.get('at') ? new Date(String(f.get('at'))).toISOString() : undefined,
                });
            }}
          >
            <label>
              {t('Received at · blank for now', 'وقت الاستلام · فارغ للوقت الحالي')}
              <input className={input} name="at" type="datetime-local" step="1" max={localTime()} />
            </label>
            <label>
              {t('Note or return reason', 'الملاحظة أو سبب الإرجاع')}
              <input className={input} name="note" />
            </label>
            <Button type="submit" value="received" disabled={busy}>
              {t('Received at destination', 'استلام في الوجهة')}
            </Button>
            <Button type="submit" variant="outline" value="returned" disabled={busy}>
              {t('Returned to origin', 'عودة إلى المصدر')}
            </Button>
          </form>
        </article>
      ))}
      {!!completed.length && (
        <details>
          <summary className="cursor-pointer">
            {t('Shipment history', 'سجل الشحنات')} ({completed.length})
          </summary>
          {completed.map((s) => (
            <div className="mt-2 border-t pt-2" key={s.id}>
              <b>
                {label(s.watch_id)} ·{' '}
                {s.outcome === 'returned' ? t('Returned', 'مرتجع') : t('Received', 'تم الاستلام')}
              </b>
              <p>
                {site(s.origin)} → {site(s.destination)} · {s.courier} · {s.tracking}
              </p>
              <p>
                {new Date(s.dispatched_at).toLocaleString()} → {new Date(s.finished_at!).toLocaleString()} ·{' '}
                {s.note}
              </p>
            </div>
          ))}
        </details>
      )}
      {!!rows.length && (
        <p>
          {t('Transport expenses', 'مصاريف الشحن')} · {qar(rows.reduce((n, s) => n + s.fee_qar, 0))}
        </p>
      )}
    </section>
  );
}
