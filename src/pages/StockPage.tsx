import { trackerOrderAmounts } from '@/features/exchanges/order-coverage';
import { resolveDefaultCashAccountId, withDefaultCashAccount } from '@/features/cash/default-accounts';
import { BatchConsumption } from '@/features/stock/components/BatchConsumption';
import { batchPurchaseKey, batchPurchaseId } from '@/features/stock/lib/batch-identity';
import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { LookupMenuPortal } from '@/components/shared/LookupMenuPortal';
import { ModernSelect } from '@/components/shared/ModernSelect';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { PriceCalculator } from '@/features/stock/components/PriceCalculator';
import { useTrackerState } from '@/lib/useTrackerState';
import {
  fmtU,
  fmtP,
  fmtQ, fmtQWithUnit,
  fmtDate,
  fmtDur,
  fmtTotal,
  num,
  getWACOP,
  batchCycleTime,
  computeFIFO,
  uid,
  getAccountBalance,
  getAllAccountBalances,
  getAccountNoteTotals,
  allocateBanknoteWithdrawal,
  canSpendFromAccount,
  negativeAccountTag,
  deriveCashQAR,
  totalStock,
  type TrackerState,
  type CashLedgerEntry,
} from '@/lib/tracker-helpers';
import { useTheme } from '@/lib/theme-context';
import { useT, getCurrencyLabel } from '@/lib/i18n';
import { localCur } from '@/lib/currency-locale';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { useIsMobile } from '@/hooks/use-mobile';
import '@/styles/tracker.css';
import { focusElementBySelectors } from '@/lib/focus-target';
import { consumeTrackerImportPrefill, extractImportedReference, buildImportNote } from '@/features/exchanges/tracker-import';
import { addOrderLink, dismissExchangeRecord, markTransfersLinked } from '@/features/exchanges/api';
import { useQueryClient } from '@tanstack/react-query';
import { ExchangeReferenceSearch } from '@/features/exchanges/components/ExchangeReferenceSearch';
import { buildBalanceFixBatch, canApplyBalanceReductions, planManualFix } from '@/features/stock/manual-fix';
import { EXCHANGE_IDS, EXCHANGE_LABELS, isWalletId, usdtTotalsByExchange, type ExchangeId, type ExchangeTransfer } from '@/features/exchanges/types';
import { P2PAuditButton } from '@/features/exchanges/components/P2PAuditButton';
import { ExchangeInbox, type ExchangeTransferPayload } from '@/features/exchanges/components/ExchangeInbox';
import { useExchangeMonthSync } from '@/features/exchanges/hooks/useExchangeMonthSync';
import { useCounterpartyMap, findCounterpartyMapping, saveCounterpartyMapping, useInvalidateCounterpartyMap } from '@/features/exchanges/hooks/useCounterpartyMap';
import { useExchangeBalances } from '@/features/exchanges/hooks/useExchangeBalances';
import { explainReconciliationDelta, type PendingExchangeItem } from '@/features/exchanges/reconcile';
import { ImportedBadge, ManualBadge } from '@/features/exchanges/components/ImportedBadge';
import { SuppliersPanel } from '@/features/suppliers/SuppliersPanel';
import { LoansPanel } from '@/features/stock/components/LoansPanel';
import { ConsignmentsPanel } from '@/features/stock/components/ConsignmentsPanel';
import { MerchantLoanDialog } from '@/features/stock/components/MerchantLoanDialog';
import { MerchantTransferDialog } from '@/features/stock/components/MerchantTransferDialog';
import { usePendingExchangeItems } from '@/features/stock/hooks/usePendingExchangeItems';
import { batchUntaggedUSDT } from '@/features/stock/usdt-tagging';
import type { LoanSource } from '@/features/stock/loan-ledger';
import { Coins, Factory, Handshake, Layers, Package, Plus as PlusIcon, TrendingUp, Wallet, Calculator } from 'lucide-react';
import {
  MerchantHero, ThBox, ThCard, ThChips, ThEmpty, ThHead, ThList, ThMain, ThRoot, ThSearch, ThSheet, ThTabs, ThTiles, ThTools,
  type ThStripe, type ThTone,
} from '@/features/taheito/kit';
import {
  OrdersV2Card, OrdersV2Kpis, OrdersV2ListHeader, OrdersV2Months, OrdersV2SearchBar, OrdersV2Sheet, OrdersV2Tabs,
  type V2Kpi, type V2MenuItem,
} from '@/features/orders/v2/OrdersV2';
import { avatarTone, bucketSeries, initialOf, orderReferences, splitAmount as splitMoney } from '@/features/orders/v2/orders-v2-model';
import { useStockDesign } from '@/features/orders/v2/design';
import '@/styles/orders-v2.css';
import '@/styles/stock-lux.css';

const nowInput = () => new Date().toISOString().slice(0, 16);
const norm = (v: string) => v.trim().toLowerCase();

function inputFromTs(ts: number) {
  return new Date(ts).toISOString().slice(0, 16);
}

