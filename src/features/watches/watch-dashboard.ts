import type { Deal } from './watch-deals';
import { reportingDay } from './watch-reports';

export type WatchPage = 'dashboard' | 'orders' | 'stock' | 'cash' | 'crm';
export function watchPage(path: string): WatchPage {
  const last = path.replace(/\/$/, '').split('/').pop();
  return last === 'orders' || last === 'stock' || last === 'cash' || last === 'crm' ? last : 'dashboard';
}

const cents = (n: number) => Math.round(n * 100);
export function watchPerformance(deals: Deal[], month: string) {
  const [y, m] = month.split('-').map(Number);
  const months = Array.from({ length: 6 }, (_, i) => ({
    key: new Date(Date.UTC(y, m - 6 + i, 1)).toISOString().slice(0, 7),
    revenue: 0,
    cost: 0,
    fees: 0,
    profit: 0,
    sold: 0,
    returns: 0,
    refundValue: 0,
  }));
  let outstanding = 0,
    payable = 0,
    awaiting = 0,
    stockCost = 0;
  const disposed = new Set(
    deals.filter((d) => !d.reversed_at && d.delivered_at && d.side === 'sell').map((d) => d.watch_id),
  );
  for (const d of deals) {
    if (!d.reversed_at) {
      const due = cents(d.total_qar) - cents(d.paid_qar);
      if (d.side === 'buy') {
        payable += due;
        if (d.delivered_at && !disposed.has(d.watch_id)) stockCost += cents(d.total_qar) + cents(d.fee_qar);
      } else {
        outstanding += due;
        if (!d.delivered_at) awaiting++;
      }
    }
    if (d.side !== 'sell' || !d.delivered_at) continue;
    for (const [time, sign] of [
      [d.delivered_at, 1],
      [d.reversed_at, -1],
    ] as const) {
      if (!time) continue;
      const period = months.find((row) => row.key === reportingDay(time).slice(0, 7));
      if (!period) continue;
      if (sign === 1) period.sold++;
      else {
        period.returns++;
        period.refundValue += cents(d.total_qar);
      }
      period.revenue += sign * cents(d.total_qar);
      period.cost += sign * cents(d.cost_qar ?? 0);
      period.fees += sign * cents(d.fee_qar);
      period.profit = period.revenue - period.cost - period.fees;
    }
  }
  return { months, period: months[5], stockCost, outstanding, payable, awaiting };
}
