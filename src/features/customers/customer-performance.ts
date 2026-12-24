import { documentStyles, header, sheetOpen, type ShareLang } from '@/features/customer/share/customerShareDocuments';
import { escapeHtml } from '@/features/stock/utils/loanStatementExport';

/** The periods a merchant can compare, in calendar months including the current one. */
export const PERFORMANCE_PERIODS = [2, 3, 4, 6, 12] as const;

export interface PerformanceEntry {
  ts: number;
  qar: number;
  /** Known on the merchant side only; the customer portal works in QAR. */
  usdt?: number;
}

export interface PerformanceMonth {
  /** First moment of the month, local time. */
  start: number;
  orders: number;
  qar: number;
  usdt: number;
  /** The month is still running, so it is not compared with a full one. */
  current: boolean;
  /** QAR volume change against the month before, in percent; null when there is nothing fair to compare. */
  change: number | null;
}

export interface CustomerPerformance {
  months: PerformanceMonth[];
  orders: number;
  qar: number;
  usdt: number;
}

/** One buyer's sales as entries. `ids` holds every record of that buyer. */
export function tradeEntries(
  trades: { ts: number; amountUSDT: number; sellPriceQAR: number; customerId: string; voided?: boolean }[],
  ids: Set<string>,
): PerformanceEntry[] {
  return trades
    .filter(tr => !tr.voided && ids.has(tr.customerId))
    .map(tr => ({ ts: tr.ts, qar: tr.amountUSDT * tr.sellPriceQAR, usdt: tr.amountUSDT }));
}

/** Volume month by month over the last `months` calendar months, oldest first. */
export function customerPerformance(entries: PerformanceEntry[], months: number, now: number): CustomerPerformance {
  const today = new Date(now);
  const monthStart = (back: number) => new Date(today.getFullYear(), today.getMonth() - back, 1).getTime();
  const totals = (from: number, to: number) => entries.reduce(
    (sum, e) => (e.ts >= from && e.ts < to
      ? { orders: sum.orders + 1, qar: sum.qar + e.qar, usdt: sum.usdt + (e.usdt ?? 0) }
      : sum),
    { orders: 0, qar: 0, usdt: 0 },
  );
  const rows = Array.from({ length: months }, (_, index): PerformanceMonth => {
    const back = months - 1 - index;
    const start = monthStart(back);
    const month = totals(start, monthStart(back - 1));
    const before = totals(monthStart(back + 1), start).qar;
    const current = back === 0;
    return { start, ...month, current, change: !current && before > 0 ? ((month.qar - before) / before) * 100 : null };
  });
  return {
    months: rows,
    orders: rows.reduce((sum, m) => sum + m.orders, 0),
    qar: rows.reduce((sum, m) => sum + m.qar, 0),
    usdt: rows.reduce((sum, m) => sum + m.usdt, 0),
  };
}

export const monthLabel = (ts: number, lang: ShareLang): string =>
  new Date(ts).toLocaleDateString(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { month: 'long', year: 'numeric' });

const num = (n: number) => `<bdi class="num">${Math.round(n).toLocaleString('en-US')}</bdi>`;

/**
 * The card a merchant sends to the buyer: their own volume and order counts only,
 * with no price, cost, profit or anyone else's figures.
 */
export function buildCustomerPerformanceHtml(data: CustomerPerformance, customerName: string, lang: ShareLang): string {
  const L = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const top = Math.max(1, ...data.months.map(m => m.qar));
  const QAR = L('QAR', 'ر.ق');
  const title = L('Trading volume', 'حجم التداول');
  const rows = data.months.map(m => {
    const change = m.change == null ? '' : `<bdi class="num">${m.change >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(m.change))}%</bdi>`;
    return `
      <div class="row">
        <div class="perf-main">
          <div class="row-date"><b>${monthLabel(m.start, lang)}${m.current ? ` <small>${L('(so far)', '(حتى الآن)')}</small>` : ''}</b>
            <span>${L('Orders', 'الطلبات')}: ${num(m.orders)} · ${num(m.usdt)} USDT</span></div>
          <div class="perf-bar"><i style="width:${(m.qar / top) * 100}%"></i></div>
        </div>
        <div class="perf-side"><div class="row-amt">${num(m.qar)}<small>${QAR}</small></div>
          <div class="perf-change ${m.change != null && m.change < 0 ? 'down' : 'up'}">${change}</div></div>
      </div>`;
  }).join('');

  return `<!doctype html>
<html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}">
<head><meta charset="utf-8" /><title>${title}</title>
<style>${documentStyles}
  .perf-main { flex: 1; min-width: 0; }
  .perf-bar { margin-top: 12px; height: 16px; border-radius: 999px; background: #edf1f4; overflow: hidden; }
  .perf-bar i { display: block; height: 100%; border-radius: 999px; background: var(--teal); }
  .perf-side { width: 270px; text-align: end; }
  .perf-change { margin-top: 6px; font-size: 24px; font-weight: 800; min-height: 30px; }
  .perf-change.up { color: var(--teal); }
  .perf-change.down { color: var(--coral); }
  .row-date small { font-size: 22px; color: var(--muted); font-weight: 700; }
</style></head>
<body>
${sheetOpen(lang)}
  ${header(lang, title, L(`Last ${data.months.length} months`, `آخر ${data.months.length} أشهر`))}

  <div class="who">
    <span>${L('Customer', 'العميل')}</span>
    <b>${escapeHtml(customerName)}</b>
  </div>

  <div class="hero paid">
    <div class="kicker">${L('Total volume', 'إجمالي الحجم')} · ${num(data.usdt)} USDT</div>
    <div class="amount"><b class="num">${Math.round(data.qar).toLocaleString('en-US')}</b><span>${QAR}</span></div>
    <div class="hero-foot">
      <div class="asof"><span>${L('Orders', 'الطلبات')}</span><b>${num(data.orders)}</b></div>
      <div class="asof"><span>${L('Average order', 'متوسط الطلب')}</span><b>${num(data.orders ? data.qar / data.orders : 0)} ${QAR}</b></div>
    </div>
  </div>

  <div class="section">
    <h3>${L('Month by month', 'شهرًا بشهر')}</h3>
    <div class="list">${rows}</div>
  </div>

  <div class="foot">${L('Changes compare each month with the one before it.', 'تقارن النسب كل شهر بالشهر الذي قبله.')}</div>
</div>
</body></html>`;
}
