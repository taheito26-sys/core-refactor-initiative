// ─── Merchant USDT transfers at cost ───
//
// Two merchants exchanging USDT at the same price they bought it is not a
// sale and not an order: no revenue, no profit, no loan balance. The USDT
// moves through stock at the agreed price and the same value moves on the
// cash account that holds the other merchant's money. Every such row carries
// `merchantTransfer` metadata pointing at its cash entry, so it is excluded
// from loan statements and can be undone as one unit.

import { deriveCashQAR, uid, type CashLedgerEntry, type TrackerState } from '@/lib/tracker-helpers';
import { isMerchantTransfer, type UsdtTransfer, type UsdtTransferSource } from '@/lib/usdt-transfers';
import { computeFIFO, totalStock } from '@/lib/tracker-helpers';

const EPS = 1e-6;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const round2 = (n: number) => Math.round(n * 100) / 100;

export class MerchantTransferError extends Error {
  constructor(
    public code:
      | 'not_found'
      | 'bad_amount'
      | 'bad_price'
      | 'bad_merchant'
      | 'no_cash_account'
      | 'insufficient_stock'
      | 'insufficient_cash',
  ) {
    super(code);
  }
}

/** `sent`: I gave the merchant USDT and took his cash. `received`: he gave me USDT and took cash. */
export type MerchantTransferDirection = 'sent' | 'received';

export interface MerchantTransferInput {
  /** The new transfer id (also the idempotency key). */
  id: string;
  direction: MerchantTransferDirection;
  merchantName: string;
  relationshipId?: string;
  amountUSDT: number;
  /** QAR per USDT both merchants agreed on. */
  priceQAR: number;
  /** The QAR account the cash moves on. */
  cashAccountId: string;
  /** The exchange transfer this replaces, if any; it is dismissed from the inbox. */
  source?: UsdtTransferSource;
  ts?: number;
  note?: string;
}

export interface MerchantTransferResult {
  state: TrackerState;
  transfer: UsdtTransfer;
  cashEntry: CashLedgerEntry;
  dismiss: string[];
}

function accountFor(state: TrackerState, id: string) {
  return (state.cashAccounts || []).find(a => a.id === id && a.status === 'active');
}

function accountBalance(state: TrackerState, id: string): number {
  return (state.cashLedger || []).reduce((sum, e) => {
    if (e.accountId !== id) return sum;
    return sum + (e.direction === 'in' ? Number(e.amount) : -Number(e.amount));
  }, 0);
}

export function merchantTransferCashValue(amountUSDT: number, priceQAR: number): number {
  return round2(Number(amountUSDT) * Number(priceQAR));
}

/** Stock available to send right now, from the same FIFO the stock screen uses. */
export function merchantTransferAvailableStock(state: TrackerState): number {
  return round6(totalStock(computeFIFO(state.batches || [], state.trades || [], state.usdtTransfers)));
}

/**
 * Record a merchant transfer. The USDT row uses the existing borrow/lend
 * kinds so FIFO, sync and undo keep working; the metadata is what keeps it
 * out of loan balances and gives it its explicit cost.
 */
