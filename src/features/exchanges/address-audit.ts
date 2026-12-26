// Totals for the audit of one Tron address, built from its public USDT transfers.

import type { TronTransferRow } from '../../../supabase/functions/_shared/tron';

export type AuditPeriod = 'day' | 'week' | 'month';

export interface AuditBucket {
  /** First day of the period as yyyy-mm-dd (yyyy-mm for a month), in the viewer's own time zone. */
  key: string;
  received: number;
  sent: number;
  receivedCount: number;
  sentCount: number;
}

export interface AuditCounterparty {
  address: string;
  received: number;
  sent: number;
  count: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

const add = (a: number, b: number) => Math.round((a + b) * 1e6) / 1e6;

/** Weeks start on Sunday. */
export function periodKey(iso: string, period: AuditPeriod): string {
  const d = new Date(iso);
  if (period === 'week') d.setDate(d.getDate() - d.getDay());
  const month = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  return period === 'month' ? month : `${month}-${pad(d.getDate())}`;
}

/** Newest period first. */
export function bucketTransfers(rows: TronTransferRow[], period: AuditPeriod): AuditBucket[] {
  const buckets = new Map<string, AuditBucket>();
  for (const row of rows) {
    if (!row.transfer_time) continue;
    const key = periodKey(row.transfer_time, period);
    const bucket = buckets.get(key) ?? { key, received: 0, sent: 0, receivedCount: 0, sentCount: 0 };
    if (row.direction === 'in') {
      bucket.received = add(bucket.received, row.amount);
      bucket.receivedCount += 1;
    } else {
      bucket.sent = add(bucket.sent, row.amount);
      bucket.sentCount += 1;
    }
    buckets.set(key, bucket);
  }
  return [...buckets.values()].sort((a, b) => b.key.localeCompare(a.key));
}

export function summarizeTransfers(rows: TronTransferRow[]) {
  const totals = { received: 0, sent: 0, receivedCount: 0, sentCount: 0, largestIn: 0, largestOut: 0, first: '', last: '' };
  for (const row of rows) {
    if (row.direction === 'in') {
      totals.received = add(totals.received, row.amount);
      totals.receivedCount += 1;
      totals.largestIn = Math.max(totals.largestIn, row.amount);
    } else {
      totals.sent = add(totals.sent, row.amount);
      totals.sentCount += 1;
      totals.largestOut = Math.max(totals.largestOut, row.amount);
    }
    const at = row.transfer_time;
    if (at && (!totals.first || at < totals.first)) totals.first = at;
    if (at && at > totals.last) totals.last = at;
  }
  return totals;
}

/** The other addresses, the ones with the most USDT moved first. */
export function topCounterparties(rows: TronTransferRow[], limit = 10): AuditCounterparty[] {
  const byAddress = new Map<string, AuditCounterparty>();
  for (const row of rows) {
    if (!row.counterparty) continue;
    const entry = byAddress.get(row.counterparty) ?? { address: row.counterparty, received: 0, sent: 0, count: 0 };
    if (row.direction === 'in') entry.received = add(entry.received, row.amount);
    else entry.sent = add(entry.sent, row.amount);
    entry.count += 1;
    byAddress.set(row.counterparty, entry);
  }
  return [...byAddress.values()].sort((a, b) => b.received + b.sent - (a.received + a.sent)).slice(0, limit);
}

export function transfersToCsv(rows: TronTransferRow[]): string {
  const lines = rows.map((r) => [r.transfer_time ?? '', r.direction === 'in' ? 'received' : 'sent', r.amount, r.counterparty ?? '', r.reference].join(','));
  return ['time_utc,direction,amount_usdt,other_address,transaction', ...lines].join('\n');
}
