import type { CustomerLoan, LoanRepayment } from '@/lib/tracker-helpers';

export interface PaymentRow {
  loan: CustomerLoan;
  repayment: LoanRepayment;
}

/** One physical payment: a single repayment, or every repayment sharing a batchId. */
export interface PaymentBatch {
  id: string;
  ts: number;
  total: number;
  rows: PaymentRow[];
}

/**
 * The opaque reference a buyer's statement carries for a payment: the
 * repayment id for a single row, or the shared batchId when one payment was
 * split across loans.
 */
export function findPaymentRowsByRef(rows: PaymentRow[], ref: string | null | undefined): PaymentRow[] {
  if (!ref) return [];
  return rows.filter(({ repayment }) => (
    repayment.batchId === ref || repayment.id === ref || `payment:${repayment.id}` === ref
  ));
}

/** Collapse repayment rows into one entry per physical payment. */
export function groupPaymentRows(rows: PaymentRow[]): PaymentBatch[] {
  const groups = new Map<string, PaymentBatch>();
  for (const row of rows) {
    const id = row.repayment.batchId || row.repayment.id;
    let group = groups.get(id);
    if (!group) {
      group = { id, ts: row.repayment.ts, total: 0, rows: [] };
      groups.set(id, group);
    }
    group.rows.push(row);
    group.total += Number(row.repayment.amount) || 0;
    group.ts = Math.min(group.ts, row.repayment.ts);
  }
  return Array.from(groups.values()).map(group => ({
    ...group,
    total: Math.round(group.total * 100) / 100,
  }));
}

/**
 * The repayments of the one payment whose total matches `amount` and whose
 * date is closest to `ts`. Returns null when nothing matches, or when two
 * equally close payments match -- the caller must not guess in that case.
 */
export function findPaymentBatch(
  rows: PaymentRow[],
  amount: number,
  ts: number,
  options: { tolerance?: number; maxDistanceMs?: number } = {},
): PaymentRow[] | null {
  const tolerance = options.tolerance ?? 0.01;
  const maxDistance = options.maxDistanceMs ?? 36 * 3600_000;
  const matches = groupPaymentRows(rows)
    .filter(group => Math.abs(group.total - amount) < tolerance)
    .map(group => ({ group, distance: Math.abs(group.ts - ts) }))
    .filter(({ distance }) => distance <= maxDistance)
    .sort((a, b) => a.distance - b.distance);
  if (matches.length === 0) return null;
  if (matches.length > 1 && Math.abs(matches[0].distance - matches[1].distance) < 1000) return null;
  return matches[0].group.rows;
}
