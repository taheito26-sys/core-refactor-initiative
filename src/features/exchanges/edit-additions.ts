import type { ExchangeId } from './types';
/** Exchange records picked while correcting a saved order, added on top of what the order already holds. */
export interface EditAddition {
  kind: 'order' | 'transfer';
  exchange: ExchangeId;
  /** The exchange order id, or every transfer folded into one pick. */
  ids: string[];
  amountUSDT: number;
  /** Unit price in the order's currency, or 0 when the record carries none. */
  price: number;
  note: string;
  originalFiat?: string;
  originalFiatAmount?: number;
}

interface Totals { qty: number; sell: number }

const round8 = (n: number) => Math.round(n * 1e8) / 1e8;

/** Shifts quantity by `amount` at `price`, keeping the order's total value right through a weighted sell price. */
function shift({ qty, sell }: Totals, amount: number, price: number): Totals {
  const nextQty = round8(qty + amount);
  if (!(price > 0) || !(nextQty > 0)) return { qty: nextQty, sell };
  if (!(sell > 0)) return { qty: nextQty, sell: price };
  return { qty: nextQty, sell: round8((qty * sell + amount * price) / nextQty) };
}

/**
 * Adds a pick to the edit. A pick sharing a record with an earlier one replaces
 * it: ticking several transfers re-sends the running combination each time.
 */
export function addEditAddition(list: EditAddition[], totals: Totals, next: EditAddition) {
  const replaced = list.filter(a => a.kind === next.kind && a.ids.some(id => next.ids.includes(id)));
  const base = replaced.reduce((acc, a) => shift(acc, -a.amountUSDT, a.price), totals);
  return { list: [...list.filter(a => !replaced.includes(a)), next], totals: shift(base, next.amountUSDT, next.price) };
}

export function removeEditAddition(list: EditAddition[], totals: Totals, index: number) {
  const gone = list[index];
  if (!gone) return { list, totals };
  return { list: list.filter((_, i) => i !== index), totals: shift(totals, -gone.amountUSDT, gone.price) };
}
