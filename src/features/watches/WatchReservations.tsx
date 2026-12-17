import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useFundingStatus } from './useFundingStatus';
import { useT } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/auth-context';
import type { WatchItem } from './watch-inventory';
import type { loadWatchBalances } from './watch-balances';
import { changeFunding, fundingMatches, fundingSources, openFunding } from './watch-funding';

type Balances = Awaited<ReturnType<typeof loadWatchBalances>>;
const amountText = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 8 });

export function TradingReservations() {
  const merchantId = useAuth().merchantProfile?.merchant_id ?? null;
  const { data, isError } = useFundingStatus(merchantId);
  const ar = useT().isRTL;
  if (!merchantId || !data?.holds.length || isError) return null;
  return (
    <aside className="mb-3 rounded-lg border bg-muted p-3 text-sm" aria-live="polite">
      <strong>{ar ? 'حجوزات الساعات' : 'Watch reservations'}</strong>
      {data.accounts
        .filter((a) => a.held > 0)
        .map((a) => (
          <div key={a.source}>
            {a.name} · {amountText(a.held)} {a.currency} {ar ? 'محجوز' : 'held'} ·{' '}
            {amountText(a.balance - a.held)} {a.currency} {ar ? 'متاح' : 'available'}
          </div>
        ))}
    </aside>
  );
}

