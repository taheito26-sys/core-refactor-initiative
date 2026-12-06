import { describe, expect, it } from 'vitest';
import type { CashAccount, CashLedgerEntry } from '@/lib/tracker-helpers';
import type { ExchangeBalance } from '@/features/exchanges/types';
import { exchangeShareSources, groupReceived, pairKey, planShareChange, planShareSync, shareableAccounts, type CashShareRow } from '@/features/cash/cash-shares-model';

const acc = (id: string, over: Partial<CashAccount> = {}): CashAccount => ({ id, name: `Acc ${id}`, type: 'hand', currency: 'QAR', status: 'active', createdAt: 0, ...over });
const inflow = (accountId: string, amount: number): CashLedgerEntry => ({ id: `l-${accountId}-${amount}`, ts: 1, type: 'deposit', accountId, direction: 'in', amount, currency: 'QAR' });
const accounts = [acc('a1'), acc('a2', { type: 'bank' }), acc('a3', { type: 'merchant_custody' }), acc('a4', { status: 'inactive' })];
const ledger = [inflow('a1', 1000), inflow('a2', 500.456), inflow('a3', 70)];
const row = (recipient: string, accountId: string, over: Partial<CashShareRow> = {}): CashShareRow => ({
  id: `${recipient}-${accountId}`, owner_merchant_id: 'M-ME', recipient_merchant_id: recipient, account_id: accountId, account_name: `Acc ${accountId}`,
  account_type: 'hand', currency: 'QAR', balance: 1000, ...over,
});
const balance = (exchange: 'binance' | 'okx', account_type: 'spot' | 'funding', asset: string, free: number, locked = 0): ExchangeBalance =>
  ({ id: `${exchange}-${account_type}-${asset}`, exchange, account_type, asset, free, locked, updated_at: '2026-01-01' });

describe('which accounts can be shared', () => {
  it('offers active accounts but never custody (another merchant\'s money) or closed ones', () => {
    expect(shareableAccounts(accounts).map(a => a.id)).toEqual(['a1', 'a2']);
  });
});

describe('choosing accounts and merchants', () => {
  it('shares one account with one merchant and nothing else', () => {
    const plan = planShareChange('M-ME', accounts, ledger, [], new Set([pairKey('M-B', 'a1')]));
    expect(plan.writes).toEqual([expect.objectContaining({ recipient_merchant_id: 'M-B', account_id: 'a1', balance: 1000, owner_merchant_id: 'M-ME' })]);
    expect(plan.removeIds).toEqual([]);
  });

  it('shares different accounts with different merchants', () => {
    const plan = planShareChange('M-ME', accounts, ledger, [], new Set([pairKey('M-B', 'a1'), pairKey('M-B', 'a2'), pairKey('M-C', 'a2')]));
    expect(plan.writes.map(w => `${w.recipient_merchant_id}:${w.account_id}`).sort()).toEqual(['M-B:a1', 'M-B:a2', 'M-C:a2']);
    expect(plan.writes.find(w => w.account_id === 'a2')?.balance).toBe(500.46);
  });

  it('only adds what is new and removes what was unticked', () => {
    const existing = [row('M-B', 'a1'), row('M-B', 'a2')];
    const plan = planShareChange('M-ME', accounts, ledger, existing, new Set([pairKey('M-B', 'a1'), pairKey('M-C', 'a1')]));
    expect(plan.writes.map(w => `${w.recipient_merchant_id}:${w.account_id}`)).toEqual(['M-C:a1']);
    expect(plan.removeIds).toEqual(['M-B-a2']);
  });

  it('stopping everything removes every share', () => {
    const existing = [row('M-B', 'a1'), row('M-C', 'a2')];
    expect(planShareChange('M-ME', accounts, ledger, existing, new Set()).removeIds.sort()).toEqual(['M-B-a1', 'M-C-a2']);
  });

  it('ignores a ticked pair whose account cannot be shared', () => {
    const plan = planShareChange('M-ME', accounts, ledger, [], new Set([pairKey('M-B', 'a3'), pairKey('M-B', 'a4'), pairKey('M-B', 'missing')]));
    expect(plan.writes).toEqual([]);
  });
});

