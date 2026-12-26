import { preserveExchangeRegistrations } from './exchange-registration';
// Production-ready tracker state bootstrap — loads imported/local state first, then cloud
import { computeFIFO, mergeLoansByRecency, withoutDeletedRepayments, type TrackerState, type DerivedState } from './tracker-helpers';
import { mergeTransfersByRecency } from './usdt-transfers';
import { mergeDeletedMerchantNoteIds, mergeMerchantNotesByRecency, withoutDeletedMerchantNotes } from './merchant-notes';
import { getCurrentTrackerState, hasMeaningfulTrackerData, isTrackerDataCleared } from './tracker-backup';

interface StateOverrides {
  lowStockThreshold?: number;
  priceAlertThreshold?: number;
  range?: string;
  currency?: 'QAR' | 'EGP' | 'USDT';
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Union deleted-loan tombstones from two sources, capped to a sane size. */
function unionDeletedLoanIds(a: string[] | undefined, b: string[] | undefined): string[] {
  return Array.from(new Set([...(a || []), ...(b || [])])).slice(-500);
}

/** Drop any loan whose id has been tombstoned — see TrackerState.deletedLoanIds. */
function withoutDeletedLoans(
  loans: import('./tracker-helpers').CustomerLoan[] | undefined,
  deletedLoanIds: string[] | undefined,
): import('./tracker-helpers').CustomerLoan[] {
  if (!Array.isArray(loans) || loans.length === 0) return [];
  const deleted = new Set(deletedLoanIds || []);
  return deleted.size === 0 ? loans : loans.filter(l => !deleted.has(l.id));
}

/** Union deleted-repayment tombstones from two sources, capped to a sane size. */
function unionDeletedRepaymentIds(a: string[] | undefined, b: string[] | undefined): string[] {
  return Array.from(new Set([...(a || []), ...(b || [])])).slice(-500);
}

/** Union deleted-batch tombstones from two sources, capped to a sane size. */
function unionDeletedBatchIds(a: string[] | undefined, b: string[] | undefined): string[] {
  return Array.from(new Set([...(a || []), ...(b || [])])).slice(-500);
}

/** Drop any batch whose id has been tombstoned — see TrackerState.deletedBatchIds. */
function withoutDeletedBatches(
  batches: import('./tracker-helpers').Batch[] | undefined,
  deletedBatchIds: string[] | undefined,
): import('./tracker-helpers').Batch[] {
  if (!Array.isArray(batches) || batches.length === 0) return [];
  const deleted = new Set(deletedBatchIds || []);
  return deleted.size === 0 ? batches : batches.filter(b => !deleted.has(b.id));
}

function stripCashState(stored: Partial<TrackerState> | null): Partial<TrackerState> | null {
  if (!stored) return stored;
  return {
    ...stored,
    cashQAR: 0,
    cashOwner: '',
    cashHistory: [],
    cashAccounts: [],
    cashLedger: [],
    customerLoans: [],
  };
}

function loadStoredTrackerState(): Partial<TrackerState> | null {
  if (typeof window === 'undefined') return null;

  const stored = getCurrentTrackerState(window.localStorage);
  if (!stored || typeof stored !== 'object') return null;

  const candidate = stored as Partial<TrackerState>;
  if (!hasMeaningfulTrackerData(candidate)) {
    return null;
  }

  return isTrackerDataCleared(window.localStorage) ? stripCashState(candidate) : candidate;
}

/** Build a TrackerState from a source (local or cloud), with overrides */
export function buildStateFrom(
  stored: Partial<TrackerState> | null,
  overrides?: StateOverrides,
): { state: TrackerState; derived: DerivedState } {
  const now = new Date();

  const state: TrackerState = {
    currency: overrides?.currency ?? (stored?.currency === 'USDT' ? 'USDT' : 'QAR'),
    range: overrides?.range ?? (typeof stored?.range === 'string' ? stored.range : '7d'),
    batches: withoutDeletedBatches(stored?.batches, stored?.deletedBatchIds),
    trades: Array.isArray(stored?.trades) ? stored.trades : [],
    customers: Array.isArray(stored?.customers) ? stored.customers : [],
    suppliers: Array.isArray(stored?.suppliers) ? stored.suppliers : [],
    cashQAR: asNumber(stored?.cashQAR, 0),
    cashOwner: typeof stored?.cashOwner === 'string' ? stored.cashOwner : '',
    cashHistory: Array.isArray(stored?.cashHistory) ? stored.cashHistory : [],
    cashAccounts: Array.isArray(stored?.cashAccounts) ? stored.cashAccounts : [],
    cashLedger: Array.isArray(stored?.cashLedger) ? stored.cashLedger : [],
    // An empty string means "removed by the user" and is kept, so it wins a merge over an older value.
    ...(typeof stored?.defaultSaleCashAccountId === 'string' ? { defaultSaleCashAccountId: stored.defaultSaleCashAccountId } : {}),
    ...(typeof stored?.defaultStockCashAccountId === 'string' ? { defaultStockCashAccountId: stored.defaultStockCashAccountId } : {}),
    customerLoans: withoutDeletedRepayments(
      withoutDeletedLoans(stored?.customerLoans, stored?.deletedLoanIds),
      stored?.deletedRepaymentIds,
    ),
    deletedLoanIds: Array.isArray(stored?.deletedLoanIds) ? stored.deletedLoanIds : [],
    deletedBatchIds: Array.isArray(stored?.deletedBatchIds) ? stored.deletedBatchIds : [],
    deletedRepaymentIds: Array.isArray(stored?.deletedRepaymentIds) ? stored.deletedRepaymentIds : [],
    ...(stored?.watchFundingCursor != null ? { watchFundingCursor: stored.watchFundingCursor } : {}),
    usdtTransfers: Array.isArray(stored?.usdtTransfers) ? stored.usdtTransfers : [],
    merchantNotes: Array.isArray(stored?.merchantNotes) ? stored.merchantNotes : [],
    deletedMerchantNoteIds: Array.isArray(stored?.deletedMerchantNoteIds) ? stored.deletedMerchantNoteIds : [],
    settings: {
      lowStockThreshold: overrides?.lowStockThreshold ?? asNumber(stored?.settings?.lowStockThreshold, 5000),
      priceAlertThreshold: overrides?.priceAlertThreshold ?? asNumber(stored?.settings?.priceAlertThreshold, 2),
    },
    cal: {
      year: asNumber(stored?.cal?.year, now.getFullYear()),
      month: asNumber(stored?.cal?.month, now.getMonth()),
      selectedDay: typeof stored?.cal?.selectedDay === 'number' ? stored.cal.selectedDay : null,
    },
  };

  const derived = computeFIFO(state.batches, state.trades, state.usdtTransfers);
  return { state, derived };
}

/**
 * Union local and cloud by id for every collection.
 * No row is ever dropped just because the other side has a higher total count.
 * Scalars (cashQAR, settings, cal, currency, range) prefer cloud when present,
 * otherwise fall back to local — cloud is authoritative for these.
 */
function unionById<T>(a: T[] | undefined, b: T[] | undefined): T[] {
  const out = new Map<string, T>();
  const push = (list: T[] | undefined) => {
    for (const item of list || []) {
      const key =
        typeof item === 'object' && item && 'id' in (item as Record<string, unknown>)
          ? String((item as Record<string, unknown>).id)
          : JSON.stringify(item);
      out.set(key, item);
    }
  };
  push(a);
  push(b);
  return Array.from(out.values());
}

export function mergeLocalAndCloud(
  local: Partial<TrackerState> | null,
  cloud: Partial<TrackerState> | null,
): Partial<TrackerState> | null {
  if (!cloud && !local) return null;
  if (!cloud) return local;
  if (!local) return cloud;

  if (isTrackerDataCleared()) {
    const cleanLocal = stripCashState(local) ?? {};
    const cleanCloud = stripCashState(cloud) ?? {};
    const deletedLoanIds = unionDeletedLoanIds(cleanLocal.deletedLoanIds, cleanCloud.deletedLoanIds);
    const deletedBatchIds = unionDeletedBatchIds(cleanLocal.deletedBatchIds, cleanCloud.deletedBatchIds);
    const deletedRepaymentIds = unionDeletedRepaymentIds(cleanLocal.deletedRepaymentIds, cleanCloud.deletedRepaymentIds);
    const deletedMerchantNoteIds = mergeDeletedMerchantNoteIds(cleanLocal.deletedMerchantNoteIds, cleanCloud.deletedMerchantNoteIds);
    return {
      ...cleanLocal,
      ...cleanCloud,
      batches: withoutDeletedBatches(preserveExchangeRegistrations(cleanLocal.batches, unionById(cleanLocal.batches, cleanCloud.batches)), deletedBatchIds),
      trades: preserveExchangeRegistrations(cleanLocal.trades, unionById(cleanLocal.trades, cleanCloud.trades)),
      customers: unionById(cleanLocal.customers, cleanCloud.customers),
      suppliers: unionById(cleanLocal.suppliers, cleanCloud.suppliers),
      cashAccounts: [],
      cashLedger: [],
      cashHistory: [],
      cashQAR: 0,
      cashOwner: '',
      customerLoans: withoutDeletedRepayments(
        withoutDeletedLoans(mergeLoansByRecency(cleanLocal.customerLoans, cleanCloud.customerLoans), deletedLoanIds),
        deletedRepaymentIds,
      ),
      deletedLoanIds,
      deletedBatchIds,
      deletedRepaymentIds,
      usdtTransfers: mergeTransfersByRecency(cleanLocal.usdtTransfers, cleanCloud.usdtTransfers),
      merchantNotes: withoutDeletedMerchantNotes(
        mergeMerchantNotesByRecency(cleanLocal.merchantNotes, cleanCloud.merchantNotes),
        deletedMerchantNoteIds,
      ),
      deletedMerchantNoteIds,
    };
  }

  const deletedLoanIds = unionDeletedLoanIds(local.deletedLoanIds, cloud.deletedLoanIds);
  const deletedBatchIds = unionDeletedBatchIds(local.deletedBatchIds, cloud.deletedBatchIds);
  const deletedRepaymentIds = unionDeletedRepaymentIds(local.deletedRepaymentIds, cloud.deletedRepaymentIds);
  const deletedMerchantNoteIds = mergeDeletedMerchantNoteIds(local.deletedMerchantNoteIds, cloud.deletedMerchantNoteIds);
  return {
    ...local,
    ...cloud,
    batches: withoutDeletedBatches(preserveExchangeRegistrations(local.batches, unionById(local.batches, cloud.batches)), deletedBatchIds),
    trades: preserveExchangeRegistrations(local.trades, unionById(local.trades, cloud.trades)),
    customers: unionById(local.customers, cloud.customers),
    suppliers: unionById(local.suppliers, cloud.suppliers),
    cashAccounts: unionById(local.cashAccounts, cloud.cashAccounts),
    cashLedger: unionById(local.cashLedger, cloud.cashLedger),
    cashHistory: unionById(local.cashHistory, cloud.cashHistory),
    customerLoans: withoutDeletedRepayments(
      withoutDeletedLoans(mergeLoansByRecency(local.customerLoans, cloud.customerLoans), deletedLoanIds),
      deletedRepaymentIds,
    ),
    deletedLoanIds,
    deletedBatchIds,
    deletedRepaymentIds,
    usdtTransfers: mergeTransfersByRecency(local.usdtTransfers, cloud.usdtTransfers),
    merchantNotes: withoutDeletedMerchantNotes(
      mergeMerchantNotesByRecency(local.merchantNotes, cloud.merchantNotes),
      deletedMerchantNoteIds,
    ),
    deletedMerchantNoteIds,
  };
}

export function createEmptyState(overrides?: StateOverrides): { state: TrackerState; derived: DerivedState } {
  const stored = loadStoredTrackerState();
  return buildStateFrom(stored, overrides);
}
