import { WatchLookup } from './WatchLookup';
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useT } from '@/lib/i18n';
import type { WatchItem, WatchLocation } from './watch-inventory';
import type { FundingStatus } from './watch-funding';
import { watchName, cents, fmt, preview, qar, type Deal, type DealBook, type Leg } from './watch-deals';

export type Editor = { action: 'buy' | 'sell'; item?: string } | { action: 'pay' | 'deliver'; deal: Deal };
type Props = {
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
  const [party, setParty] = useState('');
  const [buyer, setBuyer] = useState('');
  const [location, setLocation] = useState(deal?.location_id ?? '');
  const [dest, setDest] = useState('');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState('QAR');
  const [rate, setRate] = useState('1');
  const [opening, setOpening] = useState('');
  const [delivered, setDelivered] = useState(delivery);
  const [credit, setCredit] = useState('');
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
  return (
    <form
      className="space-y-4 rounded-xl border bg-muted/30 p-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (!canPost) return;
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
                buyer: buyer || null,
                location,
                currency,
                price,
                rate,
                openingCost: opening || null,
                credit: credit || null,
                delivered,
                deliveryLocation: dest || location,
                legs,
              },
        );
      }}
    >
      <h3 className="text-base font-bold">
        {heading}
        {deal ? ' · ' + deal.party : ''}
      </h3>
      <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
        {!deal && (
          <>
            <label>
              {t('Watch', 'الساعة')}
              <select
                className={control}
                required={!buy}
                value={watchId}
                onChange={(e) => {
                  setWatch(e.target.value);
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
            {buy && !watchId && (
              <>
                <WatchLookup />
                <label>
                  {t('Serial number', 'الرقم التسلسلي')}
                  <input name="serial" className={control} />
                </label>
              </>
            )}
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
            {!buy && (
              <label>
                {t('Share receipt with', 'مشاركة الإيصال مع')}
                <select
                  className={control}
                  value={buyer}
                  onChange={(e) => {
                    setBuyer(e.target.value);
                    setParty(book.buyers.find((b) => b.id === e.target.value)?.name ?? '');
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
            <label>
              {buy ? t('Supplier', 'المورّد') : t('Buyer', 'المشتري')}
              <input
                className={control}
                required
                maxLength={180}
                value={party}
                onChange={(e) => setParty(e.target.value)}
                readOnly={!!buyer && !!book.buyers.find((b) => b.id === buyer)?.name}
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
                onChange={(e) => setPrice(e.target.value)}
              />
            </label>
            <label>
              {t('Currency', 'العملة')}
              <select
                className={control}
                value={currency}
                onChange={(e) => {
                  setCurrency(e.target.value);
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
                  onChange={(e) => setRate(e.target.value)}
                />
              </label>
            )}
            {!buy && (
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
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={delivered} onChange={(e) => setDelivered(e.target.checked)} />
              {buy ? t('Watch received', 'تم الاستلام') : t('Handed over to buyer', 'تم التسليم للمشتري')}
            </label>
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
      {!delivery && (
        <>
          <h4 className="font-semibold">{t('Payments', 'الدفعات')}</h4>
          <p className="text-xs text-muted-foreground">
            {t(
              'Record payments already made. This does not send money. Mark unconfirmed bank transfers as pending.',
              'سجّل الدفعات الفعلية فقط. لا يتم إرسال الأموال. حدّد التحويلات غير المؤكدة كمعلّقة.',
            )}
          </p>
          {!legs.length && (
            <p className="text-muted-foreground">
              {t('No payment entered. The balance stays outstanding.', 'لم تُسجل دفعة. سيبقى المبلغ مستحقاً.')}
            </p>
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
            <Button
              variant="outline"
              type="button"
              disabled={busy || legs.length >= 24}
              onClick={() => setLegs([...legs, newLeg('stock')])}
            >
              <Plus className="me-1 h-4 w-4" />
              {t('Add payment', 'إضافة دفعة')}
            </Button>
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
      <div aria-live="polite" className="space-y-1 rounded-lg bg-background p-3 tabular-nums">
        <p>
          {t('Price', 'السعر')} {qar(total / 100)} · {t('Paid', 'المدفوع')} {qar(paid / 100)} ·{' '}
          {t('Pending', 'معلّق')} {qar(pending / 100)}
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
          </p>
        )}
        {balancePreview.map((a) => (
          <p className={a.after < 0 ? 'text-destructive' : ''} key={a.source}>
            {a.name} · {t('Available after', 'المتاح بعد العملية')} {fmt(a.after)} {a.currency}
          </p>
        ))}
        {over && <p role="alert">{t('Payments exceed the agreed price.', 'الدفعات تتجاوز السعر.')}</p>}
      </div>
      <div className="flex gap-2">
        <Button disabled={!canPost || busy || invalid}>{t('Confirm', 'تأكيد')}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
          {t('Cancel', 'إلغاء')}
        </Button>
      </div>
    </form>
  );
}