describe('keeping shared balances current', () => {
  it('rewrites a changed balance and leaves current rows alone', () => {
    const plan = planShareSync('M-ME', accounts, ledger, [row('M-B', 'a1', { balance: 900 }), row('M-C', 'a1', { balance: 1000 })]);
    expect(plan.writes.map(w => w.recipient_merchant_id)).toEqual(['M-B']);
    expect(plan.writes[0].balance).toBe(1000);
    expect(plan.removeIds).toEqual([]);
  });

  it('rewrites a renamed account', () => {
    const renamed = [acc('a1', { name: 'Safe 2' })];
    expect(planShareSync('M-ME', renamed, ledger, [row('M-B', 'a1')]).writes[0].account_name).toBe('Safe 2');
  });

  it('stops sharing an account that was deleted, closed or turned into custody', () => {
    const existing = [row('M-B', 'gone'), row('M-B', 'a4'), row('M-B', 'a3')];
    expect(planShareSync('M-ME', accounts, ledger, existing).removeIds.sort()).toEqual(['M-B-a3', 'M-B-a4', 'M-B-gone']);
  });

  it('does nothing when everything is already current', () => {
    expect(planShareSync('M-ME', accounts, ledger, [row('M-B', 'a1')])).toEqual({ writes: [], removeIds: [] });
  });
});

describe('sharing exchange USDT', () => {
  const balances = [
    balance('binance', 'spot', 'USDT', 100.456),
    balance('binance', 'funding', 'USDT', 50, 10),
    balance('okx', 'spot', 'USDT', 25),
    balance('binance', 'spot', 'BTC', 1),
  ];

  it('offers one entry per exchange with spot + funding combined, and no other assets', () => {
    const sources = exchangeShareSources(balances);
    expect(sources.map(s => s.id)).toEqual(['exchange:binance', 'exchange:okx']);
    expect(sources[0]).toMatchObject({ name: 'Binance — USDT', type: 'exchange', currency: 'USDT', balance: 160.46 });
    expect(sources[1].balance).toBe(25);
  });

  it('offers nothing when no exchange balance has been synced', () => {
    expect(exchangeShareSources(undefined)).toEqual([]);
    expect(exchangeShareSources([])).toEqual([]);
  });

  it('shares an exchange entry like any cash account', () => {
    const plan = planShareChange('M-ME', accounts, ledger, [], new Set([pairKey('M-B', 'exchange:binance')]), exchangeShareSources(balances));
    expect(plan.writes).toEqual([expect.objectContaining({
      recipient_merchant_id: 'M-B', account_id: 'exchange:binance', account_name: 'Binance — USDT', account_type: 'exchange', currency: 'USDT', balance: 160.46,
    })]);
  });

  it('keeps a shared exchange balance current', () => {
    const existing = [row('M-B', 'exchange:binance', { account_name: 'Binance — USDT', account_type: 'exchange', currency: 'USDT', balance: 100 })];
    const plan = planShareSync('M-ME', accounts, ledger, existing, exchangeShareSources(balances));
    expect(plan.writes.map(w => w.balance)).toEqual([160.46]);
    expect(plan.removeIds).toEqual([]);
  });

  it('leaves a current exchange share alone', () => {
    const existing = [row('M-B', 'exchange:binance', { account_name: 'Binance — USDT', account_type: 'exchange', currency: 'USDT', balance: 160.46 })];
    expect(planShareSync('M-ME', accounts, ledger, existing, exchangeShareSources(balances))).toEqual({ writes: [], removeIds: [] });
  });

  it('stops sharing an exchange that no longer reports a balance', () => {
    const existing = [row('M-B', 'exchange:binance', { account_type: 'exchange', currency: 'USDT' })];
    expect(planShareSync('M-ME', accounts, ledger, existing, []).removeIds).toEqual(['M-B-exchange:binance']);
  });
});

describe('what I receive', () => {
  it('groups by merchant with a total per currency, biggest account first', () => {
    const groups = groupReceived([
      row('M-ME', 'x1', { owner_merchant_id: 'M-B', balance: 100 }),
      row('M-ME', 'x2', { owner_merchant_id: 'M-B', balance: 900 }),
      row('M-ME', 'x3', { owner_merchant_id: 'M-B', balance: 5, currency: 'EGP' }),
      row('M-ME', 'y1', { owner_merchant_id: 'M-C', balance: 7 }),
    ]);
    expect(groups.map(g => g.merchantId)).toEqual(['M-B', 'M-C']);
    expect(groups[0].rows.map(r => r.account_id)).toEqual(['x2', 'x1', 'x3']);
    expect(groups[0].totals).toEqual([{ currency: 'QAR', amount: 1000 }, { currency: 'EGP', amount: 5 }]);
  });
});
