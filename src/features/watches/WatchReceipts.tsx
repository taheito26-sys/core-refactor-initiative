import { useState } from 'react';
import { WatchExport, WatchReport } from './WatchReport';
import { reportingDay, buyerReport } from './watch-reports';
import { Search, Watch, Store } from 'lucide-react';
import type { Receipt } from './watch-deals';
import { useT } from '@/lib/i18n';
import { fmt, qar, readReceipts } from './watch-deals';

export function WatchReceipts({ data, statement }: { data: Receipt[]; statement: boolean }) {
  const ar = useT().isRTL;
  const [month, setMonth] = useState(() => reportingDay().slice(0, 7));
  const [choice, setChoice] = useState('');
  const [search, setSearch] = useState('');
  const merchants = [...new Set(data.map((r) => r.merchant))];
  const merchant = merchants.includes(choice) ? choice : merchants[0];
  const history = data.filter(
    (r) =>
      r.merchant === merchant &&
      [r.brand, r.model, r.reference, r.id].join(' ').toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <section className="space-y-3">
      <div className="ch-card watch-panel">
        <div className="watch-filters">
          <label>
            <span>
              <Store />
              {ar ? 'التاجر' : 'Merchant'}
            </span>
            <select value={merchant} onChange={(e) => setChoice(e.target.value)}>
              {merchants.map((id) => (
                <option key={id}>{id}</option>
              ))}
            </select>
          </label>
          {statement ? (
            <label>
              <span>{ar ? 'شهر الكشف' : 'Month'}</span>
              <input type="month" dir="ltr" value={month} onChange={(e) => setMonth(e.target.value)} />
            </label>
          ) : (
            <label>
              <span>
                <Search />
                {ar ? 'البحث' : 'Search'}
              </span>
              <input
                type="search"
                placeholder={ar ? 'الماركة أو المرجع' : 'Brand or reference'}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          )}
        </div>
        {statement && month && (
          <WatchReport
            report={buyerReport(data, merchant, month, ar)}
            getReport={async () => buyerReport(await readReceipts(), merchant, month, ar)}
          />
        )}
      </div>
      {!statement && (
        <>
          {!history.length && <p>{ar ? 'لا توجد نتائج' : 'No matches'}</p>}
          {history.map((r) => (
            <article key={r.id} className="ch-card watch-panel break-words text-sm">
              <div className="watch-name">
                <span className="cs-av">
                  <Watch size={21} />
                </span>
                <div className="min-w-0">
                  <strong>
                    <bdi>
                      {r.brand} {r.model}
                    </bdi>
                  </strong>
                  <div className="text-xs text-muted-foreground">
                    <bdi>{r.reference}</bdi> · <bdi dir="ltr">#{r.id.slice(0, 8)}</bdi>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <bdi dir="ltr" className="font-bold">
                  {fmt(r.price)} {r.currency}
                </bdi>
                <span className="watch-status">
                  {r.returned
                    ? ar
                      ? 'تم الإرجاع'
                      : 'Returned'
                    : r.delivered
                      ? ar
                        ? 'تم التسليم'
                        : 'Delivered'
                      : ar
                        ? 'بانتظار التسليم'
                        : 'Awaiting handover'}{' '}
                  · <bdi>{r.date}</bdi>
                </span>
              </div>
              <div className="watch-payment">
                {r.returned ? (
                  ar ? (
                    'تمت تسوية الإرجاع'
                  ) : (
                    'Return settled'
                  )
                ) : (
                  <>
                    <div className="watch-amounts">
                      <div>
                        {ar ? 'المدفوع' : 'Paid'}
                        <bdi dir="ltr">{qar(r.paid)}</bdi>
                      </div>
                      <div>
                        {ar ? 'المتبقي' : 'Due'}
                        <bdi dir="ltr" className={r.total > r.paid ? 'watch-due' : ''}>
                          {qar(r.total - r.paid)}
                        </bdi>
                      </div>
                    </div>
                    <div className="ch-track mt-3" aria-hidden>
                      <i
                        style={{
                          width: (r.total ? Math.max(0, Math.min(100, (r.paid / r.total) * 100)) : 0) + '%',
                        }}
                      />
                    </div>
                  </>
                )}
                {!!r.tradeIn && (
                  <div className="mt-2 text-xs">
                    {ar ? 'قيمة المبادلة' : 'Trade-in credit'} <bdi dir="ltr">{qar(r.tradeIn)}</bdi>
                  </div>
                )}
              </div>
              {r.receipts.map((p) => (
                <div key={p.id} className="watch-leg">
                  <span>
                    {r.returned ? (ar ? 'تم رد الدفعة' : 'Refunded receipt') : ar ? 'إيصال' : 'Receipt'}{' '}
                    <bdi dir="ltr">#{p.id.slice(0, 8)}</bdi> · <bdi>{reportingDay(p.date)}</bdi>
                  </span>
                  <bdi>
                    {fmt(p.amount)} {p.currency} · {qar(p.value)}
                  </bdi>
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                <span>
                  {ar ? 'إيصال الساعة' : 'Watch receipt'}{' '}
                  {r.returned ? reportingDay(r.returned) : r.delivered ? reportingDay(r.delivered) : ''}
                </span>
                <WatchExport
                  getReport={async () => buyerReport(await readReceipts(), merchant, '', ar, r.id)}
                />
              </div>
            </article>
          ))}
        </>
      )}{' '}
    </section>
  );
}
