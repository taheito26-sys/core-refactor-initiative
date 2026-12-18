import type { WatchItem, WatchLocation } from './watch-inventory';
import type { Deal } from './watch-deals';
import { ageDays, costOf, realized } from './watch-insights';
import { reportingDay } from './watch-reports';
import { supabase } from '@/integrations/supabase/client';

export const dashboardMoney = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
export type Contact = {
  id: string;
  kind: 'customer' | 'supplier';
  name: string;
  city: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  active: boolean;
  updated_at?: string;
};
export type Directory = { contacts: Contact[]; locations: WatchLocation[]; links: Record<string, string> };
export async function directoryRpc<T>(name: string, args: object = {}) {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw new Error(error.code === '23505' ? 'Duplicate record' : error.message);
  return data as T;
}
export function stockRows(items: WatchItem[], deals: Deal[], today = reportingDay()) {
  const buys = new Map(
    deals.filter((d) => d.side === 'buy' && !d.reversed_at && d.delivered_at).map((d) => [d.watch_id, d]),
  );
  const sold = new Set(
    deals.filter((d) => d.side === 'sell' && !d.reversed_at && d.delivered_at).map((d) => d.watch_id),
  );
  const reserved = new Set(
    deals.filter((d) => d.side === 'sell' && !d.reversed_at && !d.delivered_at).map((d) => d.watch_id),
  );
  return items
    .filter((w) => !sold.has(w.id) && w.status !== 'archived' && w.status !== 'sold')
    .map((w) => {
      const buy = buys.get(w.id);
      return {
        item: w,
        site: w.current_location_id ?? (w.status === 'in_transit' ? 'transit' : 'unknown'),
        cost: buy ? costOf(buy) : null,
        days: ageDays(buy?.delivered_at ?? w.acquisition_date, today),
        reserved: reserved.has(w.id),
      };
    });
}
export function capitalGroups(rows: ReturnType<typeof stockRows>) {
  const result = new Map<string, { site: string; count: number; value: number; missing: number }>();
  for (const row of rows) {
    const group = result.get(row.site) ?? { site: row.site, count: 0, value: 0, missing: 0 };
    group.count++;
    if (row.cost === null) group.missing++;
    else group.value += Math.round(row.cost * 100);
    result.set(row.site, group);
  }
  return [...result.values()].sort((a, b) => b.value - a.value);
}
export function profitLeaders(deals: Deal[], month: string) {
  return deals
    .filter((d) => realized(d) != null && reportingDay(d.delivered_at!).startsWith(month))
    .sort((a, b) => b.profit_qar! - a.profit_qar!);
}
export function sampleDirectory(deals: Deal[]): Directory {
  const contacts: Contact[] = [],
    links: Record<string, string> = {};
  const locations = [...new Set(deals.map((d) => d.location_id))].map((id) => ({
    id,
    name: id === 'Doha' ? 'Showroom' : 'Vault',
    city: id,
    country: null,
    active: true,
    location_type: id === 'Doha' ? 'store' : 'vault',
  }));
  for (const deal of deals) {
    const kind = deal.side === 'sell' ? 'customer' : 'supplier';
    const id = kind + deal.party;
    if (!contacts.some((c) => c.id === id))
      contacts.push({
        id,
        kind,
        name: deal.party,
        city: deal.location_id,
        phone: null,
        notes: null,
        email: null,
        active: true,
      });
    links[deal.id] = id;
  }
  return { contacts, links, locations };
}
