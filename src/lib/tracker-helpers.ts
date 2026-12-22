import type { ExchangeId } from '@/features/exchanges/types';
import { isMeaningfulBuyerName, normalizeBuyerName } from './buyer-name.ts';
// Exact helper functions from the TRACKER_CLOUDFLARE- repo
import {
  taggedAmountBySource,
  isTransferActive,
  isMerchantTransfer,
  isTransferIn,
  provisionalTransferPrice,
  resolveTransferInPrices,
  type UsdtTransfer,
} from './usdt-transfers.ts';

export type { UsdtTransfer, UsdtTransferKind } from './usdt-transfers.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function num(v: any, def = 0): number {
  const n = parseFloat(v);
  return isNaN(n) ? def : n;
}

// ── Centralized number formatting ──────────────────────────────────
// Rule: TRUNCATION everywhere (not rounding) for consistency.

/**
 * Truncate a number to `dp` decimal places without rounding.
 * e.g. trunc4(3.73234) → 3.7323
 */
function truncateToDP(n: number, dp: number): number {
  const factor = Math.pow(10, dp);
  return Math.trunc(n * factor) / factor;
}

/**
 * Format a PRICE value: max 4 decimal places, truncated, no trailing zeros.
 * Examples: 3 → "3", 3.7 → "3.7", 3.7300 → "3.73", 3.73234 → "3.7323"
 */
export function fmtPrice(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const truncated = truncateToDP(n, 3);
  // Use toFixed(3) then strip trailing zeros
  let s = truncated.toFixed(3);
  // Remove trailing zeros after decimal point
  if (s.includes('.')) {
    s = s.replace(/0+$/, '').replace(/\.$/, '');
  }
  return s;
}

/**
 * Format a TOTAL/aggregate value: whole number (truncated), with thousands separators.
 * Examples: 7790.00 → "7,790", 1250.75 → "1,250"
 */
export function fmtTotal(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const truncated = Math.trunc(n);
  return truncated.toLocaleString(undefined, { maximumFractionDigits: 0, minimumFractionDigits: 0 });
}

export function fmtU(n: number, dp = 0): string {
  if (!Number.isFinite(n)) return '—';
  // dp === 0 → total formatting (whole number, truncated)
  if (dp === 0) return fmtTotal(n);
  // Otherwise → price formatting (max 4dp, truncated, no trailing zeros)
  return fmtPrice(n);
}

/** Format fiat amount with currency code. Defaults to QAR for backward compat. */
export function fmtQ(v: number, fiatCurrency: 'QAR' | 'EGP' = 'QAR'): string {
  const x = num(v, 0);
  return fmtTotal(x) + ' ' + fiatCurrency;
}

export function fmtQRaw(v: number): string {
  const x = num(v, 0);
  return fmtTotal(x);
}

export function fmtP(n: number): string {
  const x = num(n, 0);
  if (!Number.isFinite(x)) return '—';
  return fmtPrice(x);
}

export function fmtPct(n: number): string {
  if (!Number.isFinite(num(n))) return '—';
  const v = num(n);
  return (v >= 0 ? '+' : '') + Math.trunc(v).toLocaleString(undefined, { maximumFractionDigits: 0 }) + '%';
}

export function fmtDur(ms: number): string {
  if (!ms || ms < 0) return '—';
  const m = Math.floor(ms / 60000);
  const h = Math.floor(m / 60);
  const d = Math.floor(h / 24);
  if (d > 0) return d + 'd ' + (h % 24) + 'h';
  if (h > 0) return h + 'h ' + (m % 60) + 'm';
  return m + 'm';
}

export function fmtDate(ts: number): string {
  return new Date(ts).toLocaleDateString();
}

/**
 * Format a fiat amount with display currency awareness.
 * @param fiatAmount - The amount in whatever fiat currency the record uses
 * @param displayCurrency - What the user wants to see ('QAR', 'EGP', or 'USDT')
 * @param wacop - Weighted average cost of purchase (for USDT conversion)
 * @param recordFiat - The actual fiat currency of this record (defaults to 'QAR' for backward compat)
 */
export function fmtQWithUnit(
  fiatAmount: number,
  displayCurrency: string = 'QAR',
  wacop: number | null = null,
  recordFiat: 'QAR' | 'EGP' = 'QAR',
  lang: 'en' | 'ar' = 'en',
): string {
  const q = num(fiatAmount);
  if (!Number.isFinite(q)) return '—';
  if (displayCurrency === 'USDT' && wacop && wacop > 0) {
    const usdtLabel = lang === 'ar' ? 'دولار' : 'USDT';
    return fmtPrice(q / wacop) + ' ' + usdtLabel;
  }
  // Show in the record's actual fiat currency
  const label = lang === 'ar' ? _arCurrency(recordFiat) : recordFiat;
  return fmtTotal(q) + ' ' + label;
}

