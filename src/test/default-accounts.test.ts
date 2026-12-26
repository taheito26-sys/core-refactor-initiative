import { buildStateFrom, mergeLocalAndCloud } from '@/lib/tracker-state';
import { describe, expect, it } from 'vitest';
import {
  eligibleDefaultAccounts,
  resolveDefaultCashAccountId,
  withDefaultCashAccount,
} from '@/features/cash/default-accounts';
import type { CashAccount, TrackerState } from '@/lib/tracker-helpers';

const account = (id: string, patch: Partial<CashAccount> = {}): CashAccount => ({
  id,
  name: id,
  type: 'hand',
  currency: 'QAR',
  status: 'active',
  allowNegative: false,
  ...patch,
});

const state = (accounts: CashAccount[], defaults: Partial<TrackerState> = {}): TrackerState => ({
  currency: 'QAR',
  range: '30d',
  batches: [],
  trades: [],
  customers: [],
  suppliers: [],
  cashQAR: 0,
  cashOwner: '',
  cashHistory: [],
  cashAccounts: accounts,
  cashLedger: [],
  settings: { lowStockThreshold: 0, priceAlertThreshold: 0 },
  cal: { year: 2026, month: 1, selectedDay: null },
  ...defaults,
});

describe('default cash accounts', () => {
  it('lists only active accounts in the requested currency', () => {
    const s = state([
      account('qar'),
      account('egp', { currency: 'EGP' }),
      account('closed', { status: 'inactive' }),
    ]);
    expect(eligibleDefaultAccounts(s, 'QAR').map(a => a.id)).toEqual(['qar']);
  });

  it('resolves a saved default only while it is still usable', () => {
    const s = state([account('qar'), account('egp', { currency: 'EGP' })], {
      defaultSaleCashAccountId: 'qar',
      defaultStockCashAccountId: 'egp',
    });
    expect(resolveDefaultCashAccountId(s, 'sale', 'QAR')).toBe('qar');
    expect(resolveDefaultCashAccountId(s, 'stock', 'EGP')).toBe('egp');
    expect(resolveDefaultCashAccountId(s, 'sale', 'EGP')).toBe('');
  });

  it('ignores deleted or deactivated accounts', () => {
    const s = state([account('gone', { status: 'inactive' })], { defaultSaleCashAccountId: 'gone' });
    expect(resolveDefaultCashAccountId(s, 'sale', 'QAR')).toBe('');
  });

  it('stores sale and stock defaults independently and clears on empty', () => {
    const s = state([account('qar')]);
    const withSale = withDefaultCashAccount(s, 'sale', 'qar');
    expect(withSale.defaultSaleCashAccountId).toBe('qar');
    expect(withSale.defaultStockCashAccountId).toBeUndefined();
    const withStock = withDefaultCashAccount(withSale, 'stock', 'qar');
    expect(withStock.defaultSaleCashAccountId).toBe('qar');
    expect(withStock.defaultStockCashAccountId).toBe('qar');
    expect(withDefaultCashAccount(withStock, 'sale', '').defaultSaleCashAccountId).toBe('');
  });
});

describe('a saved default survives reload', () => {
  const stored = { defaultSaleCashAccountId: 'qar', defaultStockCashAccountId: 'bank' };

  it('is kept when the state is rebuilt from storage', () => {
    const { state: rebuilt } = buildStateFrom(stored);
    expect(rebuilt.defaultSaleCashAccountId).toBe('qar');
    expect(rebuilt.defaultStockCashAccountId).toBe('bank');
  });

  it('stays removed after unsaving, even if this device still holds the old value', () => {
    const cleared = JSON.parse(JSON.stringify(withDefaultCashAccount(buildStateFrom(stored).state, 'sale', '')));
    const merged = mergeLocalAndCloud(stored, cleared);
    expect(buildStateFrom(merged).state.defaultSaleCashAccountId).toBe('');
  });
});
