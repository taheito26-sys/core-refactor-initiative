import { describe, expect, it } from 'vitest';
import { cleanTronAddress, parseTrc20Transfers, tronAddressHex, USDT_TRC20_CONTRACT } from '../../supabase/functions/_shared/tron';
import { normalizeExchangeTransfers } from '@/features/exchanges/normalize-transfers';
import { findPendingExchangeItems } from '@/features/exchanges/reconcile';
import type { ExchangeTransfer } from '@/features/exchanges/types';

const ME = 'TMuA6YqfCeX8EhbfYEg5y7S4DqzSJireY9';
const OTHER = 'TEPSrSYPDSQ7yXpMFPq91Fb1QEWpMkRGfn';
const rec = (over: Record<string, unknown>) => ({
  type: 'Transfer', token_info: { address: USDT_TRC20_CONTRACT }, from: OTHER, to: ME,
  value: '5000000', transaction_id: 'abc', block_timestamp: 1764517689000, ...over,
});

describe('tron watch-only wallet', () => {
  it('accepts a real address and rejects a mistyped one', async () => {
    expect(await tronAddressHex(USDT_TRC20_CONTRACT)).toBe('a614f803b6fd780986a42c78ec9c7f77e6ded13c');
    expect(await tronAddressHex(ME.slice(0, -1) + 'A')).toBeNull();
    expect(await tronAddressHex('0x1234')).toBeNull();
  });

  it('picks the address out of a paste with hidden marks or extra words', () => {
    for (const text of [`\u200f${ME}\u200e`, ` ${ME}\n`, `Address: ${ME}`, `${ME.slice(0, 10)}\u200b${ME.slice(10)}`]) {
      expect(cleanTronAddress(text)).toBe(ME);
    }
    expect(cleanTronAddress('TShort')).toBe('TShort');
  });

  it('reads deposits and withdrawals of real USDT only', () => {
    const rows = parseTrc20Transfers([
      rec({}),
      rec({ from: ME, to: OTHER, value: '2500000', transaction_id: 'out' }),
      rec({ token_info: { address: OTHER }, transaction_id: 'fake' }),
      rec({ type: 'Approval', transaction_id: 'approve' }),
      rec({ value: '1', transaction_id: 'dust' }),
    ], ME);
    expect(rows.map((r) => [r.direction, r.amount, r.reference])).toEqual([['in', 5, 'abc'], ['out', 2.5, 'out']]);
  });

  it('adds up several movements of one transaction', () => {
    expect(parseTrc20Transfers([rec({}), rec({ value: '1500000' })], ME)).toMatchObject([{ amount: 6.5 }]);
  });

  it('names the recipient, not the fee collector, whichever is listed first', () => {
    const fee = rec({ from: ME, to: 'FEE', value: '3000000' });
    const send = rec({ from: ME, to: OTHER, value: '10000000' });
    for (const records of [[fee, send], [send, fee]]) {
      expect(parseTrc20Transfers(records, ME)).toMatchObject([{ direction: 'out', amount: 13, counterparty: OTHER }]);
    }
  });

  it('does not offer a move between own exchange and wallet as a sale or purchase', () => {
    const tr = (over: Partial<ExchangeTransfer>) => ({
      id: 'x', exchange: 'binance', kind: 'network', direction: 'out', asset: 'USDT', amount: 100, reference: 'HASH',
      linked_at: null, dismissed_at: null, transfer_time: null, ...over,
    }) as ExchangeTransfer;
    const list = normalizeExchangeTransfers([tr({ id: 'a' }), tr({ id: 'b', exchange: 'tronlink', direction: 'in', reference: 'hash' })]);
    expect(list.map((r) => r.own_move)).toEqual([true, true]);
    const pending = findPendingExchangeItems({ orders: [], linksByOrder: undefined, transfers: list, liveEntityIds: new Set(), importedReferences: new Set() });
    expect(pending).toEqual([]);
  });
});