/** Internal: Arabic currency name lookup */
function _arCurrency(code: string): string {
  const map: Record<string, string> = { QAR: 'ريال', EGP: 'جنيه', USDT: 'دولار' };
  return map[code] || code;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function esc(s: any): string {
  return String(s || '');
}

export function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

// Stable short reference derived from a record's own id — same id used as the
// foreign key across trades, loans, and statements, just formatted for display.
export function shortRef(prefix: string, id: string): string {
  const tail = (id || '').replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase();
  return `${prefix}-${tail || '000000'}`;
}

// ── Types matching the repo state model ──

// ── Cash Management System Types ──────────────────────────────
export type CashAccountType = 'hand' | 'bank' | 'vault' | 'merchant_custody';
export type CashCurrency = 'QAR' | 'EGP' | 'USDT' | 'USD';
export type LedgerEntryType =
  | 'opening'
  | 'deposit'
  | 'sale_deposit'
  | 'withdrawal'
  | 'transfer_in'
  | 'transfer_out'
  | 'stock_purchase'
  | 'stock_refund'
  | 'stock_edit_adjust'
  | 'reconcile'
  | 'merchant_funding_out'
  | 'merchant_funding_return'
  | 'merchant_sale_proceeds'
  | 'merchant_settlement_in'
  | 'merchant_settlement_out'
  | 'merchant_fee'
  | 'merchant_adjustment'
  | 'loan_disbursement'
  | 'loan_repayment';

export interface CashAccount {
  id: string;
  name: string;
  type: CashAccountType;
  currency: CashCurrency;
  status: 'active' | 'inactive';
  bankName?: string;
  branch?: string;
  nickname?: string;
  lastReconciled?: number;
  notes?: string;
  createdAt: number;
  /** Linked merchant ID if this is a custody account */
  merchantId?: string;
  /** Linked relationship ID */
  relationshipId?: string;
  /** Purpose of the account (default: custody) */
  purpose?: 'custody' | 'clearing' | 'settlement';
  /** Flag to explicitly mark as merchant account */
  isMerchantAccount?: boolean;
  /** When true the balance may go below zero: the negative amount is what the merchant owes the account owner. */
  allowNegative?: boolean;
  /** Bank account read from SMS whose reported balance this account follows. */
  smsLink?: import('@/features/bank-sms/links').SmsLink;
}

/** True when `amount` may be taken out of an account holding `balance`; only an overdraft-enabled account may go below zero. */
export function canSpendFromAccount(account: Pick<CashAccount, 'allowNegative'> | undefined | null, balance: number, amount: number): boolean {
  return !!account?.allowNegative || balance + 1e-9 >= amount;
}

/** Suffix for a dropdown option of an account that is below zero, so the merchant sees at a glance that this is money owed. */
export function negativeAccountTag(balance: number, label: string): string {
  return balance < 0 ? ` 🔻 ${label}` : '';
}

export interface CashLedgerEntry {
  id: string;
  ts: number;
  type: LedgerEntryType;
  accountId: string;
  contraAccountId?: string;
  direction: 'in' | 'out';
  amount: number;
  currency: CashCurrency;
  fxRate?: number;
  linkedEntityType?: 'batch' | 'trade' | 'relationship' | 'settlement' | 'loan';
  linkedEntityId?: string;
  note?: string;
  /** Metadata for merchant/linked tracking */
  merchantId?: string;
  relationshipId?: string;
  tradeId?: string;
  orderId?: string;
  batchId?: string;
  settlementId?: string;
  /** Why the money left, for a withdrawal: a key from lib/trading/expense-categories. Absent means not yet categorised. */
  expenseCategory?: string;
  /** Optional physical banknote breakdown for this entry, denomination -> count */
  banknoteBreakdown?: Record<number, number>;
}

/** The merchant only ever handles 500/200/100/50 QAR notes — fixed set, no per-currency variation. */
export const CASH_NOTE_DENOMINATIONS = [500, 200, 100, 50];

/** Net banknote counts on hand for an account, denomination -> count, derived from every ledger entry that recorded a breakdown. */
export function getAccountNoteTotals(accountId: string, ledger: CashLedgerEntry[]): Record<number, number> {
  const totals: Record<number, number> = {};
  for (const e of ledger || []) {
    if (e.accountId !== accountId || !e.banknoteBreakdown) continue;
    const sign = e.direction === 'in' ? 1 : -1;
    for (const [denomStr, count] of Object.entries(e.banknoteBreakdown)) {
      const denom = Number(denomStr);
      totals[denom] = (totals[denom] || 0) + sign * count;
    }
  }
  return totals;
}

/**
 * Greedily allocates a withdrawal across the largest denominations first,
 * constrained to what's actually on hand — a merchant hands over their
 * biggest notes before breaking into smaller ones. Used to auto-attach a
 * banknote breakdown to cash withdrawals (like a stock purchase) that don't
 * collect one interactively, so the Notes Details tally stays in sync with
 * the account balance instead of only moving on manual deposits/counts.
 * Any remainder that can't be matched to a note actually on hand is left
 * unallocated rather than invented.
 */
export function allocateBanknoteWithdrawal(
  available: Record<number, number>,
  amount: number,
  denominations: number[] = CASH_NOTE_DENOMINATIONS,
): Record<number, number> | undefined {
  let remaining = Math.round(amount);
  const breakdown: Record<number, number> = {};
  const sorted = [...denominations].sort((a, b) => b - a);
  for (const denom of sorted) {
    const have = Math.max(0, Math.floor(available[denom] || 0));
    if (have <= 0 || remaining < denom) continue;
    const take = Math.min(have, Math.floor(remaining / denom));
    if (take > 0) {
      breakdown[denom] = take;
      remaining -= take * denom;
    }
  }
  return Object.keys(breakdown).length > 0 ? breakdown : undefined;
}

export function getAccountBalance(accountId: string, ledger: CashLedgerEntry[]): number {
  const raw = (ledger || [])
    .filter(e => e.accountId === accountId)
    .reduce((sum, e) => sum + (e.direction === 'in' ? e.amount : -e.amount), 0);
  return Math.round(raw * 100) / 100;
}

export function getAllAccountBalances(accounts: CashAccount[], ledger: CashLedgerEntry[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const acc of accounts || []) {
    map.set(acc.id, getAccountBalance(acc.id, ledger));
  }
  return map;
}

/** Derive the legacy cashQAR total from the new multi-account ledger (User cash only) */
export function deriveCashQAR(cashAccounts: CashAccount[], cashLedger: CashLedgerEntry[]): number {
  if (!cashAccounts || cashAccounts.length === 0) return 0;
  let total = 0;
  for (const acc of cashAccounts) {
    if (acc.status !== 'active' || acc.currency !== 'QAR') continue;
    // Rule: Merchant accounts are EXCLUDED from the main dashboard cash totals
    if (acc.type === 'merchant_custody') continue;
    total += getAccountBalance(acc.id, cashLedger);
  }
  return total;
}

export interface Batch {
  id: string;
  /** Stable exchange source identity, retained when the note changes. */
  exchangeOrderNumber?: string;
  /** Immutable creation identity, retained when a purchase is edited. */
  purchaseKey?: string;
  ts: number;
  source: string;
  note: string;
  buyPriceQAR: number;
  initialUSDT: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  revisions: any[];
  /** ID of the CashAccount used to fund this batch */
  fundingAccountId?: string;
  /** ID of the CashLedgerEntry for this batch's purchase */
  fundingLedgerEntryId?: string;
  /**
   * True when the funding bank account had already paid this purchase before it
   * was recorded: no ledger entry is written, because the bank's own SMS balance
   * (smsLink) brings the account down instead.
   */
  fundingDeductedByBank?: boolean;
  /** Custody location tracking */
  custodyType?: 'self' | 'merchant';
  custodyMerchantId?: string;
  custodyRelationshipId?: string;
  /** Set when this batch was imported from a connected exchange, for a visible "already imported" marker. */
  importedFrom?: ExchangeId;
}

export type LinkedTradeStatus = 'pending_approval' | 'approved' | 'rejected' | 'cancellation_pending' | 'cancelled';

export type SettlementMode =
  | 'instant_to_self_cash'
  | 'merchant_holds_proceeds'
  | 'merchant_buys_for_me'
  | 'merchant_holds_inventory';

export type BuyerType = 'connected_customer' | 'manual_contact' | 'merchant' | 'external';
export type MirrorStatus = 'pending' | 'mirrored' | 'skipped_not_connected' | 'failed';

export interface Trade {
  id: string;
  ts: number;
  inputMode: 'USDT' | 'QAR' | 'EGP';
  amountUSDT: number;
  sellPriceQAR: number;
  feeQAR: number;
  note: string;
  voided: boolean;
  usesStock: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  revisions: any[];
  customerId: string;
  /** Buyer category: connected_customer | manual_contact | merchant | external */
  buyerType?: BuyerType;
  /** Connected customer user ID (only populated when buyerType === 'connected_customer') */
  connectedCustomerId?: string;
  /** Mirror status: tracks whether this trade has been mirrored to customer_orders */
  mirrorStatus?: MirrorStatus;
  /**
   * What the buyer's portal copy showed after the last successful sync
   * (see portalSignature in features/customers/portal-order-sync). A trade
   * whose current signature differs has been edited, voided or reassigned
   * since, and its portal order is reconciled.
   */
  mirrorSignature?: string;
  /** Manual buy price (QAR per USDT) — used when usesStock is false */
  manualBuyPrice?: number;
  /** Linked merchant deal ID (if this is a merchant order — legacy, kept for old data) */
  linkedDealId?: string;
  /** Linked relationship ID (if this is a merchant order) */
  linkedRelId?: string;
  /** Linked merchant user/profile ID (counterparty) */
  linkedMerchantId?: string;
  // ── Trade-centric agreement fields ──
  /** Agreement family: profit_share or sales_deal */
  agreementFamily?: 'profit_share' | 'sales_deal' | 'capital_transfer';
  /** Agreement template ID used */
  agreementTemplateId?: string;
  /** Partner share percentage */
  partnerPct?: number;
  /** Merchant share percentage */
  merchantPct?: number;
  /** Approval status for merchant-linked trades */
  approvalStatus?: LinkedTradeStatus;
  /** Who requested cancellation (user_id), if cancellation_pending */
  cancellationRequestedBy?: string;
  /** New Merchant-Linked Settlement Fields */
  settlementMode?: SettlementMode;
  /** Account where proceeds were/will be deposited (could be merchant custody account) */
  proceedsAccountId?: string;
  /** Dedicated merchant settlement account ID */
  merchantSettlementAccountId?: string;
  /** Where inventory is held after execution */
  inventoryCustodyMerchantId?: string;
  /** Id of the trade this one was carved out of by an order split, kept for traceability. */
  splitFromTradeId?: string;
  /** Set when this trade was imported from a connected exchange, for a visible "already imported" marker. */
  importedFrom?: ExchangeId;
  /**
   * The P2P order's own fiat leg, captured at import time, for a trade that was
   * booked here in a different currency (e.g. sold on Binance for EGP, then
   * this trade records the QAR the merchant converted it to). Absent for a
   * trade whose exchange order already settled in the trade's own currency,
   * and for any trade not imported from an exchange at all.
   */
  originalFiat?: string;
  /** Total amount in `originalFiat` the exchange order actually settled for. */
  originalFiatAmount?: number;
  /** Unit price in `originalFiat` per USDT, as reported by the exchange. */
  originalFiatPriceUSDT?: number;
  /** The exchange's own order number, for tracing this trade back to its source order. */
  exchangeOrderNumber?: string;
  /** The exchange counterparty's nickname, as reported by the exchange (may differ from the saved buyer name). */
  exchangeCounterparty?: string;
  /**
   * Set (together with `voided`) when this order was tagged as a USDT
   * borrow repayment / loan-out instead of a sale — see UsdtTransferSource.
   * Its exchange links stay "imported" so the inbox never re-offers it.
   */
  usdtTransferKind?: 'borrow_repay' | 'lend_out';
  /** Set when this order is the network/transfer fee paid to move USDT, tied to that move's id; it goes with the move. */
  transferFeeOf?: string;
  /**
   * Set when this order is a sale another merchant made of USDT I sent them
   * to sell (a consignment). Stock was already taken out when it was sent, so
   * the order never uses stock; `feeQAR` is the partner's profit share and
   * `remitQAR` is what the partner still has to hand over to me.
   */
  consignment?: {
    id: string;
    partnerSharePct: number;
    /** Gross cash the owner is entitled to from this sale, before offsets and settlements. */
    remitQAR: number;
    /** Cash already settled to the owner (or, on the receiver side, already paid to the owner). */
    remittedQAR: number;
    /** Replacement USDT bought out of this sale's proceeds, netted against the receivable/payable. */
    purchaseOffsetQAR?: number;
    /** Receiver side: the owner's cash currently held. */
    payableQAR?: number;
    /** Which side of the consignment this trade belongs to. */
    role?: 'owner' | 'receiver';
    /** Receiver-side purchase event ids already applied, so a retry cannot offset twice. */
    purchaseIds?: string[];
    /** Receiver-side account that received the sale proceeds, reused for purchases and settlement. */
    cashAccountId?: string;
    /** The merchant kept the USDT at an agreed price: all of the profit is the owner's and no sale is shared. */
    buyout?: boolean;
    /** USDT that never came back and both merchants agreed is unaccounted for; booked as a loss at cost. */
    shortfall?: boolean;
  };
}

export interface Customer {
  id: string;
  /**
   * The buyer's identity key. Trades, loans and statement links are all matched
   * back to a customer by name, so this must stay stable for the life of the
   * record — repointing it (to the other language's spelling, say) makes the
   * next order fail to match and silently start a second customer record,
   * splitting the buyer's history in a way nothing surfaces as an error.
   * Per-language display names go in nameEn/nameAr instead.
   */
  name: string;
  /** Optional per-language names — when set, UI should show whichever matches the active language. */
  nameEn?: string;
  nameAr?: string;
  phone: string;
  tier: string;
  dailyLimitUSDT: number;
  notes: string;
  createdAt: number;
  /**
   * The customer-portal account (auth user id) this buyer signs in with, once
   * linked. Separate from `id` (the buyer's permanent identity), from the
   * display names, and from the login username. See
   * docs/customer-identity-lifecycle.md.
   */
  portalUserId?: string;
  /**
   * This buyer trades in a second currency (EGP): when picked as the buyer on
   * a new sale, the order form offers an EGP leg so the sale is recorded like
   * an imported P2P EGP order — same QAR price, plus the EGP amount the buyer
   * actually paid — and the customer portal shows the order in EGP.
   */
  multiCurrency?: boolean;
}

/** Picks the name matching the active language, falling back to the other language then the legacy `name`. */
export function resolveCustomerName(customer: Pick<Customer, 'name' | 'nameEn' | 'nameAr'>, lang: 'en' | 'ar'): string {
  const primary = lang === 'ar' ? customer.nameAr : customer.nameEn;
  const secondary = lang === 'ar' ? customer.nameEn : customer.nameAr;
  return [primary, secondary, customer.name].filter(isMeaningfulBuyerName).map(normalizeBuyerName)[0] ?? '';
}

/**
 * Every name this buyer may be known by. Name-based identity lookups must
 * check all of them: a buyer whose Arabic name was typed on the order form
 * has to resolve to the same record as one typed in English, or the order
 * lands on a brand-new customer the buyer's own statement link doesn't cover.
 */
export function customerNameVariants(customer: Pick<Customer, 'name' | 'nameEn' | 'nameAr'>): string[] {
  return [customer.name, customer.nameEn, customer.nameAr].filter(
    (n): n is string => isMeaningfulBuyerName(n),
  );
}

export interface DerivedBatch {
  id: string;
  buyPriceQAR: number;
  initialUSDT: number;
  remainingUSDT: number;
  /** True for a stock layer created by borrowed / returned USDT rather than a purchase. */
  isTransfer?: boolean;
}

export interface TradeCalcResult {
  ok: boolean;
  netQAR: number;
  avgBuyQAR: number;
  margin: number;
  ppu: number;
  slices: { batchId: string; qty: number; cost: number }[];
  coveredQty: number;
  shortfallQty: number;
  totalCost: number;
}

export interface StockLayer {
  id: string;
  ts: number;
  remainingQty: number;
  buyPrice: number;
}

export interface FifoConsumeRow {
  layerId: string;
  qty: number;
  buyPrice: number;
  cost: number;
}

export interface FifoResult {
  coveredQty: number;
  shortfallQty: number;
  totalCost: number;
  unitCost: number | null;
  consumed: FifoConsumeRow[];
}

export function consumeFifo(layers: StockLayer[], sellQty: number): FifoResult {
  const ordered = layers.filter(l => l.remainingQty > 0);

  let remainingToSell = Math.max(0, sellQty);
  let coveredQty = 0;
  let totalCost = 0;
  const consumed: FifoConsumeRow[] = [];

  for (const layer of ordered) {
    if (remainingToSell <= 0) break;

    const takeQty = Math.min(layer.remainingQty, remainingToSell);
    const cost = takeQty * layer.buyPrice;
    consumed.push({
      layerId: layer.id,
      qty: takeQty,
      buyPrice: layer.buyPrice,
      cost,
    });
    coveredQty += takeQty;
    totalCost += cost;
    remainingToSell -= takeQty;
  }

  return {
    coveredQty,
    shortfallQty: remainingToSell,
    totalCost,
    unitCost: coveredQty > 0 ? totalCost / coveredQty : null,
    consumed,
  };
}

export interface CashTransaction {
  id: string;
  ts: number;
  type: 'deposit' | 'withdraw' | 'batch_purchase' | 'sale_deposit';
  amount: number;
  balanceAfter: number;
  owner: string;
  bankAccount: string;
  note: string;
}

/** One repayment against a customer loan. */
export type RepaymentMethod = 'cash' | 'bank';

export interface LoanRepayment {
  id: string;
  ts: number;
  amount: number;
  /** Cash account the money was received into (if any) */
  accountId?: string;
  /** ID of the companion CashLedgerEntry that credited the account */
  ledgerEntryId?: string;
  note?: string;
  /** How the money was handed over. Unset on payments recorded before the merchant could choose. */
  method?: RepaymentMethod;
  /**
   * Shared id across the repayments created by one physical payment that was
   * split to close several orders/loans at once — lets the statement show
   * them as a single payment instead of one row per order.
   */
  batchId?: string;
}

/**
 * A customer loan/credit sale: value handed over now, repaid over time.
 *
 * Repayments are stored ON the loan (not derived by scanning cashLedger)
 * because the cash_ledger table constrains `type` and `linked_entity_type`
 * to a fixed allow-list — a 'loan'-linked row is rejected outright and its
 * link column is stripped, so ledger-derived totals silently reset to zero.
 * The loan lives in the tracker snapshot JSON, which has no such constraints.
 */
export interface CustomerLoan {
  id: string;
  ts: number;
  customerId: string;
  /** Optional linked order/trade this loan financed */
  tradeId?: string;
  /** Emergency sale: the buyer needed the funds immediately, so it was sold at the emergency price. */
  emergency?: boolean;
  /** Principal amount owed, in `currency` */
  principal: number;
  currency: CashCurrency;
  /** Account the principal was disbursed from (for the disbursement ledger entry) */
  fundingAccountId?: string;
  /** ID of the CashLedgerEntry recording the disbursement */
  disbursementLedgerEntryId?: string;
  /** Repayments received against this loan */
  repayments?: LoanRepayment[];
  note?: string;
  status: 'open' | 'closed';
  createdAt: number;
  /** QAR conversion rate applied when this loan was derived from an exchange sell order. */
  qarRate?: number;
  /** Exchange the source order came from, e.g. 'binance'. */
  sourceExchange?: string;
  /** exchange_p2p_orders.id this loan was created from, used to avoid re-linking the same order. */
  sourceOrderId?: string;
  /**
   * Bumped on every edit to this loan or its repayments (added, edited, or
   * deleted). customerLoans is always merged by id across devices, never
   * overwritten, and a plain union has no way to tell "this device's copy
   * is stale" from "this device made the latest change" -- both look like
   * "an object with this id exists." Comparing updatedAt at merge time
   * (mergeLoansByRecency) is what lets the actually-latest edit win instead
   * of whichever device happens to save next.
   */
  updatedAt?: number;
}

export function getLoanRepaid(loan: CustomerLoan): number {
  const raw = (loan.repayments || []).reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  return Math.round(raw * 100) / 100;
}

export function getLoanRemaining(loan: CustomerLoan): number {
  return Math.max(0, Math.round((loan.principal - getLoanRepaid(loan)) * 100) / 100);
}

/**
 * Fold a duplicate customer record into the canonical one it was split from
 * (typically the connected-customer id, once a manually-added buyer of the
 * same name later links their account). Every trade and loan pointing at
 * `fromId` is repointed at `intoId`, and the duplicate customer row is
 * dropped, so the buyer never shows as two separate accounts again.
 */
export function mergeCustomerRecords(
  state: Pick<TrackerState, 'customers' | 'trades' | 'customerLoans' | 'deletedCustomerIds'>,
  fromId: string,
  intoId: string,
): Pick<TrackerState, 'customers' | 'trades' | 'customerLoans' | 'deletedCustomerIds'> {
  if (!fromId || !intoId || fromId === intoId) return state;
  return {
    customers: state.customers.filter(c => c.id !== fromId),
    trades: state.trades.map(t => (t.customerId === fromId ? { ...t, customerId: intoId } : t)),
    customerLoans: (state.customerLoans || []).map(l => (l.customerId === fromId ? { ...l, customerId: intoId } : l)),
    deletedCustomerIds: Array.from(new Set([...(state.deletedCustomerIds || []), fromId])).slice(-500),
  };
}

/**
 * Strips any tombstoned repayment out of every loan's own repayments array
 * and re-derives status (a loan a deleted repayment had settled reopens) --
 * see TrackerState.deletedRepaymentIds for why a plain merge can't do this.
 */
export function withoutDeletedRepayments(
  loans: CustomerLoan[] | undefined,
  deletedRepaymentIds: string[] | undefined,
): CustomerLoan[] {
  if (!Array.isArray(loans) || loans.length === 0) return [];
  const deleted = new Set(deletedRepaymentIds || []);
  if (deleted.size === 0) return loans;
  return loans.map(loan => {
    const repayments = loan.repayments || [];
    if (!repayments.some(r => deleted.has(r.id))) return loan;
    const nextLoan = { ...loan, repayments: repayments.filter(r => !deleted.has(r.id)) };
    return { ...nextLoan, status: getLoanRemaining(nextLoan) <= 0 ? 'closed' : 'open' };
  });
}

/**
 * Merges two customerLoans arrays by id, but — unlike a plain union where
 * whichever side happens to be "incoming" always wins — keeps whichever
 * side's copy of a shared id has the later `updatedAt`. A device with a
 * stale in-memory loan (an edit or a repayment deletion made elsewhere
 * since it last loaded) no longer overwrites the newer copy just because it
 * saves next; a loan with no `updatedAt` at all (never touched by this
 * logic) is treated as older than any timestamped copy.
 */
export function mergeLoansByRecency(
  base: CustomerLoan[] | undefined,
  incoming: CustomerLoan[] | undefined,
): CustomerLoan[] {
  const out = new Map<string, CustomerLoan>();
  for (const loan of base || []) out.set(loan.id, loan);
  for (const loan of incoming || []) {
    const existing = out.get(loan.id);
    if (!existing || (loan.updatedAt || 0) >= (existing.updatedAt || 0)) {
      out.set(loan.id, loan);
    }
  }
  return Array.from(out.values());
}

export function mergeBatchesByRecency(
  base: Batch[] | undefined,
  incoming: Batch[] | undefined,
): Batch[] {
  const out = new Map<string, Batch>();
  for (const batch of base || []) out.set(batch.id, batch);
  for (const batch of incoming || []) {
    const existing = out.get(batch.id);
    // Use most recent revision timestamp, fallback to batch ts if no revisions
    const incomingTime = (batch.revisions?.[0]?.at || batch.ts || 0);
    const existingTime = (existing?.revisions?.[0]?.at || existing?.ts || 0);
    if (!existing || incomingTime >= existingTime) {
      out.set(batch.id, batch);
    }
  }
  return Array.from(out.values());
}

/** One customer payment (a loan repayment) landing on a calendar day. */
export interface DayPayment {
  id: string;
  ts: number;
  amount: number;
  currency: CashCurrency;
  customerId: string;
  note?: string;
}

/**
 * Bucket customer payments by day-of-month for one month.
 *
 * Repayments live on the loan, never in the cash ledger: the cloud
 * `cash_ledger` schema coerces a 'loan_repayment' row to a plain 'deposit',
 * so the ledger cannot tell a repayment apart from any other cash-in. The
 * loan's own `repayments` array is the only faithful record.
 *
 * Deleted loans are tombstoned rather than removed until sync prunes them,
 * so they are filtered out here — otherwise a deleted loan's payments would
 * keep showing on the calendar.
 */
export function getMonthlyLoanPayments(
  loans: CustomerLoan[] | undefined,
  deletedLoanIds: string[] | undefined,
  year: number,
  month: number,
): Record<number, DayPayment[]> {
  const deleted = new Set(deletedLoanIds || []);
  const byDay: Record<number, DayPayment[]> = {};
  for (const loan of loans || []) {
    if (deleted.has(loan.id)) continue;
    for (const r of loan.repayments || []) {
      const amount = Number(r.amount) || 0;
      if (!amount) continue;
      const dt = new Date(r.ts);
      if (!Number.isFinite(dt.getTime())) continue;
      if (dt.getFullYear() !== year || dt.getMonth() !== month) continue;
      const day = dt.getDate();
      (byDay[day] ||= []).push({
        id: r.id, ts: r.ts, amount,
        currency: loan.currency, customerId: loan.customerId, note: r.note,
      });
    }
  }
  return byDay;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  notes: string;
  createdAt: number;
}

export type MerchantNoteKind = 'month' | 'day';

/**
 * A freeform notebook entry. There is exactly one month note per month and
 * one day note per calendar day, keyed by `merchant-note:<kind>:<period>`.
 * The stable id lets edits from two devices merge by `updatedAt` instead of
 * creating duplicate notes for the same period.
 */
export interface MerchantNote {
  id: string;
  kind: MerchantNoteKind;
  /** `YYYY-MM-DD` for a day note, `YYYY-MM` for a month note. */
  period: string;
  body: string;
  createdAt: number;
  updatedAt: number;
}

export interface TrackerState {
  currency: 'QAR' | 'EGP' | 'USDT';
  range: string;
  batches: Batch[];
  trades: Trade[];
  customers: Customer[];
  suppliers: Supplier[];
  cashQAR: number;
  cashOwner: string;
  cashHistory: CashTransaction[];
  /** Multi-wallet cash accounts (replaces single cashQAR for multi-account users) */
  cashAccounts: CashAccount[];
  /** Immutable cash ledger — every balance change appends here */
  cashLedger: CashLedgerEntry[];
  /** Customer loans/credit sales — principal tracked against repayments in cashLedger */
  customerLoans?: CustomerLoan[];
  /**
   * Ids of loans deleted locally. Every sync path that combines this
   * device's state with another copy (another tab, another team member,
   * or a stale in-flight save) unions collections by id rather than
   * diffing — a union can never express "this was deleted," so a loan
   * removed here would silently come back the next time a stale copy
   * saves. Tombstoning the id and filtering it out of every merge is
   * what makes the deletion stick.
   */
  deletedLoanIds?: string[];
  /**
   * Ids of stock batches deleted locally. Batches, unlike trades (which only
   * get `voided: true`), are truly removed from the `batches` array on
   * delete — so every save always merges (unions) this device's batches with
   * whatever the cloud row currently has, rather than overwriting it wholesale,
   * to stop one device/tab whose in-memory batch list is momentarily behind
   * another device's from wiping out batches it simply doesn't know about yet
   * (the "imported batches show, then disappear" failure). A plain union
   * alone would then make a real delete un-doable — the deleted id is
   * tombstoned here and filtered out of every merge so the delete still
   * sticks. See deletedLoanIds for the identical pattern applied to loans.
   */
  deletedBatchIds?: string[];
  /**
   * Ids of trades removed outright (not merely voided) locally, or by a
   * direct out-of-band correction to the cloud row. The normal UI delete
   * path only ever sets `voided: true` and leaves the record in place — see
   * deletedBatchIds above for why an in-place flag flip still needs this:
   * mergeArrayById lets the incoming (often stale) copy win over cloud for
   * any id present in both, so a device whose local trade array predates a
   * voided:true flip, or a genuine removal, will silently reintroduce the
   * old row — with the old voided state, amounts, and customer — the next
   * time it saves anything at all. Any code path that actually drops a
   * trade from the array (rather than voiding it) must add its id here so
   * every subsequent merge filters it back out. See deletedLoanIds for the
   * identical pattern applied to loans.
   */
  deletedTradeIds?: string[];
  /**
   * Ids of individual loan repayments removed outright (a repayment deleted
   * off an otherwise-still-open loan, not the whole loan). The loan itself
   * survives, so deletedLoanIds doesn't cover this — mergeArrayById/unionById
   * still merge customerLoans by loan id, and whichever side's copy of that
   * loan object wins carries its own `repayments` array wholesale. A stale
   * device that still has the deleted repayment in its in-memory copy of the
   * loan resurrects it the next time it saves anything at all. Tombstoning
   * the repayment id here, and filtering every loan's repayments array by it
   * on every merge, is what makes the deletion stick. See deletedLoanIds for
   * the identical pattern applied one level up.
   */
  deletedRepaymentIds?: string[];
  /**
   * Ids of customer records dropped by mergeCustomerRecords (folding a
   * duplicate buyer into its canonical record). customers is unioned by id
   * on every save/merge, same as trades/batches/loans — a plain union alone
   * would let a stale device's still-present copy of the folded-away
   * duplicate silently resurrect it the next time that device saves
   * anything. See deletedBatchIds for the identical pattern.
   */
  deletedCustomerIds?: string[];
  /**
   * USDT borrowed from / lent to other merchants. Not orders: they move
   * stock through FIFO but carry no revenue or profit. Voided rather than
   * removed, and merged by `updatedAt` (see mergeTransfersByRecency).
   */
  /** Present only on a reconciled funding pilot. Incremented with each server USDT projection. */
  watchFundingCursor?: number;
  usdtTransfers?: UsdtTransfer[];
  /** Merchant notebook: one month note per month and one day note per day. */
  merchantNotes?: MerchantNote[];
  /** Tombstones (`id@deletedAt`) so stale copies cannot resurrect deleted notes. */
  deletedMerchantNoteIds?: string[];
  /**
   * Accounts that Orders and Stock preselect for automatic cash movements.
   * Optional so older snapshots keep loading; the resolver ignores an id
   * whose account was deleted, deactivated, or moved to another currency.
   */
  defaultSaleCashAccountId?: string;
  defaultStockCashAccountId?: string;
  settings: { lowStockThreshold: number; priceAlertThreshold: number };
  cal: { year: number; month: number; selectedDay: number | null };
}

export interface DerivedState {
  /** Real batches plus inbound borrow/lend layers (flagged `isTransfer`). */
  batches: DerivedBatch[];
  tradeCalc: Map<string, TradeCalcResult>;
  /** FIFO cost of each outbound borrow repayment / loan-out, keyed by transfer id. */
  transferCalc?: Map<string, TransferCalcResult>;
}

export interface TransferCalcResult {
  coveredQty: number;
  shortfallQty: number;
  totalCost: number;
  unitCost: number | null;
  slices: { batchId: string; qty: number; cost: number }[];
}

// ── FIFO computation ──

/** Returns true if a trade should be excluded from FIFO stock consumption */
function isTradeInactive(t: Trade): boolean {
  if (t.voided) return true;
  const status = t.approvalStatus;
  if (status === 'cancelled' || status === 'rejected') return true;
  return false;
}

/**
 * Select eligible batches for a trade using merchant-aware FIFO.
 * If the trade is linked to a merchant (via linkedMerchantId or linkedRelId),
 * prefer batches whose source matches the merchant/supplier name.
 * Fall back to all remaining batches if merchant pool is exhausted.
 */
function selectEligibleBatches(
  trade: Trade,
  sortedBatches: Batch[],
  remaining: Map<string, number>,
): Batch[] {
  // If the trade is merchant-linked, try to identify supplier-specific batches
  const merchantId = trade.linkedMerchantId;
  if (merchantId) {
    const merchantBatches = sortedBatches.filter(b => {
      const rem = remaining.get(b.id) || 0;
      if (rem <= 0) return false;
      // Match by source containing the merchant ID (case-insensitive)
      const src = (b.source || '').toLowerCase();
      return src.includes(merchantId.toLowerCase());
    });
    if (merchantBatches.length > 0) {
      // Merchant pool first, then remaining global pool as fallback
      const globalFallback = sortedBatches.filter(b => {
        const rem = remaining.get(b.id) || 0;
        return rem > 0 && !merchantBatches.includes(b);
      });
      return [...merchantBatches, ...globalFallback];
    }
  }
  // Default: global FIFO order
  return sortedBatches;
}

export function computeFIFO(allBatches: Batch[], allTrades: Trade[], transfers?: UsdtTransfer[]): DerivedState {
  const activeTransfers = (transfers || []).filter(isTransferActive);
  if (activeTransfers.length === 0) {
    return runFIFO(allBatches, allTrades, [], new Map());
  }
  // The part of a batch tagged as borrowed / returned USDT is replaced by
  // that movement, so only the rest of the batch is still a purchase. Tagged
  // orders need nothing here: a whole-order tag voids the trade and a
  // partial one has already shrunk its amountUSDT.
  // A tag that reuses the batch's own id (made before partial tags existed)
  // stands in for the whole batch; otherwise the batch keeps its id with the
  // untagged remainder, zero once fully tagged, so per-batch lookups work.
  const taggedByBatch = taggedAmountBySource(activeTransfers, 'batch');
  const transferIds = new Set(activeTransfers.map(t => t.id));
  const batches: Batch[] = [];
  for (const b of allBatches) {
    const tagged = taggedByBatch.get(b.id) || 0;
    if (tagged <= 0) batches.push(b);
    else if (!transferIds.has(b.id)) batches.push({ ...b, initialUSDT: Math.max(0, b.initialUSDT - tagged) });
  }
  const trades = allTrades;
  // Inbound transfer layers are priced from the FIFO cost of the outbound
  // transfers they pair with, which in turn can draw on those same layers.
  // Quantities never depend on prices, so iterating the pricing converges.
  const provisional = (t: UsdtTransfer) => provisionalTransferPrice(t, batches);
  let prices = new Map<string, number>();
  for (const t of activeTransfers) if (isTransferIn(t)) prices.set(t.id, provisional(t));
  let derived = runFIFO(batches, trades, activeTransfers, prices);
  for (let i = 0; i < 12; i += 1) {
    const next = resolveTransferInPrices(activeTransfers, derived.transferCalc, provisional);
    // A merchant transfer carries its own agreed price; it never borrows the
    // cost of whatever loan it happens to pair with.
    for (const t of activeTransfers) if (isMerchantTransfer(t)) next.set(t.id, Number(t.merchantTransfer?.priceQAR) || 0);
    let delta = 0;
    for (const [id, p] of next) delta = Math.max(delta, Math.abs(p - (prices.get(id) ?? 0)));
    prices = next;
    derived = runFIFO(batches, trades, activeTransfers, prices);
    if (delta < 1e-9) break;
  }
  return derived;
}

function runFIFO(
  batches: Batch[],
  trades: Trade[],
  transfers: UsdtTransfer[],
  transferInPrices: Map<string, number>,
): DerivedState {
  // Inbound borrow/lend transfers are stock layers alongside real batches.
  const transferLayers: Batch[] = transfers.filter(isTransferIn).map(t => ({
    id: t.id,
    ts: t.ts,
    source: '',
    note: '',
    buyPriceQAR: transferInPrices.get(t.id) ?? 0,
    initialUSDT: Number(t.amountUSDT),
    revisions: [],
  }));
  const transferLayerIds = new Set(transferLayers.map(l => l.id));
  const sortedBatches = [...batches, ...transferLayers].sort((a, b) => a.ts - b.ts);
  const remaining = new Map<string, number>();
  for (const b of sortedBatches) remaining.set(b.id, b.initialUSDT);

  const tradeCalc = new Map<string, TradeCalcResult>();
  const transferCalc = new Map<string, TransferCalcResult>();
  // Filter out inactive trades (voided, cancelled, rejected) from stock consumption
  const sortedTrades = [...trades].filter(t => !isTradeInactive(t) && t.usesStock).sort((a, b) => a.ts - b.ts);
  const outTransfers = transfers.filter(t => !isTransferIn(t));
  const events: ({ trade: Trade } | { transfer: UsdtTransfer })[] = [
    ...sortedTrades.map(trade => ({ trade })),
    ...outTransfers.map(transfer => ({ transfer })),
  ];
  if (outTransfers.length > 0) {
    events.sort((a, b) => ('trade' in a ? a.trade.ts : a.transfer.ts) - ('trade' in b ? b.trade.ts : b.transfer.ts));
  }

  for (const ev of events) {
    if ('transfer' in ev) {
      // Outbound borrow repayment / loan-out: stock leaves through FIFO at
      // cost, with no revenue and no profit — it is not a sale.
      const x = ev.transfer;
      const layers: StockLayer[] = sortedBatches.map(b => ({
        id: b.id,
        ts: b.ts,
        remainingQty: Math.max(0, remaining.get(b.id) || 0),
        buyPrice: b.buyPriceQAR,
      }));
      // A move that names a batch takes from it first, then the rest by FIFO.
      if (x.fromBatchId) {
        const preferred = layers.findIndex(l => l.id === x.fromBatchId && l.remainingQty > 0);
        if (preferred > 0) layers.unshift(...layers.splice(preferred, 1));
      }
      const fifo = consumeFifo(layers, Number(x.amountUSDT));
      for (const row of fifo.consumed) {
        const rem = remaining.get(row.layerId) || 0;
        remaining.set(row.layerId, Math.max(0, rem - row.qty));
      }
      // A merchant transfer leaves stock at the price the two merchants
      // agreed on, not at whatever FIFO layers happen to be consumed.
      const merchantPrice = isMerchantTransfer(x) ? Number(x.merchantTransfer?.priceQAR) || 0 : 0;
      const totalCost = merchantPrice > 0 ? Number(x.amountUSDT) * merchantPrice : fifo.totalCost;
      transferCalc.set(x.id, {
        coveredQty: fifo.coveredQty,
        shortfallQty: fifo.shortfallQty,
        totalCost,
        unitCost: merchantPrice > 0 ? merchantPrice : fifo.unitCost,
        slices: fifo.consumed.map(row => ({ batchId: row.layerId, qty: row.qty, cost: row.cost })),
      });
      continue;
    }
    const t = ev.trade;
    // Use merchant-aware batch selection
    const eligibleBatches = selectEligibleBatches(t, sortedBatches, remaining);
    const layers: StockLayer[] = eligibleBatches.map(b => ({
      id: b.id,
      ts: b.ts,
      remainingQty: Math.max(0, remaining.get(b.id) || 0),
      buyPrice: b.buyPriceQAR,
    }));
    const fifo = consumeFifo(layers, t.amountUSDT);
    const slices = fifo.consumed.map(row => ({ batchId: row.layerId, qty: row.qty, cost: row.cost }));

    for (const row of fifo.consumed) {
      const rem = remaining.get(row.layerId) || 0;
      remaining.set(row.layerId, Math.max(0, rem - row.qty));
    }

    const fullyMatched = fifo.shortfallQty <= 0;
    const rev = t.amountUSDT * t.sellPriceQAR;
    const netQAR = fullyMatched ? rev - fifo.totalCost - t.feeQAR : 0;
    const avgBuyQAR = fullyMatched && t.amountUSDT > 0 ? fifo.totalCost / t.amountUSDT : 0;
    const margin = fullyMatched && rev > 0 ? (netQAR / rev) * 100 : 0;

    tradeCalc.set(t.id, {
      ok: fullyMatched || !t.usesStock,
      netQAR,
      avgBuyQAR,
      margin,
      ppu: rev > 0 ? netQAR / t.amountUSDT : 0,
      slices,
      coveredQty: fifo.coveredQty,
      shortfallQty: fifo.shortfallQty,
      totalCost: fifo.totalCost,
    });
  }

  // Non-stock trades (manual mode) — use manualBuyPrice for cost
  // Also exclude inactive trades here
  for (const t of trades.filter(t => !isTradeInactive(t) && !t.usesStock)) {
    const rev = t.amountUSDT * t.sellPriceQAR;
    const cost = t.manualBuyPrice ? t.amountUSDT * t.manualBuyPrice : 0;
    const netQAR = rev - cost - t.feeQAR;
    const avgBuyQAR = t.manualBuyPrice || 0;
    const margin = rev > 0 ? (netQAR / rev) * 100 : 0;
    tradeCalc.set(t.id, {
      ok: true,
      netQAR,
      avgBuyQAR,
      margin,
      ppu: rev > 0 ? netQAR / t.amountUSDT : 0,
      slices: [],
      coveredQty: t.amountUSDT,
      shortfallQty: 0,
      totalCost: cost,
    });
  }

  const derivedBatches: DerivedBatch[] = sortedBatches.map(b => {
    const row: DerivedBatch = {
      id: b.id,
      buyPriceQAR: b.buyPriceQAR,
      initialUSDT: b.initialUSDT,
      remainingUSDT: Math.max(0, remaining.get(b.id) || 0),
    };
    if (transferLayerIds.has(b.id)) row.isTransfer = true;
    return row;
  });

  return { batches: derivedBatches, tradeCalc, transferCalc };
}

export function totalStock(derived: DerivedState): number {
  return derived.batches.reduce((s, b) => s + Math.max(0, b.remainingUSDT), 0);
}

export function stockCostQAR(derived: DerivedState): number {
  return derived.batches.reduce((s, b) => s + Math.max(0, b.remainingUSDT) * b.buyPriceQAR, 0);
}

export function getWACOP(derived: DerivedState): number | null {
  const a = derived.batches.filter(b => b.remainingUSDT > 0);
  if (!a.length) return null;
  const tv = a.reduce((s, b) => s + b.remainingUSDT * b.buyPriceQAR, 0);
  const ta = a.reduce((s, b) => s + b.remainingUSDT, 0);
  return ta > 0 ? tv / ta : null;
}

export function inRange(ts: number, range: string, at = Date.now()): boolean {
  const now = new Date(at);
  const nowTs = now.getTime();
  const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();

  if (range === 'all') return true;
  if (range === 'today') return ts >= startOfDay(nowTs);
  if (range === '7d') return ts >= nowTs - 7 * 864e5;
  if (range === '30d') return ts >= nowTs - 30 * 864e5;
  if (range === 'this_month') return ts >= startOfThisMonth;
  if (range === 'last_month') return ts >= startOfLastMonth && ts < startOfThisMonth;
  return true;
}

/** Apply merchant share to net profit for linked trades (show only "my cut") */
function getMySharePct(trade: Trade): number {
  // Legacy rows may store 0 or invalid pct values; recover from partnerPct when possible.
  const merchantPct = Number(trade.merchantPct);
  if (Number.isFinite(merchantPct) && merchantPct > 0 && merchantPct <= 100) return merchantPct;
  const partnerPct = Number(trade.partnerPct);
  if (Number.isFinite(partnerPct) && partnerPct >= 0 && partnerPct < 100) return 100 - partnerPct;
  return 100;
}

export function applyMyShare(trade: Trade, fullNet: number): number {
  if (trade.linkedDealId || trade.linkedRelId) {
    return fullNet * getMySharePct(trade) / 100;
  }
  return fullNet;
}

export function kpiFor(state: TrackerState, derived: DerivedState, range: string) {
  const trades = state.trades.filter(t => !isTradeInactive(t) && inRange(t.ts, range));
  let rev = 0, net = 0, qty = 0, fee = 0;
  for (const t of trades) {
    const c = derived.tradeCalc.get(t.id);
    const tradeRev = t.amountUSDT * t.sellPriceQAR;
    rev += tradeRev;
    qty += t.amountUSDT;
    fee += t.feeQAR;
    let fullNet = 0;
    if (c?.ok) {
      fullNet = c.netQAR;
    } else if (t.manualBuyPrice) {
      fullNet = tradeRev - (t.amountUSDT * t.manualBuyPrice) - t.feeQAR;
    }
    net += applyMyShare(t, fullNet);
  }
  const margins = trades
    .map(t => { const c = derived.tradeCalc.get(t.id); return c?.ok ? c.margin : null; })
    .filter((x): x is number => x !== null);
  const avgMgn = margins.length ? margins.reduce((s, v) => s + v, 0) / margins.length : 0;
  return { rev, net, qty, fee, count: trades.length, avgMgn };
}

export function rangeLabel(range: string): string {
  if (range === 'today') return 'Today';
  if (range === '7d') return '7 Days';
  if (range === '30d') return '30 Days';
  if (range === 'this_month') return 'This Month';
  if (range === 'last_month') return 'Last Month';
  if (range === 'all') return 'All Time';
  return range;
}

export function batchCycleTime(state: TrackerState, derived: DerivedState, id: string): number | null {
  const b = state.batches.find(x => x.id === id);
  if (!b) return null;
  const cs = state.trades.filter(t => {
    const c = derived.tradeCalc.get(t.id);
    return c?.ok && c.slices.some(s => s.batchId === id);
  });
  return cs.length ? Math.max(...cs.map(t => t.ts)) - b.ts : null;
}