export function applyMerchantTransfer(
  state: TrackerState,
  input: MerchantTransferInput,
  now = Date.now(),
): MerchantTransferResult {
  const merchantName = input.merchantName.trim();
  if (!merchantName) throw new MerchantTransferError('bad_merchant');
  const amount = round6(input.amountUSDT);
  if (!(amount > 0)) throw new MerchantTransferError('bad_amount');
  const price = Number(input.priceQAR);
  if (!(price > 0) || !Number.isFinite(price)) throw new MerchantTransferError('bad_price');
  const account = accountFor(state, input.cashAccountId);
  if (!account || account.currency !== 'QAR') throw new MerchantTransferError('no_cash_account');
  if ((state.usdtTransfers || []).some(t => t.id === input.id)) throw new MerchantTransferError('not_found');

  const cashValue = merchantTransferCashValue(amount, price);
  if (!(cashValue > 0)) throw new MerchantTransferError('bad_amount');

  // I can only give away USDT I still have. Receiving has no stock ceiling.
  if (input.direction === 'sent' && amount > merchantTransferAvailableStock(state) + EPS) {
    throw new MerchantTransferError('insufficient_stock');
  }

  // Paying cash needs the money unless the account is explicitly allowed to
  // go negative (a custody account may).
  if (input.direction === 'received' && !account.allowNegative) {
    const balance = round2(accountBalance(state, account.id));
    if (balance + EPS < cashValue) throw new MerchantTransferError('insufficient_cash');
  }

  const ts = input.ts ?? now;
  const cashEntryId = `mtx-cash-${input.id}`;
  const cashDirection = input.direction === 'sent' ? 'in' : 'out';
  const cashEntry: CashLedgerEntry = {
    id: cashEntryId,
    ts,
    type: input.direction === 'sent' ? 'merchant_settlement_in' : 'merchant_settlement_out',
    accountId: account.id,
    direction: cashDirection,
    amount: cashValue,
    currency: 'QAR',
    linkedEntityType: 'settlement',
    linkedEntityId: input.id,
    merchantId: input.relationshipId,
    relationshipId: input.relationshipId,
    note: input.note?.trim()
      ? input.note.trim()
      : `Merchant transfer: ${amount.toLocaleString('en-US')} USDT @ ${price} (${merchantName})`,
  };
  const cashLedger = [...(state.cashLedger || []), cashEntry];
  const cashQAR = deriveCashQAR(state.cashAccounts || [], cashLedger);
  const transfer: UsdtTransfer = {
    id: input.id,
    ts,
    kind: input.direction === 'sent' ? 'lend_out' : 'borrow_in',
    amountUSDT: amount,
    counterpartyName: merchantName,
    relationshipId: input.relationshipId,
    refPriceQAR: price,
    note: input.note?.trim() || undefined,
    ...(input.source ? { source: input.source } : {}),
    merchantTransfer: { priceQAR: price, cashEntryId, merchantName },
    createdAt: now,
    updatedAt: now,
  };

  const dismiss = input.source?.type === 'exchange' ? input.source.transferIds.filter(id => id !== input.id) : [];
  return {
    state: {
      ...state,
      usdtTransfers: [...(state.usdtTransfers || []), transfer],
      cashLedger,
      cashQAR,
      cashHistory: [...(state.cashHistory || []), {
        id: `${cashEntryId}-h`,
        ts,
        type: cashDirection === 'in' ? 'sale_deposit' : 'withdraw',
        amount: cashValue,
        balanceAfter: cashQAR,
        owner: state.cashOwner || '',
        bankAccount: account.name,
        note: cashEntry.note,
      }],
    },
    transfer,
    cashEntry,
    dismiss,
  };
}

export interface UndoMerchantTransferResult {
  state: TrackerState;
  undismiss: string[];
}

/**
 * Undo a merchant transfer. The cash ledger is append-only, so the cash is
 * restored with a reversing entry instead of deleting history; the USDT row
 * is voided and the exchange transfer (if any) returns to the inbox.
 */
export function undoMerchantTransfer(
  state: TrackerState,
  transferId: string,
  now = Date.now(),
): UndoMerchantTransferResult {
  const row = (state.usdtTransfers || []).find(t => t.id === transferId);
  if (!row || row.voided || !isMerchantTransfer(row)) throw new MerchantTransferError('not_found');
  const meta = row.merchantTransfer!;
  const original = (state.cashLedger || []).find(e => e.id === meta.cashEntryId);
  if (!original) throw new MerchantTransferError('not_found');
  const reversalId = `mtx-undo-${transferId}`;
  const alreadyReversed = (state.cashLedger || []).some(e => e.id === reversalId);
  const cashLedger = alreadyReversed
    ? (state.cashLedger || [])
    : [...(state.cashLedger || []), {
        ...original,
        id: reversalId,
        ts: now,
        direction: original.direction === 'in' ? 'out' as const : 'in' as const,
        type: 'merchant_adjustment' as const,
        note: `Undo merchant transfer: ${row.amountUSDT.toLocaleString('en-US')} USDT @ ${meta.priceQAR} (${row.counterpartyName})`,
      }];
  const cashQAR = deriveCashQAR(state.cashAccounts || [], cashLedger);
  const undismiss = row.source?.type === 'exchange' ? row.source.transferIds.filter(id => id !== transferId) : [];
  return {
    state: {
      ...state,
      usdtTransfers: (state.usdtTransfers || []).map(t => t.id === transferId ? { ...t, voided: true, updatedAt: now } : t),
      cashLedger,
      cashQAR,
    },
    undismiss,
  };
}

/** Active merchant transfers, newest first. */
export function merchantTransfers(state: TrackerState): UsdtTransfer[] {
  return (state.usdtTransfers || [])
    .filter(t => !t.voided && isMerchantTransfer(t))
    .sort((a, b) => b.ts - a.ts || b.createdAt - a.createdAt);
}

/** Stable id for a new merchant transfer row. */
export function newMerchantTransferId(): string {
  return `mtx-${uid()}`;
}
