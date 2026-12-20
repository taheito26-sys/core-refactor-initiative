import { fmtPrice, fmtTotal, type kpiFor } from '@/lib/tracker-helpers';
import { MASK } from './hide-net-profit';
import type { KpiOption } from './kpi-catalog';

type Stats = ReturnType<typeof kpiFor>;
type Balance = { currency: string; remaining: number };

export function trackerKpis(ar: boolean, money: (n: number) => string, hidden: boolean,
  week: Stats, month: Stats, last30: Stats, stock: number, cost: number, cash: number,
  loans: { lead?: Balance; others: Balance[]; debtorCount: number; openCount: number }) {
  const L = (en: string, arabic: string) => ar ? arabic : en;
  const options: KpiOption[] = [];
  let group = L('Trading', 'التداول');
  function add(id: string, label: string, value: string, sub?: string) {
    options.push({ id: 'tracker:' + id, group, label, value, sub });
  }
  for (const [suffix, period, d] of [
    ['Month', L('this month', 'هذا الشهر'), month],
    ['7', L('7 days', '٧ أيام'), week],
    ['30', L('30 days', '٣٠ يوماً'), last30],
  ] as const) {
    group = L('Trading', 'التداول') + ' · ' + period;
    const label = (en: string, arabic: string) => L(en, arabic) + ' · ' + period;
    add('trades' + suffix, label('Trades', 'الصفقات'), String(d.count));
    add('revenue' + suffix, label('Revenue', 'الإيرادات'), money(d.rev));
    add('profit' + suffix, label('Net profit', 'صافي الربح'), hidden ? MASK : money(d.net));
    add('volume' + suffix, label('USDT sold', 'مبيعات USDT'), fmtTotal(d.qty), 'USDT');
    add('margin' + suffix, label('Avg margin', 'متوسط الهامش'), hidden ? MASK : fmtPrice(d.avgMgn) + '%');
    add('fees' + suffix, label('Fees', 'الرسوم'), money(d.fee));
    add('average' + suffix, label('Avg trade', 'متوسط الصفقة'), d.count ? money(d.rev / d.count) : '—');
  }
  group = L('Balances and credit', 'الأرصدة والائتمان');
  add('stock', L('USDT in stock', 'مخزون USDT'), fmtTotal(stock), 'USDT');
  add('stockCost', L('Stock cost', 'تكلفة المخزون'), money(cost));
  add('cash', L('Cash (QAR accounts)', 'نقد حسابات الريال'), money(cash));
  const balance = (b: Balance) => fmtTotal(b.remaining) + ' ' + b.currency;
  add('loans', L('Customer loans owed', 'قروض العملاء المستحقة'), loans.lead ? balance(loans.lead) : '0', loans.others.map(balance).join(' · '));
  add('debtors', L('Customers owing money', 'العملاء المدينون'), String(loans.debtorCount));
  add('openLoans', L('Open loans', 'القروض المفتوحة'), String(loans.openCount));
  return options;
}
