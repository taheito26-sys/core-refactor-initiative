import { uid, deriveCashQAR, type TrackerState, type CashLedgerEntry } from '@/lib/tracker-helpers';
import { resolveDefaultCashAccountId } from '@/features/cash/default-accounts';

export interface ApplyOrderCashDepositInput {
  nextState: TrackerState;
  cashDepositMode: 'none' | 'full' | 'partial';
  cashDepositAmountRaw: string;
  cashDepositAccountId: string;
  sell: number;
  amountUSDT: number;
  note: string;
  tradeId?: string;
  baseFiatCurrency?: 'QAR' | 'EGP';
  now?: number;
  /**
   * The buyer paid into a bank account that follows its SMS (smsLink) before
   * the order was released, so the bank's own balance already holds the money:
   * crediting it again here would count it twice.
   */
  alreadyCreditedByBank?: boolean;
}

export function applyOrderCashDeposit({
  nextState,
  cashDepositMode,
  cashDepositAmountRaw,
  cashDepositAccountId,
  sell,
  amountUSDT,
  note,
  tradeId,
  baseFiatCurrency = 'QAR',
  now = Date.now(),
  alreadyCreditedByBank = false,
}: ApplyOrderCashDepositInput): TrackerState {
  if (cashDepositMode === 'none') return nextState;

  const revenue = amountUSDT * sell;
  const depositAmt = Math.round(
    (cashDepositMode === 'full'
      ? revenue
      : Math.min(parseFloat(cashDepositAmountRaw) || 0, revenue)) * 100
  ) / 100;
  if (depositAmt <= 0) return nextState;

  const activeFiatAccounts = (nextState.cashAccounts || []).filter(a => a.status === 'active' && a.currency === baseFiatCurrency);
  const defaultAccountId = resolveDefaultCashAccountId(nextState, 'sale', baseFiatCurrency);
  const selectedActiveFiatAccount = activeFiatAccounts.find(a => a.id === cashDepositAccountId)
    || activeFiatAccounts.find(a => a.id === defaultAccountId);
  const fallbackActiveFiatAccount = activeFiatAccounts[0];
  const targetAccount = selectedActiveFiatAccount || fallbackActiveFiatAccount;
  if (alreadyCreditedByBank && selectedActiveFiatAccount?.smsLink) return nextState;

  if (targetAccount) {
    const ledgerEntry: CashLedgerEntry = {
      id: uid(),
      ts: now,
      type: 'sale_deposit',
      accountId: targetAccount.id,
      direction: 'in',
      amount: depositAmt,
      currency: targetAccount.currency,
      note,
      linkedEntityType: tradeId ? 'trade' : undefined,
      linkedEntityId: tradeId,
      tradeId,
    };
    const updatedLedger = [...(nextState.cashLedger || []), ledgerEntry];
    const nextCashQAR = deriveCashQAR(nextState.cashAccounts, updatedLedger);
    return {
      ...nextState,
      cashLedger: updatedLedger,
      cashHistory: [...(nextState.cashHistory || []), {
        id: uid(),
        ts: now,
        type: 'sale_deposit',
        amount: depositAmt,
        balanceAfter: nextCashQAR,
        owner: nextState.cashOwner || '',
        bankAccount: targetAccount.name,
        note,
      }],
      cashQAR: nextCashQAR,
    };
  }
  
  // Ensure deposits are reflected in Cash Management totals even when no QAR account exists yet.
  const autoAccountId = uid();
  const autoAccount = {
    id: autoAccountId,
    name: 'Cash Wallet',
    type: 'hand' as const,
    currency: baseFiatCurrency ?? 'QAR',
    status: 'active' as const,
    notes: 'Auto-created from order sale deposit',
    createdAt: now,
  };
  const openingBalance = Math.max(0, nextState.cashQAR || 0);
  const openingEntry = openingBalance > 0 ? {
    id: uid(),
    ts: now,
    type: 'opening' as const,
    accountId: autoAccountId,
    direction: 'in' as const,
    amount: openingBalance,
    currency: baseFiatCurrency ?? 'QAR',
    note: 'Migrated legacy cash balance',
  } : null;
  const ledgerEntry = {
    id: uid(),
    ts: now,
    type: 'sale_deposit' as const,
    accountId: autoAccountId,
    direction: 'in' as const,
    amount: depositAmt,
    currency: baseFiatCurrency ?? 'QAR',
    note,
    linkedEntityType: tradeId ? 'trade' : undefined,
    linkedEntityId: tradeId,
    tradeId,
  };
  const nextAccounts = [...(nextState.cashAccounts || []), autoAccount];
  const nextLedger = [...(nextState.cashLedger || []), ...(openingEntry ? [openingEntry] : []), ledgerEntry];
  const nextCashQAR = deriveCashQAR(nextAccounts, nextLedger);
  return {
    ...nextState,
    cashAccounts: nextAccounts,
    cashLedger: nextLedger,
    cashHistory: [...(nextState.cashHistory || []), {
      id: uid(),
      ts: now,
      type: 'sale_deposit',
      amount: depositAmt,
      balanceAfter: nextCashQAR,
      owner: nextState.cashOwner || '',
      bankAccount: autoAccount.name,
      note,
    }],
    cashQAR: nextCashQAR,
  };
}

