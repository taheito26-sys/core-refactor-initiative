import { dashboardMoney as money } from './watch-directory';
import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Users, Truck, MapPin, Plus, SlidersHorizontal, ChevronDown } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { type Deal } from './watch-deals';
import type { WatchItem, WatchLocation } from './watch-inventory';
import { demoBase } from './watch-demo';
import { stockRows, type Contact, type Directory } from './watch-directory';
import { salesStats, rateText } from './watch-insights';

type Kind = Contact['kind'] | 'location';
type Entry = Contact | WatchLocation;
export function WatchCrm({
  directory,
  deals,
  items,
  saveRecord,
  reload,
  base,
}: {
  directory: Directory;
  deals: Deal[];
  items: WatchItem[];
  saveRecord: (args: object, link: boolean) => Promise<string>;
  reload?: () => Promise<void>;
  base: string;
}) {
  const ar = useT().isRTL,
    t = (en: string, arabic: string) => (ar ? arabic : en);
  const [params, setParams] = useSearchParams();
  const kind: Kind =
    params.get('kind') === 'location'
      ? 'location'
      : params.get('kind') === 'supplier'
        ? 'supplier'
        : 'customer';
  const selected = params.get('id');
  const location = kind === 'location',
    customer = kind === 'customer';
  const filters = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState(''),
    [archived, setArchived] = useState(() =>
      [...directory.contacts, ...directory.locations].some((e) => e.id === selected && !e.active),
    );
  const [editing, setEditing] = useState<Entry | 'new' | null>(null);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const { contacts, links, locations } = directory;
  const entries: Entry[] = location ? locations : contacts.filter((c) => c.kind === kind);
  const filtered = entries
    .filter(
      (e) =>
        e.active !== archived &&
        [e.name, e.city, 'phone' in e ? e.phone : e.country, 'email' in e ? e.email : '']
          .join(' ')
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
  const live = deals.filter((d) => !d.reversed_at);
  const inventory = stockRows(items, deals);
  const watchById = new Map(items.map((w) => [w.id, w]));
  const unlinked = live.filter((d) => !links[d.id] && d.side === (customer ? 'sell' : 'buy'));
  const action = customer
    ? t('New customer', 'عميل جديد')
    : location
      ? t('New location', 'موقع جديد')
      : t('New supplier', 'مورّد جديد');
  const types = [
    ['store', t('Store', 'متجر')],
    ['vault', t('Vault', 'خزنة')],
    ['supplier', t('Supplier', 'مورّد')],
    ['courier', t('Courier', 'ناقل')],
    ['customer', t('Customer', 'عميل')],
    ['other', t('Other', 'أخرى')],
  ];
  const edit = editing && editing !== 'new' ? editing : null;
  function start(e: typeof editing) {
    setEditing(e);
    setError('');
    setNotice('');
    document.querySelector('.wc-tabs')?.scrollIntoView?.({ block: 'start' });
  }
  async function mutate(args: object, link = false) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const id = await saveRecord(link ? args : { entry: { ...args, kind } }, link);
      setEditing(null);
      setQuery('');
      setArchived(false);
      setParams(id ? { kind, id } : { kind }, { replace: true });
      await reload?.();
      setNotice(t('Saved', 'تم الحفظ'));
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      setError(
        message.includes('Duplicate')
          ? t('A matching record already exists.', 'السجل موجود مسبقاً.')
          : message.includes('still in use')
            ? t(
                'Move the watches and complete open deliveries before archiving.',
                'انقل الساعات وأكمل عمليات التسليم قبل الأرشفة.',
              )
            : t('Could not save. Refresh and check the record.', 'تعذر الحفظ. حدّث الصفحة وتحقق من البيانات.'),
      );
    } finally {
      setBusy(false);
    }
  }
  const ids = new Set(filtered.map((e) => e.id));
  const relevant = live.filter((d) => ids.has(location ? d.location_id : links[d.id]));
  const outstanding = relevant.reduce((n, d) => n + d.total_qar - d.paid_qar, 0);
  const volume = relevant.reduce((n, d) => n + d.total_qar, 0);
  return (
    <>
      <section className="ch-card watch-panel wc">
        <div className="wc-tabs">
          {(
            [
              ['customer', t('Customers', 'العملاء'), Users],
              ['supplier', t('Suppliers', 'المورّدون'), Truck],
              ['location', t('Locations', 'المواقع'), MapPin],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              disabled={busy}
              aria-pressed={key === kind}
              onClick={() => {
                setParams({ kind: key });
                setQuery('');
                setArchived(false);
                start(null);
              }}
            >
              <Icon size={17} />
              {label}
              <small>
                {
                  (key === 'location' ? locations : contacts.filter((c) => c.kind === key)).filter(
                    (e) => e.active,
                  ).length
                }
              </small>
            </button>
          ))}
        </div>
        {editing ? (
          <form
            className="wc-form"
            onSubmit={(e) => {
              e.preventDefault();
              const fields = Object.fromEntries(new FormData(e.currentTarget));
              void mutate({ ...edit, ...fields, active: true });
            }}
          >
            <h2>{edit ? t('Edit details', 'تعديل البيانات') : action}</h2>
            <label>
              {t('Name', 'الاسم')}
              <input name="name" required maxLength={180} defaultValue={edit?.name} />
            </label>
            <label>
              {t('City', 'المدينة')}
              <input name="city" required={location} maxLength={120} defaultValue={edit?.city ?? ''} />
            </label>
            {location ? (
              <>
                <label>
                  {t('Country', 'البلد')}
                  <input
                    name="country"
                    maxLength={120}
                    defaultValue={edit && 'country' in edit ? (edit.country ?? '') : ''}
                  />
                </label>
                <label>
                  {t('Type', 'النوع')}
                  <select
                    name="location_type"
                    defaultValue={edit && 'location_type' in edit ? edit.location_type : 'store'}
                  >
                    {types.map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : (
              <>
                <label>
                  {t('Phone', 'الهاتف')}
                  <input
                    name="phone"
                    type="tel"
                    dir="ltr"
                    maxLength={50}
                    defaultValue={edit && 'phone' in edit ? (edit.phone ?? '') : ''}
                  />
                </label>
                <label>
                  {t('Email', 'البريد الإلكتروني')}
                  <input
                    name="email"
                    type="email"
                    dir="ltr"
                    maxLength={254}
                    defaultValue={edit && 'email' in edit ? (edit.email ?? '') : ''}
                  />
                </label>
                <label>
                  {t('Private notes', 'ملاحظات خاصة')}
                  <textarea
                    name="notes"
                    maxLength={2000}
                    defaultValue={edit && 'notes' in edit ? (edit.notes ?? '') : ''}
                  />
                </label>
                <small>
                  {t(
                    'Private to your business. No portal login or receipt sharing is created.',
                    'خاص بنشاطك. لا يُنشئ حساب دخول ولا يشارك الإيصالات.',
                  )}
                </small>
              </>
            )}
            <div className="wd-line">
              <Button disabled={busy}>{t('Save', 'حفظ')}</Button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => start(null)}>
                {t('Cancel', 'إلغاء')}
              </Button>
            </div>
          </form>
        ) : (
          <>
            <div className="lw-lookup">
              <input
                type="search"
                aria-label={t('Search names, cities or phone numbers', 'البحث بالاسم أو المدينة أو الهاتف')}
                placeholder={
                  location
                    ? t('Search locations', 'بحث المواقع')
                    : customer
                      ? t('Search customers', 'بحث العملاء')
                      : t('Search suppliers', 'بحث الموردين')
                }
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button
                className="lw-filter"
                onClick={() => filters.current?.showModal()}
                aria-label={t('Filter records', 'تصفية السجلات')}
                data-active={archived}
              >
                <SlidersHorizontal size={18} />
              </button>
              <Button disabled={busy} aria-label={action} title={action} onClick={() => start('new')}>
                <Plus size={19} />
                <span>{action}</span>
              </Button>
            </div>
            <dialog ref={filters} className="lw-sheet" aria-label={t('Filter records', 'تصفية السجلات')}>
              <div className="grid gap-4">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
                  {t('Show archived', 'عرض المؤرشف')}
                </label>
                <button className="wf-primary" onClick={() => filters.current?.close()}>
                  {t('Done', 'تم')}
                </button>
              </div>
            </dialog>
            {archived && (
              <button onClick={() => setArchived(false)}>
                {t('Archived', 'المؤرشف')} · {filtered.length} ×
              </button>
            )}
            <div className="wi-totals">
              <div className="wd-line">
                <span>
                  {location
                    ? t('Deal volume', 'حجم الصفقات')
                    : customer
                      ? t('Revenue', 'الإيرادات')
                      : t('Purchases', 'المشتريات')}{' '}
                  <small>{relevant.length} {t('orders', 'طلبات')}</small>
                </span>
                <bdi dir="ltr">{money(volume)} QAR</bdi>
              </div>
              <div className="wd-line">
                <span>
                  {location
                    ? t('Open balances', 'الأرصدة المستحقة')
                    : customer
                      ? t('To collect', 'للتحصيل')
                      : t('To pay', 'للدفع')}
                </span>
                <bdi dir="ltr">{money(outstanding)} QAR</bdi>
              </div>
            </div>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
      </section>
      {!editing && (
        <>
          {!location && !archived && !!unlinked.length && (
            <details className="ch-card watch-panel wc">
              <summary>
                {t('Unlinked deals', 'صفقات غير مرتبطة')} · {unlinked.length}
                <ChevronDown size={16} />
              </summary>
              <small>
                {t(
                  'Choose a saved contact for each deal. Original names and receipts stay unchanged.',
                  'اختر جهة اتصال لكل صفقة. لن تتغير الأسماء الأصلية أو الإيصالات.',
                )}
              </small>
              {unlinked.map((d) => (
                <form
                  key={d.id}
                  className="wc-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void mutate({ deal: d.id, contact: new FormData(e.currentTarget).get('contact') }, true);
                  }}
                >
                  <strong>
                    {d.party} · {d.deal_date} · {money(d.total_qar)} QAR
                  </strong>
                  <select required name="contact" aria-label={d.party} defaultValue="">
                    <option value="">{t('Choose contact', 'اختر جهة اتصال')}</option>
                    {contacts
                      .filter((c) => c.kind === kind && c.active)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.phone}
                        </option>
                      ))}
                  </select>
                  <Button disabled={busy}>{t('Link deal', 'ربط الصفقة')}</Button>
                </form>
              ))}
            </details>
          )}
          {!filtered.length && <p>{t('No matching records.', 'لا توجد سجلات مطابقة.')}</p>}
          {filtered.map((entry) => {
            const rows = relevant.filter((d) =>
              location ? d.location_id === entry.id : links[d.id] === entry.id,
            );
            const bought = new Set(rows.filter((d) => d.side === 'buy').map((d) => d.watch_id));
            const stock = inventory.filter((r) => (location ? r.site === entry.id : bought.has(r.item.id)));
            const stats = salesStats(kind === 'supplier' ? live.filter((d) => bought.has(d.watch_id)) : rows);
            const due = rows.reduce((n, d) => n + d.total_qar - d.paid_qar, 0);
            const capital = stock.reduce((n, r) => n + (r.cost ?? 0), 0);
            const last = rows
              .map((d) => d.deal_date)
              .sort()
              .pop();
            return (
              <details key={entry.id} open={entry.id === selected} className="ch-card watch-panel wc">
                <summary className="wc-summary">
                  <span>
                    <strong>{entry.name}</strong>
                    <small>
                      {[
                        entry.city,
                        'phone' in entry ? entry.phone : types.find((x) => x[0] === entry.location_type)?.[1],
                        last,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </span>
                  <ChevronDown size={17} />
                  <span className="wi-metrics">
                    {[
                      [
                        customer ? t('Revenue', 'الإيراد') : t('Stock cost', 'تكلفة المخزون'),
                        money(customer ? stats.revenue : capital),
                      ],
                      [
                        kind === 'supplier' ? t('Resale profit', 'ربح البيع') : t('Profit', 'الربح'),
                        stats.profit == null ? '—' : money(stats.profit),
                      ],
                      [t('Due', 'المستحق'), money(due)],
                    ].map(([k, v]) => (
                      <span key={k} data-negative={String(v).startsWith('-')}>
                        <small>{k}</small>
                        <bdi dir="ltr">{v}</bdi>
                      </span>
                    ))}
                  </span>
                  <span className="wd-line">
                    <small>
                      QAR · {t('Deals', 'الصفقات')} {rows.length} · {t('Margin', 'الهامش')}{' '}
                      {rateText(stats.margin)}
                    </small>
                    {!customer && (
                      <small>
                        {t('In stock', 'بالمخزون')} · {stock.length}
                      </small>
                    )}
                  </span>
                </summary>
                {'email' in entry ? (
                  <>
                    <p dir="auto">{entry.email}</p>
                    <p>{entry.notes}</p>
                  </>
                ) : (
                  <p>{entry.country}</p>
                )}
                <div className="wd-line">
                  {entry.active && (
                    <Button disabled={busy} onClick={() => start(entry)}>
                      {t('Edit', 'تعديل')}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void mutate({ ...entry, active: !entry.active })}
                  >
                    {entry.active ? t('Archive', 'أرشفة') : t('Restore', 'استعادة')}
                  </Button>
                </div>
                {entry.active &&
                  !location &&
                  (!customer || inventory.some((r) => !r.reserved && r.item.status === 'in_stock')) && (
                    <Link
                      className="wf-primary"
                      to={
                        base +
                        (customer ? '/orders?new=sell' : '/stock?new=buy') +
                        '&contact=' +
                        encodeURIComponent(entry.id)
                      }
                    >
                      {customer
                        ? t('Sell to customer', 'بيع للعميل')
                        : t('Buy from supplier', 'شراء من المورّد')}
                    </Link>
                  )}
                {stock.map((r) => (
                  <Link
                    className="wd-line wc-line"
                    key={r.item.id}
                    to={base + '/stock?watch=' + encodeURIComponent(r.item.id)}
                  >
                    {r.item.brand} {r.item.model}
                    <bdi>{r.cost == null ? '—' : money(r.cost) + ' QAR'}</bdi>
                  </Link>
                ))}
                {rows.map((d) => {
                  const w = watchById.get(d.watch_id);
                  const sale =
                    base === demoBase && d.side === 'buy'
                      ? live.find((x) => x.side === 'sell' && x.watch_id === d.watch_id)
                      : undefined;
                  return (
                    <Link
                      key={d.id}
                      className="wd-line wc-line"
                      to={base + (sale || d.side === 'sell' ? '/orders' : '/stock') + '?q=' + (sale ?? d).id}
                    >
                      <span>
                        {d.side === 'sell' ? t('Sale', 'بيع') : t('Purchase', 'شراء')} · {w?.model} ·{' '}
                        {d.deal_date}
                      </span>
                      <bdi>{money(d.total_qar)} QAR</bdi>
                    </Link>
                  );
                })}
              </details>
            );
          })}
        </>
      )}
    </>
  );
}