export function WatchReservations({
  merchantId,
  balances,
  items,
}: {
  merchantId: string;
  balances: Balances;
  items: WatchItem[];
}) {
  const status = useFundingStatus(merchantId);
  const client = useQueryClient();
  const ar = useT().isRTL;
  const [watchId, setWatchId] = useState('');
  const [source, setSource] = useState('stock');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<{ key: string; op: string } | null>(null);
  const [verified, setVerified] = useState('');
  const signature = JSON.stringify([balances.generation, fundingSources(balances)]);
  const book = status.data;
  if (status.isError)
    return (
      <p className="p-4 text-sm" role="alert">
        {ar ? 'الحجوزات غير متاحة' : 'Reservations unavailable. Balances are read only.'}
      </p>
    );
  if (!book) return null;
  if (!book.pilot && book.revision === null)
    return (
      <p role="status" className="border-t p-4 text-sm">
        {ar
          ? 'الأرصدة المشتركة للعرض فقط حتى تفعيل تمويل الساعات للتاجر المرتبط.'
          : 'Shared balances are read-only until watch funding is enabled for the linked merchant.'}
      </p>
    );

  async function submit(key: string, run: (op: string) => Promise<number>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (pending.current?.key !== key) pending.current = { key, op: crypto.randomUUID() };
      await run(pending.current.op);
      pending.current = null;
      setAmount('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh and retry');
    } finally {
      await Promise.all(
        ['watch-funds', 'funding-status'].map((q) => client.invalidateQueries({ queryKey: [q] })),
      );
      setBusy(false);
    }
  }

  if (book.revision === null)
    return (
      <div className="wf-open">
        <h2>{ar ? 'راجع الأرصدة المشتركة' : 'Check your shared balances'}</h2>
        <p>
          {ar
            ? 'طابق هذه الأرصدة مع حساب التاجر قبل شراء أول ساعة. لن تُنقل أي أموال.'
            : 'Match these amounts with your merchant portal before buying. This step moves no money.'}
        </p>
        <div className="wf-summary">
          {fundingSources(balances).map((s) => (
            <div className="wd-line" key={s.source}>
              <span>{s.name}</span>
              <bdi dir="ltr">
                {amountText(s.balance)} {s.currency}
              </bdi>
            </div>
          ))}
        </div>
        <p>
          {ar
            ? 'بعد التأكيد تُقفل الحسابات والأرصدة السابقة. أي تصحيح يتطلب قيداً عكسياً.'
            : 'Confirmation locks the account list and past balances. Corrections require a reversing entry.'}
        </p>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={verified === signature}
            onChange={(e) => setVerified(e.target.checked ? signature : '')}
          />
          {ar ? 'تطابق الأرصدة حساب التاجر' : 'These balances match my merchant portal'}
        </label>
        <Button
          className="w-full"
          disabled={verified !== signature || busy || balances.generation == null}
          onClick={() => void submit('open' + signature, () => openFunding(balances, balances.generation))}
        >
          {ar ? 'تأكيد الأرصدة' : 'Confirm balances'}
        </Button>
        {balances.generation == null && <p>{ar ? 'زامن المخزون أولاً' : 'Sync merchant stock first.'}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    );
  const matches = fundingMatches(balances, book);
  const watches = items.filter((i) => !['sold', 'archived'].includes(i.status));
  const chosen = book.accounts.find((a) => a.source === source);
  const available = chosen ? chosen.balance - chosen.held : 0;
  const input = 'w-full min-w-0 rounded-md border bg-background px-2 py-2';
  const title = (i: WatchItem) =>
    [i.brand, i.model, i.serial_number || i.reference || i.id.slice(0, 8)].join(' · ');
  return (
    <section className="space-y-3 border-t p-4 text-sm">
      <h3 className="font-semibold">{ar ? 'حجوزات الساعات' : 'Watch reservations'}</h3>
      {book.accounts.map((a) => (
        <div key={a.source} className="flex flex-wrap justify-between gap-1">
          <span>
            {a.name} · {amountText(a.held)} {a.currency} {ar ? 'محجوز' : 'held'}
          </span>
          <strong>
            {amountText(a.balance - a.held)} {a.currency} {ar ? 'متاح' : 'available'}
          </strong>
        </div>
      ))}
      {!matches && (
        <p role="alert">
          {ar
            ? 'الأرصدة غير متطابقة. حدّث البيانات.'
            : 'Tracker and journal differ. Refresh to reconcile before reserving.'}
        </p>
      )}
      {matches && book.pilot && (
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const key = [book.revision, watchId, source, amount].join(':');
            void submit(key, (op) =>
              changeFunding({
                op,
                kind: 'reserve',
                revision: book.revision,
                watchId,
                source,
                amount: Number(amount),
              }),
            );
          }}
        >
          <select
            className={input}
            required
            aria-label="Watch"
            value={watchId}
            onChange={(e) => setWatchId(e.target.value)}
          >
            <option value="">{ar ? 'اختر الساعة' : 'Select watch'}</option>
            {watches.map((i) => (
              <option key={i.id} value={i.id}>
                {title(i)}
              </option>
            ))}
          </select>
          <select
            className={input}
            aria-label="Funding account"
            value={source}
            onChange={(e) => setSource(e.target.value)}
          >
            {book.accounts.map((a) => (
              <option key={a.source} value={a.source}>
                {a.name} · {a.currency}
              </option>
            ))}
          </select>
          <input
            className={input}
            type="number"
            required
            min={source === 'stock' ? '0.00000001' : '0.01'}
            max={Number(available.toFixed(8))}
            step={source === 'stock' ? '0.00000001' : '0.01'}
            aria-label="Amount"
            placeholder={ar ? 'المبلغ' : 'Amount'}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <Button disabled={busy || !watchId || !(Number(amount) > 0) || status.isFetching}>
            {ar ? 'حجز الرصيد' : 'Reserve funds'}
          </Button>
        </form>
      )}
      {book.holds.map((h) => {
        const watch = items.find((i) => i.id === h.watchId);
        const account = book.accounts.find((a) => a.source === h.source);
        return (
          <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
            <span>
              {watch ? title(watch) : h.watchId} · {account?.name} · {amountText(h.amount)}{' '}
              {account?.currency}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                void submit(h.id, (op) =>
                  changeFunding({ ...h, kind: 'release', hold: h.id, op, revision: book.revision }),
                )
              }
            >
              {ar ? 'فك الحجز' : 'Release'}
            </Button>
          </div>
        );
      })}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
