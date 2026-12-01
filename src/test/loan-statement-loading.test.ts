import { describe, expect, it, vi } from 'vitest';
import { buildLoanStatementResponse, loadStatementState, type StatementState } from '../../supabase/functions/_shared/buildLoanStatement.ts';
import { eventsFromPublicStatement } from '@/features/stock/utils/accountHistory';

const state: StatementState = {
  customers: [{ id: 'c1', name: 'Buyer' }],
  customerLoans: [{
    id: 'l1', customerId: 'c1', currency: 'QAR', principal: 100, ts: 1, createdAt: 1, status: 'open',
    repayments: [{ id: 'r1', ts: 2, amount: 40, batchId: 'b1', note: 'x' }],
  }],
  trades: [],
};

function fakeClient() {
  const reads: string[] = [];
  const builder = (table: string, columns?: string) => {
    const b: Record<string, unknown> = {
      select: (cols: string) => builder(table, cols),
      eq: () => b, in: () => b, is: () => b,
      maybeSingle: async () => {
        if (table === 'tracker_snapshots') reads.push(columns ?? '');
        return { data: table === 'tracker_snapshots' ? state : null, error: null };
      },
      then: (resolve: (v: unknown) => void) => resolve({ data: [], error: null }),
    };
    return b;
  };
  return { client: { from: (t: string) => builder(t) }, reads };
}

describe('buyer statement loading', () => {
  it('reads only the parts of the tracker snapshot it needs', async () => {
    const { client, reads } = fakeClient();
    await loadStatementState(client, 'm1');
    expect(reads).toHaveLength(1);
    expect(reads[0]).toContain('state->customerLoans');
    expect(reads[0]).not.toBe('state');
  });

  it('shares one snapshot read between links to the same merchant and builds each statement', async () => {
    const { client, reads } = fakeClient();
    const snapshots = new Map<string, Promise<StatementState | null>>();
    const links = [
      { user_id: 'm1', customer_id: 'c1', currency: 'QAR' },
      { user_id: 'm1', customer_id: 'c1', currency: 'QAR' },
    ];
    const built = await Promise.all(links.map(l => buildLoanStatementResponse(client, l, false, { snapshots })));
    expect(reads).toHaveLength(1);
    for (const s of built) {
      expect(s?.outstanding).toBe(60);
      expect(s?.payments).toHaveLength(1);
      expect(s?.payments[0].amount).toBe(40);
    }
  });

  it('does not calculate other buyers or currencies while keeping duplicate buyer records', async () => {
    const { client } = fakeClient();
    const spy = vi.spyOn(await import('@/features/stock/utils/loanStatement'), 'buildBuyerStatements');
    const buyerLoan = (state.customerLoans as object[])[0];
    const originalCustomers = state.customers;
    const originalLoans = state.customerLoans;
    state.customers = [{ id: 'c1', name: 'Buyer' }, { id: 'duplicate', name: 'Buyer' }, { id: 'other', name: 'Other' }];
    state.customerLoans = [buyerLoan,
      { ...buyerLoan, id: 'l2', customerId: 'duplicate' },
      { ...buyerLoan, id: 'l3', customerId: 'other' },
      { ...buyerLoan, id: 'l4', currency: 'EGP' },
    ];
    try {
      const result = await buildLoanStatementResponse(client, { user_id: 'm1', customer_id: 'c1', currency: 'QAR' }, false);
      expect(result?.totalLoaned).toBe(200);
      expect(result?.outstanding).toBe(120);
      expect(spy).toHaveBeenCalledWith(expect.objectContaining({
        loans: expect.arrayContaining([expect.objectContaining({ id: 'l1' }), expect.objectContaining({ id: 'l2' })]),
      }));
      expect(spy.mock.calls[0][0].loans).toHaveLength(2);
    } finally {
      state.customers = originalCustomers;
      state.customerLoans = originalLoans;
      spy.mockRestore();
    }
  });

  it('returns nothing for a merchant without a snapshot', async () => {
    const client = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) };
    expect(await buildLoanStatementResponse(client, { user_id: 'm', customer_id: 'c', currency: 'QAR' }, false)).toBeNull();
  });

  it('keeps amounts to the halala so the rows add up to the unpaid total with no rounding line', async () => {
    const { client } = fakeClient();
    const original = state.customerLoans;
    // Three orders that each round up by 0.4: rounded per row they sum to 3 more than the total rounded once.
    state.customerLoans = [24184.62, 34549.6, 11055.71].map((principal, i) => ({ id: `f${i}`, customerId: 'c1', currency: 'QAR', principal, ts: i + 1, createdAt: i + 1, status: 'open', repayments: [] }));
    try {
      const result = await buildLoanStatementResponse(client, { user_id: 'm1', customer_id: 'c1', currency: 'QAR' }, true);
      expect(result?.orders.map(o => o.amount)).toEqual([24184.62, 34549.6, 11055.71]);
      expect(result?.outstanding).toBe(69789.93);
      const events = eventsFromPublicStatement(result!, 'Rounding');
      expect(events.some(e => e.id === 'rounding')).toBe(false);
    } finally {
      state.customerLoans = original;
    }
  });

  it('shows the buyer only the EGP amount of an order, never its USDT quantity or rate', async () => {
    const { client } = fakeClient();
    const original = { loans: state.customerLoans, trades: state.trades };
    state.customerLoans = [
      { id: 'o1', customerId: 'c1', currency: 'QAR', principal: 11055.98, ts: 1, createdAt: 1, status: 'open', tradeId: 't1', note: 'Loan from order — 2,886 USDT @ 3.83', repayments: [] },
      { id: 'o2', customerId: 'c1', currency: 'QAR', principal: 500, ts: 2, createdAt: 2, status: 'open', tradeId: 't2', note: 'Loan from order — 130 USDT @ 3.83', repayments: [] },
      { id: 'm1', customerId: 'c1', currency: 'QAR', principal: 100, ts: 3, createdAt: 3, status: 'open', note: 'Cash advance', repayments: [] },
    ];
    state.trades = [
      { id: 't1', customerId: 'c1', ts: 1, amountUSDT: 2886, sellPriceQAR: 3.83, originalFiat: 'EGP', originalFiatAmount: 155844 },
      { id: 't2', customerId: 'c1', ts: 2, amountUSDT: 130, sellPriceQAR: 3.83 },
    ];
    try {
      const result = await buildLoanStatementResponse(client, { user_id: 'm1', customer_id: 'c1', currency: 'QAR' }, false);
      const notes = result!.orders.map(o => o.note);
      expect(notes).toEqual(['155,844 EGP', null, 'Cash advance']);
      expect(JSON.stringify(result!.orders)).not.toMatch(/USDT/);
    } finally {
      state.customerLoans = original.loans;
      state.trades = original.trades;
    }
  });
});

