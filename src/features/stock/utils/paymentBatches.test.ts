import { describe, expect, it } from 'vitest';
import type { CustomerLoan } from '@/lib/tracker-helpers';
import { findPaymentBatch, findPaymentRowsByRef, groupPaymentRows } from './paymentBatches';

const T = Date.UTC(2026, 10, 30, 12, 0, 0);

const loan = (id: string, repayments: CustomerLoan['repayments']): CustomerLoan => ({
  id, customerId: 'c1', ts: T - 1000, principal: 1000, currency: 'QAR', repayments, status: 'open', createdAt: T - 1000,
});

describe('groupPaymentRows', () => {
  it('shows one payment when a batch was split across several loans', () => {
    const rows = [
      { loan: loan('l1', []), repayment: { id: 'r1', ts: T, amount: 30, batchId: 'B' } },
      { loan: loan('l2', []), repayment: { id: 'r2', ts: T, amount: 20, batchId: 'B' } },
      { loan: loan('l3', []), repayment: { id: 'r3', ts: T + 500, amount: 10 } },
    ];
    const groups = groupPaymentRows(rows);
    expect(groups).toHaveLength(2);
    expect(groups.find(g => g.id === 'B')).toMatchObject({ total: 50, ts: T });
    expect(groups.find(g => g.id === 'r3')).toMatchObject({ total: 10, ts: T + 500 });
  });
});

describe('findPaymentBatch', () => {
  it('matches the 50K split across loans even when another 50K payment is on the same day', () => {
    const split = [
      { loan: loan('l1', []), repayment: { id: 'r1', ts: T, amount: 30_000, batchId: 'B' } },
      { loan: loan('l2', []), repayment: { id: 'r2', ts: T, amount: 20_000, batchId: 'B' } },
    ];
    const other = [
      { loan: loan('l3', []), repayment: { id: 'r3', ts: T + 2 * 3600_000, amount: 50_000, batchId: 'C' } },
    ];
    expect(findPaymentBatch([...split, ...other], 50_000, T)?.map(x => x.repayment.id)).toEqual(['r1', 'r2']);
  });

  it('does not guess between two equally close payments', () => {
    const rows = [
      { loan: loan('l1', []), repayment: { id: 'r1', ts: T, amount: 50_000, batchId: 'B' } },
      { loan: loan('l2', []), repayment: { id: 'r2', ts: T, amount: 50_000, batchId: 'C' } },
    ];
    expect(findPaymentBatch(rows, 50_000, T)).toBeNull();
  });

  it('ignores payments outside the date window', () => {
    const rows = [{ loan: loan('l1', []), repayment: { id: 'r1', ts: T - 40 * 3600_000, amount: 50_000 } }];
    expect(findPaymentBatch(rows, 50_000, T)).toBeNull();
  });
});

describe('findPaymentRowsByRef', () => {
  it('finds a batch, a single repayment id, and a statement entry id', () => {
    const rows = [
      { loan: loan('l1', []), repayment: { id: 'r1', ts: T, amount: 30, batchId: 'B' } },
      { loan: loan('l2', []), repayment: { id: 'r2', ts: T, amount: 20, batchId: 'B' } },
      { loan: loan('l3', []), repayment: { id: 'r3', ts: T, amount: 10 } },
    ];
    expect(findPaymentRowsByRef(rows, 'B')).toHaveLength(2);
    expect(findPaymentRowsByRef(rows, 'r3').map(x => x.repayment.id)).toEqual(['r3']);
    expect(findPaymentRowsByRef(rows, 'payment:r3').map(x => x.repayment.id)).toEqual(['r3']);
    expect(findPaymentRowsByRef(rows, null)).toEqual([]);
  });
});
