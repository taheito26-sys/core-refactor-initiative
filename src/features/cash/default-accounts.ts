import type { CashAccount, TrackerState } from '@/lib/tracker-helpers';

export type DefaultCashAccountKind = 'sale' | 'stock';

const fieldFor = (kind: DefaultCashAccountKind) =>
  kind === 'sale' ? 'defaultSaleCashAccountId' : 'defaultStockCashAccountId';

/** Active accounts that can hold the fiat being moved. */
export function eligibleDefaultAccounts(state: TrackerState, currency: CashAccount['currency']): CashAccount[] {
  return (state.cashAccounts || []).filter(a => a.status === 'active' && a.currency === currency);
}

/**
 * The saved default, but only while it still points at an active account in
 * the expected currency. A deleted, deactivated, or recategorized account
 * falls back to "no default" instead of silently sending money elsewhere.
 */
export function resolveDefaultCashAccountId(
  state: TrackerState,
  kind: DefaultCashAccountKind,
  currency: CashAccount['currency'],
): string {
  const id = state[fieldFor(kind)];
  if (!id) return '';
  return eligibleDefaultAccounts(state, currency).find(a => a.id === id)?.id || '';
}

/** Persist a default id; an empty selection clears it and is stored as an empty string. */
export function withDefaultCashAccount(
  state: TrackerState,
  kind: DefaultCashAccountKind,
  accountId: string,
): TrackerState {
  return { ...state, [fieldFor(kind)]: accountId };
}