export default function StockPage() {
  const { settings, update } = useTheme();
  const t = useT();
  const isMobile = useIsMobile();

  const { state, derived, applyState, applyStateAndCommit, clearedAccountIds } = useTrackerState({
    lowStockThreshold: settings.lowStockThreshold,
    priceAlertThreshold: settings.priceAlertThreshold,
    range: settings.range,
    currency: settings.currency,
  });

  const [batchDate, setBatchDate] = useState(nowInput());
  const baseFiat = settings.baseFiatCurrency || 'QAR';
  const [batchMode, setBatchMode] = useState<'QAR' | 'EGP' | 'USDT'>(baseFiat);
  const activeBatchFiat = batchMode === 'USDT' ? baseFiat : batchMode;
  const defaultStockAccountId = resolveDefaultCashAccountId(state, 'stock', activeBatchFiat);
  const batchEntryModeLabel = baseFiat === 'EGP' ? t('entryModeUsdtEgp') : t('entryModeUsdtQar');
  const totalPaidLabel = baseFiat === 'EGP' ? t('totalEgpPaid') : t('totalQarPaid');
  const totalCalcLabel = activeBatchFiat === 'EGP' ? t('totalEgpCalc') : t('totalQarCalc');
  const [batchEntryMode, setBatchEntryMode] = useState<'price_vol' | 'qty_total' | 'qty_price'>('price_vol');
  const [batchUsdtQty, setBatchUsdtQty] = useState('');
  const [detailsOpen, setDetailsOpen] = useState<Record<string, boolean>>({});
  const [batchPrice, setBatchPrice] = useState('');
  const [batchAmount, setBatchAmount] = useState('');
  const [batchSupplier, setBatchSupplier] = useState('');
  const [batchNote, setBatchNote] = useState('');
  const [batchMsg, setBatchMsg] = useState('');
  // Set while the form holds an exchange row picked from the inbox, so the
  // normal save path can stamp the batch as imported and mark the source row
  // linked. There is no separate import action -- picking only prefills.
  const [pendingImport, setPendingImport] = useState<
    | { kind: 'order'; orderId: string; exchangeOrderNumber: string; exchange: ExchangeId; exchangeCounterparty?: string }
    | { kind: 'transfer'; transferIds: string[]; exchange: ExchangeId; exchangeCounterparty?: string }
    | null
  >(null);
  const { data: counterpartyMappings } = useCounterpartyMap();
  const invalidateCounterpartyMap = useInvalidateCounterpartyMap();
  const [selectedMonth, setSelectedMonth] = useState<string>(new Date().toISOString().slice(0, 7));
  // Backfills a connected exchange's P2P history for exactly the clicked
  // month, so months outside the auto-sync's rolling window still show up.
  useExchangeMonthSync(selectedMonth);
  const [reconcileExchangesEnabled, setReconcileExchangesEnabled] = useState(false);
  const [supplierFilter, setSupplierFilter] = useState('');

  const [supplierMenuOpen, setSupplierMenuOpen] = useState(false);
  const [supplierAddOpen, setSupplierAddOpen] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState('');
  const [newSupplierPhone, setNewSupplierPhone] = useState('');

  const [editingBatchId, setEditingBatchId] = useState<string | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editSource, setEditSource] = useState('');
  const [editSupplierCustom, setEditSupplierCustom] = useState('');
  const [editQty, setEditQty] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editFundingAccountId, setEditFundingAccountId] = useState('none');

  const queryClient = useQueryClient();
  // Exchange records being fixed by hand instead of registered as an order, purchase or loan.
  const [manualFixItems, setManualFixItems] = useState<PendingExchangeItem[] | null>(null);

  const [searchParams] = useSearchParams();
  const stockTab = 'batches' as const;
  // Top-level section switch for this page -- separate from the legacy
  // (currently dead) `stockTab` constant above, which some pre-existing hint
  // buttons still reference. Suppliers moved here from the old combined CRM
  // page; customers moved to the Orders page instead.
  const routerLocation = useLocation();
  const navigate = useNavigate();
  const [activeStockSection, setActiveStockSection] = useState<'batches' | 'suppliers' | 'transfers'>(
    (routerLocation.state as { stockSection?: string } | null)?.stockSection === 'transfers' ? 'transfers' : 'batches',
  );
  // The Loans section contains two separate merchant workflows. Loans is the
  // default; selling USDT for another merchant opens behind its own back bar
  // instead of stacking two unrelated tools on one screen.
  const [merchantWorkspace, setMerchantWorkspace] = useState<'loans' | 'consignments'>(
    (routerLocation.state as { merchantWorkspace?: string } | null)?.merchantWorkspace === 'consignments' ? 'consignments' : 'loans',
  );
  // A notification tapped while this page is already open still has to land on the right workspace.
  useEffect(() => {
    const st = routerLocation.state as { stockSection?: string; merchantWorkspace?: string } | null;
    if (st?.stockSection === 'transfers') setActiveStockSection('transfers');
    if (st?.merchantWorkspace === 'consignments' || st?.merchantWorkspace === 'loans') setMerchantWorkspace(st.merchantWorkspace);
  }, [routerLocation.state]);
  useEffect(() => {
    if (activeStockSection !== 'transfers') return;
    window.scrollTo({ top: 0, behavior: 'auto' });
    document.querySelector<HTMLElement>('.app-content-scroll')?.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeStockSection, merchantWorkspace]);
  // ── Redesigned phone layout (classic stays one tap away, or ?stock=classic) ──
  const [design] = useStockDesign();
  const v2 = isMobile && design === 'v2';
  // The Taheito design draws its own page at every width: hero, main card, stripe cards and a detail sheet.
  const taheito = design === 'taheito';
  const [thOpen, setThOpen] = useState<string | null>(null);
  const [thShown, setThShown] = useState(40);
  const [v2FilterOpen, setV2FilterOpen] = useState(false);
  const [v2Oldest, setV2Oldest] = useState(false);
  const [v2View, setV2View] = useState<'list' | 'grid'>('list');
  const [fundingAccountId, setFundingAccountId] = useState<string>('');
  // A bank account linked to its SMS has usually paid the order already (pay
  // first, then release on Binance); its SMS balance takes the money out, so
  // recording the purchase must not take it out a second time.
  const [bankAlreadyPaid, setBankAlreadyPaid] = useState(true);
  const [editBankAlreadyPaid, setEditBankAlreadyPaid] = useState(true);
  // ── Mobile Add Batch Sheet ────────────────────────────────────────
  const [addBatchSheetOpen, setAddBatchSheetOpen] = useState(false);
  const batchSavingRef = useRef(false);
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchConfirmDetails, setBatchConfirmDetails] = useState<{
    qty: number; price: number; source: string; total: number; fundingAccName?: string;
  } | null>(null);

  // Clear shared search query on mount to prevent cross-page filter leak
  useEffect(() => {
    if (settings.searchQuery) update({ searchQuery: '' });
  }, []); // eslint-disable-next-line react-hooks/exhaustive-deps

  useEffect(() => {
    setBatchMode((current) => (current === 'USDT' ? current : baseFiat));
  }, [baseFiat]);

  // Derive account balances for funding source selector
  const cashAccounts = state.cashAccounts || [];
  const cashLedger = state.cashLedger || [];
  const accountBalances = useMemo(() => getAllAccountBalances(cashAccounts, cashLedger), [cashAccounts, cashLedger]);
  const activeAccounts = useMemo(() => cashAccounts.filter(a => a.status === 'active'), [cashAccounts]);

  useEffect(() => {
    const focusStockId = searchParams.get('focusStockId');
    if (!focusStockId) return;
    window.setTimeout(() => {
      focusElementBySelectors([
        `#stock-${focusStockId}`,
        `[data-stock-id="${focusStockId}"]`,
      ]);
    }, 180);
  }, [searchParams, state.batches.length]);

  // Auto-select first account if none selected and accounts exist
  useEffect(() => {
    if (!fundingAccountId && activeAccounts.length > 0) {
      // Prefer the saved default; otherwise the account with highest balance.
      if (defaultStockAccountId) {
        setFundingAccountId(defaultStockAccountId);
        return;
      }
      const best = [...activeAccounts].sort((a, b) => (accountBalances.get(b.id) || 0) - (accountBalances.get(a.id) || 0));
      setFundingAccountId(best[0]?.id || 'none');
    }
  }, [activeAccounts, fundingAccountId, accountBalances, defaultStockAccountId]);

  useEffect(() => {
    if (defaultStockAccountId) setFundingAccountId(defaultStockAccountId);
  }, [defaultStockAccountId]);

  const saveStockDefaultAccount = () => {
    const account = activeAccounts.find(a => a.id === fundingAccountId);
    if (!account || account.currency !== activeBatchFiat) return;
    applyState(withDefaultCashAccount(state, 'stock', account.id));
    toast.success(t('defaultAccountSaved'));
  };

  useEffect(() => {
    const next: TrackerState = {
      ...state,
      range: settings.range,
      currency: settings.currency,
      settings: {
        ...state.settings,
        lowStockThreshold: settings.lowStockThreshold,
        priceAlertThreshold: settings.priceAlertThreshold,
      },
    };
    applyState(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.range, settings.currency, settings.lowStockThreshold, settings.priceAlertThreshold]);

  // "🤝 Merchant loan" on an exchange-inbox row or a batch card opens the
  // merchant-loan dialog for it instead of importing it as a purchase.
  const [loanSources, setLoanSources] = useState<LoanSource[] | null>(null);
  const [merchantTransferSource, setMerchantTransferSource] = useState<ExchangeTransfer | null>(null);

  // Pagination for batches table
  const [stockPage, setStockPage] = useState(1);
  const batchTableRef = useRef<HTMLDivElement>(null);
  const [batchesPerPage, setBatchesPerPage] = useState(10);
  useEffect(() => {
    if (isMobile) return;
    const ROW_HEIGHT = 38;
    const FIXED_CHROME = 280; // topbar + tabs + month filter + KPI bar + thead + pagination + gaps
    const measure = () => {
      const vh = window.innerHeight;
      const rows = Math.max(3, Math.floor((vh - FIXED_CHROME) / ROW_HEIGHT));
      setBatchesPerPage(rows);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [isMobile]);

  // Reset pagination when filters change
  useEffect(() => {
    setStockPage(1);
  }, [selectedMonth, supplierFilter]);
  // Borrow/lend movements tagged from a P2P order hold that order's split
  // link under their own id, so they count as live entities for the inbox.
  const activeBatchIds = useMemo(
    () => new Set([...state.batches.map((b) => b.id), ...(state.usdtTransfers || []).filter((x) => !x.voided).map((x) => x.id)]),
    [state.batches, state.usdtTransfers],
  );
  const savedExchangeAmounts = useMemo(() => trackerOrderAmounts({ trades: state.trades, batches: state.batches }), [state.trades, state.batches]);
  const importedExchangeRefs = useMemo(
    () => new Set(state.batches.map((b) => extractImportedReference(b.note)).filter((r): r is string => !!r)),
    [state.batches],
  );
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const availableUsdt = useMemo(() => totalStock(derived), [derived]);
  const wacop = getWACOP(derived);
  const { data: exchangeBalances } = useExchangeBalances();
  /** Spot + funding USDT per exchange, synced from exchange-sync -- not part of the local FIFO stock. */
  const exchangeUsdtTotals = useMemo(() => usdtTotalsByExchange(exchangeBalances), [exchangeBalances]);
  const exchangeUsdtTotal = EXCHANGE_IDS.reduce((sum, id) => sum + exchangeUsdtTotals[id], 0);
  /** Wallets appear only once connected, so nothing changes for a merchant without one. */
  const connectedWallets = EXCHANGE_IDS.filter((id) => isWalletId(id) && (exchangeBalances ?? []).some((b) => b.exchange === id));
  /** Match at the stock ledger precision; do not hide a remaining balance difference. */
  const RECONCILIATION_TOLERANCE_USDT = 1e-8;

  // Reconcile the same complete stock balance used by FIFO, regardless of date filters.
  const reconciliationDelta = availableUsdt - exchangeUsdtTotal;
  const reconciliationMismatch = Math.abs(reconciliationDelta) > RECONCILIATION_TOLERANCE_USDT;
  // Before a mismatch is blamed on the stock batches, net out every Binance /
  // OKX record still unregistered in the tracker (sales and buys both) --
  // those move the exchange balance first and the tracker only once imported.
  const pendingExchangeItems = usePendingExchangeItems(state);
  const reconcileExplanation = useMemo(
    () => explainReconciliationDelta(reconciliationDelta, pendingExchangeItems),
    [pendingExchangeItems, reconciliationDelta],
  );
  /** The projected difference after importing pending records, used only to explain the gap. */
  const residualDelta = reconcileExplanation.remaining;
  const residualMismatch = Math.abs(residualDelta) > RECONCILIATION_TOLERANCE_USDT;
  const mismatchExplained = reconciliationMismatch && reconcileExplanation.items.length > 0 && !residualMismatch;
  /** One tone drives the whole reconciliation card: green = in sync, amber = gap explained by pending imports, red = real gap. */
  const reconTone = !reconciliationMismatch ? 'var(--good)' : mismatchExplained ? 'var(--warn)' : 'var(--bad)';
  const reconTotalMax = Math.max(availableUsdt, exchangeUsdtTotal, 1);
  /** Whole numbers hide a sub-unit gap as "-0", so small gaps are shown with decimals. */
  const fmtReconDelta = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtU(Math.abs(n), Math.abs(n) < 1 ? 2 : 0)}`;
  /** The oldest batch with remaining stock — the FIFO layer currently being drawn from on the next sale. */
  const activeFifoBatch = useMemo(() => {
    const sorted = [...state.batches].filter(b => b.initialUSDT > 0).sort((a, b) => a.ts - b.ts);
    for (const b of sorted) {
      const db = derived.batches.find(x => x.id === b.id);
      const rem = db ? db.remainingUSDT : b.initialUSDT;
      if (rem > 1e-9) return { ...b, remaining: rem };
    }
    return null;
  }, [state.batches, derived]);
  /** Batches tagged on the Borrow / Lend tab as borrowed or returned USDT — not purchases. */
  const borrowTagByBatchId = useMemo(() => {
    const m = new Map<string, string>();
    for (const x of state.usdtTransfers || []) {
      if (x.voided || x.source?.type !== 'batch') continue;
      const prev = m.get(x.source.id);
      m.set(x.source.id, prev ? `${prev} + ${x.counterpartyName} ${fmtTotal(x.amountUSDT)}` : `${x.counterpartyName} ${fmtTotal(x.amountUSDT)}`);
    }
    return m;
  }, [state.usdtTransfers]);
  /** Quantity-weighted average buy price of batches added during the selected month (or the current month, if "All"). */
  const monthAvgBuyPrice = useMemo(() => {
    const targetKey = selectedMonth !== 'all' ? selectedMonth : (() => {
      const now = new Date();
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    })();
    const monthBatches = state.batches.filter(b => {
      if (b.buyPriceQAR <= 0 || b.initialUSDT <= 0) return false;
      if (borrowTagByBatchId.has(b.id)) return false;
      const d = new Date(b.ts);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      return key === targetKey;
    });
    const qty = monthBatches.reduce((s, b) => s + b.initialUSDT, 0);
    return qty > 0 ? monthBatches.reduce((s, b) => s + b.initialUSDT * b.buyPriceQAR, 0) / qty : null;
  }, [state.batches, selectedMonth, borrowTagByBatchId]);
  /** Currency-aware formatter: respects the global {baseFiat}/USDT toggle using FIFO WACOP */
  const fmtC = useCallback((v: number) => fmtQWithUnit(v, settings.currency, wacop, baseFiat as 'QAR' | 'EGP', t.lang), [settings.currency, wacop, baseFiat, t.lang]);

  const query = (settings.searchQuery || '').trim().toLowerCase();
  
  const supplierOptions = useMemo(() => {
    const byNormalized = new Map<string, string>();
    // Suppliers aren't a first-class id here -- a batch only carries a free-text
    // `source` name -- so "most recently used" is just the newest batch bought
    // from that (normalized) name.
    const lastUsed = new Map<string, number>();
    (state.suppliers || []).forEach((supplier) => {
      const cleaned = typeof supplier.name === 'string' ? supplier.name.trim() : '';
      if (!cleaned) return;
      const normalized = cleaned.toLocaleLowerCase();
      if (!normalized) return;
      if (!byNormalized.has(normalized)) byNormalized.set(normalized, cleaned);
    });
    state.batches.forEach((batch) => {
      const cleaned = typeof batch.source === 'string' ? batch.source.trim() : '';
      if (!cleaned) return;
      const normalized = cleaned.toLocaleLowerCase();
      if (!normalized) return;
      if (!byNormalized.has(normalized)) byNormalized.set(normalized, cleaned);
      if (batch.ts > (lastUsed.get(normalized) ?? 0)) lastUsed.set(normalized, batch.ts);
    });
    return Array.from(byNormalized.entries())
      .sort(([aKey, aName], [bKey, bName]) => {
        const lastA = lastUsed.get(aKey) ?? 0;
        const lastB = lastUsed.get(bKey) ?? 0;
        if (lastB !== lastA) return lastB - lastA;
        return aName.localeCompare(bName);
      })
      .map(([, name]) => name);
  }, [state.batches, state.suppliers]);

  const [supplierShowAll, setSupplierShowAll] = useState(false);
  const supplierShellRef = useRef<HTMLDivElement>(null);
  const supplierLookup = useMemo(() => {
    const localQuery = batchSupplier.trim().toLocaleLowerCase();
    if (!localQuery || supplierShowAll) return supplierOptions;
    return supplierOptions.filter((name) => name.toLocaleLowerCase().includes(localQuery));
  }, [batchSupplier, supplierOptions, supplierShowAll]);

  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    const curMonthKey = new Date().toISOString().slice(0, 7);
    months.add(curMonthKey);
    state.batches.forEach(b => {
      const d = new Date(b.ts);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      months.add(key);
    });
    return Array.from(months).sort().reverse();
  }, [state.batches]);

  const perf = useMemo(() => state.batches
    .filter((b) => b.initialUSDT > 0 && b.buyPriceQAR > 0)
    .map((b) => {
      const db = derived.batches.find((x) => x.id === b.id);
      const rem = db ? Math.max(0, db.remainingUSDT) : b.initialUSDT;
      // db.initialUSDT excludes any part tagged as borrowed / returned USDT.
      const used = (db ? db.initialUSDT : b.initialUSDT) - rem;
      let profit = 0;
      for (const [, c] of derived.tradeCalc) {
        if (!c.ok) continue;
        const s = c.slices.find((sl) => sl.batchId === b.id);
        if (s) profit += s.qty * c.ppu;
      }
      return { ...b, remaining: rem, used, profit };
    })
    .filter((b) => {
      if (selectedMonth !== 'all') {
        const d = new Date(b.ts);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        if (key !== selectedMonth) return false;
      }
      if (supplierFilter && b.source !== supplierFilter) return false;
      if (!query) return true;
      return [fmtDate(b.ts), b.source, b.note].join(' ').toLowerCase().includes(query);
    })
    .sort((a, b) => b.ts - a.ts), [derived, query, state.batches, selectedMonth, supplierFilter]);

  // Paginate batches
  const displayedBatches = useMemo(() => {
    const start = (stockPage - 1) * batchesPerPage;
    return perf.slice(start, start + batchesPerPage);
  }, [perf, stockPage, batchesPerPage]);

  const maxPage = Math.ceil(perf.length / batchesPerPage) || 1;

  const supplierFilterOptions = useMemo(() => {
    const suppliers = new Set<string>();
    for (const b of state.batches) {
      if (b.source && b.initialUSDT > 0 && b.buyPriceQAR > 0) {
        suppliers.add(b.source);
      }
    }
    return Array.from(suppliers).sort();
  }, [state.batches]);

  const clearStockFilters = useCallback(() => {
    setSupplierFilter('');
  }, []);

  const hasActiveStockFilters = Boolean(supplierFilter);

  const addSupplier = () => {
    if (!newSupplierName.trim()) return;
    const cleanedName = newSupplierName.trim();
    const existing = (state.suppliers || []).some((s) => s.name.trim().toLocaleLowerCase() === cleanedName.toLocaleLowerCase());
    const nextSuppliers = existing
      ? (state.suppliers || [])
      : [...(state.suppliers || []), { id: uid(), name: cleanedName, phone: newSupplierPhone.trim(), notes: '', createdAt: Date.now() }];
    applyState({ ...state, suppliers: nextSuppliers });
    setBatchSupplier(cleanedName);
    setSupplierAddOpen(false);
    setSupplierMenuOpen(false);
    setNewSupplierName('');
    setNewSupplierPhone('');
  };

  const applyExchangeOrderPrefill = useCallback((prefill: {
    exchange: ExchangeId;
    orderId: string;
    orderNumber: string;
    amountUSDT: number;
    priceFiat: number;
    ts: number;
    assigneeName?: string;
    needsQarRate?: boolean;
    originalFiat?: string;
    originalPriceFiat?: number;
    originalTotalFiat?: number;
  }) => {
    setBatchDate(inputFromTs(prefill.ts));
    setBatchEntryMode('qty_price');
    setBatchUsdtQty(String(prefill.amountUSDT));
    // A non-QAR order has no QAR price yet, so the price field is left empty
    // for the user to fill in with their own rate.
    setBatchPrice(prefill.needsQarRate ? '' : String(prefill.priceFiat));
    setBatchAmount('');
    const mappedSupplier = findCounterpartyMapping(counterpartyMappings, prefill.exchange, prefill.assigneeName, 'supplier');
    setBatchSupplier(mappedSupplier?.entityName || prefill.assigneeName?.trim() || `${EXCHANGE_LABELS[prefill.exchange]} P2P`);
    setBatchNote(
      buildImportNote({
        exchange: prefill.exchange,
        orderNumber: prefill.orderNumber,
        ts: prefill.ts,
        assigneeName: prefill.assigneeName,
        side: 'bought',
        quoteFiat: activeBatchFiat,
        priceFiat: prefill.priceFiat,
        amountUSDT: prefill.amountUSDT,
        needsQarRate: prefill.needsQarRate,
        originalFiat: prefill.originalFiat,
        originalPriceFiat: prefill.originalPriceFiat,
        originalTotalFiat: prefill.originalTotalFiat,
      }),
    );
    setFundingAccountId('none');
    setPendingImport({ orderId: prefill.orderId, exchangeOrderNumber: prefill.orderNumber, kind: 'order', exchange: prefill.exchange, exchangeCounterparty: prefill.assigneeName });
    setBatchMsg(
      prefill.originalFiat
        ? `${EXCHANGE_LABELS[prefill.exchange]}: ${fmtP(prefill.originalTotalFiat ?? 0)} ${prefill.originalFiat} — enter your ${activeBatchFiat}/USDT rate as the price.`
        : '',
    );
    setAddBatchSheetOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBatchFiat, counterpartyMappings]);

  /** USDT received via Pay/on-chain prefills a batch at the running cost basis. */
  const applyExchangeTransferPrefill = useCallback((prefill: ExchangeTransferPayload) => {
    const via = { pay: 'Pay', p2p: 'P2P', internal: 'internal transfer', network: 'network' }[prefill.kind] ?? 'network';
    setBatchDate(inputFromTs(prefill.ts));
    setBatchEntryMode('qty_price');
    setBatchUsdtQty(String(prefill.amountUSDT));
    setBatchPrice(prefill.buyPrice > 0 ? String(Number(prefill.buyPrice.toFixed(4))) : '');
    setBatchAmount('');
    const mappedSupplier = findCounterpartyMapping(counterpartyMappings, prefill.exchange, prefill.assigneeName, 'supplier');
    setBatchSupplier(mappedSupplier?.entityName || prefill.assigneeName?.trim() || `${EXCHANGE_LABELS[prefill.exchange]} ${via}`);
    setBatchNote(`Received via ${EXCHANGE_LABELS[prefill.exchange]} ${via} (ref ${prefill.reference})`);
    setFundingAccountId('none');
    setPendingImport({ transferIds: prefill.transferIds, kind: 'transfer', exchange: prefill.exchange, exchangeCounterparty: prefill.assigneeName });
    setBatchMsg('');
    setAddBatchSheetOpen(true);
  }, [counterpartyMappings]);

  useEffect(() => {
    const prefill = consumeTrackerImportPrefill('batch');
    if (!prefill) return;
    applyExchangeOrderPrefill(prefill);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);



  const addBatch = async () => {
    if (batchSavingRef.current) return;
    batchSavingRef.current = true;
    setBatchSaving(true);
    try {
    const ts = new Date(batchDate).getTime();
    const source = batchSupplier.trim();

    let px = 0;
    let totalUSDT = 0;
    let volumeQAR = 0;

    if (batchEntryMode === 'price_vol') {
      px = Number(batchPrice);
      const rawAmt = Number(batchAmount);
      const errs: string[] = [];
      if (!Number.isFinite(ts)) errs.push(t('date'));
      if (!(px > 0)) errs.push(t('price'));
      if (!(rawAmt > 0)) errs.push(t('volume'));
      if (!source) errs.push(t('supplier'));
      if (errs.length) { setBatchMsg(`${t('fixFields')} ${errs.join(', ')}`); return; }
      if (batchMode !== 'USDT') {
        // Fiat mode (QAR or EGP) — rawAmt is the fiat volume
        volumeQAR = rawAmt;
        totalUSDT = rawAmt / px;
      } else {
        totalUSDT = rawAmt;
        volumeQAR = rawAmt * px;
      }
    } else if (batchEntryMode === 'qty_total') {
      totalUSDT = Number(batchUsdtQty);
      volumeQAR = Number(batchAmount);
      const errs: string[] = [];
      if (!Number.isFinite(ts)) errs.push(t('date'));
       if (!(totalUSDT > 0)) errs.push(t('usdtQtyValidation'));
       if (!(volumeQAR > 0)) errs.push(t('totalQarValidation'));
      if (!source) errs.push(t('supplier'));
      if (errs.length) { setBatchMsg(`${t('fixFields')} ${errs.join(', ')}`); return; }
      px = volumeQAR / totalUSDT;
    } else {
      totalUSDT = Number(batchUsdtQty);
      px = Number(batchPrice);
      const errs: string[] = [];
      if (!Number.isFinite(ts)) errs.push(t('date'));
      if (!(totalUSDT > 0)) errs.push(t('usdtQtyValidation'));
      if (!(px > 0)) errs.push(t('price'));
      if (!source) errs.push(t('supplier'));
      if (errs.length) { setBatchMsg(`${t('fixFields')} ${errs.join(', ')}`); return; }
      volumeQAR = totalUSDT * px;
    }

    const batchCostQAR = Math.round(volumeQAR * 100) / 100;
    const purchaseKey = batchPurchaseKey({ ts, source, initialUSDT: totalUSDT, buyPriceQAR: px, note: batchNote.trim(), importedFrom: pendingImport?.exchange });
    if (state.batches.some(b => (b.purchaseKey ?? batchPurchaseKey(b)) === purchaseKey)) {
      setBatchMsg(t('duplicateBatchPurchase'));
      return;
    }
    const batchId = await batchPurchaseId(purchaseKey);

    // ── Multi-account cash deduction (new system) ──────────────────
    let nextCashLedger = [...(state.cashLedger || [])];
    let fundingLedgerEntryId: string | undefined;
    let selectedFundingAccountId: string | undefined;
    let fundedByBank = false;

    if (activeAccounts.length > 0 && fundingAccountId && fundingAccountId !== 'none') {
      const selectedAcc = activeAccounts.find(a => a.id === fundingAccountId);
      if (!selectedAcc) { setBatchMsg(t('fundingAccNotFound')); return; }
      const availBal = accountBalances.get(fundingAccountId) || 0;
      if (selectedAcc.smsLink && bankAlreadyPaid) {
        selectedFundingAccountId = fundingAccountId;
        fundedByBank = true;
      } else if (!canSpendFromAccount(selectedAcc, availBal, batchCostQAR)) {
        setBatchMsg(`⚠ ${t('insufficientInAcc')} "${selectedAcc.name}". ${t('availableLbl')}: ${fmtTotal(availBal)} ${selectedAcc.currency}, ${t('requiredLbl')}: ${fmtTotal(batchCostQAR)} ${selectedAcc.currency}`);
        return;
      }
      if (!fundedByBank) {
        const entryId = await batchPurchaseId(`${purchaseKey}:funding`);
        // Auto-deduct the physical notes largest-first so the Notes Details
        // tally moves with the balance instead of staying stuck at whatever
        // was last manually counted/deposited.
        const noteTotals = getAccountNoteTotals(fundingAccountId, state.cashLedger || []);
        const withdrawnBreakdown = selectedAcc.currency === 'QAR'
          ? allocateBanknoteWithdrawal(noteTotals, batchCostQAR)
          : undefined;
        const purchaseEntry: CashLedgerEntry = {
          id: entryId,
          ts: Date.now(),
          type: 'stock_purchase',
          accountId: fundingAccountId,
          direction: 'out',
          amount: batchCostQAR,
          currency: selectedAcc.currency,
          linkedEntityType: 'batch',
          linkedEntityId: batchId,
          note: `Stock purchase: ${fmtU(totalUSDT)} USDT @ ${fmtP(px)} from ${source}`,
          ...(withdrawnBreakdown ? { banknoteBreakdown: withdrawnBreakdown } : {}),
        };
        nextCashLedger = [...nextCashLedger, purchaseEntry];
        fundingLedgerEntryId = entryId;
        selectedFundingAccountId = fundingAccountId;
      }
    }

    // ── Legacy cashQAR backward-compat deduction ────────────────────
    const currentCash = num(state.cashQAR, 0);
    const newCashFromLedger = activeAccounts.length > 0
      ? deriveCashQAR(cashAccounts, nextCashLedger)
      : Math.max(0, currentCash - batchCostQAR);
    const cashTx: import('@/lib/tracker-helpers').CashTransaction = {
      id: await batchPurchaseId(`${purchaseKey}:cash-history`),
      ts: Date.now(),
      type: 'batch_purchase',
      amount: fundedByBank ? 0 : Math.min(batchCostQAR, currentCash),
      balanceAfter: newCashFromLedger,
      owner: state.cashOwner || '',
      bankAccount: activeAccounts.find(a => a.id === fundingAccountId)?.name || '',
      note: `Stock purchase: ${fmtU(totalUSDT)} USDT @ ${fmtP(px)} from ${source}`,
    };

    const next: TrackerState = {
      ...state,
      cashQAR: newCashFromLedger,
      cashHistory: [...(state.cashHistory || []), cashTx],
      cashLedger: nextCashLedger,
      batches: [
        ...state.batches,
        {
          id: batchId,
          purchaseKey,
          exchangeOrderNumber: pendingImport?.kind === 'order' ? pendingImport.exchangeOrderNumber : undefined,
          ts,
          source,
          note: batchNote.trim(),
          buyPriceQAR: px,
          initialUSDT: totalUSDT,
          revisions: [],
          fundingAccountId: selectedFundingAccountId,
          fundingLedgerEntryId,
          ...(fundedByBank ? { fundingDeductedByBank: true } : {}),
          importedFrom: pendingImport?.exchange,
        },
      ],
    };

    setBatchMsg(t('saving') || 'Saving…');
    try {
      // DB-first: only confirm after the server accepts the write.
      await applyStateAndCommit(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setBatchMsg(`⚠ ${t('saveFailed') || 'Save failed'}: ${msg}`);
      return;
    }
    // Remember which supplier this exchange counterparty resolved to, so the
    // next import from the same person prefills correctly on its own --
    // suppliers have no id (batches store a name string), so the canonical
    // name itself is what gets remembered.
    if (pendingImport?.exchangeCounterparty && source) {
      saveCounterpartyMapping({
        exchange: pendingImport.exchange,
        counterpartyName: pendingImport.exchangeCounterparty,
        entityType: 'supplier',
        entityName: source,
      }).then(invalidateCounterpartyMap);
    }
    if (pendingImport?.kind === 'order') {
      // Best-effort: the batch note embeds the order number, so the inbox
      // recognizes this row as imported (via importedReferences) even if this
      // update fails -- don't let a flaky network call block or duplicate the save.
      // Recording the actual saved amount (not necessarily the full order
      // amount) is what lets one order be split across multiple suppliers --
      // each partial save adds its own link instead of overwriting the last.
      addOrderLink(pendingImport.orderId, 'batch', batchId, totalUSDT, source || undefined)
        .catch((err) => console.warn('Failed to mark exchange order as linked', err));
      setPendingImport(null);
    } else if (pendingImport?.kind === 'transfer') {
      markTransfersLinked(pendingImport.transferIds.map((transferId) => ({ transferId, entityType: 'batch' as const, entityId: batchId }))).catch((err) => console.warn('Failed to mark exchange transfer as linked', err));
      setPendingImport(null);
    }
    setBatchAmount('');
    setBatchPrice('');
    setBatchUsdtQty('');
    setBatchSupplier('');
    setBatchNote('');
    const fundingAccName = activeAccounts.find(a => a.id === fundingAccountId)?.name;
    if (isMobile || design === 'taheito') {
      setBatchMsg('');
      setBatchConfirmDetails({ qty: totalUSDT, price: px, source, total: batchCostQAR, fundingAccName });
      setTimeout(() => {
        setBatchConfirmDetails(null);
        setAddBatchSheetOpen(false);
      }, 2500);
    } else {
      const deductMsg = fundedByBank
         ? ` · ${t('paidByBankDone')} "${fundingAccName}"`
         : fundingAccName
         ? ` · ${fmtTotal(batchCostQAR)} ${activeBatchFiat} ${t('deductedFromAccount')} "${fundingAccName}"`
         : currentCash > 0 ? ` · ${fmtTotal(Math.min(batchCostQAR, currentCash))} ${activeBatchFiat} ${t('deductedFromCash')}` : '';
      setBatchMsg(t('batchAdded') + deductMsg);
    }
    } catch (err) {
      setBatchMsg(`⚠ ${t('saveFailed')}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      batchSavingRef.current = false;
      setBatchSaving(false);
    }
  };

  /** Checkbox under the funding account when that account follows its bank SMS. */
  const renderPaidByBank = (accountId: string, checked: boolean, onChange: (v: boolean) => void) => {
    const acc = activeAccounts.find(a => a.id === accountId);
    if (!acc?.smsLink) return null;
    return (
      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 8, fontSize: 12, cursor: 'pointer' }}>
        <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} style={{ marginTop: 2, width: 16, height: 16, flexShrink: 0 }} />
        <span>
          <strong>{t('paidByBankLbl')}</strong>
          <span style={{ display: 'block', color: 'var(--muted)', fontSize: 11, marginTop: 2 }}>{checked ? t('paidByBankOnHint') : t('paidByBankOffHint')}</span>
        </span>
      </label>
    );
  };

  const openEdit = (id: string) => {
    const b = state.batches.find((x) => x.id === id);
    if (!b) return;
    setEditingBatchId(id);
    setEditDate(inputFromTs(b.ts));
    setEditSource(b.source);
    setEditSupplierCustom('');
    setEditQty(String(b.initialUSDT));
    setEditPrice(String(b.buyPriceQAR));
    setEditNote(b.note || '');
    setEditFundingAccountId(b.fundingAccountId || 'none');
    setEditBankAlreadyPaid(b.fundingDeductedByBank ?? true);
  };

  const saveBatchEdit = () => {
    if (!editingBatchId) return;
    const ts = new Date(editDate).getTime();
    const qty = Number(editQty);
    const px = Number(editPrice);
    const src = editSource.trim();
    if (!Number.isFinite(ts) || !(qty > 0) || !(px > 0) || !src) {
      return;
    }

    const existingBatch = state.batches.find(b => b.id === editingBatchId);
    const oldCost = existingBatch ? existingBatch.initialUSDT * existingBatch.buyPriceQAR : 0;
    const newCost = qty * px;
    const delta = newCost - oldCost; // positive = extra spend, negative = refund

    const oldFundingId = existingBatch?.fundingAccountId;
    const newFundingId = editFundingAccountId && editFundingAccountId !== 'none' ? editFundingAccountId : undefined;
    // Paid-by-bank purchases never touched the ledger: the bank SMS balance
    // carries them, so an edit neither refunds nor charges those accounts.
    const oldByBank = Boolean(oldFundingId && existingBatch?.fundingDeductedByBank);
    const newByBank = Boolean(newFundingId && (state.cashAccounts || []).find(a => a.id === newFundingId)?.smsLink && editBankAlreadyPaid);

    // A higher cost, or a new funding account, spends cash: refuse it when the account cannot cover it and may not go negative.
    const extraSpend = oldFundingId === newFundingId && !oldByBank ? delta : newCost;
    if (newFundingId && !newByBank && extraSpend > 0.01) {
      const spendAcc = (state.cashAccounts || []).find(a => a.id === newFundingId);
      const spendBal = accountBalances.get(newFundingId) || 0;
      if (!canSpendFromAccount(spendAcc, spendBal, extraSpend)) {
        toast.error(`${t('insufficientInAcc')} "${spendAcc?.name}". ${t('availableLbl')}: ${fmtTotal(spendBal)} ${spendAcc?.currency}, ${t('requiredLbl')}: ${fmtTotal(extraSpend)} ${spendAcc?.currency}`);
        return;
      }
    }

    // ── Ledger adjustment: consume/refund cash to reflect the edit ─────
    const nextCashLedger = [...(state.cashLedger || [])];

    if (oldFundingId === newFundingId && oldByBank === newByBank) {
      // Same funding account (or both unfunded) — adjust by the cost delta only.
      if (Math.abs(delta) > 0.01 && oldFundingId && !oldByBank) {
        const fundingAcc = (state.cashAccounts || []).find(a => a.id === oldFundingId);
        nextCashLedger.push({
          id: uid(),
          ts: Date.now(),
          type: 'stock_edit_adjust',
          accountId: oldFundingId,
          direction: delta > 0 ? 'out' : 'in',
          amount: Math.abs(delta),
          currency: fundingAcc?.currency || baseFiat,
          linkedEntityType: 'batch',
          linkedEntityId: editingBatchId,
          note: `Batch edit: cost ${delta > 0 ? 'increased' : 'reduced'} by ${fmtTotal(Math.abs(delta))} ${fundingAcc?.currency || baseFiat}`,
        } as CashLedgerEntry);
      }
    } else {
      // Funding account changed — fully refund the old account (if any) and
      // charge the new one (if any) for the batch's new cost.
      if (oldFundingId && !oldByBank && oldCost > 0.01) {
        const oldAcc = (state.cashAccounts || []).find(a => a.id === oldFundingId);
        nextCashLedger.push({
          id: uid(),
          ts: Date.now(),
          type: 'stock_refund',
          accountId: oldFundingId,
          direction: 'in',
          amount: oldCost,
          currency: oldAcc?.currency || baseFiat,
          linkedEntityType: 'batch',
          linkedEntityId: editingBatchId,
          note: `Batch edit: funding source changed, refunded ${fmtTotal(oldCost)} ${oldAcc?.currency || baseFiat}`,
        } as CashLedgerEntry);
      }
      if (newFundingId && !newByBank && newCost > 0.01) {
        const newAcc = (state.cashAccounts || []).find(a => a.id === newFundingId);
        nextCashLedger.push({
          id: uid(),
          ts: Date.now(),
          type: 'stock_purchase',
          accountId: newFundingId,
          direction: 'out',
          amount: newCost,
          currency: newAcc?.currency || baseFiat,
          linkedEntityType: 'batch',
          linkedEntityId: editingBatchId,
          note: `Batch edit: funding source changed, consumed ${fmtTotal(newCost)} ${newAcc?.currency || baseFiat}`,
        } as CashLedgerEntry);
      }
    }

    const nextBatches = state.batches.map((b) => {
      if (b.id !== editingBatchId) return b;
      return {
        ...b,
        ts,
        source: src,
        note: editNote.trim(),
        exchangeOrderNumber: b.exchangeOrderNumber || extractImportedReference(b.note) || undefined,
        initialUSDT: qty,
        buyPriceQAR: px,
        fundingAccountId: newFundingId,
        fundingDeductedByBank: newByBank || undefined,
        revisions: [
          { at: Date.now(), before: { ts: b.ts, source: b.source, note: b.note, initialUSDT: b.initialUSDT, buyPriceQAR: b.buyPriceQAR } },
          ...b.revisions,
        ].slice(0, 20),
      };
    });

    const newCashQAR = (state.cashAccounts || []).length > 0
      ? deriveCashQAR(state.cashAccounts, nextCashLedger)
      : Math.max(0, num(state.cashQAR, 0) - delta);

    applyState({ ...state, batches: nextBatches, cashLedger: nextCashLedger, cashQAR: newCashQAR });
    setEditingBatchId(null);
  };

  /**
   * Reconciliation fix: trim one or more batches' remaining stock so the
   * tracker's available USDT lines back up with Binance + OKX. Same
   * cash-ledger adjustment logic as a manual batch edit, just applied to
   * several batches in one commit instead of one at a time.
   */
  const applyMismatchFix = (reductions: Array<{ batchId: string; amount: number }>) => {
    if (!canApplyBalanceReductions(reconciliationDelta, reductions,
      derived.batches.map(b => ({ id: b.id, remaining: b.remainingUSDT })))) {
      toast.error(t('reconciliationIncomplete'));
      return false;
    }
    const nextBatches = [...state.batches];
    let nextCashLedger = [...(state.cashLedger || [])];
    let totalCostDelta = 0;
    for (const { batchId, amount } of reductions) {
      if (!(amount > 0)) continue;
      const idx = nextBatches.findIndex(b => b.id === batchId);
      if (idx === -1) continue;
      const b = nextBatches[idx];
      const newQty = Math.max(0, b.initialUSDT - amount);
      const costDelta = (newQty - b.initialUSDT) * b.buyPriceQAR;
      totalCostDelta += costDelta;
      if (Math.abs(costDelta) > 0.01 && b.fundingAccountId) {
        const fundingAcc = (state.cashAccounts || []).find(a => a.id === b.fundingAccountId);
        nextCashLedger = [...nextCashLedger, {
          id: uid(), ts: Date.now(), type: 'stock_edit_adjust', accountId: b.fundingAccountId,
          direction: costDelta > 0 ? 'out' : 'in', amount: Math.abs(costDelta),
          currency: fundingAcc?.currency || baseFiat,
          linkedEntityType: 'batch', linkedEntityId: batchId,
          note: `Exchange reconciliation: reduced by ${fmtU(amount)} USDT`,
        } as CashLedgerEntry];
      }
      nextBatches[idx] = {
        ...b,
        initialUSDT: newQty,
        revisions: [
          { at: Date.now(), before: { ts: b.ts, source: b.source, note: b.note, initialUSDT: b.initialUSDT, buyPriceQAR: b.buyPriceQAR } },
          ...b.revisions,
        ].slice(0, 20),
      };
    }
    const nextAvailable = totalStock(computeFIFO(nextBatches, state.trades, state.usdtTransfers));
    if (Math.abs(nextAvailable - exchangeUsdtTotal) > 1e-8) {
      toast.error(t('reconciliationIncomplete'));
      return false;
    }
    const newCashQAR = (state.cashAccounts || []).length > 0
      ? deriveCashQAR(state.cashAccounts, nextCashLedger)
      : Math.max(0, num(state.cashQAR, 0) - totalCostDelta);
    applyState({ ...state, batches: nextBatches, cashLedger: nextCashLedger, cashQAR: newCashQAR });
    return true;
  };

  /** Marks the records a manual fix covered as resolved, so they leave "needs a decision" and the mismatch explanation. */
  const finishManualFix = async (items: PendingExchangeItem[]) => {
    try {
      await Promise.all(items.map(i => dismissExchangeRecord(
        { source: i.source, id: (i.order?.id ?? i.transfer?.id) as string },
        'adjusted',
      )));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['exchange-transfers'] }),
        queryClient.invalidateQueries({ queryKey: ['exchange-p2p-orders'] }),
      ]);
      toast.success(t('mfixDone'));
    } catch {
      toast.error(t('mfixFailed'));
    }
    setManualFixItems(null);
  };

  const applyManualFixAdd = (items: PendingExchangeItem[], amount: number, priceQAR: number, note: string) => {
    const batch = buildBalanceFixBatch({ amount, priceQAR, items, note, state, exchangeTotal: exchangeUsdtTotal });
    const batches = [...state.batches, batch];
    if (Math.abs(totalStock(computeFIFO(batches, state.trades, state.usdtTransfers)) - exchangeUsdtTotal) > 1e-8) {
      toast.error(t('reconciliationIncomplete'));
      return;
    }
    applyState({ ...state, batches });
    void finishManualFix(items);
  };

  const deleteBatch = () => {
    const idToDelete = editingBatchId;
    if (!idToDelete) return;
    const batch = state.batches.find(b => b.id === idToDelete);
    if (!batch) return;

    const batchCostQAR = batch.initialUSDT * batch.buyPriceQAR;

    // ── Double-refund guard ───────────────────────────────────────
    const alreadyRefunded = (state.cashLedger || []).some(
      e => e.type === 'stock_refund' && e.linkedEntityId === idToDelete
    );
    if (alreadyRefunded) {
      // Batch already refunded — just remove from list
      applyState({
        ...state,
        batches: state.batches.filter(b => b.id !== idToDelete),
        deletedBatchIds: [...(state.deletedBatchIds || []), idToDelete].slice(-500),
      });
      setEditingBatchId(null);
      return;
    }

    // ── Multi-account refund (new system) ─────────────────────────
    let nextCashLedger = [...(state.cashLedger || [])];
    if (batch.fundingAccountId && !batch.fundingDeductedByBank && (state.cashAccounts || []).length > 0) {
      const fundingAcc = (state.cashAccounts || []).find(a => a.id === batch.fundingAccountId);
      const refundEntry: CashLedgerEntry = {
        id: uid(),
        ts: Date.now(),
        type: 'stock_refund',
        accountId: batch.fundingAccountId,
        direction: 'in',
        amount: batchCostQAR,
        currency: fundingAcc?.currency || baseFiat,
        linkedEntityType: 'batch',
        linkedEntityId: idToDelete,
        note: `Batch refund: ${fmtU(batch.initialUSDT)} USDT @ ${fmtP(batch.buyPriceQAR)} from ${batch.source || 'unknown'}`,
      };
      nextCashLedger = [...nextCashLedger, refundEntry];
    }

    // ── Legacy cashQAR refund ─────────────────────────────────────
    const currentCash = num(state.cashQAR, 0);
    const newCashQAR = (state.cashAccounts || []).length > 0
      ? deriveCashQAR(state.cashAccounts, nextCashLedger)
      : currentCash + batchCostQAR;
    const cashTx: import('@/lib/tracker-helpers').CashTransaction = {
      id: uid(),
      ts: Date.now(),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      type: 'batch_refund' as any,
      amount: batchCostQAR,
      balanceAfter: newCashQAR,
      owner: state.cashOwner || '',
      bankAccount: state.cashAccounts?.find(a => a.id === batch.fundingAccountId)?.name || '',
      note: `Batch deleted: ${fmtU(batch.initialUSDT)} USDT @ ${fmtP(batch.buyPriceQAR)} from ${batch.source || 'unknown'}`,
    };

    applyState({
      ...state,
      batches: state.batches.filter(b => b.id !== idToDelete),
      deletedBatchIds: [...(state.deletedBatchIds || []), idToDelete].slice(-500),
      cashQAR: newCashQAR,
      cashHistory: [...(state.cashHistory || []), cashTx],
      cashLedger: nextCashLedger,
    });
    setEditingBatchId(null);
  };

  /**
   * Colorful KPI chip for the Stock page header strip — each metric gets its
   * own accent color (border, tint, left rule) instead of the flat,
   * single-tone boxes the strip used before, so the row reads at a glance
   * instead of as a wall of identical cards. No icon badge — just color.
   */
  const kpiChip = (opts: { label: string; value: React.ReactNode; color: string; valueColor?: string }) => (
    <div style={{
      flex: '1 1 auto',
      minWidth: 96,
      padding: '6px 10px',
      borderRadius: 8,
      background: `linear-gradient(135deg, color-mix(in srgb, ${opts.color} 14%, transparent), color-mix(in srgb, ${opts.color} 4%, transparent))`,
      border: `1px solid color-mix(in srgb, ${opts.color} 28%, transparent)`,
      borderLeftWidth: 3,
      borderLeftColor: opts.color,
    }}>
      <div style={{ fontSize: 7, color: 'var(--muted)', fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 2, whiteSpace: 'nowrap' }}>
        {opts.label}
      </div>
      <div className="mono" style={{ fontSize: 12.5, fontWeight: 800, whiteSpace: 'nowrap', color: opts.valueColor || 'var(--text)' }}>
        {opts.value}
      </div>
    </div>
  );

  // Scoped colorful accents for the Add Batch panel/sheet only -- inline
  // styles on individual elements, never touching the shared .field2 /
  // .inputBox / .modeToggle / .btn class definitions used across the rest
  // of the classic UI, so nothing outside this drawer changes look.
  const addBatchAccent = {
    header: { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 14px', background: 'linear-gradient(90deg, color-mix(in srgb, var(--brand) 14%, transparent), transparent)', borderBottom: '1px solid var(--line)' } as React.CSSProperties,
    headerIcon: { width: 28, height: 28, borderRadius: 8, background: 'linear-gradient(135deg, var(--brand), color-mix(in srgb, var(--brand) 60%, #6366f1))', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, flexShrink: 0, boxShadow: '0 2px 8px -2px color-mix(in srgb, var(--brand) 60%, transparent)' } as React.CSSProperties,
    banner: { background: 'linear-gradient(90deg, color-mix(in srgb, var(--brand) 12%, transparent), color-mix(in srgb, var(--good) 8%, transparent))', border: '1px solid color-mix(in srgb, var(--brand) 30%, transparent)' } as React.CSSProperties,
    exchangeBox: { border: '1px solid color-mix(in srgb, var(--brand) 25%, transparent)', borderRadius: 10, overflow: 'hidden', background: 'color-mix(in srgb, var(--brand) 4%, transparent)' } as React.CSSProperties,
    modeActive: { background: 'linear-gradient(90deg, var(--brand), color-mix(in srgb, var(--brand) 60%, #6366f1))', color: '#fff', boxShadow: '0 2px 6px -2px color-mix(in srgb, var(--brand) 60%, transparent)' } as React.CSSProperties,
    previewBox: { background: 'linear-gradient(90deg, color-mix(in srgb, var(--brand) 10%, transparent), color-mix(in srgb, var(--good) 10%, transparent))' } as React.CSSProperties,
    submitBtn: { background: 'linear-gradient(90deg, var(--brand), color-mix(in srgb, var(--brand) 60%, #6366f1))', border: 'none', color: '#fff', boxShadow: '0 4px 14px -4px color-mix(in srgb, var(--brand) 60%, transparent)' } as React.CSSProperties,
  };

  // ── Redesigned phone layout: figures, months and batch cards from the same data as the classic layout ──
  const v2Months = availableMonths.map(m => {
    const [y, mm] = m.split('-');
    const d = new Date(parseInt(y), parseInt(mm) - 1);
    const loc = t.lang === 'ar' ? 'ar-EG' : 'en-US';
    return { key: m, label: d.toLocaleString(loc, { month: 'short', year: '2-digit' }), long: d.toLocaleString(loc, { month: 'long', year: 'numeric' }) };
  });
  const v2Invested = perf.reduce((sum, b) => sum + b.initialUSDT * b.buyPriceQAR, 0);
  const v2Spark = (pick: (b: typeof perf[number]) => number) => bucketSeries(perf.map(b => ({ ts: b.ts, value: pick(b) })));
  const v2Money = (v: number, signed = false) => { const { n, u } = splitMoney(fmtC(v)); return { value: `${signed && v >= 0 ? '+' : ''}${n}`, unit: u || undefined }; };
  const v2Kpis: V2Kpi[] = !(v2 || taheito) ? [] : [
    { key: 'avail', label: t('availableUsdtShort'), Icon: Layers, tone: 'good', value: fmtU(availableUsdt), unit: 'USDT', spark: v2Spark(b => b.remaining) },
    { key: 'invested', label: t('totalInvestedQar'), Icon: Wallet, tone: 'brand', ...v2Money(v2Invested), spark: v2Spark(b => b.initialUSDT * b.buyPriceQAR) },
    ...(wacop > 0 ? [{ key: 'est', label: t('estValue'), Icon: TrendingUp, tone: 'brand2' as const, ...v2Money(availableUsdt * wacop), sparkWide: true, kind: 'line' as const, spark: v2Spark(b => b.remaining * b.buyPriceQAR) }] : []),
    { key: 'avg', label: t('monthAvgBuyPrice'), Icon: Coins, tone: 'warn', value: monthAvgBuyPrice != null ? fmtP(monthAvgBuyPrice) : '—', unit: monthAvgBuyPrice != null ? `${localCur(baseFiat, t.lang)}/${localCur('USDT', t.lang)}` : undefined, kind: 'line', spark: perf.length > 1 ? [...perf].reverse().map(b => b.buyPriceQAR) : undefined },
  ];
  const v2Extras = !(v2 || taheito) ? [] : [
    ...(reconcileExchangesEnabled ? [{ key: 'delta', label: t('reconciliationDelta'), value: `${reconciliationDelta >= 0 ? '+' : ''}${fmtU(reconciliationDelta)} USDT` }] : []),
    ...(activeFifoBatch ? [{ key: 'fifo', label: t('activeFifoLayer'), value: `${activeFifoBatch.source || '—'} · ${fmtP(activeFifoBatch.buyPriceQAR)}` }] : []),
    { key: 'binance', label: `${EXCHANGE_LABELS.binance} USDT`, value: fmtU(exchangeUsdtTotals.binance) },
    { key: 'okx', label: `${EXCHANGE_LABELS.okx} USDT`, value: fmtU(exchangeUsdtTotals.okx) },
    ...connectedWallets.map((id) => ({ key: id, label: `${EXCHANGE_LABELS[id]} USDT`, value: fmtU(exchangeUsdtTotals[id]) })),
  ];
  const v2SearchValue = settings.searchQuery || '';
  const v2Refs = (v2 || taheito) ? orderReferences(state.batches, 'BAT') : new Map<string, string>();

  const renderBatchV2Card = (b: typeof perf[number]) => {
    const rem = Number.isFinite(b.remaining) ? b.remaining : b.initialUSDT;
    const consumed = Math.max(0, b.initialUSDT - rem);
    const prog = Math.max(0, Math.min(100, (b.initialUSDT > 0 ? rem / b.initialUSDT : 0) * 100));
    const ct = batchCycleTime(state, derived, b.id);
    const isOpen = !!detailsOpen[b.id];
    const name = b.source || '—';
    const reference = v2Refs.get(b.id) ?? '';
    const locale = t.lang === 'ar' ? 'ar-u-nu-latn' : 'en-US';
    const when = new Date(b.ts);
    const untagged = batchUntaggedUSDT(state, b.id);
    const status = rem <= 1e-9
      ? { label: t('depleted'), kind: 'bad' as const }
      : rem < b.initialUSDT ? { label: t('partial'), kind: 'warn' as const } : { label: t('fresh'), kind: 'good' as const };
    const profit = b.profit || 0;
    const toggle = () => setDetailsOpen(prev => ({ ...prev, [b.id]: !prev[b.id] }));
    const menu: V2MenuItem[] = [
      { key: 'edit', label: t('edit'), onClick: () => openEdit(b.id) },
      ...(untagged > 1e-6 ? [{ key: 'loan', label: `🤝 ${t('mloanTitle')}`, tone: 'brand' as const, onClick: () => setLoanSources([{ type: 'batch', batchId: b.id, available: untagged, ts: b.ts }]) }] : []),
      { key: 'details', label: isOpen ? t('ov2Hide') : t('ov2Details'), onClick: toggle },
      { key: 'copy', label: t('sv2Copy'), onClick: () => { void navigator.clipboard?.writeText(reference); toast.success(t('sv2Copied')); } },
    ];
    return (
      <OrdersV2Card
        compactHeader
        alignedMarks
        key={`v2-batch-${b.id}`}
        id={b.id}
        name={name}
        initial={initialOf(name)}
        tone={avatarTone(name, 5)}
        marks={<span className="ov2-mark-source">{b.importedFrom ? <ImportedBadge exchange={b.importedFrom} /> : <ManualBadge />}</span>}
        secondaryMarks={<span className="ov2-mark-loan">{borrowTagByBatchId.has(b.id) && <span className="pill" style={{ fontSize: 'calc(7.5 * var(--cpx))' }}>🤝 {borrowTagByBatchId.get(b.id)}</span>}</span>}
        reference={reference}
        statusLabel={status.label}
        statusKind={status.kind}
        statusAside={<BatchConsumption initial={b.initialUSDT} remaining={rem} />}
        dateText={when.toLocaleDateString(locale)}
        timeText={when.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })}
        qty={`${fmtU(b.initialUSDT)} USDT`}
        rate={`${fmtP(b.buyPriceQAR)} ${localCur(baseFiat, t.lang)}`}
        volume={`${fmtU(rem)} USDT`}
        net={profit !== 0 ? `${profit >= 0 ? '+' : ''}${fmtC(profit)}` : '—'}
        netTone={profit !== 0 ? (profit >= 0 ? 'good' : 'bad') : 'muted'}
        labels={{ qty: t('qty'), rate: t('buyPrice'), volume: t('rem'), net: t('profit') }}
        detailsLabel={isOpen ? t('ov2Hide') : t('ov2Details')}
        detailsOpen={isOpen}
        onDetails={toggle}
        menu={menu}
        menuLabel={t('ov2Menu')}
        chatLabel={t('ov2Chat')}
        copyLabel={t('sv2Copy')}
        copiedLabel={t('sv2Copied')}
      >
        <div style={{ display: 'grid', gap: 6, marginBottom: 8, fontSize: 11 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span className="muted">{t('cost')}</span>
            <strong className="mono">{fmtC(b.initialUSDT * b.buyPriceQAR)}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span className="muted">{t('batchConsumedQty')}</span>
            <strong className="mono">{fmtU(consumed)}</strong>
          </div>
          {ct !== null && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span className="muted">{t('cycleTime')}</span>
              <span className="cycle-badge">{fmtDur(ct)}</span>
            </div>
          )}
          {b.note && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span className="muted">{t('batchNotes')}</span>
              <strong style={{ textAlign: 'end', maxWidth: '62%' }}>{b.note}</strong>
            </div>
          )}
        </div>
        <div className="prog"><span style={{ width: `${prog.toFixed(0)}%` }} /></div>
        <div className="muted" style={{ fontSize: 9, marginTop: 2 }}>{prog.toFixed(0)}% {t('remainingPct')}</div>
      </OrdersV2Card>
    );
  };


  // ═══ Taheito design ═══ the page drawn from the kit: hero, main card (tabs, months, tools, tiles), stripe cards, detail sheet.
  const thLang: 'en' | 'ar' = t.lang === 'ar' ? 'ar' : 'en';
  const thTone = (kind: 'good' | 'warn' | 'bad'): ThTone => (kind === 'good' ? 'ok' : kind);
  const thMoney = (n: number) => splitMoney(fmtC(n));

  /** A batch's figures, shared by its card and its sheet. */
  const batchFigures = (b: typeof perf[number]) => {
    const rem = Number.isFinite(b.remaining) ? b.remaining : b.initialUSDT;
    const consumed = Math.max(0, b.initialUSDT - rem);
    const left = Math.max(0, Math.min(100, (b.initialUSDT > 0 ? rem / b.initialUSDT : 0) * 100));
    const status = rem <= 1e-9
      ? { label: t('depleted'), kind: 'bad' as const, stripe: 'void' as ThStripe }
      : rem < b.initialUSDT ? { label: t('partial'), kind: 'warn' as const, stripe: 'prep' as ThStripe } : { label: t('fresh'), kind: 'good' as const, stripe: 'done' as ThStripe };
    return { rem, consumed, left, status, profit: b.profit || 0, reference: v2Refs.get(b.id) ?? '', when: new Date(b.ts), locale: t.lang === 'ar' ? 'ar-u-nu-latn' : 'en-US' };
  };

  const thBatchCard = (b: typeof perf[number]) => {
    const f = batchFigures(b);
    const profit = thMoney(f.profit);
    return (
      <ThCard
        key={`th-batch-${b.id}`} id={b.id} stripe={f.status.stripe} no={f.reference || undefined} name={b.source || '—'}
        date={f.when.toLocaleDateString(f.locale)} tag={{ label: f.status.label, tone: thTone(f.status.kind) }}
        columns={[
          { k: t('qty'), v: fmtU(b.initialUSDT), unit: 'USDT' },
          { k: t('buyPrice'), v: fmtP(b.buyPriceQAR), unit: localCur(baseFiat, t.lang) },
          { k: t('rem'), v: fmtU(f.rem), unit: 'USDT' },
          { k: t('profit'), v: f.profit !== 0 ? `${f.profit >= 0 ? '+' : ''}${profit.n}` : '—', unit: f.profit !== 0 ? profit.u || undefined : undefined, tone: f.profit === 0 ? 'muted' : f.profit >= 0 ? 'good' : 'bad', end: true },
        ]}
        foot={<>
          {b.importedFrom ? <ImportedBadge exchange={b.importedFrom} /> : <ManualBadge />}
          {borrowTagByBatchId.has(b.id) && <span className="pill">🤝 {borrowTagByBatchId.get(b.id)}</span>}
          <span className="th-bar"><div className="co-track"><i className={f.left > 0 ? 'a' : 'g'} style={{ width: `${f.left.toFixed(0)}%` }} /></div><b>{f.left.toFixed(0)}%</b></span>
        </>}
        goLabel={t('ov2Details')} onOpen={() => setThOpen(b.id)}
      />
    );
  };

  const renderTaheitoStockList = () => {
    if (perf.length === 0) {
      return <ThEmpty icon={<Package aria-hidden="true" />} title={t('noBatchesShort')} text={t('addFirstPurchase')}>
        <button type="button" className="co-new" onClick={() => { setBatchConfirmDetails(null); setAddBatchSheetOpen(true); }}><PlusIcon strokeWidth={2.2} />{t('addBatchTitle')}</button>
      </ThEmpty>;
    }
    const ordered = v2Oldest ? [...perf].reverse() : perf;
    return (
      <>
        <ThHead title={t('sv2BatchesWord')} count={perf.length} action={hasActiveStockFilters ? { label: t('clearFilters'), onClick: clearStockFilters } : undefined} />
        <ThList>{ordered.slice(0, thShown).map(thBatchCard)}</ThList>
        {ordered.length > thShown && (
          <div style={{ textAlign: 'center', marginTop: 12 }}><button type="button" className="co-tool" onClick={() => setThShown(n => n + 40)}>{t('thShowMore').replace('{n}', String(ordered.length - thShown))}</button></div>
        )}
      </>
    );
  };

  const renderTaheitoStockPage = () => {
    const tones = ['t3', 't1', 't2', 't4', 't1', 't3', 't2', 't4'];
    const tiles = [...v2Kpis.map(k => ({ key: k.key, icon: k.Icon, label: k.label, value: k.value, unit: k.unit })),
      ...v2Extras.map((x, i) => ({ key: x.key, icon: x.key === 'delta' ? TrendingUp : x.key === 'fifo' ? Coins : Layers, label: x.label, value: x.value, unit: undefined as string | undefined, tone: x.key === 'delta' && reconciliationMismatch ? (mismatchExplained ? undefined : 'bad' as const) : undefined, i }))]
      .map((x, i) => ({ ...x, cls: tones[i % tones.length] }));
    const chips = [{ key: 'all', label: t('allMonths') }, ...v2Months.map(m => ({ key: m.key, label: m.label }))];
    return (
      <ThRoot lang={thLang} className="th-stock-page">
        {isMobile && (
          <MerchantHero
            lang={thLang} icon={<Package className="co-ttl-ic" strokeWidth={1.7} />} title={t('stock')} subtitle={t('thStockSub')}
            trendDown={reconcileExchangesEnabled && reconciliationMismatch && !mismatchExplained}
            trendTitle={`${fmtU(availableUsdt)} USDT`}
            trendText={reconcileExchangesEnabled ? (!reconciliationMismatch ? t('reconciliationMatch') : mismatchExplained ? t('reconcileExplainedStatus') : t('reconciliationMismatch')) : t('availableUsdtShort')}
          />
        )}
        <ThMain
          label={t('stock')}
          primary={activeStockSection === 'batches' ? { label: t('addBatchTitle'), icon: <PlusIcon strokeWidth={2.2} />, onClick: () => { setBatchConfirmDetails(null); setAddBatchSheetOpen(true); } } : undefined}
          tabs={
            <ThTabs
              label={t('stock')} active={activeStockSection as typeof activeStockSection | 'calculator'}
              onSelect={id => { if (id === 'calculator') { setCalculatorOpen(true); return; } setThShown(40); setActiveStockSection(id); }}
              tabs={[
                { id: 'batches', label: t('stock'), icon: Package },
                { id: 'suppliers', label: t('suppliers'), icon: Factory },
                { id: 'transfers', label: t('mloanTab'), icon: Handshake },
                { id: 'calculator', label: t('pcTab'), icon: Calculator },
              ]}
            />
          }
        >
          {activeStockSection === 'batches' && (
            <>
              <div className="th-bar">
              <ThChips chips={chips} selected={selectedMonth} onSelect={k => { setThShown(40); setSelectedMonth(k); }} />
              <ThTools>
                <ThSearch value={v2SearchValue} onChange={v => update({ searchQuery: v })} placeholder={t('sv2Search')} label={t('sv2Search')} />
                <ExchangeReferenceSearch state={state} scope="stock" compact value={v2SearchValue} onValueChange={v => update({ searchQuery: v })} hideInput />
                <span className="th-select">
                  <ModernSelect compact value={supplierFilter} onChange={e => setSupplierFilter(e.target.value)}>
                    <option value="">{t('allSuppliers')}</option>
                    {supplierFilterOptions.map(supplier => <option key={supplier} value={supplier}>{supplier}</option>)}
                  </ModernSelect>
                </span>
                <P2PAuditButton state={state} monthKey={selectedMonth} lang={thLang} side="buy" onRegister={applyExchangeOrderPrefill} />
              </ThTools>
              </div>
              <ThTiles tiles={tiles} />
            </>
          )}
        </ThMain>
      </ThRoot>
    );
  };

  const renderTaheitoStockSheet = () => {
    if (!thOpen) return null;
    const b = perf.find(x => x.id === thOpen);
    if (!b) return null;
    const f = batchFigures(b);
    const ct = batchCycleTime(state, derived, b.id);
    const untagged = batchUntaggedUSDT(state, b.id);
    const close = () => setThOpen(null);
    const profit = thMoney(f.profit);
    const actions: Array<{ key: string; label: string; run: () => void }> = [
      { key: 'edit', label: t('edit'), run: () => { close(); openEdit(b.id); } },
      ...(untagged > 1e-6 ? [{ key: 'loan', label: `🤝 ${t('mloanTitle')}`, run: () => { close(); setLoanSources([{ type: 'batch', batchId: b.id, available: untagged, ts: b.ts }]); } }] : []),
      { key: 'copy', label: t('sv2Copy'), run: () => { void navigator.clipboard?.writeText(f.reference); toast.success(t('sv2Copied')); } },
    ];
    const row = (label: string, value: React.ReactNode) => <div className="th-row"><span>{label}</span><strong>{value}</strong></div>;
    return (
      <ThSheet open lang={thLang} onClose={close} title={f.reference || b.source || '—'} tag={{ label: f.status.label, tone: thTone(f.status.kind) }} subtitle={`⁨${b.source || '—'}⁩ · ${f.when.toLocaleString(f.locale)}`}>
        <ThBox>
          <ThTiles tiles={[
            { key: 'qty', cls: 't1', icon: Layers, label: t('qty'), value: fmtU(b.initialUSDT), unit: 'USDT' },
            { key: 'price', cls: 't2', icon: Coins, label: t('buyPrice'), value: fmtP(b.buyPriceQAR), unit: localCur(baseFiat, t.lang) },
            { key: 'rem', cls: 't3', icon: Package, label: t('rem'), value: fmtU(f.rem), unit: 'USDT' },
            { key: 'profit', cls: 't4', icon: TrendingUp, label: t('profit'), value: f.profit !== 0 ? `${f.profit >= 0 ? '+' : ''}${profit.n}` : '—', unit: f.profit !== 0 ? profit.u || undefined : undefined, tone: f.profit === 0 ? undefined : f.profit >= 0 ? 'good' : 'bad' },
          ]} />
        </ThBox>
        <ThBox title={t('batchUtilization')} note={`${f.left.toFixed(0)}% ${t('remainingPct')}`}>
          <BatchConsumption initial={b.initialUSDT} remaining={f.rem} />
          <div className="co-track" style={{ marginTop: 8 }}><i className={f.left > 0 ? 'a' : 'g'} style={{ width: `${f.left.toFixed(0)}%` }} /></div>
        </ThBox>
        <ThBox title={t('ov2Details')}>
          {row(t('cost'), fmtC(b.initialUSDT * b.buyPriceQAR))}
          {row(t('batchConsumedQty'), <>{fmtU(f.consumed)} USDT</>)}
          {ct !== null && row(t('cycleTime'), fmtDur(ct))}
          {b.note && row(t('batchNotes'), b.note)}
          {borrowTagByBatchId.has(b.id) && row(t('mloanTitle'), borrowTagByBatchId.get(b.id))}
        </ThBox>
        <ThBox><div className="th-actions">{actions.map(a => <button key={a.key} type="button" className="co-tool" onClick={a.run}>{a.label}</button>)}</div></ThBox>
      </ThSheet>
    );
  };

  return (
    <div className={`tracker-root${isMobile && !taheito ? ' stock-mobile-root' : ''}${v2 ? ' ov2 stock-lux' : ''}${taheito ? ' th-stock' : ''}`} dir={t.isRTL ? 'rtl' : 'ltr'} style={{ padding: isMobile ? '0' : '0 12px 12px', display: 'flex', flexDirection: 'column', gap: 8, minHeight: isMobile ? 'calc(100dvh - env(safe-area-inset-top))' : '100%' }}>


      {taheito ? renderTaheitoStockPage() : v2 ? (
        <>
          {activeStockSection === 'batches' && <OrdersV2Kpis compact cards={v2Kpis} extras={v2Extras} />}
          <OrdersV2Tabs
            colorful
            active={activeStockSection as string}
            onSelect={id => { if (id === 'calculator') setCalculatorOpen(true); else setActiveStockSection(id as typeof activeStockSection); }}
            tabs={[
              { id: 'batches', label: t('stock'), Icon: Package, tone: 'brand' },
              { id: 'suppliers', label: t('suppliers'), Icon: Factory, tone: 'warn' },
              { id: 'transfers', label: t('mloanTab'), Icon: Handshake, tone: 'good' },
              { id: 'calculator', label: t('pcTab'), Icon: Calculator },
            ]}
          />
          {activeStockSection !== 'transfers' && (
            <>
              <OrdersV2SearchBar
                value={v2SearchValue}
                onChange={v => update({ searchQuery: v })}
                placeholder={t('sv2Search')}
                onFilter={() => setV2FilterOpen(true)}
                filterActive={hasActiveStockFilters}
                filterLabel={t('ov2Filters')}
              />
              <ExchangeReferenceSearch state={state} scope="stock" compact value={v2SearchValue} onValueChange={v => update({ searchQuery: v })} hideInput />
            </>
          )}
        </>
      ) : (
        <>
      {activeStockSection !== 'transfers' && <ExchangeReferenceSearch state={state} scope="stock" compact />}

      {/* ─── SECTION TAB BAR ─── */}
      <div className="orders-tab-bar stock-sections" role="tablist">
        <button
          onClick={() => setActiveStockSection('batches')}
          className={`orders-tab-btn tone-brand ${activeStockSection === 'batches' ? 'active' : ''}`}
        >
          📦 {t('stock')}
        </button>
        <button
          onClick={() => setActiveStockSection('suppliers')}
          className={`orders-tab-btn tone-warn ${activeStockSection === 'suppliers' ? 'active' : ''}`}
        >
          🏭 {t('suppliers')}
        </button>
        <button
          onClick={() => setActiveStockSection('transfers')}
          className={`orders-tab-btn tone-good ${activeStockSection === 'transfers' ? 'active' : ''}`}
        >
          🤝 {t('mloanTab')}
        </button>
        <button type="button" onClick={() => setCalculatorOpen(true)} className="orders-tab-btn tone-brand">
          🧮 {t('pcTab')}
        </button>
      </div>
        </>
      )}

      <PriceCalculator open={calculatorOpen} onOpenChange={setCalculatorOpen} available={availableUsdt} averageCost={wacop} currency={baseFiat as 'QAR' | 'EGP'} />

      {/* ── SUPPLIERS TAB — moved here from the old combined CRM page ── */}
      {activeStockSection === 'suppliers' && (
        <div className={taheito ? 'th-embed th-panel' : undefined}><SuppliersPanel state={state} applyState={applyState} /></div>
      )}

      {activeStockSection === 'transfers' && (
        <Navigate to="/trading/orders?tab=usdt" replace state={{ merchantWorkspace }} />
      )}

      {stockTab === 'batches' && (
      <div className="twoColPage" style={{ ...(isMobile ? { display: 'flex', flexDirection: 'column', gap: 10 } : undefined), ...(activeStockSection !== 'batches' ? { display: 'none' } : undefined) }}>
        <div>
          {taheito ? null : v2 ? (
            <OrdersV2Months months={v2Months} selected={selectedMonth} onSelect={setSelectedMonth} allLabel={t('allMonths')} />
          ) : (
          <div 
            className="orders-tab-bar" 
            style={{ 
              marginBottom: 8, 
              background: 'transparent', 
              border: 'none', 
              padding: 0, 
              gap: 8,
              boxShadow: 'none'
            }}
          >
            <button
              onClick={() => setSelectedMonth('all')}
              className={`orders-tab-btn ${selectedMonth === 'all' ? 'active' : ''}`}
              style={{ fontSize: 10, padding: '5px 12px', borderRadius: 8 }}
            >
              {t('allMonths')}
            </button>
            {availableMonths.map(m => {
              const [y, mm] = m.split('-');
              const label = new Date(parseInt(y), parseInt(mm) - 1).toLocaleString(t.lang === 'ar' ? 'ar-EG' : 'en-US', { month: 'short', year: '2-digit' });
              return (
                <button
                  key={m}
                  onClick={() => setSelectedMonth(m)}
                  className={`orders-tab-btn ${selectedMonth === m ? 'active' : ''}`}
                  style={{ fontSize: 10, padding: '5px 12px', borderRadius: 8 }}
                >
                  {label}
                </button>
              );
            })}
          </div>
          )}

          <div className={v2 ? 'orders-filter-row' : undefined} style={{ display: taheito ? 'none' : 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '8px 0' }}>
            <ModernSelect compact
              value={supplierFilter}
              onChange={e => setSupplierFilter(e.target.value)}
            >
              <option value="">{t('allSuppliers')}</option>
              {supplierFilterOptions.map(supplier => (
                <option key={supplier} value={supplier}>{supplier}</option>
              ))}
            </ModernSelect>
            {hasActiveStockFilters && (
              <button className="rowBtn" onClick={clearStockFilters}>{t('clearFilters')}</button>
            )}
            <P2PAuditButton state={state} monthKey={selectedMonth} lang={t.lang === 'ar' ? 'ar' : 'en'} side="buy" onRegister={applyExchangeOrderPrefill} />
          </div>

          <div style={{ display: v2 || taheito ? 'none' : 'flex', flexWrap: 'wrap', gap: 7, marginBottom: 9 }}>
            {reconcileExchangesEnabled && kpiChip({
              label: t('reconciliationDelta') || 'Delta',
              value: <>{reconciliationDelta >= 0 ? '+' : ''}{fmtU(reconciliationDelta)} {localCur('USDT', t.lang)}</>,
              color: !reconciliationMismatch ? 'var(--good)' : mismatchExplained ? 'var(--warn)' : 'var(--bad)',
              valueColor: !reconciliationMismatch ? 'var(--good)' : mismatchExplained ? 'var(--warn)' : 'var(--bad)',
            })}
            {kpiChip({
              label: t('availableUsdtShort') || 'Available USDT',
              value: <>{fmtU(availableUsdt)} {localCur('USDT', t.lang)}</>,
              color: 'var(--good)',
              valueColor: 'var(--good)',
            })}
            {kpiChip({
              label: t('totalInvestedQar') || 'Total Invested',
              value: fmtC(perf.reduce((s, b) => s + b.initialUSDT * b.buyPriceQAR, 0)),
              color: 'var(--brand)',
            })}
            {wacop > 0 && kpiChip({
              label: t('estValue') || 'Est. Value',
              value: fmtC(availableUsdt * wacop),
              color: '#8b5cf6',
            })}
            {activeFifoBatch && kpiChip({
              label: t('activeFifoLayer'),
              value: <>{activeFifoBatch.source || '—'} · {fmtP(activeFifoBatch.buyPriceQAR)}</>,
              color: '#f59e0b',
            })}
            {monthAvgBuyPrice != null && kpiChip({
              label: t('monthAvgBuyPrice'),
              value: <>{fmtP(monthAvgBuyPrice)} {localCur(baseFiat, t.lang)}/{localCur('USDT', t.lang)}</>,
              color: '#06b6d4',
            })}
            {kpiChip({
              label: `${EXCHANGE_LABELS.binance} ${localCur('USDT', t.lang)}`,
              value: <>{fmtU(exchangeUsdtTotals.binance)} {localCur('USDT', t.lang)}</>,
              color: '#f0b90b',
            })}
            {kpiChip({
              label: `${EXCHANGE_LABELS.okx} ${localCur('USDT', t.lang)}`,
              value: <>{fmtU(exchangeUsdtTotals.okx)} {localCur('USDT', t.lang)}</>,
              color: '#00d4b4',
            })}
            {connectedWallets.map((id) => <React.Fragment key={id}>{kpiChip({
              label: `${EXCHANGE_LABELS[id]} ${localCur('USDT', t.lang)}`,
              value: <>{fmtU(exchangeUsdtTotals[id])} {localCur('USDT', t.lang)}</>,
              color: id === 'tronlink' ? '#ff3b30' : '#3375bb',
            })}</React.Fragment>)}
          </div>

          <div className={taheito ? 'th-recon' : undefined} style={{ marginBottom: 9 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 600, cursor: 'pointer', userSelect: 'none' }}>
              <Checkbox checked={reconcileExchangesEnabled} onCheckedChange={(v) => setReconcileExchangesEnabled(v === true)} />
              {t('checkExchangeReconciliation') || 'Check tracker vs. exchange balances'}
            </label>
            {reconcileExchangesEnabled && (
              <div style={{
                marginTop: 8,
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
                background: `linear-gradient(135deg, color-mix(in srgb, ${reconTone} 14%, var(--panel, transparent)), color-mix(in srgb, ${reconTone} 4%, transparent))`,
                border: `1px solid color-mix(in srgb, ${reconTone} 35%, transparent)`,
                borderInlineStart: `4px solid ${reconTone}`,
                borderRadius: 14,
                fontSize: 11,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <div style={{
                    width: 38, height: 38, flexShrink: 0, borderRadius: '50%',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 20, fontWeight: 800, color: '#fff', background: reconTone,
                    boxShadow: `0 0 0 5px color-mix(in srgb, ${reconTone} 20%, transparent)`,
                  }}>
                    {!reconciliationMismatch ? '✓' : mismatchExplained ? '⏳' : '!'}
                  </div>
                  <div style={{ flex: 1, minWidth: 140 }}>
                    <div style={{ fontSize: 15, fontWeight: 800, color: reconTone, lineHeight: 1.2 }}>
                      {!reconciliationMismatch
                        ? (t('reconciliationMatch') || 'Matches within tolerance')
                        : mismatchExplained
                          ? t('reconcileExplainedStatus')
                          : (t('reconciliationMismatch') || 'Mismatch flagged')}
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 2 }}>
                      {t('reconciliationExchangeQty') || 'Binance + OKX (Spot + Funding)'}
                    </div>
                  </div>
                  <div className="mono" style={{
                    padding: '6px 14px', borderRadius: 999, fontSize: 15, fontWeight: 800, whiteSpace: 'nowrap',
                    color: reconTone, background: `color-mix(in srgb, ${reconTone} 16%, transparent)`,
                    border: `1px solid color-mix(in srgb, ${reconTone} 40%, transparent)`,
                  }}>
                    {fmtReconDelta(reconciliationDelta)} USDT
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
                  {[
                    { label: t('reconciliationTrackerQty') || 'Tracker (available stock)', value: availableUsdt },
                    { label: t('reconciliationExchangeQty') || 'Binance + OKX (Spot + Funding)', value: exchangeUsdtTotal },
                  ].map((row) => (
                    <div key={row.label} style={{ padding: 10, borderRadius: 10, background: 'color-mix(in srgb, var(--text) 5%, transparent)' }}>
                      <div style={{ fontSize: 9, color: 'var(--muted)', fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 4 }}>
                        {row.label}
                      </div>
                      <div className="mono" style={{ fontSize: 18, fontWeight: 800, whiteSpace: 'nowrap' }}>
                        {fmtU(row.value)} <span style={{ fontSize: 10, color: 'var(--muted)' }}>USDT</span>
                      </div>
                      <div style={{ height: 5, borderRadius: 3, marginTop: 8, background: 'color-mix(in srgb, var(--text) 10%, transparent)', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${Math.max(2, Math.min(100, (row.value / reconTotalMax) * 100))}%`, background: reconTone, borderRadius: 3 }} />
                      </div>
                    </div>
                  ))}
                </div>
                {reconciliationMismatch && reconcileExplanation.items.length > 0 && (
                  <div style={{ fontSize: 10.5, lineHeight: 1.4, borderTop: '1px solid color-mix(in srgb, var(--warn) 25%, transparent)', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <div style={{ fontWeight: 700, color: 'var(--warn)' }}>
                      {t('reconcilePendingHeader')
                        .split('{count}').join(String(reconcileExplanation.items.length))
                        .split('{amount}').join(`${reconcileExplanation.explained >= 0 ? '+' : ''}${fmtU(reconcileExplanation.explained)}`)}
                    </div>
                    {reconcileExplanation.items.slice(0, 8).map((item) => (
                      <div key={item.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
                        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text)' }}>
                          {item.direction === 'out' ? '⬆️' : '⬇️'} {EXCHANGE_LABELS[item.exchange]}{' '}
                          {item.source === 'order'
                            ? `P2P ${item.direction === 'out' ? t('reconcileSell') : t('reconcileBuy')}${item.price ? ` @ ${fmtP(item.price)} ${item.fiat ?? ''}` : ''}`
                            : item.direction === 'out' ? t('reconcileSent') : t('reconcileReceived')}
                          {item.counterparty ? ` · ${item.counterparty}` : ''}
                          {item.ts ? ` · ${fmtDate(item.ts)}` : ''}
                        </span>
                        <span className="mono" style={{ fontWeight: 800, whiteSpace: 'nowrap', color: 'var(--text)' }}>
                          {item.effect >= 0 ? '+' : '−'}{fmtU(item.pendingUSDT)}
                        </span>
                      </div>
                    ))}
                    {reconcileExplanation.items.length > 8 && (
                      <div style={{ color: 'var(--muted)' }}>+{reconcileExplanation.items.length - 8} {t('reconcileMore')}</div>
                    )}
                    <div style={{ fontWeight: 700, color: mismatchExplained ? 'var(--warn)' : 'var(--bad)' }}>
                      {mismatchExplained
                        ? t('reconcileFullyExplained')
                        : t('reconcileResidual').split('{amount}').join(`${residualDelta >= 0 ? '+' : ''}${fmtU(residualDelta)}`)}
                    </div>
                    <button
                      className="rowBtn"
                      style={{ alignSelf: 'flex-start', fontSize: 10.5, fontWeight: 700, color: 'var(--warn)', borderColor: 'color-mix(in srgb, var(--warn) 35%, transparent)' }}
                      onClick={() => setManualFixItems(reconcileExplanation.items)}
                    >
                      🛠️ {t('mfixTitle')}
                    </button>
                  </div>
                )}
                {reconciliationMismatch && residualMismatch && (
                  <div style={{ fontSize: 10.5, lineHeight: 1.4, color: 'var(--bad)', borderTop: '1px solid color-mix(in srgb, var(--bad) 20%, transparent)', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div>
                      {(reconciliationDelta < 0
                        ? (t('reconciliationFixAddBatch') || 'Binance + OKX hold {amount} USDT more than the tracker. Exchanges are the source of truth — add a stock batch below (or import it from the exchange inbox) for {amount} USDT to match.')
                        : (t('reconciliationFixReduceBatch') || 'The tracker shows {amount} USDT more than Binance + OKX combined. Exchanges are the source of truth — edit or remove a stock batch below to bring the tracker down by {amount} USDT.')
                      ).split('{amount}').join(fmtU(Math.abs(reconciliationDelta)))}
                    </div>
                    {reconciliationDelta > 0 && (
                      <button
                        className="rowBtn"
                        style={{ alignSelf: 'flex-start', fontSize: 10.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5, color: 'var(--bad)', borderColor: 'color-mix(in srgb, var(--bad) 35%, transparent)' }}
                        onClick={() => setManualFixItems(reconcileExplanation.items)}
                      >
                        🛠️ {t('reconciliationFixWithBatches') || 'Fix with batches'}
                      </button>
                    )}
                    {reconciliationDelta < 0 && (
                      <button
                        className="rowBtn"
                        style={{ alignSelf: 'flex-start', fontSize: 10.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5, color: 'var(--bad)', borderColor: 'color-mix(in srgb, var(--bad) 35%, transparent)' }}
                        onClick={() => setManualFixItems(reconcileExplanation.items)}
                      >
                        ➕ {t('reconciliationAddMissingBatch') || 'Add missing batch'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {taheito ? <ThRoot lang={thLang} className="th-stock-list">{renderTaheitoStockList()}</ThRoot> : perf.length === 0 ? (
            <div className="empty">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              </svg>
              <div className="empty-t">{t('noBatchesShort')}</div>
              <div className="empty-s">{t('addFirstPurchase')}</div>
            </div>
          ) : v2 ? (
            <>
              <OrdersV2ListHeader
                count={perf.length}
                word={t('sv2BatchesWord')}
                sortLabel={v2Oldest ? t('ov2OldestFirst') : t('ov2LatestFirst')}
                sortAsc={v2Oldest}
                onSort={() => setV2Oldest(o => !o)}
                view={v2View}
                onView={setV2View}
              />
              <div className={`orders-cards-list${v2View === 'grid' ? ' grid' : ''}`} style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom, 0px))' }}>
                {(v2Oldest ? [...perf].reverse() : perf).map(renderBatchV2Card)}
              </div>
            </>
          ) : isMobile ? (
            <div className="orders-cards-list">
              {perf.map((b) => {
                const rem = Number.isFinite(b.remaining) ? b.remaining : b.initialUSDT;
                const consumed = Math.max(0, b.initialUSDT - rem);
                const pct = b.initialUSDT > 0 ? rem / b.initialUSDT : 0;
                const prog = Math.max(0, Math.min(100, pct * 100));
                const ct = batchCycleTime(state, derived, b.id);
                const isOpen = !!detailsOpen[b.id];
                return (
                  <div key={b.id} className="panel" style={{ margin: '0 0 8px', overflow: 'hidden' }}>
                    {/* ── Header: source name + Details/Edit + date ── */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, padding: '9px 12px' }}>
                      <div style={{ fontSize: 13, fontWeight: 700, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', letterSpacing: '-0.01em', flex: 1, display: 'flex', alignItems: 'center', gap: 5 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.source || '—'}</span>
                        <span className="ov2-mark-source">{b.importedFrom ? <ImportedBadge exchange={b.importedFrom} /> : <ManualBadge />}</span>
                        {borrowTagByBatchId.has(b.id) && <span className="pill" style={{ fontSize: 9, flexShrink: 0 }}>🤝 {borrowTagByBatchId.get(b.id)}</span>}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                        <button className="rowBtn" style={{ padding: '2px 6px', fontSize: 9, minHeight: 22, lineHeight: 1 }}
                          onClick={() => setDetailsOpen(prev => ({ ...prev, [b.id]: !prev[b.id] }))}>
                          {isOpen ? t('hideDetails') : t('details')}
                        </button>
                        {batchUntaggedUSDT(state, b.id) > 1e-6 && (
                          <button className="rowBtn" title={t('mloanTitle')} style={{ padding: '2px 6px', fontSize: 9, minHeight: 22, lineHeight: 1 }}
                            onClick={() => setLoanSources([{ type: 'batch', batchId: b.id, available: batchUntaggedUSDT(state, b.id), ts: b.ts }])}>
                            🤝
                          </button>
                        )}
                        <button className="rowBtn" style={{ padding: '2px 6px', fontSize: 9, minHeight: 22, lineHeight: 1 }}
                          onClick={() => openEdit(b.id)}>
                          {t('edit')}
                        </button>
                        <div className="mono" style={{ fontSize: 10, color: 'var(--muted)', marginLeft: 2 }}>{fmtDate(b.ts)}</div>
                      </div>
                    </div>

                    {/* ── Data grid: 4 columns ── */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 0, borderTop: '1px solid var(--line2)', borderBottom: isOpen ? '1px solid var(--line2)' : undefined }}>
                      <div style={{ padding: '8px 8px', borderRight: '1px solid var(--line2)' }}>
                        <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 3 }}>{t('qty')}</div>
                        <div className="mono" style={{ fontSize: 12, fontWeight: 800 }}>{fmtU(b.initialUSDT)}</div>
                        <div className="muted mono" style={{ fontSize: 9, marginTop: 1 }}>{fmtC(b.initialUSDT * b.buyPriceQAR)}</div>
                      </div>
                      <div style={{ padding: '8px 8px', borderRight: '1px solid var(--line2)', textAlign: 'center' }}>
                        <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 3 }}>{t('otcRate')}</div>
                        <div className="mono" style={{ fontSize: 12, fontWeight: 800 }}>{fmtP(b.buyPriceQAR)}</div>
                      </div>
                      <div style={{ padding: '8px 8px', borderRight: '1px solid var(--line2)', textAlign: 'center' }}>
                        <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 3 }}>{t('rem')}</div>
                        <div className="mono" style={{ fontSize: 12, fontWeight: 800, color: 'var(--warn)' }}>{fmtU(rem)}</div>
                      </div>
                      <div style={{ padding: '8px 8px', textAlign: 'right' }}>
                        <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 3 }}>{t('profit')}</div>
                        <div className="mono" style={{ fontSize: 12, fontWeight: 800, color: (b.profit || 0) !== 0 ? ((b.profit || 0) >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--muted2)' }}>
                          {(b.profit || 0) !== 0 ? `${(b.profit || 0) >= 0 ? '+' : ''}${fmtC(b.profit || 0)}` : '—'}
                        </div>
                      </div>
                    </div>

                    {/* ── Details inline ── */}
                    {isOpen && (
                      <div style={{ padding: '10px 12px' }}>
                        <div style={{ display: 'grid', gap: 6, marginBottom: 8, fontSize: 11 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                            <span className="muted">{t('cost')}</span>
                            <strong className="mono">{fmtC(b.initialUSDT * b.buyPriceQAR)}</strong>
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                            <span className="muted">{t('batchConsumedQty')}</span>
                            <strong className="mono">{fmtU(consumed)}</strong>
                          </div>
                          {ct !== null && (
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                              <span className="muted">{t('cycleTime')}</span>
                              <span className="cycle-badge">{fmtDur(ct)}</span>
                            </div>
                          )}
                          {b.note && (
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                              <span className="muted">{t('batchNotes')}</span>
                              <strong style={{ textAlign: 'right', maxWidth: '62%' }}>{b.note}</strong>
                            </div>
                          )}
                        </div>
                        <div>
                          <div className="prog"><span style={{ width: `${prog.toFixed(0)}%` }} /></div>
                          <div className="muted" style={{ fontSize: 9, marginTop: 2 }}>{prog.toFixed(0)}% {t('remainingPct')}</div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="tableWrap" ref={batchTableRef}>
              <table>
                <thead>
                  <tr>
                    <th>{t('date')}</th>
                    <th>{t('source')}</th>
                    <th className="r">{t('total')}</th>
                    <th className="r">{t('cost')}</th>
                    <th className="r">{t('buy')}</th>
                    <th className="r">{t('rem')}</th>
                    <th className="hide-mobile">{t('usage')}</th>
                    <th className="r hide-mobile">{t('profit')}</th>
                    <th>{t('statusEdit')}</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedBatches.map((b) => {
                    const rem = Number.isFinite(b.remaining) ? b.remaining : b.initialUSDT;
                    const consumed = Math.max(0, b.initialUSDT - rem);
                    const pct = b.initialUSDT > 0 ? rem / b.initialUSDT : 0;
                    const prog = Math.max(0, Math.min(100, pct * 100));
                    const ct = batchCycleTime(state, derived, b.id);
                    const st = rem <= 1e-9 ? t('depleted') : rem < b.initialUSDT ? t('partial') : t('fresh');
                    const stCls = rem <= 1e-9 ? 'bad' : rem < b.initialUSDT ? 'warn' : 'good';

                    return (
                      <React.Fragment key={b.id}>
                      <tr>
                        <td className="mono">{fmtDate(b.ts)}</td>
                        <td>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'nowrap' }}>
                            <span style={{ width: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={b.source || '—'}>{b.source || '—'}</span>
                            <span className="ov2-mark-source">{b.importedFrom ? <ImportedBadge exchange={b.importedFrom} /> : <ManualBadge />}</span>
                            {borrowTagByBatchId.has(b.id) && <span className="pill" style={{ fontSize: 9, flexShrink: 0 }}>🤝 {borrowTagByBatchId.get(b.id)}</span>}
                          </span>
                        </td>
                        <td className="mono r">{fmtU(b.initialUSDT)}</td>
                        <td className="mono r">{fmtC(b.initialUSDT * b.buyPriceQAR)}</td>
                        <td className="mono r">{fmtP(b.buyPriceQAR)}</td>
                        <td className="mono r">{fmtU(rem)}</td>
                        <td className="hide-mobile">
                          <div className="prog"><span style={{ width: `${prog.toFixed(0)}%` }} /></div>
                          <div className="muted" style={{ fontSize: 9, marginTop: 2 }}>{prog.toFixed(0)}% {t('remainingPct')}</div>
                        </td>
                        <td className="mono r hide-mobile" style={{ color: (b.profit || 0) >= 0 ? 'var(--good)' : 'var(--bad)', fontWeight: 700 }}>
                          {(b.profit || 0) >= 0 ? '+' : ''}{fmtC(b.profit || 0)}
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                            <span className={`pill ${stCls}`}>{st}</span>
                            <BatchConsumption initial={b.initialUSDT} remaining={rem} />
                            {ct !== null && <span className="cycle-badge">{fmtDur(ct)}</span>}
                            <button className="rowBtn" onClick={() => setDetailsOpen(prev => ({ ...prev, [b.id]: !prev[b.id] }))}>{detailsOpen[b.id] ? t('hideDetails') : t('details')}</button>
                            {batchUntaggedUSDT(state, b.id) > 1e-6 && (
                              <button className="rowBtn" title={t('mloanTitle')}
                                onClick={() => setLoanSources([{ type: 'batch', batchId: b.id, available: batchUntaggedUSDT(state, b.id), ts: b.ts }])}>🤝</button>
                            )}
                            <button className="rowBtn" onClick={() => openEdit(b.id)}>{t('edit')}</button>
                          </div>
                        </td>
                      </tr>
                      {detailsOpen[b.id] && (
                        <tr>
                          <td colSpan={9} style={{ padding: '8px 12px', background: 'color-mix(in srgb, var(--brand) 3%, var(--bg))' }}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 11 }}>
                              <div><span className="muted">{t('batchDate')}:</span> <strong>{new Date(b.ts).toLocaleString()}</strong></div>
                              <div><span className="muted">{t('batchSource')}:</span> <strong>{b.source || '—'}</strong></div>
                              <div><span className="muted">{t('batchQty')}:</span> <strong>{fmtU(b.initialUSDT)} {localCur('USDT', t.lang)}</strong></div>
                              <div><span className="muted">{t('batchConsumedQty')}:</span> <strong>{new Intl.NumberFormat(t.lang === 'ar' ? 'ar-EG' : 'en-US', { maximumFractionDigits: 0 }).format(consumed)} {localCur('USDT', t.lang)}</strong></div>
                              <div><span className="muted">{t('batchBuyPrice')}:</span> <strong>{fmtP(b.buyPriceQAR)} {localCur(baseFiat, t.lang)}</strong></div>
                              <div><span className="muted">{t('batchRemaining')}:</span> <strong>{fmtU(rem)} {localCur('USDT', t.lang)}</strong></div>
                              <div><span className="muted">{t('batchUtilization')}:</span> <strong>{(100 - prog).toFixed(0)}% {t('usage')}</strong></div>
                              <div><span className="muted">{t('cost')}:</span> <strong>{fmtC(b.initialUSDT * b.buyPriceQAR)}</strong></div>
                              {b.note && <div><span className="muted">{t('batchNotes')}:</span> <strong>{b.note}</strong></div>}
                              {ct !== null && <div><span className="muted">{t('cycleTime')}:</span> <strong>{fmtDur(ct)}</strong></div>}
                            </div>
                          </td>
                        </tr>
                      )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
              {perf.length > 0 && (
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, padding: '12px 0', fontSize: 12 }}>
                  <button
                    onClick={() => setStockPage(p => Math.max(1, p - 1))}
                    disabled={stockPage <= 1}
                    style={{ padding: '6px 12px', cursor: stockPage <= 1 ? 'not-allowed' : 'pointer', opacity: stockPage <= 1 ? 0.5 : 1 }}
                  >
                    ← Prev
                  </button>
                  <span style={{ color: 'var(--muted-foreground)' }}>
                    {t.lang === 'ar' ? `${maxPage} من ${stockPage}` : `Page ${stockPage} of ${maxPage}`}
                  </span>
                  <button
                    onClick={() => setStockPage(p => Math.min(maxPage, p + 1))}
                    disabled={stockPage >= maxPage}
                    style={{ padding: '6px 12px', cursor: stockPage >= maxPage ? 'not-allowed' : 'pointer', opacity: stockPage >= maxPage ? 0.5 : 1 }}
                  >
                    Next →
                  </button>
                </div>
              )}
            </div>
          )}

        </div>

        {!isMobile && !taheito && (<div>
          <div className="formPanel salePanel">
            <div className="hdr" style={addBatchAccent.header}>
              <span style={addBatchAccent.headerIcon}>➕</span>
              {t('addBatchTitle')}
            </div>
            <div className="inner">
              {wacop && (
                <div className="bannerRow" style={addBatchAccent.banner}>
                  <span className="bLbl">{t('currentAvPrice')}</span>
                  <span className="bVal">{fmtP(wacop)}</span>
                  <span className="bSpacer" />
                  <span className="bPill">{t('avg')}</span>
                  <button type="button" className="bPill" style={{ cursor: 'pointer', color: 'var(--good)', borderColor: 'color-mix(in srgb, var(--good) 40%, transparent)' }} onClick={() => setBatchPrice(String(wacop))}>
                    {t('useRateBtn')}
                  </button>
                </div>
              )}
              <div className="field2" style={addBatchAccent.exchangeBox}>
                <ExchangeInbox
                  side="buy"
                  onPick={applyExchangeOrderPrefill}
                  onPickTransfer={applyExchangeTransferPrefill}
                  defaultPrice={wacop || undefined}
                  activeEntityIds={activeBatchIds}
                  importedReferences={importedExchangeRefs}
                    trackerAmounts={savedExchangeAmounts}
                  monthKey={selectedMonth}
                  onLoanClick={(src) => setLoanSources([src])}
                  onMerchantTransferClick={setMerchantTransferSource}
                />
                {activeAccounts.length > 0 && (
                  <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 2 }}>
                    {fundingAccountId && fundingAccountId !== 'none'
                      ? <>💳 {t('fundingSourceLbl')}: <strong>{activeAccounts.find(a => a.id === fundingAccountId)?.name}</strong> ({fmtTotal(accountBalances.get(fundingAccountId) || 0)} {activeAccounts.find(a => a.id === fundingAccountId)?.currency})</>
                      : <>🚫 {t('noFundingSource')} — {t('fundingSourceLbl')} {t('setupCashAccHint3')}</>}
                  </div>
                )}
              </div>
              <div className="field2">
                <div className="lbl">{t('dateTime')}</div>
                <div className="inputBox"><input type="datetime-local" value={batchDate} onChange={(e) => setBatchDate(e.target.value)} /></div>
              </div>
              <div className="field2">
                <div className="lbl">{t('entryModeLabel')}</div>
                <div className="modeToggle" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 0 }}>
                  <button className={batchEntryMode === 'price_vol' ? 'active' : ''} type="button" onClick={() => { setBatchEntryMode('price_vol'); setBatchUsdtQty(''); }} style={{ fontSize: isMobile ? 10 : 9, padding: isMobile ? '8px 6px' : '6px 4px', minHeight: isMobile ? 34 : undefined, ...(batchEntryMode === 'price_vol' ? addBatchAccent.modeActive : {}) }}>
                    ⚡ {t('entryModePriceVol')}
                  </button>
                  <button className={batchEntryMode === 'qty_total' ? 'active' : ''} type="button" onClick={() => { setBatchEntryMode('qty_total'); setBatchPrice(''); setBatchAmount(''); }} style={{ fontSize: isMobile ? 10 : 9, padding: isMobile ? '8px 6px' : '6px 4px', minHeight: isMobile ? 34 : undefined, ...(batchEntryMode === 'qty_total' ? addBatchAccent.modeActive : {}) }}>
                    {batchEntryModeLabel}
                  </button>
                  <button className={batchEntryMode === 'qty_price' ? 'active' : ''} type="button" onClick={() => { setBatchEntryMode('qty_price'); setBatchAmount(''); }} style={{ fontSize: isMobile ? 10 : 9, padding: isMobile ? '8px 6px' : '6px 4px', minHeight: isMobile ? 34 : undefined, ...(batchEntryMode === 'qty_price' ? addBatchAccent.modeActive : {}) }}>
                    {t('entryModeUsdtPrice')}
                  </button>
                </div>
              </div>

              {batchEntryMode === 'price_vol' && (
                <>
                  <div className="field2">
                    <div className="lbl">{t('currencyMode')}</div>
                    <div className="modeToggle">
                      <button className={batchMode !== 'USDT' ? 'active' : ''} type="button" onClick={() => setBatchMode(baseFiat)} style={batchMode !== 'USDT' ? addBatchAccent.modeActive : undefined}>📦 {localCur(baseFiat, t.lang)}</button>
                      <button className={batchMode === 'USDT' ? 'active' : ''} type="button" onClick={() => setBatchMode('USDT')} style={batchMode === 'USDT' ? addBatchAccent.modeActive : undefined}>💲 {localCur('USDT', t.lang)}</button>
                    </div>
                  </div>
                  <div className="g2tight" style={isMobile ? { display: 'grid', gridTemplateColumns: '1fr', gap: 8 } : undefined}>
                    <div className="field2">
                      <div className="lbl">{t(getCurrencyLabel('buyPrice', batchMode as any))}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="3.74" value={batchPrice} onChange={(e) => setBatchPrice(e.target.value)} /></div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{t(getCurrencyLabel('volume', batchMode as any))}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="96,050" value={batchAmount} onChange={(e) => setBatchAmount(e.target.value)} /></div>
                    </div>
                  </div>
                </>
              )}

              {batchEntryMode === 'qty_total' && (
                <>
                  <div className="g2tight" style={isMobile ? { display: 'grid', gridTemplateColumns: '1fr', gap: 8 } : undefined}>
                    <div className="field2">
                      <div className="lbl">{t('usdtBought')}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="25,000" value={batchUsdtQty} onChange={(e) => setBatchUsdtQty(e.target.value)} /></div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{totalPaidLabel}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="93,500" value={batchAmount} onChange={(e) => setBatchAmount(e.target.value)} /></div>
                    </div>
                  </div>
                  {Number(batchUsdtQty) > 0 && Number(batchAmount) > 0 && (
                    <div className="previewBox" style={{ marginTop: 4, padding: '6px 10px', fontSize: 11, ...addBatchAccent.previewBox }}>
                      <span style={{ color: 'var(--t2)' }}>{t('avgPriceCalc')} </span>
                      <span className="mono" style={{ fontWeight: 700, color: 'var(--brand)' }}>
                        {fmtP(Number(batchAmount) / Number(batchUsdtQty))} {localCur(baseFiat, t.lang)}/{localCur('USDT', t.lang)}
                      </span>
                    </div>
                  )}
                </>
              )}

              {batchEntryMode === 'qty_price' && (
                <>
                  <div className="g2tight" style={isMobile ? { display: 'grid', gridTemplateColumns: '1fr', gap: 8 } : undefined}>
                    <div className="field2">
                      <div className="lbl">{t('usdtBought')}</div>
                      <div className="inputBox"><input id="batch-usdt-qty-input" data-batch-qty-input inputMode="decimal" placeholder="25,000" value={batchUsdtQty} onChange={(e) => setBatchUsdtQty(e.target.value)} /></div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{t(getCurrencyLabel('buyPrice', batchMode as any))}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="3.74" value={batchPrice} onChange={(e) => setBatchPrice(e.target.value)} /></div>
                    </div>
                  </div>
                  {Number(batchUsdtQty) > 0 && Number(batchPrice) > 0 && (
                    <div className="previewBox" style={{ marginTop: 4, padding: '6px 10px', fontSize: 11, ...addBatchAccent.previewBox }}>
                      <span style={{ color: 'var(--t2)' }}>{totalCalcLabel} </span>
                      <span className="mono" style={{ fontWeight: 700, color: 'var(--brand)' }}>
                        {fmtTotal(Number(batchUsdtQty) * Number(batchPrice))} {activeBatchFiat}
                      </span>
                    </div>
                  )}
                </>
              )}
              <div className="field2" style={{ gridColumn: 'span 2' }}>
                <div className="lbl">{t('supplier')}</div>
                <div className="lookupShell" ref={supplierShellRef}>
                  <div className="inputBox lookupBox" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input
                      placeholder={t('searchOrTypeSupplier')}
                      autoComplete="off"
                      value={batchSupplier}
                      onChange={(e) => {
                        setBatchSupplier(e.target.value);
                        setSupplierShowAll(false);
                        setSupplierMenuOpen(true);
                      }}
                      onFocus={() => { setSupplierShowAll(false); setSupplierMenuOpen(true); }}
                    />
                    <button className="sideAction" type="button" title={t('showSuppliers')} onMouseDown={(e) => e.preventDefault()} onClick={() => { setSupplierShowAll(true); setSupplierMenuOpen((v) => !v); }}>⌄</button>
                    <button
                      className="sideAction"
                      type="button"
                      title={t('addSupplierTitle')}
                      onClick={() => {
                        setNewSupplierName(batchSupplier);
                        setSupplierAddOpen((v) => !v);
                      }}
                    >
                      +
                    </button>
                  </div>

                  {supplierMenuOpen && (
                    <LookupMenuPortal anchorRef={supplierShellRef} onClose={() => setSupplierMenuOpen(false)}>
                      {supplierLookup.length ? supplierLookup.map((name) => (
                        <button
                          key={name}
                          className="lookupItem"
                          type="button"
                          onClick={() => {
                            setBatchSupplier(name);
                            setSupplierMenuOpen(false);
                          }}
                        >
                          <span>{name}</span>
                          <span className="lookupMeta">{t('supplier')}</span>
                        </button>
                      )) : (
                        <div className="lookupItem" style={{ cursor: 'default' }}>
                          <span>{t('noSuppliersYet')}</span>
                        </div>
                      )}
                    </LookupMenuPortal>
                  )}
                </div>
                <div className="lookupHint">{t('supplierHint')}</div>
              </div>

              {supplierAddOpen && (
                <div className="previewBox" style={{ marginTop: 2 }}>
                  <div className="pt">{t('addSupplierTitle')}</div>
                  <div className="g2tight" style={{ marginBottom: 6 }}>
                    <div className="field2">
                      <div className="lbl">{t('name')}</div>
                      <div className="inputBox"><input value={newSupplierName} onChange={(e) => setNewSupplierName(e.target.value)} placeholder={t('supplierName')} /></div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{t('phone')}</div>
                      <div className="inputBox"><input value={newSupplierPhone} onChange={(e) => setNewSupplierPhone(e.target.value)} placeholder="+974 ..." /></div>
                    </div>
                  </div>
                  <div className="formActions">
                    <button className="btn secondary" onClick={() => setSupplierAddOpen(false)}>{t('cancel')}</button>
                    <button className="btn" onClick={addSupplier}>{t('addSupplierTitle')}</button>
                  </div>
                </div>
              )}

              <div className="field2">
                <div className="lbl">{t('note')}</div>
                <div className="inputBox"><input placeholder={t('optionalNote')} value={batchNote} onChange={(e) => setBatchNote(e.target.value)} /></div>
              </div>

              {/* ── Funding Source (multi-account) ── */}
              {activeAccounts.length > 0 && (
                <div className="field2">
                  <div className="lbl">{t('fundingSourceLbl')}</div>
                  <ModernSelect
                    value={fundingAccountId}
                    onChange={e => setFundingAccountId(e.target.value)}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                    style={{ color: 'hsl(var(--foreground))', minHeight: isMobile ? 36 : undefined }}>
                    <option value="none">🚫 {t('noFundingSource')}</option>
                    {activeAccounts.map(a => {
                      const bal = accountBalances.get(a.id) || 0;
                      return <option key={a.id} value={a.id}>{a.name} · {fmtTotal(bal)} {a.currency}{negativeAccountTag(bal, t('owedTag'))}</option>;
                    })}
                  </ModernSelect>
                  {fundingAccountId && fundingAccountId !== 'none' && (() => {
                    const acc = activeAccounts.find(a => a.id === fundingAccountId);
                    const bal = accountBalances.get(fundingAccountId) || 0;
                    return (
                      <div style={{ fontSize: isMobile ? 11 : 10, marginTop: 4, color: 'var(--muted)' }}>
                        {t('availableLbl')}: <strong style={{ color: bal < 10000 ? 'var(--warn)' : 'var(--good)' }}>{fmtTotal(bal)} {acc?.currency}</strong>
                      </div>
                    );
                  })()}
                  {renderPaidByBank(fundingAccountId, bankAlreadyPaid, setBankAlreadyPaid)}
                  {fundingAccountId && fundingAccountId !== 'none' && activeAccounts.find(a => a.id === fundingAccountId)?.currency === activeBatchFiat && (
                    fundingAccountId === defaultStockAccountId
                      ? <div style={{ fontSize: isMobile ? 10 : 9, color: 'var(--good)', fontWeight: 700, marginTop: 5 }}>⚡ {t('defaultBadge')}</div>
                      : <button type="button" onClick={saveStockDefaultAccount} style={{ marginTop: 5, padding: '4px 8px', borderRadius: 6, border: '1px dashed var(--line)', background: 'transparent', color: 'var(--good)', fontSize: isMobile ? 10 : 9, fontWeight: 700, cursor: 'pointer' }}>⚡ {t('setAsDefault')}</button>
                  )}
                </div>
              )}
              {activeAccounts.length === 0 && (
                <div style={{ fontSize: 10, color: 'var(--muted)', padding: '6px 8px', background: 'color-mix(in srgb, var(--brand) 5%, transparent)', borderRadius: 6, border: '1px solid var(--line)' }}>
                  💡 {t('setupCashAccountsHint')} <button type="button" onClick={() => navigate('/trading/cash')} style={{ background: 'none', border: 'none', color: 'var(--brand)', cursor: 'pointer', fontSize: 10, fontWeight: 700, padding: 0 }}>{t('setupCashAccHint2')}</button> {t('setupCashAccHint3')}
                </div>
              )}

              <div className="formActions"><button className="btn" style={addBatchAccent.submitBtn} disabled={batchSaving} aria-busy={batchSaving} onClick={addBatch}>🚀 {batchSaving ? t('saving') : t('addBatchTitle')}</button></div>
              <div className={`msg ${batchMsg.includes(t('fixFields')) || batchMsg.includes('⚠') ? 'bad' : ''}`}>{batchMsg}</div>
            </div>
          </div>
        </div>)}{/* end desktop form column */}
      </div>
      )} {/* end batches tab */}

      {/* ── Mobile FAB: Add Batch ───────────────────────────────────── */}
      {isMobile && !taheito && stockTab === 'batches' && activeStockSection === 'batches' && (
        <button
          aria-label={t('addBatchTitle')}
          onClick={() => { setBatchConfirmDetails(null); setAddBatchSheetOpen(true); }}
          style={{
            position: 'fixed',
            bottom: 'max(76px, calc(64px + env(safe-area-inset-bottom, 0px)))',
            right: 16, zIndex: 40,
            width: 52, height: 52, borderRadius: '50%',
            background: 'var(--brand)', color: '#fff',
            border: 'none', cursor: 'pointer', fontSize: 28, fontWeight: 300,
            boxShadow: '0 4px 20px rgba(0,0,0,0.40)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            lineHeight: 1,
          }}
        >+</button>
      )}

      {v2 && (
        <OrdersV2Sheet open={v2FilterOpen} title={t('ov2Filters')} onClose={() => setV2FilterOpen(false)} doneLabel={t('ov2Done')}>
          <label>{t('suppliers')}
            <ModernSelect value={supplierFilter} onChange={e => setSupplierFilter(e.target.value)}>
              <option value="">{t('allSuppliers')}</option>
              {supplierFilterOptions.map(supplier => (
                <option key={supplier} value={supplier}>{supplier}</option>
              ))}
            </ModernSelect>
          </label>
          {hasActiveStockFilters && <button type="button" className="rowBtn" onClick={clearStockFilters}>{t('clearFilters')}</button>}
        </OrdersV2Sheet>
      )}

      {/* ── Mobile Add Batch Bottom Sheet ──────────────────────────── */}
      {taheito && renderTaheitoStockSheet()}

      {(isMobile || taheito) && addBatchSheetOpen && (
        <div
          className="batch-sheet-overlay"
          onClick={(e) => { if (e.target === e.currentTarget && !batchConfirmDetails) setAddBatchSheetOpen(false); }}
        >
          <div className="batch-sheet tracker-root">
            <div style={{ width: 40, height: 4, borderRadius: 2, background: 'var(--muted)', margin: '0 auto 14px', opacity: 0.35 }} />

            {batchConfirmDetails ? (
              <div style={{ textAlign: 'center', padding: '16px 8px 24px' }}>
                <div style={{ fontSize: 52, lineHeight: 1, marginBottom: 10 }}>✅</div>
                <div style={{ fontSize: 17, fontWeight: 800, marginBottom: 4, color: 'var(--good)' }}>{t('batchAdded')}</div>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 18 }}>
                  {fmtU(batchConfirmDetails.qty)} {localCur('USDT', t.lang)} @ {fmtP(batchConfirmDetails.price)} {localCur(activeBatchFiat, t.lang)}
                </div>
                <div style={{ fontSize: 12, textAlign: 'left', background: 'color-mix(in srgb, var(--good) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--good) 25%, transparent)', borderRadius: 10, padding: '12px 14px', display: 'grid', gap: 8, marginBottom: 18 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span className="muted">{t('supplier')}</span><strong>{batchConfirmDetails.source}</strong></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span className="muted">{t('total')} {localCur('USDT', t.lang)}</span><strong className="mono">{fmtU(batchConfirmDetails.qty)} {localCur('USDT', t.lang)}</strong></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span className="muted">{t(getCurrencyLabel('buyPrice', batchMode as any))}</span><strong className="mono">{fmtP(batchConfirmDetails.price)} {localCur(activeBatchFiat, t.lang)}</strong></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid color-mix(in srgb, var(--line) 60%, transparent)', paddingTop: 8 }}><span className="muted">{t('cost')}</span><strong className="mono" style={{ color: 'var(--bad)' }}>{fmtTotal(batchConfirmDetails.total)} {localCur(activeBatchFiat, t.lang)}</strong></div>
                  {batchConfirmDetails.fundingAccName && (
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}><span className="muted">{t('fundingSourceLbl')}</span><strong style={{ maxWidth: '60%', textAlign: 'right' }}>{batchConfirmDetails.fundingAccName}</strong></div>
                  )}
                </div>
                <div className="muted" style={{ fontSize: 10 }}>Closing automatically…</div>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', ...addBatchAccent.header, margin: '-12px -14px 14px', borderTopLeftRadius: 18, borderTopRightRadius: 18, borderBottom: '1px solid var(--line)' }}>
                  <div style={{ fontSize: 15, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={addBatchAccent.headerIcon}>➕</span>
                    {t('addBatchTitle')}
                  </div>
                  <button onClick={() => setAddBatchSheetOpen(false)} style={{ background: 'none', border: 'none', fontSize: 22, color: 'var(--muted)', cursor: 'pointer', padding: '0 4px', lineHeight: 1 }}>×</button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10, paddingBottom: 'max(8px, env(safe-area-inset-bottom))' }}>
                  {wacop && (
                    <div className="bannerRow" style={addBatchAccent.banner}>
                      <span className="bLbl">{t('currentAvPrice')}</span>
                      <span className="bVal">{fmtP(wacop)}</span>
                      <span className="bSpacer" />
                      <span className="bPill">{t('avg')}</span>
                      <button type="button" className="bPill" style={{ cursor: 'pointer', color: 'var(--good)', borderColor: 'color-mix(in srgb, var(--good) 40%, transparent)' }} onClick={() => setBatchPrice(String(wacop))}>
                        {t('useRateBtn')}
                      </button>
                    </div>
                  )}
                  <div className="field2" style={addBatchAccent.exchangeBox}>
                    <ExchangeInbox
                      side="buy"
                      onPick={applyExchangeOrderPrefill}
                      onPickTransfer={applyExchangeTransferPrefill}
                      defaultPrice={wacop || undefined}
                      activeEntityIds={activeBatchIds}
                      importedReferences={importedExchangeRefs}
                    trackerAmounts={savedExchangeAmounts}
                      monthKey={selectedMonth}
                      onLoanClick={(src) => setLoanSources([src])}
                      onMerchantTransferClick={setMerchantTransferSource}
                    />
                    {activeAccounts.length > 0 && (
                      <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 2 }}>
                        {fundingAccountId && fundingAccountId !== 'none'
                          ? <>💳 {t('fundingSourceLbl')}: <strong>{activeAccounts.find(a => a.id === fundingAccountId)?.name}</strong> ({fmtTotal(accountBalances.get(fundingAccountId) || 0)} {activeAccounts.find(a => a.id === fundingAccountId)?.currency})</>
                          : <>🚫 {t('noFundingSource')} — {t('fundingSourceLbl')} {t('setupCashAccHint3')}</>}
                      </div>
                    )}
                  </div>
                  <div className="field2">
                    <div className="lbl">{t('dateTime')}</div>
                    <div className="inputBox"><input type="datetime-local" value={batchDate} onChange={(e) => setBatchDate(e.target.value)} /></div>
                  </div>
                  <div className="field2">
                    <div className="lbl">{t('entryModeLabel')}</div>
                    <div className="modeToggle" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 0 }}>
                      <button className={batchEntryMode === 'price_vol' ? 'active' : ''} type="button" onClick={() => { setBatchEntryMode('price_vol'); setBatchUsdtQty(''); }} style={{ fontSize: 10, padding: '8px 6px', minHeight: 34, ...(batchEntryMode === 'price_vol' ? addBatchAccent.modeActive : {}) }}>⚡ {t('entryModePriceVol')}</button>
                      <button className={batchEntryMode === 'qty_total' ? 'active' : ''} type="button" onClick={() => { setBatchEntryMode('qty_total'); setBatchPrice(''); setBatchAmount(''); }} style={{ fontSize: 10, padding: '8px 6px', minHeight: 34, ...(batchEntryMode === 'qty_total' ? addBatchAccent.modeActive : {}) }}>{batchEntryModeLabel}</button>
                      <button className={batchEntryMode === 'qty_price' ? 'active' : ''} type="button" onClick={() => { setBatchEntryMode('qty_price'); setBatchAmount(''); }} style={{ fontSize: 10, padding: '8px 6px', minHeight: 34, ...(batchEntryMode === 'qty_price' ? addBatchAccent.modeActive : {}) }}>{t('entryModeUsdtPrice')}</button>
                    </div>
                  </div>
                  {batchEntryMode === 'price_vol' && (<>
                    <div className="field2">
                      <div className="lbl">{t('currencyMode')}</div>
                      <div className="modeToggle">
                        <button className={batchMode !== 'USDT' ? 'active' : ''} type="button" onClick={() => setBatchMode(baseFiat)} style={batchMode !== 'USDT' ? addBatchAccent.modeActive : undefined}>📦 {localCur(baseFiat, t.lang)}</button>
                        <button className={batchMode === 'USDT' ? 'active' : ''} type="button" onClick={() => setBatchMode('USDT')} style={batchMode === 'USDT' ? addBatchAccent.modeActive : undefined}>💲 {localCur('USDT', t.lang)}</button>
                      </div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{t(getCurrencyLabel('buyPrice', batchMode as any))}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="3.74" value={batchPrice} onChange={(e) => setBatchPrice(e.target.value)} /></div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{t(getCurrencyLabel('volume', batchMode as any))}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="96,050" value={batchAmount} onChange={(e) => setBatchAmount(e.target.value)} /></div>
                    </div>
                  </>)}
                  {batchEntryMode === 'qty_total' && (<>
                    <div className="field2">
                      <div className="lbl">{t('usdtBought')}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="25,000" value={batchUsdtQty} onChange={(e) => setBatchUsdtQty(e.target.value)} /></div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{totalPaidLabel}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="93,500" value={batchAmount} onChange={(e) => setBatchAmount(e.target.value)} /></div>
                    </div>
                    {Number(batchUsdtQty) > 0 && Number(batchAmount) > 0 && (
                      <div className="previewBox" style={{ padding: '6px 10px', fontSize: 11, ...addBatchAccent.previewBox }}>
                        <span style={{ color: 'var(--t2)' }}>{t('avgPriceCalc')} </span>
                        <span className="mono" style={{ fontWeight: 700, color: 'var(--brand)' }}>{fmtP(Number(batchAmount) / Number(batchUsdtQty))} {localCur(baseFiat, t.lang)}/{localCur('USDT', t.lang)}</span>
                      </div>
                    )}
                  </>)}
                  {batchEntryMode === 'qty_price' && (<>
                    <div className="field2">
                      <div className="lbl">{t('usdtBought')}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="25,000" value={batchUsdtQty} onChange={(e) => setBatchUsdtQty(e.target.value)} /></div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{t(getCurrencyLabel('buyPrice', batchMode as any))}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="3.74" value={batchPrice} onChange={(e) => setBatchPrice(e.target.value)} /></div>
                    </div>
                    {Number(batchUsdtQty) > 0 && Number(batchPrice) > 0 && (
                      <div className="previewBox" style={{ padding: '6px 10px', fontSize: 11, ...addBatchAccent.previewBox }}>
                        <span style={{ color: 'var(--t2)' }}>{totalCalcLabel} </span>
                        <span className="mono" style={{ fontWeight: 700, color: 'var(--brand)' }}>{fmtTotal(Number(batchUsdtQty) * Number(batchPrice))} {activeBatchFiat}</span>
                      </div>
                    )}
                  </>)}
                  <div className="field2">
                    <div className="lbl">{t('supplier')}</div>
                    <div className="lookupShell" ref={supplierShellRef}>
                      <div className="inputBox lookupBox" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <input placeholder={t('searchOrTypeSupplier')} autoComplete="off" value={batchSupplier}
                          onChange={(e) => { setBatchSupplier(e.target.value); setSupplierShowAll(false); setSupplierMenuOpen(true); }}
                          onFocus={() => { setSupplierShowAll(false); setSupplierMenuOpen(true); }} />
                        <button className="sideAction" type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { setSupplierShowAll(true); setSupplierMenuOpen((v) => !v); }}>⌄</button>
                        <button className="sideAction" type="button" onClick={() => { setNewSupplierName(batchSupplier); setSupplierAddOpen((v) => !v); }}>+</button>
                      </div>
                      {supplierMenuOpen && (
                        <LookupMenuPortal anchorRef={supplierShellRef} onClose={() => setSupplierMenuOpen(false)}>
                          {supplierLookup.length ? supplierLookup.map((name) => (
                            <button key={name} className="lookupItem" type="button" onClick={() => { setBatchSupplier(name); setSupplierMenuOpen(false); }}>
                              <span>{name}</span><span className="lookupMeta">{t('supplier')}</span>
                            </button>
                          )) : <div className="lookupItem" style={{ cursor: 'default' }}><span>{t('noSuppliersYet')}</span></div>}
                        </LookupMenuPortal>
                      )}
                    </div>
                    <div className="lookupHint">{t('supplierHint')}</div>
                  </div>
                  {supplierAddOpen && (
                    <div className="previewBox">
                      <div className="pt">{t('addSupplierTitle')}</div>
                      <div className="field2"><div className="lbl">{t('name')}</div><div className="inputBox"><input value={newSupplierName} onChange={(e) => setNewSupplierName(e.target.value)} placeholder={t('supplierName')} /></div></div>
                      <div className="field2" style={{ marginTop: 6 }}><div className="lbl">{t('phone')}</div><div className="inputBox"><input value={newSupplierPhone} onChange={(e) => setNewSupplierPhone(e.target.value)} placeholder="+974 ..." /></div></div>
                      <div className="formActions" style={{ marginTop: 8 }}>
                        <button className="btn secondary" onClick={() => setSupplierAddOpen(false)}>{t('cancel')}</button>
                        <button className="btn" onClick={addSupplier}>{t('addSupplierTitle')}</button>
                      </div>
                    </div>
                  )}
                  <div className="field2">
                    <div className="lbl">{t('note')}</div>
                    <div className="inputBox"><input placeholder={t('optionalNote')} value={batchNote} onChange={(e) => setBatchNote(e.target.value)} /></div>
                  </div>
                  {activeAccounts.length > 0 && (
                    <div className="field2">
                      <div className="lbl">{t('fundingSourceLbl')}</div>
                      <ModernSelect value={fundingAccountId} onChange={e => setFundingAccountId(e.target.value)}
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                        style={{ color: 'hsl(var(--foreground))', minHeight: 40 }}>
                        <option value="none">🚫 {t('noFundingSource')}</option>
                        {activeAccounts.map(a => {
                          const bal = accountBalances.get(a.id) || 0;
                          return <option key={a.id} value={a.id}>{a.name} · {fmtTotal(bal)} {a.currency}{negativeAccountTag(bal, t('owedTag'))}</option>;
                        })}
                      </ModernSelect>
                      {fundingAccountId && fundingAccountId !== 'none' && (() => {
                        const acc = activeAccounts.find(a => a.id === fundingAccountId);
                        const bal = accountBalances.get(fundingAccountId) || 0;
                        return <div style={{ fontSize: 11, marginTop: 4, color: 'var(--muted)' }}>{t('availableLbl')}: <strong style={{ color: bal < 10000 ? 'var(--warn)' : 'var(--good)' }}>{fmtTotal(bal)} {acc?.currency}</strong></div>;
                      })()}
                  {renderPaidByBank(fundingAccountId, bankAlreadyPaid, setBankAlreadyPaid)}
                  {fundingAccountId && fundingAccountId !== 'none' && activeAccounts.find(a => a.id === fundingAccountId)?.currency === activeBatchFiat && (
                    fundingAccountId === defaultStockAccountId
                      ? <div style={{ fontSize: 10, color: 'var(--good)', fontWeight: 700, marginTop: 5 }}>⚡ {t('defaultBadge')}</div>
                      : <button type="button" onClick={saveStockDefaultAccount} style={{ marginTop: 5, padding: '4px 8px', borderRadius: 6, border: '1px dashed var(--line)', background: 'transparent', color: 'var(--good)', fontSize: 10, fontWeight: 700, cursor: 'pointer' }}>⚡ {t('setAsDefault')}</button>
                  )}
                    </div>
                  )}
                  {activeAccounts.length === 0 && (
                    <div style={{ fontSize: 10, color: 'var(--muted)', padding: '6px 8px', background: 'color-mix(in srgb, var(--brand) 5%, transparent)', borderRadius: 6, border: '1px solid var(--line)' }}>
                      💡 {t('setupCashAccountsHint')} <button type="button" onClick={() => { setAddBatchSheetOpen(false); navigate('/trading/cash'); }} style={{ background: 'none', border: 'none', color: 'var(--brand)', cursor: 'pointer', fontSize: 10, fontWeight: 700, padding: 0 }}>{t('setupCashAccHint2')}</button> {t('setupCashAccHint3')}
                    </div>
                  )}
                  <div className="formActions">
                    <button className="btn" style={{ minHeight: 44, width: '100%', fontSize: 13, ...addBatchAccent.submitBtn }} disabled={batchSaving} aria-busy={batchSaving} onClick={addBatch}>🚀 {batchSaving ? t('saving') : t('addBatchTitle')}</button>
                  </div>
                  {batchMsg && (
                    <div className={`msg ${batchMsg.includes(t('fixFields')) || batchMsg.includes('⚠') ? 'bad' : ''}`}>{batchMsg}</div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ─── EDIT BATCH DIALOG ─── */}
      {(() => {
        const editBatch = editingBatchId ? state.batches.find(b => b.id === editingBatchId) : null;
        const editDerived = editingBatchId ? derived.batches.find(b => b.id === editingBatchId) : null;
        const editRemaining = editDerived ? Math.max(0, editDerived.remainingUSDT) : (editBatch?.initialUSDT ?? 0);
        const editUsed = (editBatch?.initialUSDT ?? 0) - editRemaining;
        const editInvested = editBatch ? editBatch.initialUSDT * editBatch.buyPriceQAR : 0;
        const editFullyDepleted = editRemaining <= 1e-9 && (editBatch?.initialUSDT ?? 0) > 0;
        const editPartial = editUsed > 1e-9 && !editFullyDepleted;
        let editProfit = 0;
        for (const [, c] of derived.tradeCalc) {
          if (!c.ok) continue;
          const s = c.slices.find(s => s.batchId === editingBatchId);
          if (s) editProfit += s.qty * c.ppu;
        }
        const knownSuppliers = supplierOptions;

        return (
          <Dialog open={!!editingBatchId} onOpenChange={(open) => !open && setEditingBatchId(null)}>
            <DialogContent className="tracker-root" style={{ maxWidth: isMobile ? 'min(96vw, 520px)' : 500, width: isMobile ? '96vw' : undefined, maxHeight: isMobile ? '86dvh' : undefined, overflowY: isMobile ? 'auto' : undefined, background: 'var(--bg)', border: `1px solid ${editFullyDepleted ? 'color-mix(in srgb, var(--bad) 30%, var(--line))' : 'color-mix(in srgb, var(--good) 25%, var(--line))'}`, borderRadius: 12, padding: isMobile ? '14px 12px calc(12px + env(safe-area-inset-bottom))' : 24, gap: 0 }}>
              <DialogHeader style={{ marginBottom: 14 }}>
                <DialogTitle style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)' }}>{t('editBatchInPlace')}</DialogTitle>
              </DialogHeader>

              {/* Depletion warning */}
              {(editFullyDepleted || editPartial) && (
                <div style={{ background: `color-mix(in srgb, ${editFullyDepleted ? 'var(--bad)' : 'var(--warn)'} 10%, transparent)`, border: `1px solid color-mix(in srgb, ${editFullyDepleted ? 'var(--bad)' : 'var(--warn)'} 28%, transparent)`, borderRadius: 6, padding: '8px 12px', fontSize: 11, color: editFullyDepleted ? 'var(--bad)' : 'var(--warn)', marginBottom: 14, lineHeight: 1.5, display: 'flex', gap: 7, alignItems: 'flex-start' }}>
                  <span style={{ flexShrink: 0 }}>⚠</span>
                  <span>{editFullyDepleted ? t('batchFullyDepletedWarn') : t('batchPartialWarn')}</span>
                </div>
              )}

              {/* Date & time */}
              <div className="field2" style={{ marginBottom: 10 }}>
                <div className="lbl">{t('dateTime')}</div>
                <div className="inputBox"><input type="datetime-local" value={editDate} onChange={(e) => setEditDate(e.target.value)} /></div>
              </div>

              {/* Supplier — dropdown + custom input */}
              <div className="field2" style={{ marginBottom: 4 }}>
                <div className="lbl">{t('supplier')}</div>
                <div style={{ position: 'relative' }}>
                  <ModernSelect
                    value={knownSuppliers.includes(editSource) && !editSupplierCustom ? editSource : ''}
                    onChange={e => { setEditSource(e.target.value); setEditSupplierCustom(''); }}
                    style={{ width: '100%', minHeight: isMobile ? 42 : undefined, padding: '8px 32px 8px 10px', fontSize: 12, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--input-bg)', color: 'var(--text)', appearance: 'none', cursor: 'pointer', outline: 'none' }}
                  >
                    <option value="">{t('noneSelected')}</option>
                    {knownSuppliers.map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </ModernSelect>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', color: 'var(--muted)' }}><path d="M6 9l6 6 6-6"/></svg>
                </div>
              </div>
              <div className="inputBox" style={{ marginBottom: 10 }}>
                <input
                  value={editSupplierCustom}
                  onChange={e => { setEditSupplierCustom(e.target.value); setEditSource(e.target.value); }}
                  placeholder={t('customSupplierPlaceholder')}
                  style={{ width: '100%' }}
                />
              </div>

              {/* Qty USDT | Buy price QAR */}
              <div className="g2tight" style={{ marginBottom: 4, ...(isMobile ? { display: 'grid', gridTemplateColumns: '1fr', gap: 8 } : {}) }}>
                <div className="field2">
                  <div className="lbl">{t('qtyUsdt')}</div>
                  <div className="inputBox"><input inputMode="decimal" value={editQty} onChange={(e) => setEditQty(e.target.value)} /></div>
                </div>
                <div className="field2">
                  <div className="lbl">{t(getCurrencyLabel('buyPrice', batchMode as any))}</div>
                  <div className="inputBox"><input inputMode="decimal" value={editPrice} onChange={(e) => setEditPrice(e.target.value)} /></div>
                </div>
              </div>
              {editUsed > 1e-9 && (
                <div style={{ fontSize: 10, color: 'var(--muted)', marginBottom: 10 }}>
                  {t('minAlreadyUsed').replace('{qty}', fmtU(editUsed))}
                </div>
              )}

              {/* Note */}
              <div className="field2" style={{ marginBottom: 10 }}>
                <div className="lbl">{t('note')}</div>
                <div className="inputBox" style={{ padding: 0 }}>
                  <textarea
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                    rows={2}
                    style={{ width: '100%', padding: '7px 10px', resize: 'none', background: 'transparent', border: 'none', color: 'var(--text)', fontSize: 12, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
                  />
                </div>
              </div>

              {/* Funding source — add/consume cash */}
              {activeAccounts.length > 0 && (
                <div className="field2" style={{ marginBottom: 14 }}>
                  <div className="lbl">{t('fundingSourceLbl')}</div>
                  <ModernSelect
                    value={editFundingAccountId}
                    onChange={e => setEditFundingAccountId(e.target.value)}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                    style={{ color: 'hsl(var(--foreground))', minHeight: 40 }}
                  >
                    <option value="none">🚫 {t('noFundingSource')}</option>
                    {activeAccounts.map(a => {
                      const bal = accountBalances.get(a.id) || 0;
                      return <option key={a.id} value={a.id}>{a.name} · {fmtTotal(bal)} {a.currency}{negativeAccountTag(bal, t('owedTag'))}</option>;
                    })}
                  </ModernSelect>
                  {editFundingAccountId && editFundingAccountId !== 'none' && (() => {
                    const acc = activeAccounts.find(a => a.id === editFundingAccountId);
                    const bal = accountBalances.get(editFundingAccountId) || 0;
                    return <div style={{ fontSize: 11, marginTop: 4, color: 'var(--muted)' }}>{t('availableLbl')}: <strong style={{ color: bal < 10000 ? 'var(--warn)' : 'var(--good)' }}>{fmtTotal(bal)} {acc?.currency}</strong></div>;
                  })()}
                  {renderPaidByBank(editFundingAccountId, editBankAlreadyPaid, setEditBankAlreadyPaid)}
                </div>
              )}

              {/* Batch stats pills */}
              {editBatch && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 18 }}>
                  <span style={{ padding: '4px 10px', borderRadius: 999, border: '1px solid var(--line)', background: 'rgba(255,255,255,.03)', fontSize: 11, color: 'var(--muted)', fontWeight: 600 }}>
                    {t('remaining')} <strong style={{ color: 'var(--text)' }}>{fmtU(editRemaining)}</strong>
                  </span>
                  <span style={{ padding: '4px 10px', borderRadius: 999, border: '1px solid var(--line)', background: 'rgba(255,255,255,.03)', fontSize: 11, color: 'var(--muted)', fontWeight: 600 }}>
                    {t('usedLabel')} <strong style={{ color: 'var(--text)' }}>{fmtU(editUsed)}</strong>
                  </span>
                  <span style={{ padding: '4px 10px', borderRadius: 999, border: `1px solid color-mix(in srgb, ${editProfit >= 0 ? 'var(--good)' : 'var(--bad)'} 30%, transparent)`, background: `color-mix(in srgb, ${editProfit >= 0 ? 'var(--good)' : 'var(--bad)'} 10%, transparent)`, fontSize: 11, color: editProfit >= 0 ? 'var(--good)' : 'var(--bad)', fontWeight: 700 }}>
                    {t('profitLabel')} {editProfit >= 0 ? '+' : ''}{fmtC(editProfit)}
                  </span>
                  <span style={{ padding: '4px 10px', borderRadius: 999, border: '1px solid var(--line)', background: 'rgba(255,255,255,.03)', fontSize: 11, color: 'var(--muted)', fontWeight: 600 }}>
                    {t('investedLabel')} <strong style={{ color: 'var(--text)' }}>{fmtC(editInvested)}</strong>
                  </span>
                </div>
              )}

              <DialogFooter style={{ gap: 8, flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'center', position: isMobile ? 'sticky' : 'static', bottom: isMobile ? 0 : undefined, background: isMobile ? 'linear-gradient(to top, var(--bg) 75%, transparent)' : undefined, paddingTop: isMobile ? 8 : 0 }}>
                <button className="btn secondary" style={{ minWidth: 72 }} onClick={() => setEditingBatchId(null)}>{t('cancel')}</button>
                <div style={{ display: 'flex', gap: 8, width: isMobile ? '100%' : undefined }}>
                  <button
                    onClick={deleteBatch}
                    style={{ padding: '8px 14px', minHeight: isMobile ? 40 : undefined, flex: isMobile ? 1 : undefined, borderRadius: 6, background: 'color-mix(in srgb, var(--bad) 12%, transparent)', border: '1px solid color-mix(in srgb, var(--bad) 30%, transparent)', color: 'var(--bad)', fontWeight: 600, fontSize: 11, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>
                    {t('deleteBatch')}
                  </button>
                  <button
                    onClick={saveBatchEdit}
                    style={{ padding: '8px 18px', minHeight: isMobile ? 40 : undefined, flex: isMobile ? 1 : undefined, borderRadius: 6, background: 'var(--good)', color: '#000', fontWeight: 700, fontSize: 12, border: 'none', cursor: 'pointer' }}
                  >
                    {t('saveChanges')}
                  </button>
                </div>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        );
      })()}

      {/* ─── FIX MISMATCH (reconciliation) DIALOG ─── */}
      {merchantTransferSource && (
        <MerchantTransferDialog
          open
          state={state}
          applyStateAndCommit={applyStateAndCommit}
          source={merchantTransferSource}
          onClose={() => setMerchantTransferSource(null)}
        />
      )}

      {loanSources && (
        <MerchantLoanDialog
          open
          sources={loanSources}
          state={state}
          applyStateAndCommit={applyStateAndCommit}
          onClose={() => setLoanSources(null)}
        />
      )}

      {manualFixItems && (() => {
        const plan = planManualFix([{ effect: reconciliationDelta }]);
        if (plan.mode === 'trim') {
          return (
            <FixMismatchModal
              targetDelta={plan.amount}
              batches={state.batches.map(b => ({ ...b, remaining: derived.batches.find(d => d.id === b.id)?.remainingUSDT ?? 0 })).filter(b => b.remaining > 1e-9)}
              isMobile={isMobile}
              onApply={(reductions) => { if (applyMismatchFix(reductions)) void finishManualFix(manualFixItems); }}
              onClose={() => setManualFixItems(null)}
            />
          );
        }
        const live = perf.filter(b => b.remaining > 1e-9);
        const liveQty = live.reduce((sum, b) => sum + b.remaining, 0);
        const avgCost = liveQty > 0 ? live.reduce((sum, b) => sum + b.remaining * b.buyPriceQAR, 0) / liveQty : 0;
        return (
          <ManualFixAddDialog
            amount={plan.amount}
            defaultPrice={avgCost}
            isMobile={isMobile}
            onApply={(price, note) => (plan.mode === 'add'
              ? applyManualFixAdd(manualFixItems, plan.amount, price, note)
              : void finishManualFix(manualFixItems))}
            onClose={() => setManualFixItems(null)}
          />
        );
      })()}

    </div>
  );
}

interface FixMismatchBatch {
  id: string;
  source: string;
  ts: number;
  buyPriceQAR: number;
  remaining: number;
}
/**
 * Confirms a manual fix that adds stock (the exchange holds more than the
 * tracker for the chosen records) or, when the records cancel out, just marks
 * them as fixed. Nothing here registers an order, purchase or loan, and no
 * cash account is touched.
 */
function ManualFixAddDialog({ amount, defaultPrice, isMobile = false, onApply, onClose }: {
  amount: number; defaultPrice: number; isMobile?: boolean; onApply: (price: number, note: string) => void; onClose: () => void;
}) {
  const t = useT();
  const [price, setPrice] = useState(defaultPrice > 0 ? String(Number(defaultPrice.toFixed(4))) : '');
  const [note, setNote] = useState('');
  const adds = amount > 0;
  const priceNum = Number(price) || 0;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="tracker-root" style={{ maxWidth: isMobile ? 'min(96vw, 520px)' : 440, width: isMobile ? '96vw' : undefined, background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 12, padding: isMobile ? '14px 12px calc(12px + env(safe-area-inset-bottom))' : 24, gap: 0 }}>
        <DialogHeader style={{ marginBottom: 12 }}>
          <DialogTitle style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)' }}>🛠️ {t('mfixTitle')}</DialogTitle>
        </DialogHeader>
        <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 12, lineHeight: 1.5 }}>
          {(adds ? t('mfixHintAdd') : t('mfixHintNone')).split('{amount}').join(fmtU(amount))}
        </div>
        {adds && (
          <div style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
            <label style={{ fontSize: 10, fontWeight: 700, color: 'var(--muted)' }}>
              {t('mfixPriceLabel')}
              <input inputMode="decimal" value={price} onChange={e => { if (/^\d*\.?\d*$/.test(e.target.value)) setPrice(e.target.value); }}
                style={{ width: '100%', marginTop: 4, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--panel2)', color: 'var(--text)', fontSize: isMobile ? 16 : 13 }} />
            </label>
            <label style={{ fontSize: 10, fontWeight: 700, color: 'var(--muted)' }}>
              {t('mfixNoteLabel')}
              <input value={note} onChange={e => setNote(e.target.value)}
                style={{ width: '100%', marginTop: 4, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--panel2)', color: 'var(--text)', fontSize: isMobile ? 16 : 13 }} />
            </label>
          </div>
        )}
        <div className="formActions">
          <button className="btn secondary" onClick={onClose}>{t('cancel')}</button>
          <button className="btn" disabled={adds && !(priceNum > 0)} onClick={() => onApply(priceNum, note)}>{t('mfixApply')}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface FixMismatchModalProps {
  /** Positive USDT the tracker needs to come down by to match the exchanges. */
  targetDelta: number;
  batches: FixMismatchBatch[];
  isMobile?: boolean;
  onApply: (reductions: Array<{ batchId: string; amount: number }>) => void;
  onClose: () => void;
}
/**
 * Lets the merchant pick which stock batches account for a tracker-vs-exchange
 * mismatch and how much to trim off each one, instead of hunting for the
 * right batch to edit by hand. Auto-fills each checked batch up to whatever
 * is left of the target so a single-batch fix is a single click.
 */
function FixMismatchModal({ targetDelta, batches, isMobile = false, onApply, onClose }: FixMismatchModalProps) {
  const t = useT();
  const sorted = useMemo(() => [...batches].sort((a, b) => b.ts - a.ts), [batches]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [amounts, setAmounts] = useState<Record<string, string>>({});

  const allocated = useMemo(
    () => Array.from(selected).reduce((sum, id) => sum + num(amounts[id], 0), 0),
    [selected, amounts]
  );
  const leftover = targetDelta - allocated;
  const canApply = canApplyBalanceReductions(targetDelta,
    Array.from(selected).map(id => ({ batchId: id, amount: num(amounts[id], 0) })), batches);

  const toggle = (b: FixMismatchBatch) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(b.id)) {
        next.delete(b.id);
      } else {
        next.add(b.id);
        const already = Array.from(next).reduce((sum, id) => sum + (id === b.id ? 0 : num(amounts[id], 0)), 0);
        const room = Math.max(0, targetDelta - already);
        setAmounts(a => ({ ...a, [b.id]: String(Math.min(b.remaining, room)) }));
      }
      return next;
    });
  };
  const setAmount = (id: string, value: string) => {
    if (!/^\d*\.?\d*$/.test(value)) return;
    setAmounts(prev => ({ ...prev, [id]: value }));
  };

  const handleApply = () => {
    const reductions = Array.from(selected)
      .map(id => ({ batchId: id, amount: num(amounts[id], 0) }))
      .filter(r => r.amount > 0);
    if (!canApply || reductions.length === 0) return;
    onApply(reductions);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="tracker-root" style={{ maxWidth: isMobile ? 'min(96vw, 520px)' : 480, width: isMobile ? '96vw' : undefined, maxHeight: isMobile ? '86dvh' : '82vh', overflowY: 'auto', background: 'var(--bg)', border: '1px solid color-mix(in srgb, var(--bad) 25%, var(--line))', borderRadius: 12, padding: isMobile ? '14px 12px calc(12px + env(safe-area-inset-bottom))' : 24, gap: 0 }}>
        <DialogHeader style={{ marginBottom: 12 }}>
          <DialogTitle style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)' }}>🛠️ {t('reconciliationFixWithBatches') || 'Fix with batches'}</DialogTitle>
        </DialogHeader>

        <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 12, lineHeight: 1.5 }}>
          {t('reconciliationFixHint') || 'Check off which batches are overstated and trim each one — the amount auto-fills up to what still needs to come off.'}
        </div>

        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderRadius: 10, marginBottom: 12,
          background: 'color-mix(in srgb, var(--bad) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--bad) 25%, transparent)',
        }}>
          <span style={{ fontSize: 11, color: 'var(--muted)' }}>{t('reconciliationTargetLbl') || 'Needs to come down by'}</span>
          <span className="mono" style={{ fontWeight: 900, fontSize: 16, color: 'var(--bad)' }}>{fmtU(targetDelta)} USDT</span>
        </div>

        {sorted.length === 0 ? (
          <div className="empty" style={{ padding: '20px 0' }}>
            <div className="empty-t">{t('noBatchesShort')}</div>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 6, marginBottom: 12, maxHeight: 300, overflowY: 'auto' }}>
            {sorted.map(b => {
              const checked = selected.has(b.id);
              return (
                <div key={b.id} style={{
                  display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 8,
                  border: '1px solid ' + (checked ? 'color-mix(in srgb, var(--brand) 35%, transparent)' : 'var(--line)'),
                  background: checked ? 'color-mix(in srgb, var(--brand) 6%, transparent)' : 'var(--panel)',
                }}>
                  <input type="checkbox" checked={checked} onChange={() => toggle(b)} style={{ width: 16, height: 16, flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.source || '—'}</div>
                    <div style={{ fontSize: 9, color: 'var(--muted)' }}>{fmtDate(b.ts)} · {t('remaining') || 'Remaining'}: {fmtU(b.remaining)} USDT</div>
                  </div>
                  {checked && (
                    <input
                      inputMode="decimal" value={amounts[b.id] ?? ''} onChange={e => setAmount(b.id, e.target.value)}
                      style={{ width: 78, textAlign: 'right', padding: '5px 6px', fontSize: 12, fontWeight: 700, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--panel2)', color: 'var(--text)' }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderRadius: 10, marginBottom: 14,
          background: Math.abs(leftover) < 0.005 ? 'color-mix(in srgb, var(--good) 10%, transparent)' : 'color-mix(in srgb, var(--warn) 10%, transparent)',
          border: '1px solid ' + (Math.abs(leftover) < 0.005 ? 'color-mix(in srgb, var(--good) 30%, transparent)' : 'color-mix(in srgb, var(--warn) 30%, transparent)'),
        }}>
          <span style={{ fontSize: 11, color: 'var(--muted)' }}>
            {leftover > 0.005 ? (t('reconciliationStillOff') || 'Still off by') : leftover < -0.005 ? (t('cashCounterOverAllocated') || 'Over-allocated') : (t('reconciliationWillMatch') || 'Will match exactly')}
          </span>
          <span className="mono" style={{ fontWeight: 900, fontSize: 14, color: Math.abs(leftover) < 0.005 ? 'var(--good)' : 'var(--warn)' }}>
            {fmtU(Math.abs(leftover))} USDT
          </span>
        </div>

        <div className="formActions">
          <button className="btn secondary" onClick={onClose}>{t('cancel')}</button>
          <button className="btn" style={{ background: 'var(--bad)', color: '#fff' }} disabled={!canApply} onClick={handleApply}>
            {t('reconciliationApplyFix') || 'Apply Fix'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
