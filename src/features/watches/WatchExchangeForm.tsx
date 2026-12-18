import { useSwapSteps } from './SwapSteps';
import { WatchLookup } from './WatchLookup';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useT } from '@/lib/i18n';
import { cents, fmt, qar, watchName, type Deal, type DealBook, type Leg } from './watch-deals';
import type { FundingStatus } from './watch-funding';
import type { WatchItem, WatchLocation } from './watch-inventory';
import { exchangePreview, refundPreview } from './watch-exchanges';

export type ExchangeEditor = { action: 'swap' } | { action: 'return' | 'fail'; deal: Deal };
type Props = {
  editor: ExchangeEditor;
  book: DealBook;
  items: WatchItem[];
  locations: WatchLocation[];
  funding: FundingStatus;
  canPost?: boolean;
  busy: boolean;
  cancel: () => void;
  save: (payload: object) => void;
};
const input = 'mt-1 w-full min-w-0 rounded-lg border bg-background p-2 text-sm';
const panel = 'space-y-4 rounded-xl border bg-muted/30 p-4 text-sm';
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export function WatchExchangeForm({
  editor,
  book,
  items,
  locations,
  funding,
  busy,
  canPost = true,
  cancel,
  save,
}: Props) {
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const { step: stage, go, progress, controls } = useSwapSteps();
  const [review, setReview] = useState<Record<string, FormDataEntryValue>>({});
  const [linked, setLinked] = useState(false);
  const [item, setItem] = useState('');
  const [out, setOut] = useState('');
  const [inc, setInc] = useState('');
  const [unit, setUnit] = useState('QAR');
  const [rate, setRate] = useState('1');
  const [legs, setLegs] = useState<Leg[]>([]);
  const [customerId, setCustomerId] = useState(''),
    [supplierId, setSupplierId] = useState('');
  const customer = book.contacts?.find((c) => c.id === customerId),
    supplier = book.contacts?.find((c) => c.id === supplierId);
  const [buyer, setBuyer] = useState('');
  const active = book.deals.filter((d) => !d.reversed_at);
  const available = items.filter(
    (w) => w.status === 'in_stock' && !active.some((d) => d.side === 'sell' && d.watch_id === w.id),
  );
  const label = (id: string) => {
    const w = items.find((w) => w.id === id);
    return w ? watchName(w) : id;
  };
  const sites = (
    <>
      <option value="">{t('Choose location', 'اختر الموقع')}</option>
      {locations.map((l) => (
        <option key={l.id} value={l.id}>
          {[l.city, l.country, l.name].filter(Boolean).join(' · ')}
        </option>
      ))}
    </>
  );
  const buttons = (title: string, blocked = false) => (
    <div className="lw-review flex flex-wrap gap-2">
      <Button disabled={!canPost || busy || blocked}>{title}</Button>
      <Button variant="outline" type="button" disabled={busy} onClick={cancel}>
        {t('Cancel', 'إلغاء')}
      </Button>
    </div>
  );

  if ('deal' in editor) {
    const d = editor.deal;
    const peer =
      d.exchange_mode === 'swap'
        ? book.deals.find((x) => x.id !== d.id && x.exchange_id === d.exchange_id)
        : undefined;
    const affected = peer ? [d, peer] : [d];
    const preview = refundPreview(affected, funding);
    const dependent = affected.some(
      (x) => x.side === 'buy' && active.some((s) => s.side === 'sell' && s.watch_id === x.watch_id),
    );
    const held = affected.some(
      (x) => x.side === 'buy' && funding.holds.some((h) => h.watchId === x.watch_id),
    );
    const fail = editor.action === 'fail';
    return (
      <form
        className={panel}
        onSubmit={(e) => {
          e.preventDefault();
          if (!canPost) return;
          const f = new FormData(e.currentTarget);
          save({
            action: editor.action,
            dealId: d.id,
            version: d.version,
            peerVersion: peer?.version,
            reason: f.get('reason'),
            reviewed: f.has('reviewed'),
            locations: Object.fromEntries(
              affected.filter((x) => x.delivered_at).map((x) => [x.id, f.get(x.id)]),
            ),
          });
        }}
      >
        <h3 className="font-bold">
          {fail
            ? t('Record failed handover', 'تسجيل تعذر التسليم')
            : peer
              ? t('Reverse both sides of swap', 'عكس طرفي المبادلة')
              : t('Return or cancel deal', 'إرجاع أو إلغاء الصفقة')}
        </h3>
        {fail ? (
          <p>
            {label(d.watch_id)} ·{' '}
            {t(
              'Balances stay unchanged. You can retry handover or record a return.',
              'لن تتغير الأرصدة. يمكنك إعادة محاولة التسليم أو تسجيل الإرجاع.',
            )}
          </p>
        ) : (
          <>
            {affected.map((x) => (
              <div key={x.id} className="rounded-lg border bg-card p-3">
                <strong>
                  {label(x.watch_id)} · {x.party}
                </strong>
                {x.delivered_at ? (
                  <label className="mt-2 block">
                    {x.side === 'sell'
                      ? t('Received back at', 'موقع استلام المرتجع')
                      : t('Returned to supplier at', 'موقع الإرجاع للمورّد')}
                    <select name={x.id} required className={input}>
                      {sites}
                    </select>
                  </label>
                ) : (
                  <p>{t('No physical handover recorded', 'لم يتم التسليم')}</p>
                )}
                <p>
                  {t('Outstanding balance cancelled', 'الرصيد المستحق الملغى')} ·{' '}
                  {qar(x.total_qar - x.paid_qar)}
                </p>
              </div>
            ))}
            <p className="font-semibold">{t('Refunds to original accounts', 'الرد إلى الحسابات الأصلية')}</p>
            {!preview.rows.length && <p>{t('No funds move.', 'لا حركة مالية.')}</p>}
            {preview.rows.map((r) => (
              <p key={r.source}>
                {r.name} ·{' '}
                <bdi>
                  {r.delta > 0 ? '+' : ''}
                  {fmt(r.delta)} {r.currency}
                </bdi>{' '}
                · {t('Available after', 'المتاح بعد')}{' '}
                <bdi>
                  {fmt(r.after)} {r.currency}
                </bdi>
              </p>
            ))}
            <p>
              {t('Fees retained as expenses', 'الرسوم الباقية كمصروف')} · {qar(preview.fees)}
            </p>
            {dependent && (
              <p role="alert">{t('Resolve the later sale first.', 'يجب تسوية البيع اللاحق أولاً.')}</p>
            )}
            {held && (
              <p role="alert">
                {t('Release holds on this watch before returning it.', 'حرّر حجوزات هذه الساعة قبل الإرجاع.')}
              </p>
            )}
            {preview.blocked && (
              <p role="alert">
                {t(
                  'Resolve pending payments or insufficient funds first.',
                  'راجع التحويلات المعلقة والأرصدة أولاً.',
                )}
              </p>
            )}
            <label className="flex items-start gap-2">
              <input type="checkbox" name="reviewed" required />
              {t(
                'I verified the physical returns and refunds. Record these movements without sending money.',
                'تحققت من استرداد الساعات والمبالغ. تسجيل الحركات دون إرسال أموال.',
              )}
            </label>
          </>
        )}
        <label className="block">
          {t('Reason', 'السبب')}
          <input name="reason" required className={input} />
        </label>
        {buttons(
          fail ? t('Record failure', 'تسجيل التعذر') : t('Confirm return', 'تأكيد الإرجاع'),
          !fail && (preview.blocked || dependent || held),
        )}
      </form>
    );
  }

  const purchase = active.find((d) => d.side === 'buy' && d.watch_id === item);
  const first = cents(out, rate),
    second = cents(inc, rate);
  const quote = exchangePreview(first, second, linked, legs);
  const account = (src: string) => funding.accounts.find((a) => a.source === src)!;
  const row = (src: string): Leg => ({
    source: src,
    amount: '',
    rate: account(src).currency === 'QAR' ? '1' : account(src).currency === unit ? rate : '',
    pending: false,
    fee: false,
    reference: '',
  });
  const change = (i: number, patch: Partial<Leg>) =>
    setLegs(legs.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  const insufficient =
    quote.payable > 0 &&
    funding.accounts.some(
      (a) =>
        legs.filter((l) => l.source === a.source).reduce((n, l) => n + Number(l.amount), 0) >
        a.balance - a.held + 1e-9,
    );
  const step = unit === 'USDT' ? '0.00000001' : '0.01';
  return (
    <form
      className={panel + ' lw-exchange'}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!canPost) return;
        const f = Object.fromEntries(new FormData(e.currentTarget));
        for (const field of e.currentTarget.querySelectorAll<HTMLInputElement>('input,select')) {
          if (!field.closest('[hidden]') && !field.reportValidity()) return;
        }
        if (stage < 2) {
          setReview(f);
          go(stage + 1);
          return;
        }
        if (!available.some((w) => w.id === item)) return;
        const shared = { date: f.date, currency: unit, rate };
        save({
          action: linked ? 'linked' : 'swap',
          outgoing: {
            ...shared,
            watchId: item,
            price: out,
            contactId: customer?.id,
            party: customer?.name || book.buyers.find((b) => b.id === buyer)?.name || f.party,
            buyer: buyer || null,
            location: f.origin,
            openingCost: f.cost,
            credit: f.credit,
          },
          incoming: {
            ...shared,
            brand: f.brand,
            model: f.model,
            reference: f.ref,
            serial: f.serial,
            price: inc,
            location: f.destination,
            contactId: linked ? supplier?.id : undefined,
            party: (linked && supplier?.name) || f.supplier || f.party,
          },
          legs,
        });
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-bold">{t('Watch exchange', 'مبادلة الساعات')}</h3>
        <button type="button" disabled={busy} onClick={cancel}>
          {t('Cancel', 'إلغاء')}
        </button>
      </div>
      {progress}
      <div hidden={stage !== 0}>
        <label>
          <input
            type="checkbox"
            checked={linked}
            onChange={(e) => {
              setLinked(e.target.checked);
              setLegs([]);
            }}
          />{' '}
          {t('Separate buyer and supplier', 'مشتري ومورّد منفصلان')}
        </label>
      </div>
      <fieldset hidden={stage !== 0} className="grid min-w-0 gap-3 sm:grid-cols-3" disabled={busy}>
        <label>
          {t('Agreement date', 'تاريخ الاتفاق')}
          <input type="date" className={input} name="date" required defaultValue={today()} max={today()} />
        </label>
        <label>
          {t('Valuation currency', 'عملة التقييم')}
          <select
            className={input}
            value={unit}
            onChange={(e) => {
              setUnit(e.target.value);
              setRate(e.target.value === 'QAR' ? '1' : '');
              setLegs([]);
            }}
          >
            {['QAR', 'USDT', 'USD', 'AED', 'HKD', 'EUR', 'GBP'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          QAR / {unit}
          <input
            className={input}
            type="number"
            readOnly={unit === 'QAR'}
            required
            min="0.00000001"
            step="0.00000001"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
          />
        </label>
      </fieldset>
      <div className="grid gap-3">
        <fieldset
          hidden={stage !== 0}
          disabled={busy}
          className="grid min-w-0 content-start gap-3 rounded-lg border bg-card p-3"
        >
          <b>{t('Outgoing watch', 'الساعة المسلّمة')}</b>
          <label>
            {t('Inventory', 'المخزون')}
            <select className={input} required value={item} onChange={(e) => setItem(e.target.value)}>
              <option value="">{t('Select watch', 'اختر ساعة')}</option>
              {available.map((w) => (
                <option key={w.id} value={w.id}>
                  {watchName(w)}
                </option>
              ))}
            </select>
          </label>
          {item && !purchase && (
            <label>
              {t('Verified opening cost · QAR', 'التكلفة الافتتاحية المؤكدة · QAR')}
              <input className={input} type="number" step=".01" min=".01" name="cost" required />
            </label>
          )}
          <label>
            {t('Share receipt with', 'مشاركة الإيصال مع')}
            <select className={input} value={buyer} onChange={(e) => setBuyer(e.target.value)}>
              <option value="">{t('Walk-in', 'عميل مباشر')}</option>
              {book.buyers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {b.key || b.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          {!!book.contacts?.some((c) => c.kind === 'customer') && (
            <label>
              {t('Saved customer', 'عميل محفوظ')}
              <select className={input} value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">{t('Manual', 'يدوي')}</option>
                {book.contacts
                  .filter((c) => c.kind === 'customer')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.phone}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {!buyer && !customer && (
            <label>
              {t('Trading partner', 'الطرف الآخر')}
              <input className={input} name="party" required />
            </label>
          )}
          <label>
            {t('Sale location', 'موقع البيع')}
            <select className={input} required name="origin">
              {sites}
            </select>
          </label>
          <label>
            {t('Outgoing value', 'قيمة الساعة المسلّمة')}
            <input
              type="number"
              className={input}
              required
              step={step}
              min={step}
              value={out}
              onChange={(e) => setOut(e.target.value)}
            />
          </label>
          <label>
            {t('Credit terms if delivering before payment', 'شروط الائتمان للتسليم قبل الدفع')}
            <input name="credit" className={input} />
          </label>
        </fieldset>
        <fieldset
          hidden={stage !== 1}
          disabled={busy}
          className="grid min-w-0 content-start gap-3 rounded-lg border bg-card p-3"
        >
          <b>{t('Incoming watch', 'الساعة الواردة')}</b>
          {linked && !!book.contacts?.some((c) => c.kind === 'supplier') && (
            <label>
              {t('Saved supplier', 'مورّد محفوظ')}
              <select className={input} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">{t('Manual', 'يدوي')}</option>
                {book.contacts
                  .filter((c) => c.kind === 'supplier')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.phone}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {linked && !supplier && (
            <label>
              {t('Supplier', 'المورّد')}
              <input className={input} name="supplier" required />
            </label>
          )}
          <WatchLookup referenceName="ref" />
          <label>
            {t('Serial number', 'الرقم التسلسلي')}
            <input className={input} name="serial" />
          </label>
          <label>
            {t('Purchase location', 'موقع الشراء')}
            <select className={input} required name="destination">
              {sites}
            </select>
          </label>
          <label>
            {t('Incoming value', 'قيمة الساعة الواردة')}
            <input
              type="number"
              className={input}
              required
              step={step}
              min={step}
              value={inc}
              onChange={(e) => setInc(e.target.value)}
            />
          </label>
        </fieldset>
      </div>
      {stage === 2 && (
        <div className="lw-pair">
          <div>
            {locations.find((l) => l.id === review.origin)?.city}
            <strong>{label(item)}</strong>
            <bdi>
              {out} {unit}
            </bdi>
          </div>
          <div>
            {locations.find((l) => l.id === review.destination)?.city}
            <strong>
              {String(review.brand)} {String(review.model)}
            </strong>
            <bdi>
              {inc} {unit}
            </bdi>
          </div>
        </div>
      )}
      <div hidden={stage !== 2}>
        <div aria-live="polite" className="rounded-lg border bg-card p-3 font-semibold">
          <h3>{t('Settlement preview', 'معاينة التسوية')}</h3>
          {first > 0 && second > 0 && (
            <>
              <p>
                {t('Outgoing', 'المسلّمة')}{' '}
                <bdi>
                  {fmt(Number(out))} {unit}
                </bdi>{' '}
                · {t('Incoming', 'الواردة')}{' '}
                <bdi>
                  {fmt(Number(inc))} {unit}
                </bdi>
              </p>
              {purchase && (
                <p>
                  {t('Projected profit', 'الربح المتوقع')}{' '}
                  <bdi>{qar(first / 100 - purchase.total_qar - purchase.fee_qar)}</bdi>
                </p>
              )}
              {!linked && unit === 'USDT' && (
                <p>
                  {t('Difference', 'الفرق')} <bdi>{fmt(Math.abs(Number(out) - Number(inc)))} USDT</bdi>
                </p>
              )}
              {funding.accounts.map((a) => {
                const paid = legs
                  .filter((l) => l.source === a.source)
                  .reduce((sum, l) => sum + Number(l.amount), 0);
                return paid > 0 ? (
                  <p key={a.source}>
                    {a.name} · {t('After payment', 'بعد الدفع')}{' '}
                    <bdi>
                      {fmt(a.balance - a.held + (quote.payable ? -paid : paid))} {a.currency}
                    </bdi>
                  </p>
                ) : null;
              })}
            </>
          )}
          {linked ? (
            <p>
              {t('Collect', 'تحصيل')} {qar(first / 100)} · {t('Pay separately', 'دفع منفصل')}{' '}
              {qar(second / 100)}
            </p>
          ) : (
            <>
              <p>
                {t('Trade-in credit', 'قيمة المبادلة')} {qar(quote.credit / 100)}
              </p>
              <p>
                {first === second
                  ? t('Equal exchange · no payment', 'مبادلة متساوية دون دفع')
                  : quote.payable
                    ? t('You pay', 'تدفع')
                    : t('You receive', 'تستلم')}{' '}
                {first !== second && qar(Math.abs(first - second) / 100)}
              </p>
            </>
          )}
        </div>
        {!linked &&
          legs.map((l, i) => (
            <fieldset key={i} disabled={busy} className="grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <label>
                {t('Account', 'الحساب')}
                <select className={input} value={l.source} onChange={(e) => change(i, row(e.target.value))}>
                  {funding.accounts.map((a) => (
                    <option value={a.source} key={a.source}>
                      {a.name} · {a.currency}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('Amount', 'المبلغ')} · {account(l.source).currency}
                <input
                  className={input}
                  type="number"
                  required
                  step={l.source === 'stock' ? 1e-8 : 0.01}
                  min={l.source === 'stock' ? 1e-8 : 0.01}
                  value={l.amount}
                  onChange={(e) => change(i, { amount: e.target.value })}
                />
              </label>
              <label>
                QAR / {account(l.source).currency}
                <input
                  type="number"
                  className={input}
                  readOnly={account(l.source).currency === 'QAR'}
                  required
                  step="0.00000001"
                  min="0.00000001"
                  value={l.rate}
                  onChange={(e) => change(i, { rate: e.target.value })}
                />
              </label>
              <label>
                {t('Payment reference', 'مرجع الدفعة')}
                <input
                  className={input}
                  required={book.bankSources.includes(l.source)}
                  value={l.reference}
                  onChange={(e) => change(i, { reference: e.target.value })}
                />
              </label>
              <Button type="button" variant="outline" onClick={() => setLegs(legs.filter((_, n) => n !== i))}>
                {t('Remove', 'حذف')}
              </Button>
            </fieldset>
          ))}
        {!linked && first !== second && (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              disabled={busy || legs.length >= 24}
              onClick={() => setLegs([...legs, row('stock')])}
            >
              {t('Add cleared payment', 'إضافة دفعة مؤكدة')}
            </Button>
            <span>
              {t('Remaining', 'المتبقي')} {qar(quote.remaining / 100)}
            </span>
          </div>
        )}
        {insufficient && <p role="alert">{t('Insufficient available balance', 'الرصيد المتاح غير كافٍ')}</p>}
        <p>
          {t(
            'Only enter payments already made. Confirm each handover separately after saving.',
            'سجّل المدفوعات المنفذة فقط. أكّد كل استلام وتسليم على حدة بعد الحفظ.',
          )}
        </p>
      </div>
      {controls(
        t('Save agreement', 'حفظ الاتفاق'),
        stage === 0
          ? first <= 0
          : stage === 1
            ? second <= 0
            : first <= 0 ||
              second <= 0 ||
              !available.some((w) => w.id === item) ||
              quote.remaining < 0 ||
              insufficient ||
              legs.some((l) => !cents(l.amount, l.rate)) ||
              !canPost,
        busy,
      )}
    </form>
  );
}
