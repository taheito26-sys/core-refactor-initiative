import { useSwapSteps } from './SwapSteps';
import { Watch } from 'lucide-react';
import { useState } from 'react';
import { useT } from '@/lib/i18n';
import { WatchLookup } from './WatchLookup';
import { fmt, qar, watchName } from './watch-deals';
import { costOf } from './watch-insights';
import { reportingDay } from './watch-reports';
import { demoCycles, demoBalances, swapQuote, type DemoData, type DemoSwapInput } from './demo-ledger';

const field = 'mt-1 w-full min-w-0 rounded-lg border bg-background p-2 text-sm font-normal';
export function DemoSwap({
  data,
  initial,
  place,
  save,
  cancel,
}: {
  data: DemoData;
  initial: string | null;
  place: (id: string) => string;
  save: (v: DemoSwapInput) => void;
  cancel: () => void;
}) {
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const available = demoCycles(data).filter(
    (c) => !c.order && c.item.status === 'in_stock' && c.item.current_location_id,
  );
  const { step, go, progress, controls } = useSwapSteps();
  const [id, setId] = useState(initial ?? '');
  const [from, setFrom] = useState('');
  const [destination, setDestination] = useState('');
  const [party, setParty] = useState('');
  const [incoming, setIncoming] = useState('');
  const [outgoing, setOutgoing] = useState('');
  const [rate, setRate] = useState('3.65');
  const [serial, setSerial] = useState('');
  const [watch, setWatch] = useState({ brand: '', model: '', reference: '' });
  const selected = available.find((c) => c.item.id === id);
  const origin = selected?.item.current_location_id;
  const locations = data.directory.locations.filter((l) => l.active);
  const example = available.find((c) => c.item.id === 'demo-5' && c.item.current_location_id === 'Dubai');
  if (!available.length)
    return (
      <section className="ch-card watch-panel">
        <p>
          {t('Receive a watch in Stock before starting a swap.', 'استلم ساعة في المخزون قبل بدء المبادلة.')}
        </p>
        <button onClick={cancel}>{t('Back', 'رجوع')}</button>
      </section>
    );
  const cost = selected ? costOf(selected.purchase)! : 0;
  const q = swapQuote(outgoing, incoming, rate),
    balance = demoBalances(data).USDT;
  const after = Number((balance + q.delta).toFixed(8));
  const ready =
    !!origin &&
    !!destination &&
    q.valid &&
    after >= 0 &&
    party.trim() &&
    watch.brand.trim() &&
    watch.model.trim();
  return (
    <form
      className="ch-card watch-panel wf-form space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (step < 2) {
          go(step + 1);
          return;
        }
        if (!ready || !origin) return;
        save({
          action: 'swap',
          watchId: id,
          origin,
          destination,
          party,
          date: reportingDay(),
          ...watch,
          serial,
          rate,
          outgoing,
          incoming,
        });
      }}
    >
      <div className="wd-line">
        <h2>{t('Swap watches', 'مبادلة الساعات')}</h2>
        <button type="button" onClick={cancel}>
          {t('Cancel', 'إلغاء')}
        </button>
      </div>
      {progress}
      {step === 0 && example && locations.some((l) => l.id === 'Doha') && (
        <button
          className="underline text-sm"
          type="button"
          onClick={() => {
            setFrom('Dubai');
            setId(example.item.id);
            setDestination('Doha');
            setParty('Atlas Watches');
            setIncoming('16000');
            setOutgoing('14000');
            setRate('3.65');
            setSerial('');
            setWatch({ brand: 'Rolex', model: 'GMT-Master II', reference: '126710BLNR' });
          }}
        >
          {t('Load example · Dubai to Doha', 'تحميل مثال · من دبي إلى الدوحة')}
        </button>
      )}
      <div className="lw-trade">
        <fieldset hidden={step !== 0} disabled={step !== 0} className="grid min-w-0 gap-3">
          <strong>
            <Watch size={20} />
            {t('Outgoing watch', 'الساعة المسلّمة')}
          </strong>
          <label>
            {t('Trading partner', 'الطرف الآخر')}
            <input
              className={field}
              name="party"
              required
              value={party}
              list="demo-partners"
              onChange={(e) => setParty(e.target.value)}
            />
          </label>
          <datalist id="demo-partners">
            {[...new Set(data.directory.contacts.filter((c) => c.active).map((c) => c.name))].map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <label>
            {t('Outgoing location', 'موقع التسليم')}
            <select
              className={field}
              value={from || origin || ''}
              onChange={(e) => {
                setFrom(e.target.value);
                setId('');
              }}
            >
              <option value="">{t('All locations', 'كل المواقع')}</option>
              {locations.map((l) => (
                <option value={l.id} key={l.id}>
                  {place(l.id)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Watch you give', 'الساعة المسلّمة')}
            <select className={field} required value={id} onChange={(e) => setId(e.target.value)}>
              <option value="">{t('Choose from stock', 'اختر من المخزون')}</option>
              {available
                .filter((c) => !from || c.item.current_location_id === from)
                .map(({ item }) => (
                  <option key={item.id} value={item.id}>
                    {place(item.current_location_id!)} · {watchName(item)}
                  </option>
                ))}
            </select>
          </label>
          {origin && (
            <p>
              {place(origin)} · {t('Cost', 'التكلفة')} {qar(cost)}
            </p>
          )}
          <label>
            {t('Outgoing value', 'قيمة الساعة المسلّمة')} · USDT
            <input
              name="outgoing"
              className={field}
              type="number"
              step="0.00000001"
              min="0.00000001"
              required
              value={outgoing}
              onChange={(e) => setOutgoing(e.target.value)}
            />
          </label>
        </fieldset>
        <fieldset hidden={step !== 1} disabled={step !== 1} className="grid min-w-0 gap-3">
          <strong>
            <Watch size={20} />
            {t('Watch you receive', 'الساعة المستلمة')}
          </strong>
          <WatchLookup value={watch} onChange={setWatch} />
          <label>
            {t('Serial number', 'الرقم التسلسلي')}
            <input className={field} value={serial} onChange={(e) => setSerial(e.target.value)} />
          </label>
          <label>
            {t('Receive at', 'مكان الاستلام')}
            <select
              className={field}
              required
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
            >
              <option value="">{t('Choose location', 'اختر الموقع')}</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {place(l.id)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Incoming value', 'قيمة الساعة المستلمة')} · USDT
            <input
              name="incoming"
              className={field}
              type="number"
              step="0.00000001"
              min="0.00000001"
              required
              value={incoming}
              onChange={(e) => setIncoming(e.target.value)}
            />
          </label>
          <label>
            QAR / USDT
            <input
              className={field}
              type="number"
              step="0.00000001"
              min="0.00000001"
              required
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
          </label>
        </fieldset>
      </div>
      {step === 1 && after < 0 && (
        <p role="alert">{t('Insufficient demo USDT', 'الرصيد التجريبي غير كافٍ')}</p>
      )}
      {step === 2 && q.valid && (
        <>
          <div className="lw-pair">
            <div>
              {origin && place(origin)}
              <strong>{selected && watchName(selected.item)}</strong>
              <bdi>{fmt(Number(outgoing))} USDT</bdi>
            </div>
            <div>
              {place(destination)}
              <strong>
                {watch.brand} {watch.model}
              </strong>
              <bdi>{fmt(Number(incoming))} USDT</bdi>
            </div>
          </div>
          <p>
            {party} · 1 USDT = {rate} QAR · {t('Original cost', 'التكلفة الأصلية')} {qar(cost)}
          </p>
          <div className="wf-summary" aria-live="polite">
            <h3>{t('Settlement', 'التسوية')}</h3>
            <div className="wd-line">
              {t('You give', 'تسلّم')}
              <bdi dir="ltr">{fmt(Number(outgoing))} USDT</bdi>
            </div>
            <div className="wd-line">
              {t('You take', 'تستلم')}
              <bdi dir="ltr">{fmt(Number(incoming))} USDT</bdi>
            </div>
            <strong>
              {q.delta < 0
                ? t('You pay', 'تدفع')
                : q.delta > 0
                  ? t('You receive', 'تستلم')
                  : t('Equal exchange', 'مبادلة متساوية')}{' '}
              · <bdi>{fmt(Math.abs(q.delta))} USDT</bdi>
            </strong>
            <div className="wd-line">
              {t('Demo USDT', 'رصيد تجريبي')}
              <bdi dir="ltr">
                {fmt(balance)} → {fmt(after)}
              </bdi>
            </div>
            <div className="wd-line">
              {t('Sale value', 'قيمة البيع')}
              <bdi>{qar(q.sale / 100)}</bdi>
            </div>
            {selected && (
              <div className="wd-line">
                {t('Realized profit', 'الربح المحقق')}
                <bdi>{qar(q.sale / 100 - cost)}</bdi>
              </div>
            )}
            <div className="wd-line">
              {t('New stock cost', 'تكلفة المخزون الجديد')}
              <bdi>{qar(q.cost / 100)}</bdi>
            </div>
            {selected && (
              <div className="wd-line">
                {t('Stock at cost after', 'تكلفة المخزون بعد المبادلة')}
                <bdi>
                  {qar(
                    demoCycles(data).reduce(
                      (n, c) =>
                        n + (c.purchase.delivered_at && !c.order?.delivered_at ? costOf(c.purchase)! : 0),
                      0,
                    ) -
                      cost +
                      q.cost / 100,
                  )}
                </bdi>
              </div>
            )}
            {after < 0 && <p role="alert">{t('Insufficient demo USDT', 'الرصيد التجريبي غير كافٍ')}</p>}
          </div>
          <p>
            {t(
              'Confirming records both handovers and settles the difference in demo USDT.',
              'التأكيد يسجل التسليم والاستلام ويسوّي الفرق بالرصيد التجريبي.',
            )}
          </p>
        </>
      )}
      {controls(
        t('Confirm demo swap', 'تأكيد المبادلة التجريبية'),
        step === 0 ? !origin || !party.trim() || !Number(outgoing) : !ready,
      )}
    </form>
  );
}
