import type { Deal } from './watch-deals';
import { reportingDay } from './watch-reports';

export function realized(d: Deal) {
  return d.side === 'sell' && d.delivered_at && !d.reversed_at ? d.profit_qar : null;
}
export const percent = (n: number | null, total: number) =>
  n == null || total <= 0 ? null : (n * 100) / total;
export const rateText = (rate: number | null) => (rate === null ? '—' : rate.toFixed(1) + '%');
export function ageDays(date?: string | null, until = reportingDay()) {
  if (!date || !Number.isFinite(Date.parse(date))) return null;
  const days = (Date.parse(reportingDay(until)) - Date.parse(reportingDay(date))) / 86400000;
  return days >= 0 ? days : null;
}
export const costOf = (d: Deal) =>
  d.side === 'buy' ? Math.round((d.total_qar + d.fee_qar) * 100) / 100 : d.cost_qar;
export function salesStats(rows: Deal[]) {
  const sold = rows.filter((d) => d.side === 'sell' && d.delivered_at && !d.reversed_at);
  const revenue = sold.reduce((sum, d) => sum + Math.round(d.total_qar * 100), 0) / 100;
  const profit = sold.some((d) => d.profit_qar == null)
    ? null
    : sold.reduce((sum, d) => sum + Math.round(d.profit_qar! * 100), 0) / 100;
  return { revenue, profit, margin: percent(profit, revenue), count: sold.length };
}
export type SortKey = 'recent' | 'profit' | 'margin' | 'due' | 'cost' | 'age';
export function rankDeal(d: Deal, key: SortKey) {
  switch (key) {
    case 'margin':
      return percent(realized(d), d.total_qar);
    case 'profit':
      return realized(d);
    case 'cost':
      return costOf(d);
    case 'due':
      return d.reversed_at ? null : Math.round((d.total_qar - d.paid_qar) * 100);
    case 'age':
      return d.delivered_at ? ageDays(d.delivered_at) : null;
    default:
      return Date.parse(d.deal_date);
  }
}
export function highest(a: number | null, b: number | null) {
  if (a === null) return b === null ? 0 : 1;
  return b === null ? -1 : b - a;
}
