import type { Receipt, Deal } from './watch-deals';
import type { WatchItem, WatchLocation } from './watch-inventory';

export type Row = (string | number)[];
export type Report = {
  name: string;
  title: string;
  detail: string;
  ar: boolean;
  columns: string[];
  rows: Row[];
  totals: [string, number][];
};
export const reportingDay = (iso: string = new Date().toISOString()) =>
  iso.length === 10 ? iso : new Date(Date.parse(iso) + 3 * 3600000).toISOString().slice(0, 10);
const minor = (n: number) => Math.round(n * 100);
const labels = (ar: boolean) => (en: string, arabic: string) => (ar ? arabic : en);

export function buyerReport(
  data: Receipt[],
  merchant: string,
  month: string,
  ar: boolean,
  receiptId?: string,
): Report {
  const t = labels(ar);
  const selected = data.filter((r) => r.merchant === merchant && (!receiptId || r.id === receiptId));
  if (!selected.length || (!receiptId && !month)) throw Error('Unavailable');
  const entries: { day: string; info: string; action: string; original: string; delta: number }[] = [];
  for (const r of selected) {
    const info = [r.brand, r.model, r.reference, '#' + r.id.slice(0, 8)].filter(Boolean).join(' ');
    let due = 0;
    function add(date: string, action: string, delta: number, original = '') {
      entries.push({ day: reportingDay(date), info, action, original, delta });
      due += delta;
    }
    add(r.date, t('Purchase', 'شراء'), minor(r.total), r.price + ' ' + r.currency);
    if (r.tradeIn) add(r.date, t('Trade-in', 'مبادلة'), -minor(r.tradeIn));
    for (const p of r.receipts)
      add(
        p.date,
        t('Payment', 'دفعة') + ' #' + p.id.slice(0, 8),
        -minor(p.value),
        p.amount + ' ' + p.currency,
      );
    if (r.delivered) add(r.delivered, t('Delivered', 'تم التسليم'), 0);
    if (r.returned) {
      add(r.returned, t('Return', 'إرجاع'), -minor(r.total) + minor(r.tradeIn ?? 0));
      add(r.returned, t('Refund settled', 'تسوية الاسترداد'), -due);
    }
  }
  let opening = 0,
    closing = 0;
  const rows: Row[] = [];
  for (const e of entries.sort((a, b) => a.day.localeCompare(b.day))) {
    const period = e.day.slice(0, 7);
    if (!receiptId && period > month) continue;
    closing += e.delta;
    if (!receiptId && period < month) {
      opening = closing;
      continue;
    }
    rows.push([e.day, e.info, e.action, e.original, e.delta / 100, closing / 100]);
  }
  return {
    name: 'watch-' + (receiptId || month),
    title: receiptId ? t('Watch receipt', 'إيصال الساعة') : t('Monthly statement', 'كشف شهري'),
    detail: [merchant, receiptId || month, 'QAR · UTC+3'].join(' · '),
    ar,
    columns: [
      t('Date', 'التاريخ'),
      t('Watch', 'الساعة'),
      t('Activity', 'الحركة'),
      t('Original', 'الأصلي'),
      t('Change', 'التغير'),
      t('Balance', 'الرصيد'),
    ],
    rows,
    totals: [
      [t('Opening', 'الافتتاحي'), opening / 100],
      [t('Closing due', 'المتبقي'), closing / 100],
    ],
  };
}

export function marginReport(
  deals: Deal[],
  items: WatchItem[],
  locations: WatchLocation[],
  month: string,
  city: string,
  brand: string,
  ar: boolean,
  merchant: string,
): Report {
  const t = labels(ar);
  const rows: Row[] = [];
  let margin = 0,
    sales = 0;
  for (const d of deals) {
    if (d.side !== 'sell' || !d.delivered_at) continue;
    const watch = items.find((i) => i.id === d.watch_id);
    const place = locations.find((l) => l.id === d.location_id)?.city ?? d.location_id;
    if ((city && city !== place) || (brand && brand !== watch?.brand)) continue;
    const cost = minor(d.cost_qar ?? 0),
      fees = minor(d.fee_qar),
      value = minor(d.total_qar);
    for (const [date, sign] of [
      [d.delivered_at, 1],
      [d.reversed_at, -1],
    ] as const) {
      if (!date || reportingDay(date).slice(0, 7) !== month) continue;
      sales += sign * value;
      const profit = sign * (value - cost - fees);
      margin += profit;
      rows.push([
        reportingDay(date),
        sign === 1 ? t('Sale', 'بيع') : t('Return', 'إرجاع'),
        place,
        [watch?.brand, watch?.model, watch?.reference, '#' + d.id.slice(0, 8)].filter(Boolean).join(' '),
        (sign * value) / 100,
        (sign * cost) / 100,
        (sign * fees) / 100,
        profit / 100,
      ]);
    }
  }
  rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return {
    ar,
    name: 'watch-margin-' + month,
    title: t('Realized watch margin', 'ربح الساعات المحقق'),
    detail: [merchant, month, city, brand, 'QAR · UTC+3'].filter(Boolean).join(' · '),
    columns: [
      t('Date', 'التاريخ'),
      t('Event', 'الحركة'),
      t('City', 'المدينة'),
      t('Watch', 'الساعة'),
      t('Sales', 'المبيعات'),
      t('Cost', 'التكلفة'),
      t('Fees', 'الرسوم'),
      t('Margin', 'الربح'),
    ],
    rows,
    totals: [
      [t('Net sales', 'صافي المبيعات'), sales / 100],
      [t('Margin', 'الربح'), margin / 100],
    ],
  };
}

export type Reconciliation = {
  revision: number;
  checked: string;
  accounts: {
    source: string;
    currency: string;
    balance: number;
    held: number;
    journal: number | null;
    reserved: number | null;
    tracker: number | null;
  }[];
  journalGap: boolean;
  deals: string[];
  custody: string[];
  margin: number;
  unassigned: number;
  inTransit: number;
};
export function reconciliationIssues(
  check: Reconciliation,
  revision: number,
  matches: boolean,
  profit: number,
  ar: boolean,
) {
  const t = labels(ar);
  const issues: string[] = [];
  if (check.revision !== revision || !matches)
    issues.push(t('Refresh shared balances', 'حدّث الأرصدة المشتركة'));
  if (check.journalGap || !check.accounts.length) issues.push(t('Incomplete journal', 'سجل غير مكتمل'));
  for (const a of check.accounts)
    if (a.balance !== a.tracker || a.balance !== a.journal || a.held !== a.reserved)
      issues.push(t('Balance mismatch', 'اختلاف الرصيد') + ' · ' + a.source);
  if (check.deals.length)
    issues.push(t('Settlement mismatch', 'اختلاف التسوية') + ' · ' + check.deals.join(', '));
  if (check.custody.length)
    issues.push(t('Custody mismatch', 'اختلاف العهدة') + ' · ' + check.custody.join(', '));
  if (minor(check.margin) !== minor(profit)) issues.push(t('Margin mismatch', 'اختلاف الربح'));
  return issues;
}
