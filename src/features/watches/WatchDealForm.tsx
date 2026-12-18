import { WatchLookup } from './WatchLookup';
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useT } from '@/lib/i18n';
import type { WatchItem, WatchLocation } from './watch-inventory';
import type { FundingStatus } from './watch-funding';
import { watchName, cents, fmt, preview, qar, type Deal, type DealBook, type Leg } from './watch-deals';

export type Editor =
  { action: 'buy' | 'sell'; item?: string; contact?: string } | { action: 'pay' | 'deliver'; deal: Deal };
type Props = {
  demo?: boolean;
  editor: Editor;
  book: DealBook;
  funding: FundingStatus;
  items: WatchItem[];
  locations: WatchLocation[];
  canPost?: boolean;
  busy: boolean;
  cancel: () => void;
  save: (payload: object) => void;
};

const control = 'mt-1 w-full min-w-0 rounded-lg border bg-background p-2 text-sm font-normal';
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export function WatchDealForm({
  demo = false,
  editor,
  book,
  funding,
  items,
  locations,
  busy,
  canPost = true,
  cancel,
  save,
}: Props) {
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const deal = 'deal' in editor ? editor.deal : undefined;
  const buy = (deal?.side ?? editor.action) === 'buy';
  const delivery = editor.action === 'deliver';
  const candidates = items.filter(
    (w) =>
      w.status === 'in_stock' &&
      !book.deals.some((d) => !d.reversed_at && d.watch_id === w.id && (buy || d.side === 'sell')),
  );
  const [watchId, setWatch] = useState(
    deal?.watch_id ?? ('item' in editor && candidates.some((w) => w.id === editor.item) ? editor.item! : ''),
  );

  const contacts = book.contacts?.filter((c) => c.kind === (buy ? 'supplier' : 'customer')) ?? [];
  const initialContact = contacts.find((c) => 'contact' in editor && c.id === editor.contact);
  const [party, setParty] = useState(initialContact?.name ?? '');
  const [contactId, setContactId] = useState(initialContact?.id ?? '');
  const stale = !!contactId && !contacts.some((c) => c.id === contactId && c.name === party);
  const [buyer, setBuyer] = useState('');
  const [location, setLocation] = useState(
    deal?.location_id ?? (locations.length === 1 ? locations[0].id : ''),
  );
  const [dest, setDest] = useState('');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState('QAR');
  const [rate, setRate] = useState('1');
  const [opening, setOpening] = useState('');
  const [delivered, setDelivered] = useState(delivery || (demo && !deal));
  const [credit, setCredit] = useState('');
  const [step, setStep] = useState(deal ? 1 : 0);
  const [label, setLabel] = useState('');
  const [unpaid, setUnpaid] = useState(false);
  const [legs, setLegs] = useState<Leg[]>([]);
  const total = deal ? Math.round(deal.total_qar * 100) : cents(price, rate);
  const { paid, pending, fees, due, over } = preview(total, legs, deal);
  const purchase = book.deals.find((d) => !d.reversed_at && d.side === 'buy' && d.watch_id === watchId);
  const cost = purchase ? purchase.total_qar + purchase.fee_qar : Number(opening);
  const locationOptions = (
    <>
      <option value="">{t('Choose location', 'اختر الموقع')}</option>
      {locations.map((l) => (
        <option key={l.id} value={l.id}>
          {l.city} · {l.name}
        </option>
      ))}
    </>
  );
  const account = (source: string) => funding.accounts.find((a) => a.source === source)!;
  const newLeg = (source: string): Leg => ({
    source,
    amount: '',
    rate: account(source).currency === 'QAR' ? '1' : account(source).currency === currency ? rate : '',
    reference: '',
    fee: false,
    pending: false,
  });
  function update(index: number, patch: Partial<Leg>) {
    setLegs(legs.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }
  const balancePreview = funding.accounts
    .map((a) => {
      const delta = legs
        .filter((l) => l.source === a.source && !l.pending)
        .reduce((sum, l) => sum + (buy || l.fee ? -1 : 1) * Number(l.amount), 0);
      const used = legs
        .filter((l) => l.source === a.source && l.hold)
        .reduce((sum, l) => sum + Number(l.amount), 0);
      return { ...a, after: a.balance - a.held + delta + used, delta };
    })
    .filter((a) => a.delta !== 0);
  const invalid =
    stale ||
    (!deal &&
      (!party.trim() ||
        !location ||
        (!buy && !watchId) ||
        (watchId && !candidates.some((w) => w.id === watchId)))) ||
    over ||
    total <= 0 ||
    legs.some((l) => !cents(l.amount, l.rate)) ||
    balancePreview.some((a) => a.after < -1e-9) ||
    (editor.action === 'pay' && !legs.length);
  const heading = delivery
    ? buy
      ? t('Receive watch', 'استلام الساعة')
      : t('Hand over watch', 'تسليم الساعة')
    : deal
      ? t('Record payment', 'تسجيل دفعة')
      : buy
        ? t('Buy watch', 'شراء ساعة')
        : t('Sell watch', 'بيع ساعة');
  const go = (next: number) => {
    setStep(next);
    document.getElementById('wf-title')?.scrollIntoView?.({ block: 'start' });
  };
  const chooseAccount = (source: string) => {
    const a = account(source);
    const leg = newLeg(source);
    if (!legs.length && !deal && currency === a.currency) leg.amount = price;
    else if (a.currency === 'QAR' && due > pending) leg.amount = ((due - pending) / 100).toFixed(2);
    setUnpaid(false);
    setLegs([...legs, leg]);
  };
  const selectPayment = !!legs.length || unpaid;
  return (
    <form
      className="wf-form space-y-4 text-sm"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        const form = e.currentTarget;
        for (const input of form.querySelectorAll<HTMLInputElement>('input,select')) {
          if (!input.closest('[hidden]') && !input.reportValidity()) return;
        }
        if (!deal && step === 0) {
          if (stale || total <= 0 || !party.trim()) return;
          const fields = new FormData(form);
          const w = candidates.find((w) => w.id === watchId);
          setLabel(
            w
              ? watchName(w)
              : ['brand', 'model', 'reference']
                  .map((k) => fields.get(k))
                  .filter(Boolean)
                  .join(' · '),
          );
          go(1);
          return;
        }
        if (!deal && step === 1) {
          if (!invalid && selectPayment) go(2);
          return;
        }
        if (!canPost || (!deal && !selectPayment)) return;
        if (invalid || busy) return;
        const fields = Object.fromEntries(new FormData(e.currentTarget));
        save(
          deal
            ? {
                action: editor.action,
                dealId: deal.id,
                version: deal.version,
                ...(delivery ? { deliveryLocation: dest || location } : { legs }),
              }
            : {
                ...fields,
                action: editor.action,
                watchId: watchId || null,
                party,
                contactId: contactId || null,
                buyer: buyer || null,
                location,
                currency,
                price,
                rate,
                openingCost: opening || null,
                credit: delivered && due > 0 ? credit || null : null,
                delivered,
                deliveryLocation: dest || location,
                legs,
              },
        );
      }}
    >
      <div className="wd-line" id="wf-title">
        <h3 className="text-base font-bold">
          {heading}
          {deal ? ' · ' + deal.party : ''}
        </h3>
        <button type="button" disabled={busy} onClick={cancel}>
          {t('Cancel', 'إلغاء')}
        </button>
      </div>
      {!deal && (
        <div className="wf-steps">
          {[t('Watch', 'الساعة'), t('Payment', 'الدفع'), t('Review', 'المراجعة')].map((name, i) => (
            <span key={name} aria-current={step === i ? 'step' : undefined} data-done={i <= step}>
              {i + 1} · {name}
            </span>
          ))}
        </div>
      )}
      <div hidden={step !== 0}>
        <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
          {!deal && (
            <>
              <label hidden={buy && !candidates.length}>
                {t('Watch', 'الساعة')}
                <select
                  className={control}
                  required={!buy}
                  value={watchId}
                  onChange={(e) => {
                    setWatch(e.target.value);
                    setUnpaid(false);
                    setDelivered(false);
                    setDest('');
                    setCredit('');
                    setLegs([]);
                    setOpening('');
                  }}
                >
                  <option value="">
                    {buy
                      ? t('Register new watch', 'تسجيل ساعة جديدة')
                      : t('Select inventory', 'اختر من المخزون')}
                  </option>
                  {candidates.map((w) => (
                    <option key={w.id} value={w.id}>
                      {watchName(w)}
                    </option>
                  ))}
                </select>
              </label>
              {buy && !watchId && (
                <>
                  <WatchLookup />
                  <label>
                    {t('Serial number (optional)', 'الرقم التسلسلي (اختياري)')}
                    <input name="serial" className={control} />
                  </label>
                </>
              )}
              <label>
                {t('Agreement date', 'تاريخ الاتفاق')}
                <input
                  className={control}
                  name="date"
                  type="date"
                  max={today()}
                  defaultValue={today()}
                  required
                />
              </label>
              {!buy && watchId && !purchase && (
                <label>
                  {t('Verified opening cost · QAR', 'التكلفة الافتتاحية المؤكدة · QAR')}
                  <input
                    className={control}
                    type="number"
                    min=".01"
                    step=".01"
                    required
                    value={opening}
                    onChange={(e) => setOpening(e.target.value)}
                  />
                </label>
              )}
              {!demo && !buy && (
                <label>
                  {t('Share receipt with (optional)', 'مشاركة الإيصال مع (اختياري)')}
                  <select
                    className={control}
                    value={buyer}
                    onChange={(e) => {
                      setBuyer(e.target.value);
                      if (!contactId) setParty(book.buyers.find((b) => b.id === e.target.value)?.name ?? '');
                    }}
                  >
                    <option value="">{t('Walk-in · private', 'عميل مباشر · خاص')}</option>
                    {book.buyers.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} · {b.key || b.id.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {stale && (
                <p role="alert">
                  {t('Contact changed. Please reselect it.', 'تغيرت البيانات. أعد اختيار جهة الاتصال.')}{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setContactId('');
                      setParty('');
                    }}
                  >
                    {t('Clear', 'مسح')}
                  </button>
                </p>
              )}
              {(contacts.length > 0 || stale) && (
                <label>
                  {buy ? t('Saved supplier', 'مورّد محفوظ') : t('Saved customer', 'عميل محفوظ')}
                  <select
                    className={control}
                    value={contactId}
                    onChange={(e) => {
                      setContactId(e.target.value);
                      setParty(
                        contacts.find((c) => c.id === e.target.value)?.name ??
                          book.buyers.find((b) => b.id === buyer)?.name ??
                          '',
                      );
                    }}
                  >
                    <option value="">{t('Enter name manually', 'أدخل الاسم يدوياً')}</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.phone}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label hidden={!!contactId || !!(buyer && book.buyers.find((b) => b.id === buyer)?.name)}>
                {buy ? t('Supplier', 'المورّد') : t('Buyer', 'المشتري')}
                <input
                  className={control}
                  required
                  maxLength={180}
                  value={party}
                  onChange={(e) => setParty(e.target.value)}
                  readOnly={!!contactId || (!!buyer && !!book.buyers.find((b) => b.id === buyer)?.name)}
                />
              </label>
              <label>
                {t('Deal location', 'موقع الصفقة')}
                <select
                  className={control}
                  required
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                >
                  {locationOptions}
                </select>
              </label>
              <label>
                {t('Agreed price', 'السعر المتفق عليه')}
                <input
                  className={control}
                  type="number"
                  required
                  min={currency === 'USDT' ? 1e-8 : 0.01}
                  step={currency === 'USDT' ? 1e-8 : 0.01}
                  value={price}
                  onChange={(e) => {
                    setPrice(e.target.value);
                    setLegs([]);
                    setUnpaid(false);
                  }}
                />
              </label>
              <label>
                {t('Currency', 'العملة')}
                <select
                  className={control}
                  value={currency}
                  onChange={(e) => {
                    setCurrency(e.target.value);
                    setLegs([]);
                    setUnpaid(false);
                    setRate(e.target.value === 'QAR' ? '1' : '');
                  }}
                >
                  {Array.from(
                    new Set([
                      'QAR',
                      'USDT',
                      'AED',
                      'HKD',
                      'USD',
                      'EUR',
                      'GBP',
                      ...funding.accounts.map((a) => a.currency),
                    ]),
                  ).map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              {currency !== 'QAR' && (
                <label>
                  QAR / {currency}
                  <input
                    className={control}
                    type="number"
                    min="0.00000001"
                    step="0.00000001"
                    value={rate}
                    required
                    onChange={(e) => {
                      setRate(e.target.value);
                      setLegs([]);
                      setUnpaid(false);
                    }}
                  />
                </label>
              )}
            </>
          )}
        </fieldset>
      </div>
      <div hidden={!deal && step !== 2} className="wf-delivery">
        {!deal && (
          <div className="wf-summary">
            <strong>{label}</strong>
            <p>
              {party} · {locations.find((l) => l.id === location)?.city}
            </p>
            <div className="wd-line">
              <span>{buy ? t('Purchase price', 'سعر الشراء') : t('Sale price', 'سعر البيع')}</span>
              <bdi dir="ltr">
                {fmt(Number(price))} {currency}
              </bdi>
            </div>
            {legs.map((leg, i) => (
              <div className="wd-line" key={i}>
                <span>
                  {leg.fee || buy ? t('From', 'من') : t('To', 'إلى')} {account(leg.source).name}{' '}
                  {leg.pending ? t('(pending)', '(معلق)') : leg.fee ? t('(fee)', '(رسوم)') : ''}
                </span>
                <bdi dir="ltr">
                  {fmt(Number(leg.amount))} {account(leg.source).currency}
                </bdi>
              </div>
            ))}
            {!legs.length && <p>{t('Unpaid · No balance will change', 'غير مدفوع · لن يتغير الرصيد')}</p>}
          </div>
        )}
        <fieldset disabled={busy} className="grid gap-3">
          {!deal && (
            <>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={delivered} onChange={(e) => setDelivered(e.target.checked)} />
                {buy ? t('Watch received', 'تم الاستلام') : t('Handed over to buyer', 'تم التسليم للمشتري')}
              </label>
              {!buy && delivered && due > 0 && (
                <label>
                  {t(
                    'Authorized credit terms for unpaid delivery',
                    'شروط الائتمان المعتمدة للتسليم قبل السداد',
                  )}
                  <input
                    className={control}
                    value={credit}
                    required={delivered && due > 0}
                    onChange={(e) => setCredit(e.target.value)}
                  />
                </label>
              )}
              <p>
                {delivered
                  ? buy
                    ? t('This watch will be available to sell.', 'ستكون الساعة جاهزة للبيع.')
                    : t('This sale will count toward revenue.', 'ستُحتسب المبيعات ضمن الإيرادات.')
                  : buy
                    ? t(
                        'Awaiting receipt. Mark it received in Stock before selling.',
                        'بانتظار الاستلام. أكّد الاستلام في المخزون قبل البيع.',
                      )
                    : t(
                        'Reserved only. Revenue is recorded at handover.',
                        'حجز فقط. تُسجّل الإيرادات عند التسليم.',
                      )}
              </p>
            </>
          )}
          {delivered && (
            <label>
              {buy ? t('Received at', 'موقع الاستلام') : t('Handed over at', 'موقع التسليم')}
              <select
                className={control}
                required
                value={dest || location}
                onChange={(e) => setDest(e.target.value)}
              >
                {locationOptions}
              </select>
            </label>
          )}
        </fieldset>
      </div>
      <div hidden={!deal && step !== 1} className="space-y-3">
        {!delivery && (
          <>
            <h4>
              {!legs.length
                ? buy
                  ? t('How did you pay?', 'كيف دفعت؟')
                  : t('How did the buyer pay?', 'كيف دفع المشتري؟')
                : t('Payments', 'الدفعات')}
            </h4>
            <p>
              {t('Record only actual payments. No money is sent.', 'سجّل الدفعات الفعلية فقط. لن تُرسل أموال.')}
            </p>
            {!legs.length && (
              <div className="wf-methods">
                {funding.accounts.map((a) => (
                  <button
                    type="button"
                    key={a.source}
                    disabled={busy}
                    onClick={() => chooseAccount(a.source)}
                  >
                    <span>
                      <strong>
                        {a.source === 'stock'
                          ? 'USDT'
                          : book.bankSources.includes(a.source)
                            ? t('Bank transfer', 'تحويل بنكي')
                            : t('Cash', 'نقداً')}
                      </strong>
                      <small>
                        {!demo && a.source === 'stock' ? t('Merchant balance', 'رصيد التاجر') : a.name}
                      </small>
                    </span>
                    <bdi dir="ltr">
                      <small>{t('Available', 'المتاح')}</small>
                      {fmt(a.balance - a.held)} {a.currency}
                    </bdi>
                  </button>
                ))}
                {!deal && (
                  <button type="button" aria-pressed={unpaid} onClick={() => setUnpaid(!unpaid)}>
                    {t('Not paid yet', 'لم يتم الدفع بعد')} {unpaid ? '✓' : ''}
                  </button>
                )}
              </div>
            )}
            {legs.map((leg, i) => {
              const a = account(leg.source);
              const bank = book.bankSources.includes(leg.source);
              return (
                <fieldset
                  key={i}
                  disabled={busy}
                  className="grid min-w-0 gap-3 rounded-lg border bg-card p-3 sm:grid-cols-2 lg:grid-cols-3"
                >
                  <label>
                    {t('Account', 'الحساب')}
                    <select
                      className={control}
                      disabled={!!leg.hold}
                      value={leg.source}
                      onChange={(e) => update(i, { ...newLeg(e.target.value), hold: undefined })}
                    >
                      {funding.accounts.map((s) => (
                        <option key={s.source} value={s.source}>
                          {s.name} · {s.currency}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t('Amount', 'المبلغ')} · {a.currency}
                    <input
                      className={control}
                      type="number"
                      required
                      readOnly={!!leg.hold}
                      min={leg.source === 'stock' ? 1e-8 : 0.01}
                      step={leg.source === 'stock' ? 1e-8 : 0.01}
                      value={leg.amount}
                      onChange={(e) => update(i, { amount: e.target.value })}
                    />
                  </label>
                  {a.currency !== 'QAR' && (
                    <label>
                      QAR / {a.currency}
                      <input
                        className={control}
                        type="number"
                        min="0.00000001"
                        step="0.00000001"
                        required
                        value={leg.rate}
                        onChange={(e) => update(i, { rate: e.target.value })}
                      />
                    </label>
                  )}
                  <label>
                    {bank ? t('Bank reference', 'مرجع التحويل') : t('Payment reference', 'مرجع الدفعة')}
                    <input
                      className={control}
                      required={bank}
                      value={leg.reference}
                      onChange={(e) => update(i, { reference: e.target.value })}
                    />
                  </label>
                  {bank && !leg.fee && !leg.hold && (
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={leg.pending}
                        onChange={(e) => update(i, { pending: e.target.checked })}
                      />
                      {t('Awaiting bank clearance', 'بانتظار تأكيد البنك')}
                    </label>
                  )}
                  {!deal && !leg.pending && (
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={leg.fee}
                        onChange={(e) => update(i, { fee: e.target.checked })}
                      />
                      {t('Direct fee paid out', 'رسوم مباشرة مدفوعة')}
                    </label>
                  )}
                  <div className="flex items-center justify-between">
                    {qar(cents(leg.amount, leg.rate) / 100)}
                    {leg.hold && t(' · Held', ' · محجوز')}
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={t('Remove payment', 'حذف الدفعة')}
                      onClick={() => setLegs(legs.filter((_, n) => i !== n))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </fieldset>
              );
            })}
            <div className="flex flex-wrap gap-2">
              {legs.length > 0 && (
                <Button
                  variant="outline"
                  type="button"
                  disabled={busy || legs.length >= 24}
                  onClick={() => chooseAccount('stock')}
                >
                  <Plus className="me-1 h-4 w-4" />
                  {t('Add payment', 'إضافة دفعة')}
                </Button>
              )}
              {buy &&
                funding.holds
                  .filter((h) => h.watchId === watchId && !legs.some((l) => l.hold === h.id))
                  .map((h) => (
                    <Button
                      variant="outline"
                      type="button"
                      key={h.id}
                      disabled={busy}
                      onClick={() =>
                        setLegs([...legs, { ...newLeg(h.source), hold: h.id, amount: String(h.amount) }])
                      }
                    >
                      {t('Use hold', 'استخدام الحجز')} · {fmt(h.amount)} {account(h.source).currency}
                    </Button>
                  ))}
            </div>
          </>
        )}
      </div>
      <div
        hidden={!deal && step === 0}
        aria-live="polite"
        className="space-y-1 rounded-lg bg-background p-3 tabular-nums"
      >
        <p>
          {t('Price', 'السعر')} {qar(total / 100)} · {t('Paid', 'المدفوع')} {qar(paid / 100)}{' '}
          {pending > 0 && (
            <>
              {t('Pending', 'معلّق')} {qar(pending / 100)}
            </>
          )}
        </p>
        <p className="font-bold">
          {buy ? t('Payable', 'مستحق للمورّد') : t('Receivable', 'مستحق من المشتري')} {qar(due / 100)}
        </p>
        {!deal && !buy && watchId && (purchase || opening) && (
          <p>
            {t('Acquisition cost', 'تكلفة الشراء')} {qar(cost)}
          </p>
        )}
        {!deal && (
          <p>
            {buy ? t('Acquisition cost', 'تكلفة الشراء') : t('Margin at handover', 'الربح عند التسليم')}{' '}
            {qar(buy ? (total + fees) / 100 : (total - fees) / 100 - cost)}
            {!buy && total > 0 && (
              <bdi dir="ltr"> · {(((total - fees - cost * 100) * 100) / total).toFixed(1)}%</bdi>
            )}
          </p>
        )}
        {balancePreview.map((a) => (
          <p className={a.after < 0 ? 'text-destructive' : ''} key={a.source}>
            {a.name} · {t('Available after', 'المتاح بعد العملية')} {fmt(a.after)} {a.currency}
          </p>
        ))}
        {over && <p role="alert">{t('Payments exceed the agreed price.', 'الدفعات تتجاوز السعر.')}</p>}
      </div>
      {balancePreview.some((a) => a.after < -1e-9) && (
        <p role="alert">
          {t(
            'Not enough available funds. Check the amount or change accounts.',
            'الرصيد غير كافٍ. راجع المبلغ أو غيّر الحساب.',
          )}
        </p>
      )}
      <div className="flex gap-2 lw-confirm">
        {!deal && step > 0 && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => go(step - 1)}>
            {t('Back', 'رجوع')}
          </Button>
        )}
        <Button
          className="flex-1"
          type="submit"
          disabled={
            busy ||
            (!deal && step === 0
              ? false
              : !deal && step === 1
                ? !selectPayment || invalid
                : !canPost || invalid)
          }
        >
          {deal
            ? t('Confirm', 'تأكيد')
            : step === 0
              ? t('Continue to payment', 'متابعة إلى الدفع')
              : step === 1
                ? t('Review', 'مراجعة')
                : buy
                  ? t('Save purchase', 'حفظ الشراء')
                  : t('Save sale', 'حفظ البيع')}
        </Button>
      </div>
    </form>
  );
}
