import { describe, expect, it } from 'vitest';
import { balanceAsOf, endOfLocalDay, type StatementLedger } from '@/features/customer/orders/orders-as-of';

const at = (month: number, day: number, hour = 12) => new Date(2026, month - 1, day, hour).getTime();

describe('balanceAsOf', () => {
  const statements: StatementLedger[] = [{
    currency: 'QAR',
    orders: [
      { date: at(10, 1), amount: 1000 },
      { date: at(11, 25), amount: 500 },
      { date: at(11, 26), amount: 700 },
    ],
    payments: [
      { date: at(11, 20), amount: 300 },
      { date: at(11, 25, 23), amount: 200 },
      { date: at(11, 26), amount: 100 },
    ],
  }];

  it('includes orders and payments through 25 November 2026, including that day', () => {
    expect(balanceAsOf(statements, endOfLocalDay('2026-11-25'))).toEqual({
      totalDebt: 1500,
      totalPaid: 500,
      outstanding: 1000,
    });
  });

  it('does not deduct a payment received after the snapshot date', () => {
    const balance = balanceAsOf(statements, endOfLocalDay('2026-11-25'));
    expect(balance.totalPaid).toBe(500);
    expect(balance.outstanding).toBe(1000);
  });

  it('returns the all-time ledger at a later cutoff', () => {
    expect(balanceAsOf(statements, endOfLocalDay('2026-11-26'))).toEqual({
      totalDebt: 2200,
      totalPaid: 600,
      outstanding: 1600,
    });
  });
});
