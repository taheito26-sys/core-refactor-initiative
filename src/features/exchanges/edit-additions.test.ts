import { describe, expect, it } from 'vitest';
import { addEditAddition, removeEditAddition, type EditAddition } from './edit-additions';

const transfer = (ids: string[], amountUSDT: number): EditAddition =>
  ({ kind: 'transfer', exchange: 'binance', ids, amountUSDT, price: 0, note: '' });

describe('edit additions', () => {
  it('adds a transfer on top of the order and keeps the price', () => {
    const r = addEditAddition([], { qty: 112000, sell: 3.78 }, transfer(['a'], 500));
    expect(r.totals).toEqual({ qty: 112500, sell: 3.78 });
  });

  it('does not count a re-sent combination twice', () => {
    const one = addEditAddition([], { qty: 100, sell: 3.78 }, transfer(['a'], 10));
    const two = addEditAddition(one.list, one.totals, transfer(['a', 'b'], 30));
    expect(two.totals.qty).toBe(130);
    expect(two.list).toHaveLength(1);
  });

  it('weights the sell price by a priced order, and removing it restores the order', () => {
    const order: EditAddition = { kind: 'order', exchange: 'binance', ids: ['o'], amountUSDT: 100, price: 3.8, note: '' };
    const added = addEditAddition([], { qty: 100, sell: 3.7 }, order);
    expect(added.totals).toEqual({ qty: 200, sell: 3.75 });
    expect(removeEditAddition(added.list, added.totals, 0).totals).toEqual({ qty: 100, sell: 3.7 });
  });
});
