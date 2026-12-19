import { describe, expect, it } from 'vitest';
import { rebaseChange } from '@/lib/tracker-rebase';

type S = { trades: { id: string; qty: number }[]; customers: { id: string }[]; threshold: number };
const base: S = { trades: [{ id: 't1', qty: 1 }, { id: 't2', qty: 2 }], customers: [], threshold: 5 };

describe('rebaseChange', () => {
  it('returns the change untouched when nothing moved underneath', () => {
    const next = { ...base, threshold: 9 };
    expect(rebaseChange(base, next, base)).toBe(next);
  });
  it('keeps records a refresh brought in while adding the new one', () => {
    const next = { ...base, trades: [...base.trades, { id: 't3', qty: 3 }] };
    const latest = { ...base, trades: [...base.trades, { id: 'fromCloud', qty: 7 }], customers: [{ id: 'c1' }] };
    const out = rebaseChange(base, next, latest);
    expect(out.trades.map(t => t.id)).toEqual(['t1', 't2', 'fromCloud', 't3']);
    expect(out.customers).toEqual([{ id: 'c1' }]);
  });
  it('applies an edit and a removal without touching other records', () => {
    const next = { ...base, trades: [{ id: 't1', qty: 100 }] };
    const latest = { ...base, trades: [...base.trades, { id: 'x', qty: 1 }] };
    expect(rebaseChange(base, next, latest).trades).toEqual([{ id: 't1', qty: 100 }, { id: 'x', qty: 1 }]);
  });
  it('takes plain values from the change and never reports a clash', () => {
    const latest = { ...base, threshold: 6, trades: [...base.trades] };
    expect(rebaseChange(base, { ...base, threshold: 9 }, latest).threshold).toBe(9);
  });
});
