/**
 * Historical balance for the buyer portal.
 *
 * The portal's date filter used to narrow the list to one day while the
 * outstanding tile stayed all-time. A buyer asking "what did I owe on 25 Nov"
 * needs both answers from the same cutoff: every order placed through that
 * day, minus every payment received through that day.
 */

type DatedAmount = { date: number | string; amount: number };

/** The parts of a statement ledger the as-of calculation needs. */
export interface StatementLedger {
  currency: string;
  orders: DatedAmount[];
  payments: DatedAmount[];
}

export interface BalanceAsOf {
  totalDebt: number;
  totalPaid: number;
  outstanding: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Local end of a YYYY-MM-DD day, so the picked day itself is included. */
export function endOfLocalDay(day: string): number {
  return new Date(`${day}T23:59:59.999`).getTime();
}

/** Charges and payments dated on or before the cutoff. */
export function balanceAsOf(statements: StatementLedger[], cutoff: number): BalanceAsOf {
  let totalDebt = 0;
  let totalPaid = 0;
  for (const statement of statements) {
    for (const order of statement.orders) {
      const ts = new Date(order.date).getTime();
      if (Number.isFinite(ts) && ts <= cutoff) totalDebt += order.amount;
    }
    for (const payment of statement.payments) {
      const ts = new Date(payment.date).getTime();
      if (Number.isFinite(ts) && ts <= cutoff) totalPaid += payment.amount;
    }
  }
  totalDebt = round2(totalDebt);
  totalPaid = round2(totalPaid);
  return { totalDebt, totalPaid, outstanding: round2(totalDebt - totalPaid) };
}