/** What an order currently holds in cash: its sale deposits plus later edit adjustments. */
export function orderCashDeposits(ledger: CashLedgerEntry[] | undefined, tradeId: string) {
  const entries = (ledger || []).filter(e =>
    (e.tradeId === tradeId || (e.linkedEntityType === 'trade' && e.linkedEntityId === tradeId))
    && (e.type === 'sale_deposit' || e.type === 'stock_edit_adjust'));
  const total = Math.round(entries.reduce((sum, e) => sum + (e.direction === 'in' ? e.amount : -e.amount), 0) * 100) / 100;
  const latest = entries.filter(e => e.direction === 'in').sort((a, b) => b.ts - a.ts)[0];
  return { total, latest };
}

/**
 * Cash side of correcting a saved order. The chosen amount is what the order
 * should hold in total, so only the difference from what it already holds is
 * posted. With "none", an existing deposit keeps its share of the revenue.
 */
export function applyOrderCashDepositEdit({
  previousRevenue,
  adjustmentNote,
  ...input
}: ApplyOrderCashDepositInput & { tradeId: string; previousRevenue: number; adjustmentNote: string }): TrackerState {
  const { nextState, tradeId, cashDepositMode, cashDepositAccountId, sell, amountUSDT, now = Date.now() } = input;
  const { total, latest } = orderCashDeposits(nextState.cashLedger, tradeId);
  if (!(total > 0) || !latest) return applyOrderCashDeposit(input);

  const revenue = amountUSDT * sell;
  const target = cashDepositMode === 'full' ? revenue
    : cashDepositMode === 'partial' ? Math.min(parseFloat(input.cashDepositAmountRaw) || 0, revenue)
    : previousRevenue > 0 ? revenue * Math.min(1, total / previousRevenue)
    : total;
  // An emptied custom amount is not a request to take the money back out.
  if (cashDepositMode === 'partial' && !(target > 0)) return nextState;
  const delta = Math.round((target - total) * 100) / 100;
  if (Math.abs(delta) < 0.01) return nextState;

  // Extra money goes to the chosen account; money taken back leaves the one that received it.
  const chosen = delta > 0 && cashDepositMode !== 'none'
    ? (nextState.cashAccounts || []).find(a => a.id === cashDepositAccountId && a.status === 'active' && a.currency === latest.currency)
    : undefined;
  const entry: CashLedgerEntry = {
    id: uid(),
    ts: now,
    type: 'stock_edit_adjust',
    accountId: chosen?.id ?? latest.accountId,
    direction: delta > 0 ? 'in' : 'out',
    amount: Math.abs(delta),
    currency: latest.currency,
    linkedEntityType: 'trade',
    linkedEntityId: tradeId,
    tradeId,
    note: adjustmentNote,
  };
  const ledger = [...(nextState.cashLedger || []), entry];
  return { ...nextState, cashLedger: ledger, cashQAR: deriveCashQAR(nextState.cashAccounts, ledger) };
}
