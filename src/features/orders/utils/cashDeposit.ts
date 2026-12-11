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
