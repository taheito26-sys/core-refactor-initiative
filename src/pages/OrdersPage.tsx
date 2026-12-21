import { trackerOrderAmounts } from '@/features/exchanges/order-coverage';
import { isFullBuyerName, isMeaningfulBuyerName, normalizeBuyerName } from '@/lib/buyer-name';
import { canSaveOrderBuyer, materializeOrderBuyer, hasSavedOrderBuyer, resolveSavedOrderBuyer } from '@/features/orders/utils/order-buyer';
import { buildEgpFiatLeg } from '@/features/orders/utils/egp-sale';
import React, { useEffect, useMemo, useState, useCallback, useRef, lazy, Suspense } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useTrackerState } from '@/lib/useTrackerState';
import {
  fmtU, fmtP, fmtQ, fmtQWithUnit, fmtDate, getWACOP, inRange, rangeLabel, fmtDur, computeFIFO, uid,
  fmtPrice, fmtTotal, deriveCashQAR, totalStock, getAllAccountBalances, resolveCustomerName, customerNameVariants,
  type TrackerState, type Trade, type Customer, type TradeCalcResult, type LinkedTradeStatus,
  type CustomerLoan, type CashCurrency,
  getLoanRepaid, getLoanRemaining, mergeCustomerRecords,
} from '@/lib/tracker-helpers';
import { useTheme } from '@/lib/theme-context';
import { useOrderDateFilters } from '@/features/orders/useOrderDateFilters';
import { useAuth } from '@/features/auth/auth-context';
import { useT, getCurrencyLabel } from '@/lib/i18n';
import { comparePlacement, toLocalInputValue } from '@/lib/order-sequence';
import { P2PAuditButton } from '@/features/exchanges/components/P2PAuditButton';
import { PeriodPicker } from '@/components/shared/PeriodPicker';
import { SaleTypeToggle } from '@/features/orders/components/SaleTypeToggle';
import { localCur } from '@/lib/currency-locale';
import { fiatPerQar } from '@/features/orders/fiat-conversion';
import { getP2PRates } from '@/lib/p2p-rates';
import { exportOrdersToXlsx, buildOrdersReportHtml, exportOrdersReportPdf } from '@/features/orders/orders-export';
import { ordersReportLabels } from '@/features/orders/orders-report-labels';
import * as api from '@/lib/api';
import { supabase } from '@/integrations/supabase/client';
import { DEAL_TYPE_CONFIGS, calculateAllocation, calculateAgreementAllocation, isAgreementActive, getAgreementLabel } from '@/lib/deal-engine';
import { AGREEMENT_TEMPLATES, getTemplateRatioLabel, getDealShares, type AgreementTemplate } from '@/lib/deal-templates';
import { isSupportedDealType } from '@/types/domain';
import type { MerchantRelationship, MerchantDeal, ProfitShareAgreement, AllocationFamily } from '@/types/domain';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { useSubmitCapitalTransfer } from '@/hooks/useCapitalTransfers';
import { useProfitShareAgreements, useApprovedAgreements } from '@/hooks/useProfitShareAgreements';
import { useCreateAllocations, calculateAllocationEconomics, calculateOperatorPriorityAllocationEconomics, type CreateAllocationInput } from '@/hooks/useOrderAllocations';
import { calculateOperatorPriorityProfit } from '@/lib/trading/operator-priority';
import { splitOrder, validateSplitOrder } from '@/lib/trading/split-order';
import { ExchangeReferenceSearch } from '@/features/exchanges/components/ExchangeReferenceSearch';
import { P2POrderAlertsToggle } from '@/features/exchanges/components/P2POrderAlertsToggle';
import { applySplitOffFinancials, getSplitBlockReason } from '@/features/orders/utils/splitOrderFinancials';
import { SplitOrderPanel, type SplitLegState, type SplitLegHandlers, type SplitPanelOption } from '@/features/orders/components/SplitOrderPanel';
import {
  evenSplit, exactCustomerMatch, formatQty, legLoanPrincipal, otherHalf, round2, validateSplitPlan,
  type SplitCashMode,
} from '@/features/orders/split-plan';
import { consumeTrackerImportPrefill, extractImportedReference, buildImportNote } from '@/features/exchanges/tracker-import';
import { addOrderLink, markTransfersLinked } from '@/features/exchanges/api';
import { addEditAddition, removeEditAddition, type EditAddition } from '@/features/exchanges/edit-additions';
import { EXCHANGE_LABELS, type ExchangeTransfer } from '@/features/exchanges/types';
import { ExchangeInbox, type ExchangeOrderPayload, type ExchangeTransferPayload } from '@/features/exchanges/components/ExchangeInbox';
import { UsdtTransfersTab } from '@/features/stock/components/UsdtTransfersTab';
import { MerchantLoanDialog } from '@/features/stock/components/MerchantLoanDialog';
import { MerchantTransferDialog } from '@/features/stock/components/MerchantTransferDialog';
import { isTradeTaggable } from '@/features/stock/usdt-tagging';
import type { LoanSource } from '@/features/stock/loan-ledger';
import { useExchangeMonthSync } from '@/features/exchanges/hooks/useExchangeMonthSync';
import { useCounterpartyMap, findCounterpartyMapping, saveCounterpartyMapping, useInvalidateCounterpartyMap } from '@/features/exchanges/hooks/useCounterpartyMap';
import { ImportedBadge, ManualBadge } from '@/features/exchanges/components/ImportedBadge';
import { useIsMobile } from '@/hooks/use-mobile';
import { mapConnectedCustomers, materializeListedCustomer, mergeListedCustomers, type ListedCustomer } from '@/features/merchants/lib/customer-listing';
import { insertCustomerOrderWithFallback } from '@/features/customer/customer-portal';
import { myNetOfSale } from '@/features/orders/utils/saleShare';
import { dealLegAfterSaleEdit, dealLegOfSale } from '@/features/orders/utils/dealShare';
import { buildDealRowModel, parseDealMeta } from '@/features/orders/utils/dealRowModel';
import { applyOrderCashDeposit } from '@/features/orders/utils/cashDeposit';
import { eligibleDefaultAccounts, resolveDefaultCashAccountId, withDefaultCashAccount } from '@/features/cash/default-accounts';
import { syncOrderLoan } from '@/features/orders/utils/orderLoan';
import { canSubmitWithStockCoverage, computeStockCoverage, deriveSaleDraft, markupSellPrice } from '@/features/orders/utils/sale-draft';
import { canonicalizeName } from '@/lib/text-normalize';
import { CustomersPanel } from '@/features/customers/CustomersPanel';
import {
  customerIdGroup, resolveCustomerPortalLinks, resolveCustomerPortalUserId, resolveTradePortalUserId,
} from '@/features/customers/customer-identity';
import {
  AUTO_MIRROR_TRADES_TO_PORTAL, ensureStatementLinks, isMissingFunctionError, mirrorAction, portalSignature, reconcileTradeInPortal, syncTradeToPortal,
} from '@/features/customers/portal-order-sync';
import {
  ArrowDownToLine, ArrowUpFromLine, FileSpreadsheet, FileText as FileTextIcon, Layers, ListChecks, Plus as PlusIcon, TrendingUp, Users as UsersIcon, ArrowLeftRight as ArrowLeftRightIcon, ShoppingCart, Handshake, CalendarDays as CalendarDaysIcon,
} from 'lucide-react';
import {
  MerchantHero, ThBox, ThChips, ThEmpty, ThHead, ThList, ThMain, ThSearch, ThSheet, ThTabs, ThTiles, ThTools, ThCard,
  ThRoot, type ThStripe, type ThTone,
} from '@/features/taheito/kit';
import {
  BoltMark, OrdersV2Card, OrdersV2Kpis, OrdersV2ListHeader, OrdersV2Months, OrdersV2SearchBar, OrdersV2Sheet, OrdersV2Tabs,
  type V2Kpi, type V2MenuItem,
} from '@/features/orders/v2/OrdersV2';
import { useOrdersDesign } from '@/features/orders/v2/design';
import { MASK, useHiddenNetProfit } from '@/features/dashboard/hide-net-profit';
import { NetProfitToggle } from '@/features/dashboard/NetProfitToggle';
import { avatarTone, bucketSeries, initialOf, orderCountChange, orderReferences, splitAmount as splitMoney } from '@/features/orders/v2/orders-v2-model';
import '@/styles/tracker.css';
import '@/styles/orders-v2.css';
import { focusElementBySelectors } from '@/lib/focus-target';
import { LookupMenuPortal } from '@/components/shared/LookupMenuPortal';
import { ModernSelect } from '@/components/shared/ModernSelect';

// ─── Multi-Merchant Allocation Row Type ──────────────────────────────
interface AllocationRow {
  id: string;
  relationshipId: string;
  merchantName: string;
  merchantId: string;
  family: AllocationFamily;
  agreementId: string | null;
  agreementLabel: string;
  allocatedUsdt: string;
  merchantCostPerUsdt: string;
  partnerSharePct: number;
  merchantSharePct: number;
  note: string;
}

const nowInput = () => toLocalInputValue(Date.now());
const normalizeName = (v: string) => canonicalizeName(v);
function toInputFromTs(ts: number) { return toLocalInputValue(ts); }

/** Resolve operator & lender display names for an operator priority deal row */
function resolveOpNames(
  row: { operatorMerchantId: string; iAmOperator: boolean },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rel: any,
  myMerchantId: string | undefined,
  profileMap: Map<string, { display_name: string; nickname: string | null }>,
  myDisplayName: string,
): { operatorName: string; lenderName: string } {
  const opMid = row.operatorMerchantId;
  const opProfile = profileMap.get(opMid);
  const operatorName = opProfile?.display_name || opProfile?.nickname || opMid || 'Operator';

  // Lender is the other party in the relationship
  let lenderMid = '';
  if (rel) {
    lenderMid = rel.merchant_a_id === opMid ? rel.merchant_b_id : rel.merchant_a_id;
  }
  const lenderProfile = profileMap.get(lenderMid);
  const lenderName = lenderProfile?.display_name || lenderProfile?.nickname || lenderMid || 'Lender';

  return { operatorName, lenderName };
}

// Loaded only when the Calendar tab opens, so its charts do not weigh on the orders list.
const CalendarView = lazy(() => import('@/pages/CalendarPage').then(m => ({ default: m.CalendarView })));

export default function OrdersPage() {
  const { settings, update } = useTheme();
  const { userId, merchantProfile } = useAuth();
  const t = useT();
  const [netHidden] = useHiddenNetProfit();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();

  const { state, derived, applyState, applyStateAndCommit, cloudLoaded } = useTrackerState({
    lowStockThreshold: settings.lowStockThreshold,
    priceAlertThreshold: settings.priceAlertThreshold,
    range: settings.range,
    currency: settings.currency,
  });

  const [saleDate, setSaleDate] = useState(nowInput());
  const [saleEntryMode, setSaleEntryMode] = useState<'price_vol' | 'qty_total' | 'qty_price' | 'qty_markup'>('price_vol');
  /** USDT + Markup % mode: the % net profit wanted over the real cost of the USDT sold. */
  const [saleMarkupPct, setSaleMarkupPct] = useState('');
  const baseFiat = settings.baseFiatCurrency || 'QAR';
  const defaultSaleAccountId = resolveDefaultCashAccountId(state, 'sale', baseFiat);
  const [saleMode, setSaleMode] = useState<'USDT' | 'QAR' | 'EGP'>('USDT');
  const activeSaleFiat = saleMode === 'USDT' ? baseFiat : saleMode;
  const saleEntryModeLabel = baseFiat === 'EGP' ? t('entryModeUsdtEgp') : t('entryModeUsdtQar');
  const totalReceivedLabel = activeSaleFiat === 'EGP' ? t('totalEgpReceived') : t('totalQarReceived');
  const feeLabel = activeSaleFiat === 'EGP' ? t('feeEgpLabel') : t('feeQarLabel');
  const autoCalcTotalLabel = activeSaleFiat === 'EGP' ? t('autoCalcTotalEgp') : t('autoCalcTotalQar');
  const [saleUsdtQty, setSaleUsdtQty] = useState('');
  const [saleAmount, setSaleAmount] = useState('');
  const [saleSell, setSaleSell] = useState('');
  const [buyerName, setBuyerName] = useState('');
  const [isLoanSale, setIsLoanSale] = useState(false);
  const [isEmergencySale, setIsEmergencySale] = useState(false);
  const [buyerId, setBuyerId] = useState('');
  // Multi-currency buyer (EGP): the sale carries the EGP amount the buyer
  // actually paid, stored on the trade exactly like an imported P2P EGP
  // order's fiat leg, so profit stays in QAR while the customer portal and
  // order tables show EGP.
  const [saleEgpEnabled, setSaleEgpEnabled] = useState(false);
  const [saleEgpPrice, setSaleEgpPrice] = useState('');
  // Split-at-registration: carve part of a brand-new sale off to a second
  // buyer in the same submit, rather than saving the full amount and then
  // reopening it in Edit to split afterward. Loans are created per leg; a
  // merchant-linked order or a cash deposit still blocks it.
  const [newSaleSplitOpen, setNewSaleSplitOpen] = useState(false);
  const [newSaleSplitAmount, setNewSaleSplitAmount] = useState('');
  const [newSaleSplitCustomerId, setNewSaleSplitCustomerId] = useState('');
  // Separate sell price for the split-off portion -- the two buyers on a
  // split order don't necessarily pay the same rate. Defaults to the main
  // sell price but is independently editable.
  const [newSaleSplitSellPrice, setNewSaleSplitSellPrice] = useState('');
  // The total USDT this split is carved out of, frozen at the moment Split
  // is checked so "Amount to move" and the quantity field can mirror each
  // other (typing into either recomputes the other from this fixed total)
  // without the anchor itself drifting as the merchant types.
  const [newSaleSplitAnchorTotal, setNewSaleSplitAnchorTotal] = useState(0);
  // The two-customer split window: what stays with the first customer is
  // mirrored into the main quantity field; everything about the second
  // customer lives here, with the same loan and cash options as the first.
  const [newSaleSplitQtyA, setNewSaleSplitQtyA] = useState('');
  const [newSaleSplitCustomerText, setNewSaleSplitCustomerText] = useState('');
  const [newSaleSplitIsLoan, setNewSaleSplitIsLoan] = useState(false);
  const [newSaleSplitCashMode, setNewSaleSplitCashMode] = useState<SplitCashMode>('none');
  const [newSaleSplitCashAmount, setNewSaleSplitCashAmount] = useState('');
  const [newSaleSplitCashAccountId, setNewSaleSplitCashAccountId] = useState('');
  const [newSaleSplitTried, setNewSaleSplitTried] = useState(false);
  const resetNewSaleSplit = () => {
    setNewSaleSplitTried(false);
    setNewSaleSplitOpen(false);
    setNewSaleSplitAmount('');
    setNewSaleSplitCustomerId('');
    setNewSaleSplitCustomerText('');
    setNewSaleSplitSellPrice('');
    setNewSaleSplitAnchorTotal(0);
    setNewSaleSplitQtyA('');
    setNewSaleSplitIsLoan(false);
    setNewSaleSplitCashMode(defaultSaleAccountId ? 'full' : 'none');
    setNewSaleSplitCashAmount('');
    setNewSaleSplitCashAccountId(defaultSaleAccountId);
  };
  const [useStock, setUseStock] = useState(true);
  const [priceMode, setPriceMode] = useState<'fifo' | 'manual'>('fifo');
  const [manualBuyPrice, setManualBuyPrice] = useState('');
  const [saleFee, setSaleFee] = useState('');
  const [saleMessage, setSaleMessage] = useState('');
  // Set while the form holds an exchange order picked from the inbox, so the
  // normal save path can stamp the trade as imported and mark the source row
  // linked. There is no separate import action -- picking only prefills.
  const [pendingImport, setPendingImport] = useState<
    | {
        kind: 'order'; orderId: string; exchange: 'binance' | 'okx'; note: string;
        originalFiat?: string; originalFiatAmount?: number; originalFiatPriceUSDT?: number;
        exchangeOrderNumber?: string; exchangeCounterparty?: string;
        /** USDT of this exchange order already registered under other trades. */
        registeredUsdt?: number;
        /** USDT of this order still to register, which is exactly what a split must allocate. */
        remainingUsdt?: number;
      }
    | { kind: 'transfer'; transferIds: string[]; exchange: 'binance' | 'okx'; note: string; exchangeCounterparty?: string }
    | null
  >(null);

  const { data: counterpartyMappings } = useCounterpartyMap();
  const invalidateCounterpartyMap = useInvalidateCounterpartyMap();

  const applyExchangeOrderPrefill = useCallback((prefill: {
    exchange: 'binance' | 'okx';
    orderId: string;
    orderNumber: string;
    amountUSDT: number;
    orderTotalUSDT?: number;
    priceFiat: number;
    ts: number;
    assigneeName?: string;
    needsQarRate?: boolean;
    originalFiat?: string;
    originalPriceFiat?: number;
    originalTotalFiat?: number;
  }) => {
    // A continuation of a partly registered order asks only for what is left.
    // What is already registered stays visible in the split window, and the
    // exchange's fiat total is scaled to this share so the saved record's
    // fiat figure matches its USDT quantity.
    const fullUsdt = prefill.orderTotalUSDT && prefill.orderTotalUSDT > 0 ? prefill.orderTotalUSDT : prefill.amountUSDT;
    const registeredUsdt = Math.max(0, Math.round((fullUsdt - prefill.amountUSDT) * 1e8) / 1e8);
    const shareOfOrder = fullUsdt > 0 ? Math.min(1, prefill.amountUSDT / fullUsdt) : 1;
    const originalTotalFiat = prefill.originalTotalFiat != null ? round2(prefill.originalTotalFiat * shareOfOrder) : undefined;
    setSaleDate(toLocalInputValue(prefill.ts));
    setSaleEntryMode('qty_price');
    setSaleUsdtQty(String(prefill.amountUSDT));
    // A non-QAR order has no QAR price yet, so the sell-price field is left
    // empty for the user to fill in with their own rate.
    setSaleSell(prefill.needsQarRate ? '' : String(prefill.priceFiat));
    setSaleAmount('');
    // Loading a different order into the form must not carry over a split
    // anchor captured against whatever order was previously on-screen: the
    // anchor is only ever set once, when Split is checked, and never
    // refreshed afterward. Left open across a prefill, "Amount to move"
    // keeps subtracting from the old order's total instead of this one's,
    // producing a bogus remainder (e.g. an anchor left over from a 3.79
    // QAR/USDT order silently applied to a freshly-picked 4479.66 USDT
    // order). Force the merchant to re-check Split for the new order.
    resetNewSaleSplit();
    const mappedBuyer = findCounterpartyMapping(counterpartyMappings, prefill.exchange, prefill.assigneeName, 'customer');
    setBuyerName(mappedBuyer?.entityName || prefill.assigneeName?.trim() || `${EXCHANGE_LABELS[prefill.exchange]} P2P`);
    setBuyerId(mappedBuyer?.entityId || '');
    setPendingImport({
      kind: 'order',
      orderId: prefill.orderId,
      exchange: prefill.exchange,
      exchangeOrderNumber: prefill.orderNumber,
      exchangeCounterparty: prefill.assigneeName,
      originalFiat: prefill.originalFiat,
      originalFiatAmount: originalTotalFiat,
      originalFiatPriceUSDT: prefill.originalPriceFiat,
      registeredUsdt,
      remainingUsdt: prefill.amountUSDT,
      note: buildImportNote({
        exchange: prefill.exchange,
        orderNumber: prefill.orderNumber,
        ts: prefill.ts,
        assigneeName: prefill.assigneeName,
        side: 'sold',
        quoteFiat: baseFiat,
        priceFiat: prefill.priceFiat,
        amountUSDT: prefill.amountUSDT,
        needsQarRate: prefill.needsQarRate,
        originalFiat: prefill.originalFiat,
        originalPriceFiat: prefill.originalPriceFiat,
        originalTotalFiat,
      }),
    });
    setSaleMessage(
      prefill.originalFiat
        ? `${EXCHANGE_LABELS[prefill.exchange]}: ${fmtP(originalTotalFiat ?? 0)} ${prefill.originalFiat} — enter your ${baseFiat}/USDT rate as the sell price.`
        : '',
    );
    setNewSaleSheetOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseFiat, counterpartyMappings]);

  /**
   * USDT sent out via Binance Pay / on-chain -- unlike a P2P order, the
   * exchange has no fiat side for this, so it prefills as a sale with the
   * sell price left for the user to fill in (or defaultPrice as a starting
   * guess) rather than trying to infer one.
   */
  const applyExchangeTransferPrefill = useCallback((prefill: ExchangeTransferPayload) => {
    const via = { pay: 'Pay', p2p: 'P2P', internal: 'internal transfer', network: 'network' }[prefill.kind] ?? 'network';
    setSaleDate(toLocalInputValue(prefill.ts));
    setSaleEntryMode('qty_price');
    setSaleUsdtQty(String(prefill.amountUSDT));
    setSaleSell(prefill.buyPrice > 0 ? String(Number(prefill.buyPrice.toFixed(4))) : '');
    setSaleAmount('');
    // See the matching comment in applyExchangeOrderPrefill: a split anchor
    // left over from whatever order was previously loaded must not silently
    // apply to this one.
    resetNewSaleSplit();
    const mappedBuyer = findCounterpartyMapping(counterpartyMappings, prefill.exchange, prefill.assigneeName, 'customer');
    setBuyerName(mappedBuyer?.entityName || prefill.assigneeName?.trim() || `${EXCHANGE_LABELS[prefill.exchange]} ${via}`);
    setBuyerId(mappedBuyer?.entityId || '');
    setPendingImport({
      kind: 'transfer',
      transferIds: prefill.transferIds,
      exchange: prefill.exchange,
      exchangeCounterparty: prefill.assigneeName,
      note: `Sent via ${EXCHANGE_LABELS[prefill.exchange]} ${via} (ref ${prefill.reference}) — counterparty ${prefill.assigneeName?.trim() || 'unknown counterparty'} — ${new Date(prefill.ts).toLocaleString()}`,
    });
    setSaleMessage(prefill.buyPrice > 0 ? '' : `Enter your ${baseFiat}/USDT sell rate -- ${EXCHANGE_LABELS[prefill.exchange]} ${via} transfers don't carry a fiat price.`);
    setNewSaleSheetOpen(true);
  }, [baseFiat, counterpartyMappings]);

  useEffect(() => {
    const prefill = consumeTrackerImportPrefill('trade');
    if (!prefill) return;
    applyExchangeOrderPrefill(prefill);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [newSaleSheetOpen, setNewSaleSheetOpen] = useState(false);
  const [cashDepositMode, setCashDepositMode] = useState<'none' | 'full' | 'partial'>('none');
  const [cashDepositAmount, setCashDepositAmount] = useState('');
  const [cashDepositAccountId, setCashDepositAccountId] = useState('');
  // A bank account linked to its SMS usually already holds the buyer's payment
  // (they pay first, then the order is released), so by default it is not credited again.
  const [proceedsAlreadyCredited, setProceedsAlreadyCredited] = useState(true);
  const depositAccountFollowsSms = Boolean(state.cashAccounts?.find(a => a.id === cashDepositAccountId)?.smsLink);
  const skipBankCredit = depositAccountFollowsSms && proceedsAlreadyCredited;
  const saleCashAccounts = useMemo(() => eligibleDefaultAccounts(state, baseFiat), [state.cashAccounts, baseFiat]);
  // Once a default exists, a new sale starts with its proceeds going there in
  // full. The merchant can still pick "Don't add" or another account per order.
  useEffect(() => {
    if (!cloudLoaded || !defaultSaleAccountId) return;
    setCashDepositMode('full');
    setCashDepositAccountId(defaultSaleAccountId);
  }, [cloudLoaded, defaultSaleAccountId]);
  const [stockOverrideEnabled, setStockOverrideEnabled] = useState(false);
  const [stockOverrideConfirmed, setStockOverrideConfirmed] = useState(false);

  // Numeric-only handler: allows digits, one dot, and leading minus
  const numericOnly = (setter: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    if (v === '' || /^-?\d*\.?\d*$/.test(v)) setter(v);
  };

  /**
   * Switches saleMode (Price+Vol mode's Amount field, USDT vs QAR/EGP)
   * without wiping the entered amount. deriveSaleDraft reinterprets the
   * SAME raw saleAmount string differently depending on saleMode (as a
   * literal USDT quantity, or as a fiat total to divide by the sell price)
   * — so switching modes on its own either garbles an already-correct
   * quantity into nonsense, or (with no sell price typed yet, e.g. an
   * imported order that "needs QAR rate") silently computes to 0. Convert
   * the displayed number to what it means in the new mode instead, using
   * the already-derived USDT quantity as the anchor.
   */
  const handleSaleModeToggle = (nextMode: 'USDT' | 'QAR' | 'EGP') => {
    if (nextMode === saleMode) return;
    const qty = saleDraft.quantityUsdt;
    if (qty > 0) {
      const sell = Number(saleSell) || 0;
      setSaleAmount(nextMode === 'USDT' ? String(qty) : sell > 0 ? String(Math.round(qty * sell * 100) / 100) : '');
    }
    setSaleMode(nextMode);
  };

  /**
   * Writes a target USDT quantity into whichever raw field(s) the current
   * entry mode actually reads (saleUsdtQty for USDT+Total/USDT+Price;
   * saleAmount, converted to the active display currency, for Price+Vol) —
   * used by the split panel to mirror "Amount to move" back into the
   * quantity display regardless of which mode is active.
   */
  const setQuantityFieldForMode = (targetUsdt: number) => {
    const qty = Math.max(0, targetUsdt);
    if (saleEntryMode === 'price_vol') {
      const sell = Number(saleSell) || 0;
      setSaleAmount(saleMode === 'USDT' ? String(qty) : sell > 0 ? String(Math.round(qty * sell * 100) / 100) : '');
    } else {
      setSaleUsdtQty(String(qty));
    }
  };

  const handleSaleUsdtQtyChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    if (v !== '' && !/^-?\d*\.?\d*$/.test(v)) return;
    setSaleUsdtQty(v);
  };

  const handleSaleAmountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    if (v !== '' && !/^-?\d*\.?\d*$/.test(v)) return;
    setSaleAmount(v);
  };

  const handleSaleSellChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    if (v !== '' && !/^-?\d*\.?\d*$/.test(v)) return;
    setSaleSell(v);
  };

  const [buyerMenuOpen, setBuyerMenuOpen] = useState(false);
  const [addBuyerOpen, setAddBuyerOpen] = useState(false);
  const [newBuyerName, setNewBuyerName] = useState('');
  const [newBuyerPhone, setNewBuyerPhone] = useState('');
  const [newBuyerTier, setNewBuyerTier] = useState('C');
  const addCustomer = useCallback(() => setAddBuyerOpen(true), []);
  const activeAccounts = useMemo(() => (state.cashAccounts || []).filter(a => a.status === 'active'), [state.cashAccounts]);
  const accountBalances = useMemo(
    () => getAllAccountBalances(state.cashAccounts || [], state.cashLedger || []),
    [state.cashAccounts, state.cashLedger],
  );

  const [detailsOpen, setDetailsOpen] = useState<Record<string, boolean>>({});
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [editingTradeId, setEditingTradeId] = useState<string | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editQty, setEditQty] = useState('');
  const [editSell, setEditSell] = useState('');
  const [editBuyer, setEditBuyer] = useState('');
  const [editUsesStock, setEditUsesStock] = useState(true);
  const [editFee, setEditFee] = useState('0');
  const [editNote, setEditNote] = useState('');
  const [editCustomerId, setEditCustomerId] = useState('');
  // Cash deposit for edit modal
  const [editCashDepositMode, setEditCashDepositMode] = useState<'none' | 'full' | 'partial'>('none');
  const [editCashDepositAmount, setEditCashDepositAmount] = useState('');
  const [editCashDepositAccountId, setEditCashDepositAccountId] = useState('');
  // Manual buy price for edit modal (when not using FIFO stock)
  const [editManualBuyPrice, setEditManualBuyPrice] = useState('');
  // Exchange records picked in the edit modal, linked to this order on save.
  const [editAdditions, setEditAdditions] = useState<EditAddition[]>([]);
  // Loaned-order toggle for edit modal — mirrors `isLoanSale` on the new-sale form
  const [editIsLoan, setEditIsLoan] = useState(false);
  const [editIsEmergency, setEditIsEmergency] = useState(false);

  // Split-order state for the edit modal — carves part of this trade off to
  // a second customer (e.g. a Binance order that needs to be shared between
  // two buyers). See saveTradeEdit.
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitFirstText, setSplitFirstText] = useState('');
  const [splitCustomerText, setSplitCustomerText] = useState('');
  const [splitIsLoan, setSplitIsLoan] = useState(false);
  const [splitCashMode, setSplitCashMode] = useState<SplitCashMode>('none');
  const [splitCashAmount, setSplitCashAmount] = useState('');
  const [splitCashAccountId, setSplitCashAccountId] = useState('');
  const [splitTried, setSplitTried] = useState(false);
  const [splitAmount, setSplitAmount] = useState('');
  const [splitCustomerId, setSplitCustomerId] = useState('');
  // Separate sell price for the split-off portion — defaults to the order's
  // own rate but is independently editable (the two buyers on a split order
  // don't necessarily pay the same price).
  const [splitSellPrice, setSplitSellPrice] = useState('');

  // Link-to-partner state (for editing self orders)
  const [editLinkEnabled, setEditLinkEnabled] = useState(false);
  const [editLinkedRelId, setEditLinkedRelId] = useState('');
  const [editSelectedTemplateId, setEditSelectedTemplateId] = useState<string | null>(null);
  const [editSelectedAgreementId, setEditSelectedAgreementId] = useState<string | null>(null);
  const [editSettleImmediately, setEditSettleImmediately] = useState(false);

  // ─── Merchant-Linked Trade (Trade-Centric) ────────────────────────
  const [relationships, setRelationships] = useState<MerchantRelationship[]>([]);
  const [allMerchantDeals, setAllMerchantDeals] = useState<MerchantDeal[]>([]);
  const [merchantUserIds, setMerchantUserIds] = useState<string[]>([]);
  const [merchantProfileMap, setMerchantProfileMap] = useState<Map<string, { merchant_id: string; display_name: string; nickname: string | null }>>(new Map());
  const [merchantOrderEnabled, setMerchantOrderEnabled] = useState(false);
  const [linkedRelId, setLinkedRelId] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [settleImmediately, setSettleImmediately] = useState(false);
  const routerLocation = useLocation();
  const [activeTab, setActiveTab] = useState<'my' | 'incoming' | 'outgoing' | 'customers' | 'usdt' | 'calendar'>('my');
  // The redesigned phone layout; the switch at the top of the home page picks it (see features/orders/v2/design).
  const [design] = useOrdersDesign();
  const v2 = isMobile && design === 'v2';
  // The Taheito design draws its own page at every width: hero, main card, stripe cards and a detail sheet.
  const taheito = design === 'taheito';
  const [thOpen, setThOpen] = useState<{ kind: 'trade' | 'deal'; id: string; perspective?: 'incoming' | 'outgoing' } | null>(null);
  const [thShown, setThShown] = useState(40);
  const [v2Oldest, setV2Oldest] = useState(false);
  const [v2View, setV2View] = useState<'list' | 'grid'>('list');
  const [v2FilterOpen, setV2FilterOpen] = useState(false);
  const currentMonthKey = new Date().toISOString().slice(0, 7);
  const { selectedMonth, selectMonth, dayFilter, setDayFilter, dayFilterTo, setDayFilterTo } =
    useOrderDateFilters(settings.range, update, currentMonthKey);
  // Backfills a connected exchange's P2P history for exactly the clicked
  // month, so months outside the auto-sync's rolling window still show up.
  useExchangeMonthSync(selectedMonth);
  const [ordersPage, setOrdersPage] = useState(1);
  const [buyerFilter, setBuyerFilter] = useState('');

  // ── Dynamic rows per page: fit table to available viewport height ──
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const [ordersPerPage, setOrdersPerPage] = useState(10);
  useEffect(() => {
    if (isMobile) return;
    const ROW_HEIGHT = 38;
    const FIXED_CHROME = 280; // topbar + tabs + month filter + KPI bar + thead + pagination + gaps
    const measure = () => {
      const vh = window.innerHeight;
      const rows = Math.max(3, Math.floor((vh - FIXED_CHROME) / ROW_HEIGHT));
      setOrdersPerPage(rows);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [isMobile]);

  // Tracks trades already attempted this session for the customer-order
  // mirror backfill, so a re-render doesn't retry one still in flight.
  // Trade id -> portal signature already attempted this session (see
  // portalSignature), so a re-render doesn't retry a sync still in flight
  // while an edit (new signature) is still picked up.
  const backfillAttemptedTradeIdsRef = useRef(new Map<string, string>());
  // Set once the reconcile RPC turns out to be missing (migration not
  // applied), so the rest of the session doesn't keep calling it.
  const reconcileUnavailableRef = useRef(false);
  // Latest tracker state, for writes that land after an await.
  const latestStateRef = useRef(state);
  latestStateRef.current = state;

  // Capital Transfer state
  const [transferDirection, setTransferDirection] = useState<'lender_to_operator' | 'operator_to_lender'>('lender_to_operator');
  const [transferCostBasis, setTransferCostBasis] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferNote, setTransferNote] = useState('');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [allTransfers, setAllTransfers] = useState<any[]>([]);

  // Cancellation request dialog
  const [cancelTradeId, setCancelTradeId] = useState<string | null>(null);

  // ─── Multi-Merchant Allocation State ────────────────────────────────
  const [allocations, setAllocations] = useState<AllocationRow[]>([]);
  const { data: allAgreements = [] } = useProfitShareAgreements();
  const createAllocations = useCreateAllocations();

  const { data: connectedCustomers = [], isFetched: connectedCustomersFetched } = useQuery({
    queryKey: ['merchant-connected-customers', merchantProfile?.merchant_id],
    queryFn: async () => {
      if (!merchantProfile?.merchant_id) return [];
      // select('*') rather than a column list: merchant_customer_id only
      // exists once 20261001120000 is applied, and naming it before then
      // would fail the whole query.
      const { data: connections, error } = await supabase
        .from('customer_merchant_connections')
        .select('*')
        .eq('merchant_id', merchantProfile.merchant_id)
        .neq('status', 'blocked')
        .order('created_at', { ascending: false });
      if (error || !connections || connections.length === 0) return [];

      const validConnections = connections.filter((row) => isUuidLike(row.customer_user_id));
      const droppedConnections = connections.length - validConnections.length;
      if (droppedConnections > 0) {
        console.warn('Skipped non-UUID customer connections while loading connected customers', {
          merchantId: merchantProfile.merchant_id,
          droppedConnections,
        });
      }

      const userIds = [...new Set(validConnections.map((row) => row.customer_user_id))];
      let profiles: Array<{ user_id: string; display_name?: string | null; phone?: string | null; region?: string | null; country?: string | null }> = [];
      if (userIds.length > 0) {
        const { data: profilesData, error: profilesError } = await supabase
          .from('customer_profiles')
          .select('user_id, display_name, phone, region, country')
          .in('user_id', userIds);
        if (profilesError) {
          console.warn('Loaded connected customers without profile enrichment', {
            merchantId: merchantProfile.merchant_id,
            profileError: profilesError.message,
          });
        } else {
          profiles = profilesData ?? [];
        }
      }
      const profileMap = new Map((profiles ?? []).map((profile: any) => [profile.user_id, profile]));

      return mapConnectedCustomers(
        validConnections as Array<{ customer_user_id: string; nickname?: string | null; created_at?: string | null; status?: string | null; merchant_customer_id?: string | null }>,
        profileMap,
      );
    },
    enabled: !!merchantProfile?.merchant_id,
  });

  // Customer.id -> linked portal account, for every buyer that has one.
  // See docs/customer-identity-lifecycle.md for the resolution order.
  const portalLinks = useMemo(
    () => resolveCustomerPortalLinks(state.customers, connectedCustomers),
    [state.customers, connectedCustomers],
  );

  // When each buyer was last traded with -- used to put the merchant's most
  // recently used buyers at the top of every picker instead of whatever order
  // the underlying arrays happen to be in. Keyed by canonicalized name (not
  // id) so cosmetic near-duplicate Customer rows for the same real buyer
  // (see customerIdsByCanonicalName) share one timestamp.
  const customerNameById = useMemo(() => new Map(state.customers.map(c => [c.id, c.name])), [state.customers]);
  const customerLastUsedByCanonicalName = useMemo(() => {
    const lastUsed = new Map<string, number>();
    for (const t of state.trades) {
      if (t.voided) continue;
      const name = customerNameById.get(t.customerId);
      if (!name) continue;
      const key = canonicalizeName(name);
      if (t.ts > (lastUsed.get(key) ?? 0)) lastUsed.set(key, t.ts);
    }
    return lastUsed;
  }, [state.trades, customerNameById]);
  const sortByCustomerUsage = useCallback(<T extends { name: string }>(list: T[]): T[] => {
    return [...list].sort((a, b) => {
      const lastA = customerLastUsedByCanonicalName.get(canonicalizeName(a.name)) ?? 0;
      const lastB = customerLastUsedByCanonicalName.get(canonicalizeName(b.name)) ?? 0;
      if (lastB !== lastA) return lastB - lastA;
      return a.name.localeCompare(b.name);
    });
  }, [customerLastUsedByCanonicalName]);
  const sortedCustomers = useMemo(() => sortByCustomerUsage(state.customers), [state.customers, sortByCustomerUsage]);
  // `Customer.name` is the identity key and never changes; what the merchant sees and edits is nameEn / nameAr.
  const customerLabel = useCallback((id: string) => {
    const c = state.customers.find(x => x.id === id);
    return c ? resolveCustomerName(c, t.lang) : '';
  }, [state.customers, t.lang]);
  const allBuyerOptions = useMemo<ListedCustomer[]>(
    () => sortByCustomerUsage(mergeListedCustomers(state.customers ?? [], connectedCustomers)),
    [connectedCustomers, state.customers, sortByCustomerUsage],
  );
  const selectedSaleBuyer = useMemo(() => resolveSavedOrderBuyer(allBuyerOptions, buyerName, buyerId), [allBuyerOptions, buyerName, buyerId]);
  const saleBuyerId = selectedSaleBuyer ? (selectedSaleBuyer.source === 'connected' ? selectedSaleBuyer.customerUserId : selectedSaleBuyer.id) : '';
  // Every saved record that is this buyer: the picked id plus any duplicate
  // records sharing one of their names (a buyer can be spread across a local
  // row and a portal-linked row), so the multi-currency flag is found
  // whichever record carries it.
  const saleBuyerCustomerIds = useMemo(() => {
    const ids = new Set<string>();
    if (saleBuyerId) ids.add(saleBuyerId);
    const typed = normalizeBuyerName(buyerName).toLowerCase();
    if (typed) {
      for (const c of state.customers) {
        if (customerNameVariants(c).some(v => normalizeBuyerName(v).toLowerCase() === typed)) ids.add(c.id);
      }
    }
    return ids;
  }, [state.customers, saleBuyerId, buyerName]);
  const multiCurrencyBuyer = useMemo(
    () => state.customers.some(c => saleBuyerCustomerIds.has(c.id) && c.multiCurrency === true),
    [state.customers, saleBuyerCustomerIds],
  );
  // The buyer's most recent EGP price per USDT, used to prefill the EGP sale
  // section so it reads like their last P2P EGP order.
  const lastEgpPriceForBuyer = useMemo(() => {
    let latest: { ts: number; price: number } | null = null;
    for (const tr of state.trades) {
      if (tr.voided || !saleBuyerCustomerIds.has(tr.customerId) || tr.originalFiat !== 'EGP') continue;
      const price = (tr.originalFiatPriceUSDT || 0) > 0
        ? (tr.originalFiatPriceUSDT as number)
        : (tr.originalFiatAmount || 0) > 0 && tr.amountUSDT > 0 ? (tr.originalFiatAmount as number) / tr.amountUSDT : 0;
      if (price > 0 && (!latest || tr.ts > latest.ts)) latest = { ts: tr.ts, price };
    }
    return latest?.price ?? 0;
  }, [state.trades, saleBuyerCustomerIds]);
  // Picking a multi-currency buyer turns the EGP leg on and prefills their
  // last EGP price; picking anyone else turns it off. Keyed on the buyer, not
  // on every form keystroke, so a hand-typed EGP price survives edits.
  const egpBuyerKey = saleBuyerId || normalizeBuyerName(buyerName).toLowerCase();
  useEffect(() => {
    if (!multiCurrencyBuyer) { setSaleEgpEnabled(false); setSaleEgpPrice(''); return; }
    setSaleEgpEnabled(true);
    setSaleEgpPrice(lastEgpPriceForBuyer > 0 ? String(lastEgpPriceForBuyer) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [egpBuyerKey, multiCurrencyBuyer]);
  // "🤝 Merchant loan" on an exchange-inbox row or an existing order opens
  // the merchant-loan dialog (USDT sent back to a lender, or lent out)
  // instead of recording it as a sale.
  const [loanSources, setLoanSources] = useState<LoanSource[] | null>(null);
  const [merchantTransferSource, setMerchantTransferSource] = useState<ExchangeTransfer | null>(null);
  // An order tagged as a USDT borrow repayment / loan-out is voided but still
  // accounts for its exchange record, so the inbox must not re-offer it.
  // Borrow/lend movements tagged from a P2P order hold that order's split
  // link under their own id, so they count as live too.
  const activeTradeIds = useMemo(
    () => new Set([
      ...state.trades.filter((t) => !t.voided || t.usdtTransferKind).map((t) => t.id),
      ...(state.usdtTransfers || []).filter((x) => !x.voided).map((x) => x.id),
    ]),
    [state.trades, state.usdtTransfers],
  );
  const savedExchangeAmounts = useMemo(() => trackerOrderAmounts({ trades: state.trades, batches: state.batches }), [state.trades, state.batches]);
  const importedExchangeRefs = useMemo(
    () => new Set(state.trades.filter((t) => !t.voided || t.usdtTransferKind).map((t) => extractImportedReference(t.note)).filter((r): r is string => !!r)),
    [state.trades],
  );
  const saleDraft = useMemo(() => deriveSaleDraft({
    saleEntryMode,
    saleMode,
    saleUsdtQty,
    saleAmount,
    saleSell,
    saleFee,
  }), [saleEntryMode, saleMode, saleUsdtQty, saleAmount, saleSell, saleFee]);
  const saleEgpPriceNum = Number(saleEgpPrice) || 0;
  const saleEgpTotal = round2(saleDraft.quantityUsdt * saleEgpPriceNum);
  // The buyer's own conversion: EGP paid per QAR of this sale.
  const saleEgpPerQar = saleDraft.sellPriceQar > 0 && saleEgpPriceNum > 0 ? saleEgpPriceNum / saleDraft.sellPriceQar : 0;
  const availableFifoUsdt = useMemo(
    () => derived.batches.reduce((sum, b) => sum + Math.max(0, b.remainingUSDT), 0),
    [derived.batches],
  );
  const stockCoverage = useMemo(
    () => computeStockCoverage(availableFifoUsdt, saleDraft.quantityUsdt),
    [availableFifoUsdt, saleDraft.quantityUsdt],
  );
  const isInsufficientStock = useStock && stockCoverage.stockShortfall > 0;
  const canSubmitSale = canSubmitWithStockCoverage(
    stockCoverage,
    useStock,
    stockOverrideEnabled,
    stockOverrideConfirmed,
  );
  const needsManualBuyPrice = priceMode === 'manual' && !(parseFloat(manualBuyPrice) > 0);

  useEffect(() => {
    if (!isInsufficientStock) {
      setStockOverrideEnabled(false);
      setStockOverrideConfirmed(false);
    }
  }, [isInsufficientStock]);

  /**
   * After a sale is recorded the next one starts from stock (FIFO) again. A
   * manual price turns stock use off, and without this it stayed off for
   * every later sale, so those sales never took their USDT out of stock.
   */
  const resetSalePricing = () => {
    setPriceMode('fifo');
    setUseStock(true);
    setManualBuyPrice('');
  };

  useEffect(() => {
    setSaleMode((current) => (current === 'USDT' ? current : baseFiat));
  }, [baseFiat]);

  // Sync canonical sale quantity into first allocation's allocatedUsdt for profit_share and sales_deal 50/50
  useEffect(() => {
    const canonicalQty = saleDraft.quantityUsdt > 0 ? String(saleDraft.quantityUsdt) : '';
    if (selectedTemplateId === 'profit_share_family') {
      setAllocations(prev => {
        if (prev.length === 0 || !prev[0].agreementId || prev[0].allocatedUsdt === canonicalQty) return prev;
        return prev.map((a, i) => i === 0 ? { ...a, allocatedUsdt: canonicalQty } : a);
      });
    }
    if (selectedTemplateId === 'sales_deal_family') {
      setAllocations(prev => {
        if (prev.length === 0 || prev[0].partnerSharePct !== 50 || prev[0].allocatedUsdt === canonicalQty) return prev;
        return prev.map((a, i) => i === 0 ? { ...a, allocatedUsdt: canonicalQty } : a);
      });
    }
  }, [saleDraft.quantityUsdt, selectedTemplateId]);

  const [editingDealId, setEditingDealId] = useState<string | null>(null);
  const [editDealTitle, setEditDealTitle] = useState('');
  const [editDealAmount, setEditDealAmount] = useState('');
  const [editDealQty, setEditDealQty] = useState('');
  const [editDealSell, setEditDealSell] = useState('');
  const [editDealFee, setEditDealFee] = useState('0');
  const [editDealNote, setEditDealNote] = useState('');
  const [deleteDealConfirm, setDeleteDealConfirm] = useState<string | null>(null);

  const linkedRelationship = useMemo(
    () => relationships.find(r => r.id === linkedRelId),
    [relationships, linkedRelId],
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const linkedCounterpartyName = linkedRelationship?.counterparty?.display_name || (linkedRelationship as any)?.counterparty_name || t('partner');
  const linkedCounterpartyId = linkedRelationship
    ? (linkedRelationship.merchant_a_id === merchantProfile?.merchant_id ? linkedRelationship.merchant_b_id : linkedRelationship.merchant_a_id)
    : '';
  const linkedApprovedAgreements = useMemo(
    () => allAgreements.filter(a => a.relationship_id === linkedRelId && a.status === 'approved' && isAgreementActive(a)),
    [allAgreements, linkedRelId],
  );

  // USDT + Markup %: the sell price follows from the real cost of the USDT
  // being sold -- FIFO cost of this quantity (or the manual buy price) plus
  // the merchant's markup, fee included -- and is written into saleSell so
  // every downstream path (preview, split, save) treats it like a typed price.
  const markupPricing = useMemo(() => {
    if (saleEntryMode !== 'qty_markup') return null;
    const qty = Number(saleUsdtQty);
    const pct = Number(saleMarkupPct);
    if (!(qty > 0) || saleMarkupPct.trim() === '' || !Number.isFinite(pct)) return null;
    let totalCost = 0;
    if (priceMode === 'manual') {
      totalCost = qty * (parseFloat(manualBuyPrice) || 0);
    } else {
      const ts = new Date(saleDate).getTime();
      const probe: Trade = {
        id: '__markup__', ts: Number.isFinite(ts) ? ts : Date.now(), inputMode: 'USDT', amountUSDT: qty, sellPriceQAR: 1, feeQAR: 0,
        note: '', voided: false, usesStock: true, revisions: [], customerId: '',
        linkedRelId: merchantOrderEnabled && linkedRelId ? linkedRelId : undefined,
        linkedMerchantId: merchantOrderEnabled && linkedCounterpartyId ? linkedCounterpartyId : undefined,
      };
      const calc = computeFIFO(state.batches, [...state.trades, probe], state.usdtTransfers).tradeCalc.get('__markup__');
      if (!calc?.ok) return { price: 0, unitCost: 0, notEnoughStock: true };
      totalCost = calc.totalCost;
    }
    const price = markupSellPrice({ totalCost, quantityUsdt: qty, markupPct: pct, feeQar: Number(saleFee) || 0 });
    return { price, unitCost: totalCost / qty, notEnoughStock: false };
  }, [saleEntryMode, saleUsdtQty, saleMarkupPct, priceMode, manualBuyPrice, saleDate, merchantOrderEnabled, linkedRelId, linkedCounterpartyId, state.batches, state.trades, state.usdtTransfers, saleFee]);

  useEffect(() => {
    if (saleEntryMode !== 'qty_markup') return;
    const next = markupPricing && markupPricing.price > 0 ? String(markupPricing.price) : '';
    setSaleSell(prev => (prev === next ? prev : next));
  }, [saleEntryMode, markupPricing]);

  useEffect(() => {
    if (!merchantOrderEnabled || selectedTemplateId !== 'profit_share_family' || !linkedRelId) return;
    if (linkedApprovedAgreements.length !== 1) return;
    const onlyAgreement = linkedApprovedAgreements[0];
    if (allocations[0]?.agreementId === onlyAgreement.id) return;

    setAllocations(prev => {
      const base = prev[0] || {
        id: `alloc_${Date.now()}`,
        relationshipId: linkedRelId,
        merchantName: linkedCounterpartyName,
        merchantId: linkedCounterpartyId,
        family: 'profit_share' as const,
        agreementId: null,
        agreementLabel: '',
        allocatedUsdt: saleDraft.quantityUsdt > 0 ? String(saleDraft.quantityUsdt) : '',
        merchantCostPerUsdt: '',
        partnerSharePct: 0,
        merchantSharePct: 0,
        note: '',
      };
      return [{
        ...base,
        agreementId: onlyAgreement.id,
        agreementLabel: getAgreementLabel(onlyAgreement),
        partnerSharePct: onlyAgreement.partner_ratio || 0,
        merchantSharePct: onlyAgreement.merchant_ratio || 0,
      }];
    });
  }, [
    merchantOrderEnabled,
    selectedTemplateId,
    linkedRelId,
    linkedApprovedAgreements,
    allocations,
    linkedCounterpartyName,
    linkedCounterpartyId,
    saleDraft.quantityUsdt,
  ]);

  const editApprovedAgreements = useMemo(
    () => allAgreements.filter(a => a.relationship_id === editLinkedRelId && a.status === 'approved' && isAgreementActive(a)),
    [allAgreements, editLinkedRelId],
  );

  useEffect(() => {
    if (!editLinkEnabled || editSelectedTemplateId !== 'profit_share_family' || !editLinkedRelId) return;
    if (editApprovedAgreements.length !== 1) return;
    if (editSelectedAgreementId === editApprovedAgreements[0].id) return;
    setEditSelectedAgreementId(editApprovedAgreements[0].id);
  }, [editLinkEnabled, editSelectedTemplateId, editLinkedRelId, editApprovedAgreements, editSelectedAgreementId]);


  const reloadMerchantData = useCallback(async () => {
    try {
      const myMerchantId = merchantProfile?.merchant_id;
      if (!myMerchantId) return;

      const [relsRes, dealsRes, profilesRes] = await Promise.all([
        supabase
          .from('merchant_relationships')
          .select('*')
          .eq('status', 'active')
          .or(`merchant_a_id.eq.${myMerchantId},merchant_b_id.eq.${myMerchantId}`),
        supabase.from('merchant_deals').select('*').order('created_at', { ascending: false }),
        supabase.from('merchant_profiles').select('merchant_id, user_id, display_name, nickname, merchant_code'),
      ]);

      const profileMap = new Map(
        (profilesRes.data || []).map(p => [p.merchant_id, p])
      );
      const myMerchantUsers = (profilesRes.data || [])
        .filter(p => p.merchant_id === myMerchantId)
        .map(p => p.user_id)
        .filter(Boolean);
      setMerchantUserIds(Array.from(new Set(myMerchantUsers)));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setMerchantProfileMap(profileMap as any);

      const enrichedRels = (relsRes.data || []).map(r => {
        const cpId = r.merchant_a_id === myMerchantId ? r.merchant_b_id : r.merchant_a_id;
        const cp = profileMap.get(cpId);
        return {
          ...r,
          counterparty: { display_name: cp?.display_name || cpId, nickname: cp?.nickname || '' },
          counterparty_name: cp?.display_name || cpId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any as MerchantRelationship;
      });

      setRelationships(enrichedRels);

      const enrichedDeals = (dealsRes.data || []).map(d => {
        const rel = enrichedRels.find(r => r.id === d.relationship_id);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return { ...d, counterparty_name: (rel as any)?.counterparty_name || '—' } as any as MerchantDeal;
      });
      setAllMerchantDeals(enrichedDeals);

      // Fetch capital transfers across all relationships
      const transferResults = await Promise.all(
        (relsRes.data || []).map(r =>
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          supabase.from('capital_transfers' as any).select('*').eq('relationship_id', r.id) as any
        )
      );
      const allTx = transferResults.flatMap(r => r.data || []);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setAllTransfers(allTx.sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()));
    } catch {
      // keep tracker usable
    }
  }, [merchantProfile?.merchant_id]);

  useEffect(() => { reloadMerchantData(); }, [reloadMerchantData]);

  // Clear shared search query on mount to prevent cross-page filter leak
  useEffect(() => {
    if (settings.searchQuery) update({ searchQuery: '' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Real-time listeners for merchant_deals and merchant_approvals changes
  useEffect(() => {
    const dealsChannel = supabase
      .channel('merchant-deals-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'merchant_deals' },
        () => { reloadMerchantData(); }
      )
      .subscribe();

    const approvalsChannel = supabase
      .channel('merchant-approvals-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'merchant_approvals' },
        () => { reloadMerchantData(); }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(dealsChannel);
      supabase.removeChannel(approvalsChannel);
    };
  }, [reloadMerchantData]);

  useEffect(() => {
    const next: TrackerState = { ...state, range: settings.range, currency: settings.currency,
      settings: { ...state.settings, lowStockThreshold: settings.lowStockThreshold, priceAlertThreshold: settings.priceAlertThreshold }
    };
    applyState(next);
  }, [settings.range, settings.currency, settings.lowStockThreshold, settings.priceAlertThreshold]);

  const selectAllMonths = useCallback(() => selectMonth('all'), [selectMonth]);

  const wacop = getWACOP(derived);
  const averageStockPrice = wacop;
  /** Currency-aware formatter: respects the global QAR/USDT toggle using FIFO WACOP */
  const fmtC = useCallback((v: number) => fmtQWithUnit(v, settings.currency, averageStockPrice, baseFiat as 'QAR' | 'EGP', t.lang), [settings.currency, averageStockPrice, baseFiat, t.lang]);

  const rLabel = rangeLabel(state.range);
  const query = (settings.searchQuery || '').trim().toLowerCase();

  const cancelledDealIds = useMemo(() => new Set(
    allMerchantDeals.filter(d => d.status === 'cancelled' || d.status === 'rejected' || (d.status as string) === 'voided').map(d => d.id)
  ), [allMerchantDeals]);
  const cancelledLocalTradeIds = useMemo(() => new Set(
    allMerchantDeals
      .filter(d => d.status === 'cancelled' || d.status === 'rejected' || (d.status as string) === 'voided')
      .map(d => parseDealMeta(d.notes).local_trade)
      .filter(Boolean)
  ), [allMerchantDeals]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const isDealVisible = (d: any) => d.status !== 'cancelled' && d.status !== 'rejected' && d.status !== 'voided';
  const isCreatorInMyMerchant = useCallback((creatorUserId: string) => {
    if (merchantUserIds.length === 0) return creatorUserId === userId;
    return merchantUserIds.includes(creatorUserId);
  }, [merchantUserIds, userId]);

  // Sync: void local trades whose server-side deals are cancelled/rejected/voided
  // This ensures computeFIFO never consumes stock for dead deals
  useEffect(() => {
    if (cancelledLocalTradeIds.size === 0 && cancelledDealIds.size === 0) return;
    let changed = false;
    const nextTrades = state.trades.map(tr => {
      if (tr.voided) return tr; // already voided
      // Check by linkedDealId
      if (tr.linkedDealId && cancelledDealIds.has(tr.linkedDealId) && !tr.voided) {
        changed = true;
        return { ...tr, voided: true };
      }
      // Check by local_trade reference in cancelled deal notes
      if (cancelledLocalTradeIds.has(tr.id) && !tr.voided) {
        changed = true;
        return { ...tr, voided: true };
      }
      return tr;
    });
    if (changed) {
      applyState({ ...state, trades: nextTrades });
    }
  }, [cancelledDealIds, cancelledLocalTradeIds, state, applyState]);

  // Reconcile local linked trade approval status with server-authoritative merchant deal status
  useEffect(() => {
    if (!allMerchantDeals.length || !state.trades.length) return;

    const mapDealStatusToTradeStatus = (status?: string): LinkedTradeStatus | undefined => {
      switch (status) {
        case 'pending':
          return 'pending_approval';
        case 'approved':
          return 'approved';
        case 'rejected':
          return 'rejected';
        case 'cancelled':
        case 'voided':
          return 'cancelled';
        default:
          return undefined;
      }
    };

    const dealsById = new Map(allMerchantDeals.map((deal) => [deal.id, deal]));
    let changed = false;

    const nextTrades = state.trades.map((tr) => {
      if (!tr.linkedDealId) return tr;

      const linkedDeal = dealsById.get(tr.linkedDealId);
      if (!linkedDeal) return tr;

      const nextApprovalStatus = mapDealStatusToTradeStatus(linkedDeal.status);
      if (!nextApprovalStatus || tr.approvalStatus === nextApprovalStatus) return tr;

      changed = true;
      return {
        ...tr,
        approvalStatus: nextApprovalStatus,
      };
    });

    if (changed) {
      applyState({
        ...state,
        trades: nextTrades,
      });
    }
  }, [allMerchantDeals, state, applyState]);

  const allTrades = useMemo(
    () => [...state.trades].sort((a, b) => comparePlacement({ ts: b.ts, orderNumber: b.exchangeOrderNumber, id: b.id }, { ts: a.ts, orderNumber: a.exchangeOrderNumber, id: a.id })),
    [state.trades],
  );
  // A day or period picked in the date filter is looked up across all time, not inside the month or range chips.
  const effectiveRange = dayFilter ? 'all' : settings.range;

  const list = useMemo(() => allTrades.filter(t => {
    if (!inRange(t.ts, effectiveRange)) return false;
    if (t.approvalStatus === 'cancelled' || t.voided) return false;
    if (t.linkedDealId && cancelledDealIds.has(t.linkedDealId)) return false;
    if (cancelledLocalTradeIds.has(t.id)) return false;
    if ((t.approvalStatus === 'pending_approval' || t.approvalStatus === 'approved' || t.approvalStatus === 'rejected') && !t.linkedDealId) {
      const matchedServerDeal = allMerchantDeals.some(d => parseDealMeta(d.notes).local_trade === t.id && isCreatorInMyMerchant(d.created_by) && d.status !== 'cancelled' && (d.status as string) !== 'voided');
      if (!matchedServerDeal) return false;
    }
    return true;
  }), [allTrades, effectiveRange, cancelledDealIds, cancelledLocalTradeIds, allMerchantDeals, isCreatorInMyMerchant]);
  const loanByTradeId = useMemo(() => {
    const m = new Map<string, CustomerLoan>();
    const deletedIds = new Set(state.deletedLoanIds || []);
    for (const loan of state.customerLoans || []) {
      if (loan.tradeId && !deletedIds.has(loan.id)) m.set(loan.tradeId, loan);
    }
    return m;
  }, [state.customerLoans, state.deletedLoanIds]);
  const loanedTradeIds = useMemo(() => new Set(loanByTradeId.keys()), [loanByTradeId]);

  // Groups customer ids that share a canonicalized name — imported orders can
  // mint a second Customer row for the same person when the raw exchange
  // counterparty text differs cosmetically (dash character, stray space, …).
  // Grouping here means picking one of the duplicates in the filter still
  // surfaces every order, instead of splitting them across two options.
  const customerIdsByCanonicalName = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const c of state.customers) {
      const key = canonicalizeName(c.name);
      const bucket = map.get(key);
      if (bucket) bucket.push(c.id); else map.set(key, [c.id]);
    }
    return map;
  }, [state.customers]);

  const buyerFilterGroup = useMemo(() => {
    if (!buyerFilter) return null;
    const selected = state.customers.find(c => c.id === buyerFilter);
    if (!selected) return new Set([buyerFilter]);
    return new Set(customerIdsByCanonicalName.get(canonicalizeName(selected.name)) ?? [buyerFilter]);
  }, [buyerFilter, state.customers, customerIdsByCanonicalName]);

  const orderRefs = useMemo(() => orderReferences(state.trades.filter(tr => !tr.voided)), [state.trades]);

  const filtered = useMemo(() => {
    return list.filter(t => {
      if (query) {
        const c = state.customers.find(x => x.id === t.customerId);
        const haystack = [fmtDate(t.ts), String(t.amountUSDT), String(t.sellPriceQAR), orderRefs.get(t.id) ?? '', t.exchangeOrderNumber ?? '', ...(c ? customerNameVariants(c) : [])].join(' ').toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      if (buyerFilterGroup && !buyerFilterGroup.has(t.customerId)) return false;
      if (dayFilter) {
        const d = new Date(t.ts);
        const dayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (dayKey < dayFilter || dayKey > (dayFilterTo || dayFilter)) return false;
      }
      return true;
    });
  }, [list, query, state.customers, buyerFilterGroup, dayFilter, dayFilterTo, orderRefs]);

  // Buyers who actually have orders in the current range — keeps the filter dropdown relevant.
  // Deduped by canonical name so a cosmetic-duplicate Customer row doesn't
  // show up as a second, separate option.
  const buyerFilterOptions = useMemo(() => {
    const ids = new Set(list.map(t => t.customerId).filter(Boolean));
    const seenNames = new Set<string>();
    const options: Customer[] = [];
    for (const c of state.customers) {
      if (!ids.has(c.id)) continue;
      const key = canonicalizeName(c.name);
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      options.push(c);
    }
    return sortByCustomerUsage(options);
  }, [list, state.customers, sortByCustomerUsage]);

  const clearOrderFilters = useCallback(() => {
    setBuyerFilter('');
    setDayFilter('');
    setDayFilterTo('');
  }, [setDayFilter, setDayFilterTo]);

  const hasActiveOrderFilters = Boolean(buyerFilter || dayFilter);

  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    months.add(currentMonthKey); // Always include current month

    allTrades.forEach(t => {
      if (t.approvalStatus === 'cancelled' || t.voided) return;
      if (t.linkedDealId && cancelledDealIds.has(t.linkedDealId)) return;
      if (cancelledLocalTradeIds.has(t.id)) return;
      const d = new Date(t.ts);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      months.add(key);
    });
    allMerchantDeals
      .filter(isDealVisible)
      .forEach(d => {
        const date = new Date(d.created_at);
        const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
        months.add(key);
      });
    allTransfers.forEach(tx => {
      const d = new Date(tx.created_at);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      months.add(key);
    });
    return Array.from(months).sort().reverse();
  }, [allTrades, allMerchantDeals, allTransfers, cancelledDealIds, cancelledLocalTradeIds, currentMonthKey]);

  const subFilteredMy = useMemo(() => {
    if (selectedMonth === 'all' || dayFilter) return filtered;
    return filtered.filter(tr => {
      const d = new Date(tr.ts);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      return key === selectedMonth;
    });
  }, [filtered, selectedMonth, dayFilter]);

  // ── Pagination ──
  const ORDERS_PER_PAGE = isMobile ? 10 : ordersPerPage;
  const totalOrderPages = Math.max(1, Math.ceil(subFilteredMy.length / ORDERS_PER_PAGE));
  // Reset page when filters change
  useEffect(() => { setOrdersPage(1); }, [selectedMonth, query, settings.range, dayFilter, dayFilterTo]);
  const paginatedOrders = useMemo(() => {
    // On mobile, show all orders (no pagination)
    if (isMobile) return subFilteredMy;
    const start = (ordersPage - 1) * ORDERS_PER_PAGE;
    return subFilteredMy.slice(start, start + ORDERS_PER_PAGE);
  }, [subFilteredMy, ordersPage, ORDERS_PER_PAGE, isMobile]);




  // URL-driven tab sync: read ?tab= and switch activeTab before focus
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam && ['my', 'incoming', 'outgoing', 'customers', 'usdt', 'deals', 'calendar'].includes(tabParam)) {
      setActiveTab((tabParam === 'deals' ? 'incoming' : tabParam) as 'my' | 'incoming' | 'outgoing' | 'customers' | 'usdt' | 'calendar');
      if (tabParam !== 'my' && tabParam !== 'customers' && tabParam !== 'usdt' && tabParam !== 'calendar') {
        setMerchantOrderEnabled(true);
      }
    }
  }, [searchParams]);

  // Focus and highlight targeted row after tab switch + data load
  useEffect(() => {
    const focusOrderId = searchParams.get('focusOrderId');
    const focusDealId = searchParams.get('focusDealId');
    const focusSettlementId = searchParams.get('focusSettlementId');
    const focusTransferId = searchParams.get('focusTransferId');
    const targetId = focusOrderId || focusDealId || focusSettlementId || focusTransferId;
    if (!targetId) return;
    // Delay to let tab content render
    const timer = window.setTimeout(() => {
      const selectors = [
        `#order-${targetId}`, `[data-order-id="${targetId}"]`,
        `#deal-${targetId}`, `[data-deal-id="${targetId}"]`,
        `#settlement-${targetId}`, `[data-settlement-id="${targetId}"]`,
        `#transfer-${targetId}`, `[data-transfer-id="${targetId}"]`,
      ];
      const found = focusElementBySelectors(selectors, 'ring-2 ring-primary/60 transition-shadow');
      if (!found) {
        window.setTimeout(() => {
          focusElementBySelectors(selectors, 'ring-2 ring-primary/60 transition-shadow');
        }, 800);
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchParams, activeTab, filtered.length, allMerchantDeals.length, allTransfers.length]);

  // Incoming: deals created by OTHER merchants in my relationships
  const partnerMerchantDeals = useMemo(
    () => allMerchantDeals.filter(d => !isCreatorInMyMerchant(d.created_by) && isDealVisible(d)),
    [allMerchantDeals, isCreatorInMyMerchant],
  );
  // Outgoing: deals I created (server-authoritative)
  const creatorMerchantDeals = useMemo(
    () => allMerchantDeals.filter(d => isCreatorInMyMerchant(d.created_by) && isDealVisible(d)),
    [allMerchantDeals, isCreatorInMyMerchant],
  );
  const filteredIncomingMerchantDeals = useMemo(
    () => partnerMerchantDeals.filter(d => inRange(new Date(d.created_at).getTime(), effectiveRange)),
    [partnerMerchantDeals, effectiveRange],
  );
  const filteredOutgoingMerchantDeals = useMemo(
    () => creatorMerchantDeals.filter(d => inRange(new Date(d.created_at).getTime(), effectiveRange)),
    [creatorMerchantDeals, effectiveRange],
  );

  const subFilteredInDeals = useMemo(() => {
    if (selectedMonth === 'all') return filteredIncomingMerchantDeals;
    return filteredIncomingMerchantDeals.filter(d => {
      const date = new Date(d.created_at);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      return key === selectedMonth;
    });
  }, [filteredIncomingMerchantDeals, selectedMonth]);

  const subFilteredOutDeals = useMemo(() => {
    if (selectedMonth === 'all') return filteredOutgoingMerchantDeals;
    return filteredOutgoingMerchantDeals.filter(d => {
      const date = new Date(d.created_at);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      return key === selectedMonth;
    });
  }, [filteredOutgoingMerchantDeals, selectedMonth]);

  /** Resolve avg buy for a deal — use metadata first, fallback to local FIFO trade calc */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const resolveDealAvgBuy = useCallback((deal: any, normalizedMeta?: Record<string, string>): number => {
    const meta = normalizedMeta ?? parseDealMeta(deal.notes);
    const metaAvg = Number(meta.avg_buy) || 0;
    if (metaAvg > 0) return metaAvg;
    // Fallback: find local trade linked to this deal and use FIFO calc
    const localTradeId = meta.local_trade;
    if (localTradeId && derived) {
      const c = derived.tradeCalc.get(localTradeId);
      if (c?.ok) return c.avgBuyQAR;
      // Check manual buy price on local trade
      const localTrade = state.trades.find(t => t.id === localTradeId);
      if (localTrade?.manualBuyPrice && localTrade.manualBuyPrice > 0) return localTrade.manualBuyPrice;
    }
    return 0;
  }, [derived, state.trades]);

  const resolveLinkedOutgoingDeal = useCallback((tr: Trade): MerchantDeal | null => {
    if (tr.linkedDealId) {
      const byId = allMerchantDeals.find(d => d.id === tr.linkedDealId);
      if (byId) return byId as MerchantDeal;
    }
    const byLocalTrade = allMerchantDeals.find(d => (
      isCreatorInMyMerchant(d.created_by) &&
      parseDealMeta(d.notes).local_trade === tr.id
    ));
    return (byLocalTrade as MerchantDeal) || null;
  }, [allMerchantDeals, isCreatorInMyMerchant]);

  // ── One rule for a sale's profit everywhere on this page (and the dashboard):
  // the sale's own net, minus what each live partner deal on it gives the partner.
  const saleNetOf = useCallback((tr: Trade): number => {
    const c = derived.tradeCalc.get(tr.id);
    if (c?.ok) return c.netQAR;
    return tr.manualBuyPrice ? tr.amountUSDT * tr.sellPriceQAR - tr.amountUSDT * tr.manualBuyPrice - tr.feeQAR : NaN;
  }, [derived]);
  const partnerNetsOfSale = useCallback((tr: Trade): number[] => allMerchantDeals
    .filter(d => (d.id === tr.linkedDealId || parseDealMeta(d.notes).local_trade === tr.id) && isCreatorInMyMerchant(d.created_by) && isDealVisible(d))
    .map(d => {
      const row = buildDealRowModel({ deal: d, perspective: 'outgoing', myMerchantId: merchantProfile?.merchant_id, locale: 'en', resolveAvgBuy: resolveDealAvgBuy, agreements: allAgreements });
      return row.fullNet != null && row.myNet != null ? row.fullNet - row.myNet : 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [allMerchantDeals, isCreatorInMyMerchant, merchantProfile?.merchant_id, resolveDealAvgBuy, allAgreements]);
  /** The sale's net before sharing (falls back to its deal's figure) and my share of it. */
  const saleProfit = useCallback((tr: Trade, fallbackNet?: number | null): { rawNet: number; net: number } => {
    const own = saleNetOf(tr);
    const rawNet = Number.isFinite(own) ? own : (fallbackNet ?? NaN);
    const linked = !!(tr.agreementFamily || tr.linkedDealId || tr.linkedRelId);
    return { rawNet, net: myNetOfSale({ saleNet: rawNet, linked, merchantPct: tr.merchantPct, partnerNets: partnerNetsOfSale(tr) }) };
  }, [saleNetOf, partnerNetsOfSale]);

  // Every listed order counts, a shared one with only my share of its profit,
  // so these totals match the list and the dashboard.
  const myKpi = useMemo(() => {
    let qty = 0, vol = 0, netVal = 0, egpTotal = 0, hasEgp = false;
    for (const tr of subFilteredMy) {
      qty += tr.amountUSDT;
      vol += tr.amountUSDT * tr.sellPriceQAR;
      const { net } = saleProfit(tr);
      if (Number.isFinite(net)) netVal += net;
      if (tr.originalFiat === 'EGP') {
        hasEgp = true;
        egpTotal += tr.originalFiatAmount ?? 0;
      }
    }
    return { count: subFilteredMy.length, qty, vol, net: netVal, egpTotal: hasEgp ? egpTotal : null };
  }, [subFilteredMy, saleProfit]);

  const portalUsernameFor = useCallback((c: ListedCustomer): string => {
    if (c.source === 'connected') return c.portalUsername || '';
    const userId = portalLinks.get(c.id);
    return userId ? connectedCustomers.find(x => x.customerUserId === userId)?.portalUsername || '' : '';
  }, [connectedCustomers, portalLinks]);

  const [buyerShowAll, setBuyerShowAll] = useState(false);
  const buyerShellRef = useRef<HTMLDivElement>(null);
  const filteredCustomers = useMemo(() => {
    const q = normalizeName(buyerName);
    if (!q || buyerShowAll) return allBuyerOptions;
    return allBuyerOptions.filter(
      c => customerNameVariants(c).some(v => normalizeName(v).includes(q))
        || c.phone.includes(buyerName)
        || portalUsernameFor(c).toLowerCase().includes(buyerName.trim().toLowerCase()),
    );
  }, [allBuyerOptions, buyerName, buyerShowAll, portalUsernameFor]);

  const assertPreviewQuantityInvariant = useCallback((qty: number) => {
    let expectedQty = qty;
    if (saleEntryMode === 'price_vol') {
      const rawAmount = Number(saleAmount);
      const sell = Number(saleSell);
      expectedQty = saleMode !== 'USDT' ? (sell > 0 ? rawAmount / sell : 0) : rawAmount;
    } else {
      expectedQty = Number(saleUsdtQty);
    }
    if (Number.isFinite(expectedQty) && Number.isFinite(qty) && Math.abs(expectedQty - qty) > 1e-6) {
      throw new Error(`Quantity invariant violated: expected ${expectedQty}, got ${qty}`);
    }
  }, [saleEntryMode, saleMode, saleAmount, saleSell, saleUsdtQty]);

  // Sale preview computation
  const salePreview = useMemo(() => {
    const ts = new Date(saleDate).getTime();
    const amountUSDT = saleDraft.quantityUsdt;
    const sell = saleDraft.sellPriceQar;
    const fee = saleDraft.feeQar;

    if (!(amountUSDT > 0) || !(sell > 0) || !Number.isFinite(ts)) return null;
    assertPreviewQuantityInvariant(amountUSDT);
    if (priceMode === 'manual') {
      const buyP = parseFloat(manualBuyPrice) || 0;
      const rev = saleDraft.revenueQar;
      const cost = amountUSDT * buyP;
      const net = rev - cost - fee;
      return {
        qty: amountUSDT,
        revenue: rev,
        avgBuy: buyP,
        cost,
        net,
        fifoComplete: true,
        coveredQty: amountUSDT,
        uncoveredQty: 0,
        consumed: [],
      };
    }
    const tmpTrade: Trade = {
      id: '__preview__',
      ts,
      inputMode: 'USDT',
      amountUSDT,
      sellPriceQAR: sell,
      feeQAR: fee,
      note: '',
      voided: false,
      usesStock: true,
      revisions: [],
      customerId: '',
      linkedRelId: merchantOrderEnabled && linkedRelId ? linkedRelId : undefined,
      linkedMerchantId: merchantOrderEnabled && linkedCounterpartyId ? linkedCounterpartyId : undefined,
    };
    const calc = computeFIFO(state.batches, [...state.trades, tmpTrade], state.usdtTransfers).tradeCalc.get('__preview__');
    assertPreviewQuantityInvariant(amountUSDT);
    const rev = saleDraft.revenueQar;
    const cost = calc?.totalCost || 0;
    const coveredQty = calc?.coveredQty || 0;
    const uncoveredQty = Math.max(0, amountUSDT - coveredQty);
    const net = calc?.ok ? rev - cost - fee : NaN;
    return {
      qty: amountUSDT,
      revenue: rev,
      avgBuy: calc?.ok ? calc.avgBuyQAR : NaN,
      cost: calc?.ok ? cost : NaN,
      net,
      fifoComplete: !!calc?.ok,
      coveredQty,
      uncoveredQty,
      consumed: (calc?.slices || []).map((slice) => {
        const batch = state.batches.find(b => b.id === slice.batchId);
        return {
          layerId: slice.batchId,
          qty: slice.qty,
          buyPrice: batch?.buyPriceQAR || 0,
          cost: slice.cost,
        };
      }),
    };
  }, [saleDate, saleDraft, priceMode, manualBuyPrice, state.batches, state.trades, merchantOrderEnabled, linkedRelId, linkedCounterpartyId, assertPreviewQuantityInvariant]);
  // A P2P order paid in another currency (EGP) is sold at a QAR/USDT rate, so the buyer's real conversion
  // is the exchange's fiat price per USDT divided by that QAR rate: 54 EGP/USDT at 3.83 QAR/USDT is 14.10 EGP per QAR.
  // A manual order keeps no exchange price to divide, so for a merchant selling in EGP the preview uses the
  // live P2P market rate instead and shows the QAR price per USDT it implies.
  const [marketQarToEgp, setMarketQarToEgp] = useState<number | null>(null);
  useEffect(() => {
    if (baseFiat !== 'EGP') return;
    let alive = true;
    getP2PRates().then(r => { if (alive && r?.qarToEgp > 0) setMarketQarToEgp(r.qarToEgp); }).catch(() => {});
    return () => { alive = false; };
  }, [baseFiat]);

  const fiatConversion = useMemo(() => {
    if (pendingImport?.kind === 'order' && pendingImport.originalFiat && pendingImport.originalFiat !== baseFiat) {
      const rate = fiatPerQar({
        fiatPricePerUsdt: pendingImport.originalFiatPriceUSDT,
        sellQarPerUsdt: saleDraft.sellPriceQar,
        fiatTotal: pendingImport.originalFiatAmount,
        qarRevenue: salePreview?.revenue,
      });
      return rate ? { fiat: pendingImport.originalFiat, rate, market: false, impliedQarPerUsdt: null as number | null } : null;
    }
    if (baseFiat === 'EGP' && marketQarToEgp && saleDraft.sellPriceQar > 0) {
      return { fiat: 'EGP', rate: marketQarToEgp, market: true, impliedQarPerUsdt: saleDraft.sellPriceQar / marketQarToEgp };
    }
    return null;
  }, [pendingImport, baseFiat, marketQarToEgp, saleDraft.sellPriceQar, salePreview]);

  const saleFifoPreview = salePreview;
  const manualSellPrice = saleSell;

  /**
   * Per-leg preview for a split sale: salePreview above already reflects
   * the "stays on this order" remainder (saleDraft.quantityUsdt is that
   * remainder once split is open), but the merchant also needs to see what
   * the split-off leg looks like — its own qty, avg buy, revenue, and net
   * at its own (possibly different) sell price — before submitting. Both
   * legs are FIFO-calculated in one computeFIFO pass, in the same order
   * they'll actually be saved in, so the split leg's avg buy correctly
   * reflects stock already spoken for by the remainder leg.
   */
  const newSaleSplitPreview = useMemo(() => {
    if (!newSaleSplitOpen) return null;
    const splitAmount = Number(newSaleSplitAmount);
    if (!(splitAmount > 0)) return null;
    const ts = new Date(saleDate).getTime();
    // Computed directly off the anchor, never off the live Amount field --
    // that field only mirrors the remainder when its own onChange fires, so
    // reading it back here went stale the moment the split checkbox was
    // toggled on (before any field had a chance to sync) or the USDT/QAR
    // mode was switched, leaving both preview legs showing the full total.
    const remainderQty = Math.max(0, newSaleSplitAnchorTotal - splitAmount);
    const splitSell = parseFloat(newSaleSplitSellPrice) || saleDraft.sellPriceQar;
    if (!(remainderQty >= 0) || !(splitSell > 0) || !Number.isFinite(ts)) return null;

    const remainderTrade: Trade = {
      id: '__preview_remainder__', ts, inputMode: 'USDT', amountUSDT: remainderQty,
      sellPriceQAR: saleDraft.sellPriceQar, feeQAR: 0, note: '', voided: false,
      usesStock: true, revisions: [], customerId: '',
    };
    const splitTrade: Trade = {
      id: '__preview_split__', ts, inputMode: 'USDT', amountUSDT: splitAmount,
      sellPriceQAR: splitSell, feeQAR: 0, note: '', voided: false,
      usesStock: true, revisions: [], customerId: '',
    };
    const tradeCalc = computeFIFO(state.batches, [...state.trades, remainderTrade, splitTrade], state.usdtTransfers).tradeCalc;

    const legFor = (trade: Trade) => {
      const calc = tradeCalc.get(trade.id);
      const revenue = trade.amountUSDT * trade.sellPriceQAR;
      const cost = calc?.totalCost || 0;
      return {
        qty: trade.amountUSDT,
        sell: trade.sellPriceQAR,
        revenue,
        avgBuy: calc?.ok ? calc.avgBuyQAR : NaN,
        net: calc?.ok ? revenue - cost : NaN,
        fifoComplete: !!calc?.ok,
      };
    };
    return { remainder: legFor(remainderTrade), split: legFor(splitTrade) };
  }, [newSaleSplitOpen, newSaleSplitAmount, newSaleSplitAnchorTotal, newSaleSplitSellPrice, saleDate, saleDraft, state.batches, state.trades]);

  // ─── Two-customer split window (new sale) ──────────────────────────
  // The first customer keeps the original order: their quantity is mirrored
  // into the main quantity field so every existing preview and the save path
  // keep reading the same place. The second customer's side lives in the
  // newSaleSplit* state. Both sides expose the same loan and cash options.
  const splitPanelOptions = useMemo<SplitPanelOption[]>(() => allBuyerOptions.map(c => ({
    id: c.source === 'connected' ? c.customerUserId : c.id,
    name: c.name,
    nameEn: 'nameEn' in c ? c.nameEn : undefined,
    nameAr: 'nameAr' in c ? c.nameAr : undefined,
    phone: c.phone,
    badge: portalUsernameFor(c) ? `@${portalUsernameFor(c)}` : c.source === 'connected' ? 'Connected customer' : undefined,
  })), [allBuyerOptions, portalUsernameFor]);

  const splitCashAccounts = useMemo(() => activeAccounts.map(a => ({
    id: a.id, name: a.name, type: a.type, balance: accountBalances.get(a.id) ?? 0,
  })), [activeAccounts, accountBalances]);

  const splitQtyANum = Number(newSaleSplitQtyA) || 0;
  const splitQtyBNum = Number(newSaleSplitAmount) || 0;
  const splitPriceANum = Number(saleSell) || 0;
  const splitPriceBNum = Number(newSaleSplitSellPrice) || 0;

  const setSplitHalves = (qtyA: string, qtyB: string) => {
    setNewSaleSplitQtyA(qtyA);
    setNewSaleSplitAmount(qtyB);
    setQuantityFieldForMode(Number(qtyA) || 0);
  };

  const toggleNewSaleSplit = (checked: boolean) => {
    if (!checked) {
      // Back to a single order: the whole amount returns to the main field.
      setQuantityFieldForMode(newSaleSplitAnchorTotal);
      resetNewSaleSplit();
      return;
    }
    // A split always allocates exactly the order's own USDT: for an exchange
    // order that is what is still unregistered, whatever the quantity field
    // currently says.
    const importedRemaining = pendingImport?.kind === 'order' ? pendingImport.remainingUsdt ?? 0 : 0;
    const anchor = importedRemaining > 0 ? importedRemaining : saleDraft.quantityUsdt || 0;
    const price = saleDraft.sellPriceQar || 0;
    // A total-received or markup entry derives the price from the quantity,
    // so halving the quantity would silently change the price. Fix the price
    // first and enter by price from here on.
    if (saleEntryMode === 'qty_total' || saleEntryMode === 'qty_markup') {
      if (price > 0) setSaleSell(String(Number(price.toFixed(4))));
      setSaleEntryMode('qty_price');
    }
    const [a, b] = evenSplit(anchor);
    setNewSaleSplitOpen(true);
    setNewSaleSplitAnchorTotal(anchor);
    setNewSaleSplitCustomerId('');
    setNewSaleSplitCustomerText('');
    setNewSaleSplitSellPrice(price > 0 ? String(Number(price.toFixed(4))) : saleSell);
    setNewSaleSplitIsLoan(false);
    setNewSaleSplitCashMode(defaultSaleAccountId ? 'full' : 'none');
    setNewSaleSplitCashAmount(defaultSaleAccountId ? String(round2(b * (price || 0))) : '');
    setNewSaleSplitCashAccountId(defaultSaleAccountId);
    setNewSaleSplitQtyA(a);
    setNewSaleSplitAmount(b);
    if (saleEntryMode === 'qty_total' || saleEntryMode === 'qty_markup') setSaleUsdtQty(a);
    else setQuantityFieldForMode(Number(a) || 0);
  };

  const setSplitPriceA = (value: string) => {
    setSaleSell(value);
    // Entering a fiat amount: the quantity must not move when the price does.
    const price = Number(value) || 0;
    if (saleEntryMode === 'price_vol' && saleMode !== 'USDT' && price > 0 && splitQtyANum > 0) {
      setSaleAmount(String(round2(splitQtyANum * price)));
    }
  };

  const cashDefaults = (mode: SplitCashMode, revenue: number, accountId: string) => {
    const first = eligibleDefaultAccounts(state, baseFiat)[0];
    return {
      amount: mode === 'full' ? String(round2(revenue)) : '',
      accountId: mode === 'none' ? '' : (accountId || defaultSaleAccountId || first?.id || ''),
    };
  };

  const splitLegA: SplitLegState = {
    buyerText: buyerName, buyerId: saleBuyerId, qty: newSaleSplitQtyA, sellPrice: saleSell,
    isLoan: isLoanSale, cashMode: cashDepositMode, cashAmount: cashDepositAmount, cashAccountId: cashDepositAccountId,
  };
  const splitLegB: SplitLegState = {
    buyerText: newSaleSplitCustomerText, buyerId: newSaleSplitCustomerId, qty: newSaleSplitAmount, sellPrice: newSaleSplitSellPrice,
    isLoan: newSaleSplitIsLoan, cashMode: newSaleSplitCashMode, cashAmount: newSaleSplitCashAmount, cashAccountId: newSaleSplitCashAccountId,
  };
  const splitHandlerA: SplitLegHandlers = {
    onBuyerText: v => { setBuyerName(v); setBuyerId(''); },
    onBuyerPick: o => { setBuyerName(o.name); setBuyerId(o.id); },
    onQty: v => { setSplitHalves(v, otherHalf(newSaleSplitAnchorTotal, v)); },
    onSellPrice: setSplitPriceA,
    onLoan: setIsLoanSale,
    onCashMode: mode => {
      const d = cashDefaults(mode, splitQtyANum * splitPriceANum, cashDepositAccountId);
      setCashDepositMode(mode); setCashDepositAmount(d.amount); setCashDepositAccountId(d.accountId);
    },
    onCashAmount: setCashDepositAmount,
    onCashAccount: setCashDepositAccountId,
  };
  const splitHandlerB: SplitLegHandlers = {
    onBuyerText: v => { setNewSaleSplitCustomerText(v); setNewSaleSplitCustomerId(''); },
    onBuyerPick: o => { setNewSaleSplitCustomerText(o.name); setNewSaleSplitCustomerId(o.id); },
    onQty: v => { setSplitHalves(otherHalf(newSaleSplitAnchorTotal, v), v); },
    onSellPrice: setNewSaleSplitSellPrice,
    onLoan: setNewSaleSplitIsLoan,
    onCashMode: mode => {
      const d = cashDefaults(mode, splitQtyBNum * splitPriceBNum, newSaleSplitCashAccountId);
      setNewSaleSplitCashMode(mode); setNewSaleSplitCashAmount(d.amount); setNewSaleSplitCashAccountId(d.accountId);
    },
    onCashAmount: setNewSaleSplitCashAmount,
    onCashAccount: setNewSaleSplitCashAccountId,
  };
  const evenNewSaleSplit = () => {
    const [a, b] = evenSplit(newSaleSplitAnchorTotal);
    setSplitHalves(a, b);
  };
  const swapNewSaleSplitCustomers = () => {
    const aText = buyerName; const aId = buyerId;
    setBuyerName(newSaleSplitCustomerText); setBuyerId(newSaleSplitCustomerId);
    setNewSaleSplitCustomerText(aText); setNewSaleSplitCustomerId(aId);
  };
  const newSaleSplitError = !newSaleSplitOpen ? null : validateSplitPlan({
    total: newSaleSplitAnchorTotal, qtyA: splitQtyANum, qtyB: splitQtyBNum, priceA: splitPriceANum, priceB: splitPriceBNum,
    hasBuyerA: canSaveOrderBuyer(allBuyerOptions, buyerName, buyerId), hasBuyerB: canSaveOrderBuyer(allBuyerOptions, newSaleSplitCustomerText, newSaleSplitCustomerId),
    sameBuyer: (!!saleBuyerId && saleBuyerId === newSaleSplitCustomerId)
      || (!!buyerName.trim() && buyerName.trim().toLowerCase() === newSaleSplitCustomerText.trim().toLowerCase()),
  });

  // Both split legs accept typed names and save their buyers with the order.
  const resolveSplitParty = (pickedId: string, typedText: string, customersIn: Customer[]): { id: string; customers: Customer[] } =>
    materializeOrderBuyer(allBuyerOptions, typedText, pickedId, customersIn);

  const fifoDisplayUnitCost = useMemo(() => {
    if (priceMode !== 'fifo' || !saleFifoPreview) return null;
    if ((saleFifoPreview.coveredQty || 0) <= 0) return null;
    return saleFifoPreview.cost / saleFifoPreview.coveredQty;
  }, [priceMode, saleFifoPreview]);

  // Allocation preview for selected template
  const allocationPreview = useMemo(() => {
    if (!selectedTemplateId || !salePreview) return null;
    if (!Number.isFinite(salePreview.net)) {
      return {
        incomplete: true as const,
        coveredQty: salePreview.coveredQty || 0,
        uncoveredQty: salePreview.uncoveredQty || 0,
      };
    }
    const tmpl = AGREEMENT_TEMPLATES.find(t => t.id === selectedTemplateId);
    if (!tmpl) return null;
    const partnerPct = tmpl.defaults.counterparty_share_pct ?? tmpl.defaults.partner_ratio ?? 0;
    const merchantPct = 100 - partnerPct;
    const rel = relationships.find(r => r.id === linkedRelId);

    if (tmpl.family === 'profit_share') {
      // Profit Share: based on net profit
      const base = Number.isFinite(salePreview.net) ? salePreview.net : 0;
      const partnerAmount = (base * partnerPct) / 100;
      const merchantAmount = base - partnerAmount;
      return {
        partnerPct, merchantPct, partnerAmount, merchantAmount,
        base, baseLabel: 'net_profit' as const,
        revenue: salePreview.revenue,
        fifoCost: Number.isFinite(salePreview.cost) ? salePreview.cost : null,
        counterpartyName: rel?.counterparty?.display_name || t('partner'),
      };
    } else {
      // Sales Deal: based on net profit (same as profit share)
      const base = Number.isFinite(salePreview.net) ? salePreview.net : 0;
      const partnerAmount = (base * partnerPct) / 100;
      const merchantAmount = base - partnerAmount;
      return {
        partnerPct, merchantPct, partnerAmount, merchantAmount,
        base, baseLabel: 'net_profit' as const,
        revenue: salePreview.revenue,
        fifoCost: Number.isFinite(salePreview.cost) ? salePreview.cost : null,
        counterpartyName: rel?.counterparty?.display_name || t('partner'),
      };
    }
  }, [selectedTemplateId, salePreview, linkedRelId, relationships, t]);

  const isCapitalTransfer = selectedTemplateId === 'capital_transfer';
  const submitCapitalTransfer = useSubmitCapitalTransfer();
  const mobileInputStyle = isMobile ? { fontSize: 15, minHeight: 38 } : undefined;
  const mobileActionStyle = isMobile ? { minHeight: 34, fontSize: 10, padding: '4px 6px' } : undefined;
  const mobileDialogContentStyle = isMobile
    ? {
        maxWidth: '96vw',
        width: '96vw',
        maxHeight: '92dvh',
        overflowY: 'auto' as const,
        borderRadius: 12,
        padding: 14,
        paddingBottom: 'max(14px, env(safe-area-inset-bottom, 0px))',
      }
    : undefined;
  const mobileDialogFooterStyle = isMobile
    ? { gap: 8, flexDirection: 'column-reverse' as const, alignItems: 'stretch' as const }
    : undefined;

  const handleCapitalTransfer = async () => {
    if (!linkedRelId) { toast.error(t('selectPartnerFirst')); return; }
    if (!transferAmount) { toast.error(t('amountCostRequired')); return; }
    try {
      await submitCapitalTransfer.mutateAsync({
        relationship_id: linkedRelId,
        direction: transferDirection,
        amount: parseFloat(transferAmount),
        cost_basis: 0,
        note: transferNote || undefined,
      });
      toast.success(t('capitalTransferSubmitted') || 'Capital transfer submitted');
      setTransferAmount('');
      setTransferCostBasis('');
      setTransferNote('');
      setTransferDirection('lender_to_operator');
      setSelectedTemplateId(null);
      setMerchantOrderEnabled(false);
      reloadMerchantData();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const ensureCustomer = (name: string, phone = '', tier = 'C') => {
    const nm = normalizeBuyerName(name);
    if (!isMeaningfulBuyerName(nm)) return { id: '', customers: state.customers, trades: state.trades, customerLoans: state.customerLoans };
    // Prefer an existing local customer over a connected-portal match: a
    // buyer who already has trades/loans recorded under a local id must
    // keep landing on that same id once they also connect their portal
    // account, otherwise every new sale after that point starts a second,
    // disconnected identity (keyed by their connectedCustomerId) that the
    // buyer's own statement link never covers -- their order history then
    // silently splits across two ids with no error anywhere.
    // Matched against every name variant, not just the legacy `name`: a buyer
    // with both an English and an Arabic name on file must resolve to the same
    // record whichever one the merchant typed here.
    const target = normalizeName(nm);
    const existing = state.customers.find(c => customerNameVariants(c).some(v => normalizeName(v) === target));
    if (existing) {
      // A duplicate created before this local-first priority landed (e.g. a
      // connected-portal id materialized here on an earlier sale) is folded
      // into the existing local record so the buyer stops splitting across
      // two customer rows with two separate Loaned/Repaid/Outstanding totals.
      const duplicate = state.customers.find(c => c.id !== existing.id && customerNameVariants(c).some(v => normalizeName(v) === target));
      if (duplicate) {
        const merged = mergeCustomerRecords(
          { customers: state.customers, trades: state.trades, customerLoans: state.customerLoans },
          duplicate.id,
          existing.id,
        );
        return { id: existing.id, ...merged };
      }
      return { id: existing.id, customers: state.customers, trades: state.trades, customerLoans: state.customerLoans };
    }
    const connected = connectedCustomers.find(c => customerNameVariants(c).some(v => normalizeName(v) === target));
    if (connected) {
      const materialized = materializeListedCustomer(connected, state.customers);
      return { id: materialized.id, customers: materialized.customers, trades: state.trades, customerLoans: state.customerLoans };
    }
    if (!isFullBuyerName(nm)) return { id: '', customers: state.customers, trades: state.trades, customerLoans: state.customerLoans };
    const nextCustomer: Customer = { id: uid(), name: nm, phone, tier, dailyLimitUSDT: 0, notes: '', createdAt: Date.now() };
    return { id: nextCustomer.id, customers: [...state.customers, nextCustomer], trades: state.trades, customerLoans: state.customerLoans };
  };

  const addBuyerFromModal = () => {
    if (!newBuyerName.trim()) return;
    const created = ensureCustomer(newBuyerName, newBuyerPhone, newBuyerTier);
    if (!created.id) { toast.error(t('buyerFullNameRequired')); return; }
    applyState({ ...state, customers: created.customers, trades: created.trades, customerLoans: created.customerLoans, deletedCustomerIds: created.deletedCustomerIds ?? state.deletedCustomerIds });
    setBuyerName(newBuyerName.trim());
    setBuyerId(created.id);
    setBuyerMenuOpen(false);
    setAddBuyerOpen(false);
    setNewBuyerName(''); setNewBuyerPhone(''); setNewBuyerTier('C');
  };

  const isUuidLike = (value: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.trim());

  // Which portal account a trade belongs in: the trade's own explicit link,
  // else the link of its customer record (or any record of the same buyer).
  const resolveMirrorCustomerUserId = useCallback((trade: Trade) => {
    const customerUserId = resolveTradePortalUserId(trade, state.customers, portalLinks);
    if (!customerUserId) return null;
    const connectedCustomer = connectedCustomers.find(c => c.customerUserId === customerUserId);
    if (!connectedCustomer) return null;
    return { customerUserId, displayName: connectedCustomer.name };
  }, [connectedCustomers, portalLinks, state.customers]);

  // Helper: apply cash deposit to state if enabled
  const applyCashDeposit = (nextState: TrackerState, sell: number, amountUSDT: number, tradeId?: string): TrackerState => {
    return applyOrderCashDeposit({
      nextState,
      cashDepositMode,
      cashDepositAmountRaw: cashDepositAmount,
      cashDepositAccountId,
      sell,
      amountUSDT,
      tradeId,
      baseFiatCurrency: baseFiat,
      note: `${t('saleProceeds')}: ${fmtU(amountUSDT)} ${localCur('USDT', t.lang)} @ ${fmtP(sell)}`,
      alreadyCreditedByBank: skipBankCredit,
    });
  };

  // Helper: show rich sale confirmation toast
  const showSaleToast = (opts: {
    amountUSDT: number;
    sell: number;
    net?: number;
    partnerName?: string;
    isApproval?: boolean;
  }) => {
    const { amountUSDT, sell, net, partnerName, isApproval } = opts;
    const revenue = amountUSDT * sell;
    const depositAmt = skipBankCredit ? 0 : cashDepositMode === 'full'
      ? revenue
      : cashDepositMode === 'partial' ? Math.min(parseFloat(cashDepositAmount) || 0, revenue) : 0;
    const depositAccName = cashDepositMode !== 'none'
      ? state.cashAccounts?.find(a => a.id === cashDepositAccountId)?.name || t('cashWallet')
      : null;
    const title = isApproval ? t('tradeSentForApproval') : t('saleRecorded');
    const isRTL = t.isRTL;

    toast.success(title, {
      duration: 5000,
      description: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
            <span style={{ opacity: 0.7, fontSize: 11 }}>{fmtU(amountUSDT)} {localCur('USDT', t.lang)} @ {fmtP(sell)}</span>
            <span style={{ fontWeight: 600, fontSize: 12 }}>{fmtC(revenue)}</span>
          </div>
          {Number.isFinite(net) && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
              <span style={{ opacity: 0.7, fontSize: 11 }}>{t('netProfitLabel')}</span>
              <span style={{ fontWeight: 600, fontSize: 12, color: (net as number) >= 0 ? 'var(--good)' : 'var(--bad)' }}>
                {fmtC(net as number)}
              </span>
            </div>
          )}
          {depositAmt > 0 && depositAccName && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, borderTop: '1px solid var(--line)', paddingTop: 4, marginTop: 2 }}>
              <span style={{ opacity: 0.7, fontSize: 11 }}>💵 {t('cashDeposited')} → {depositAccName}</span>
              <span style={{ fontWeight: 600, fontSize: 12, color: 'var(--good)' }}>+{fmtC(depositAmt)}</span>
            </div>
          )}
          {partnerName && (
            <div style={{ opacity: 0.7, fontSize: 11, marginTop: 2 }}>
              🤝 {partnerName}
            </div>
          )}
        </div>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ) as any,
    });
  };

  // ─── Sync helper: mirror a trade into the buyer's customer portal ──
  // Idempotent per trade (customer_orders.source_trade_id), see
  // features/customers/portal-order-sync.ts. `backfill` keeps the buyer's
  // notifications quiet for trades that are not brand new.
  const syncTradeToCustomerOrders = useCallback(async (trade: Trade, backfill = false): Promise<Trade['mirrorStatus']> => {
    if (!merchantProfile?.merchant_id) return 'failed';
    const resolved = resolveMirrorCustomerUserId(trade);
    return syncTradeToPortal({
      trade,
      merchantId: merchantProfile.merchant_id,
      customerUserId: resolved?.customerUserId ?? null,
      baseFiatCurrency: settings.baseFiatCurrency || 'QAR',
      backfill,
    });
  }, [merchantProfile?.merchant_id, resolveMirrorCustomerUserId, settings.baseFiatCurrency]);

  // A just-recorded trade: mirrored live (the buyer gets the "recorded your
  // order" notification), then its outcome is stored on the trade.
  const syncNewTradeLive = async (trade: Trade) => {
    if (!AUTO_MIRROR_TRADES_TO_PORTAL) return;
    const status = await syncTradeToCustomerOrders(trade);
    const signature = portalSignature(trade, trade.connectedCustomerId ?? null);
    const latest = latestStateRef.current;
    if (!latest.trades.some(tr => tr.id === trade.id)) return;
    const next = {
      ...latest,
      trades: latest.trades.map(tr => (tr.id === trade.id ? { ...tr, mirrorStatus: status, mirrorSignature: signature } : tr)),
    };
    latestStateRef.current = next;
    applyState(next);
  };

  // Only links the merchant made explicitly (created login, server-side
  // link, record materialized from the portal account) -- never a bare name
  // match -- are trusted to expose loan statements automatically. A
  // name-matched buyer gets them when the merchant presses Sync to portal.
  const explicitPortalLinks = useMemo(
    () => resolveCustomerPortalLinks(state.customers, connectedCustomers, { nameFallback: false }),
    [state.customers, connectedCustomers],
  );
  const statementLinkAttemptsRef = useRef(new Set<string>());
  useEffect(() => {
    if (!userId || !connectedCustomersFetched) return;
    const pending = new Map<string, { customerId: string; customerUserId: string; currencies: Set<string> }>();
    for (const loan of state.customerLoans || []) {
      const customerUserId = resolveCustomerPortalUserId(state.customers, explicitPortalLinks, loan.customerId);
      if (!customerUserId || !loan.currency) continue;
      const attemptKey = `${loan.customerId}|${customerUserId}|${loan.currency}`;
      if (statementLinkAttemptsRef.current.has(attemptKey)) continue;
      statementLinkAttemptsRef.current.add(attemptKey);
      const entry = pending.get(loan.customerId) ?? { customerId: loan.customerId, customerUserId, currencies: new Set<string>() };
      entry.currencies.add(loan.currency);
      pending.set(loan.customerId, entry);
    }
    for (const entry of pending.values()) {
      ensureStatementLinks({
        merchantUserId: userId,
        customerId: entry.customerId,
        customerIdGroup: customerIdGroup(state.customers, entry.customerId),
        customerUserId: entry.customerUserId,
        currencies: entry.currencies,
      }).catch(err => console.warn('Could not attach loan statement to customer portal', err));
    }

    // A buyer with sales but no loans still needs a link for their orders to
    // reach the portal history; it is only created when no link exists yet.
    const loanBuyerIds = new Set((state.customerLoans || []).map(l => l.customerId));
    const baseCurrency = settings.baseFiatCurrency || 'QAR';
    const salesOnly = new Map<string, string>();
    for (const trade of state.trades || []) {
      if (!trade.customerId || trade.voided || trade.agreementFamily === 'capital_transfer') continue;
      if (loanBuyerIds.has(trade.customerId) || salesOnly.has(trade.customerId)) continue;
      const customerUserId = resolveCustomerPortalUserId(state.customers, explicitPortalLinks, trade.customerId);
      if (!customerUserId) continue;
      const attemptKey = `${trade.customerId}|${customerUserId}|sales`;
      if (statementLinkAttemptsRef.current.has(attemptKey)) continue;
      statementLinkAttemptsRef.current.add(attemptKey);
      salesOnly.set(trade.customerId, customerUserId);
    }
    for (const [customerId, customerUserId] of salesOnly) {
      ensureStatementLinks({
        merchantUserId: userId,
        customerId,
        customerIdGroup: customerIdGroup(state.customers, customerId),
        customerUserId,
        currencies: [baseCurrency],
        skipIfAnyLink: true,
      }).catch(err => console.warn('Could not link sales to customer portal', err));
    }
  }, [userId, connectedCustomersFetched, state.customerLoans, state.trades, state.customers, explicitPortalLinks, settings.baseFiatCurrency]);

  useEffect(() => {
    if (!merchantProfile?.merchant_id) return;
    if (!AUTO_MIRROR_TRADES_TO_PORTAL) return;
    if (state.trades.length === 0) return;
    // Until the connections have loaded every trade looks unconnected, and
    // that verdict would be persisted as terminal.
    if (!connectedCustomersFetched) return;

    let cancelled = false;

    const restoreMissingMirrors = async () => {
      let mirroredCount = 0;
      const results: Record<string, { status: Trade['mirrorStatus']; signature: string }> = {};

      for (const trade of state.trades) {
        if (cancelled) return;
        if (!trade.customerId) continue;

        const portalUserId = resolveMirrorCustomerUserId(trade)?.customerUserId ?? null;
        const signature = portalSignature(trade, portalUserId);
        const action = mirrorAction(trade, signature);
        if (action === 'none') continue;
        if (backfillAttemptedTradeIdsRef.current.get(trade.id) === signature) continue;
        backfillAttemptedTradeIdsRef.current.set(trade.id, signature);

        if (action === 'reconcile') {
          // Already in a portal: edited, voided or reassigned since.
          if (reconcileUnavailableRef.current) continue;
          try {
            const outcome = await reconcileTradeInPortal({ trade, merchantId: merchantProfile.merchant_id, customerUserId: portalUserId });
            if (outcome === 'deferred') {
              backfillAttemptedTradeIdsRef.current.delete(trade.id);
            } else {
              // 'not_found' is a row mirrored before rows carried
              // source_trade_id: it can't be matched, and mirroring afresh
              // would duplicate it, so it is only recorded as settled.
              results[trade.id] = { status: outcome === 'removed' ? 'skipped_not_connected' : 'mirrored', signature };
            }
          } catch (err) {
            if (isMissingFunctionError(err)) reconcileUnavailableRef.current = true;
            else console.error('Customer portal reconcile failed', { tradeId: trade.id, err });
          }
          continue;
        }

        if (action === 'mark_skipped') {
          results[trade.id] = { status: 'skipped_not_connected', signature };
          continue;
        }
        const status = await syncTradeToCustomerOrders(trade, true);
        results[trade.id] = { status, signature };
        if (status === 'mirrored') mirroredCount += 1;
      }

      // Persist statuses + signatures so settled trades aren't re-attempted
      // on every future mount of this page, onto the latest state rather
      // than the one this pass started from.
      if (!cancelled && Object.keys(results).length > 0) {
        const latest = latestStateRef.current;
        const next = {
          ...latest,
          trades: latest.trades.map((trade) =>
            results[trade.id] ? { ...trade, mirrorStatus: results[trade.id].status, mirrorSignature: results[trade.id].signature } : trade,
          ),
        };
        latestStateRef.current = next;
        applyState(next);
      }

      if (!cancelled && mirroredCount > 0) {
        toast.success(
          mirroredCount === 1
            ? 'Restored 1 missing customer order'
            : `Restored ${mirroredCount} missing customer orders`,
        );
      }
    };

    void restoreMissingMirrors();

    return () => {
      cancelled = true;
    };
  }, [merchantProfile?.merchant_id, state, syncTradeToCustomerOrders, resolveMirrorCustomerUserId, applyState, connectedCustomersFetched]);

  // ─── Manual backfill: push an existing trade to the client portal ──
  const pushTradeToClient = async (trade: Trade) => {
    const resolvedBuyer = resolveMirrorCustomerUserId(trade);
    if (!merchantProfile?.merchant_id || !resolvedBuyer) {
      toast.error('No connected customer found for this trade. Please verify buyer type and selection.');
      return;
    }
    const status = await syncTradeToPortal({
      trade,
      merchantId: merchantProfile.merchant_id,
      customerUserId: resolvedBuyer.customerUserId,
      baseFiatCurrency: settings.baseFiatCurrency || 'QAR',
      backfill: true,
    });
    if (status === 'mirrored') {
      if (trade.mirrorStatus !== 'mirrored') {
        applyState({ ...state, trades: state.trades.map(tr => (tr.id === trade.id ? { ...tr, mirrorStatus: 'mirrored' } : tr)) });
      }
      toast.success(`Order pushed to ${resolvedBuyer.displayName}'s portal`);
    } else if (status === 'skipped_not_connected') {
      toast.error('Active connection not found');
    } else {
      toast.error('Failed to push order');
    }
  };

  // ─── ADD TRADE (Trade-Centric) ────────────────────────────────────
  const orderSaveInFlight = useRef(false);
  const [orderSaving, setOrderSaving] = useState(false);
  const addTrade = async () => {
    if (orderSaveInFlight.current || !cloudLoaded) return;
    orderSaveInFlight.current = true;
    setOrderSaving(true);
    setSaleMessage('');
    try {
      await performAddTrade();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not save the order. Please try again.';
      setSaleMessage(message);
      toast.error(message);
    } finally {
      orderSaveInFlight.current = false;
      setOrderSaving(false);
    }
  };
  const performAddTrade = async () => {
    // Capital transfers are handled separately via handleCapitalTransfer
    if (isCapitalTransfer) return;

    const ts = new Date(saleDate).getTime();
    const sell = saleDraft.sellPriceQar;
    const amountUSDT = saleDraft.quantityUsdt;
    const feeQar = saleDraft.feeQar;
    assertPreviewQuantityInvariant(amountUSDT);
    if (isInsufficientStock && !canSubmitSale) {
      setSaleMessage(
        t('insufficientStockShortBy')
          .replace('{qty}', stockCoverage.stockShortfall.toFixed(2)),
      );
      return;
    }
    const errs: string[] = [];
    if (!Number.isFinite(ts)) errs.push(t('date'));
    if (!(sell > 0)) errs.push(t('sellPriceLabel'));
    if (!(amountUSDT > 0)) errs.push(t('quantity'));
    if (!(amountUSDT > 0)) errs.push(t('amountUsdt'));
    if (!canSaveOrderBuyer(allBuyerOptions, buyerName, buyerId)) errs.push(t('orderBuyerPickRequired'));
    if (errs.length) { setSaleMessage(`${t('fixFields')} ${errs.join(', ')}`); return; }

    const splitAmountNum = newSaleSplitOpen ? Number(newSaleSplitAmount) : 0;
    if (newSaleSplitOpen) {
      // A partner-linked sale is its own multi-merchant flow and stays whole.
      if (merchantOrderEnabled) { setSaleMessage(t('splitBlockedComplexOrder')); return; }
      // Loans and cash deposits are fine: each half carries its own.
      setNewSaleSplitTried(true);
      if (newSaleSplitError === 'qty_invalid') { setSaleMessage(t('splitAmountInvalid')); return; }
      if (newSaleSplitError === 'qty_too_large') { setSaleMessage(t('splitAmountTooLarge')); return; }
      if (newSaleSplitError === 'price_invalid') { setSaleMessage(t('splitNeedsPrice')); return; }
      if (newSaleSplitError === 'buyer_missing') { setSaleMessage(t('splitNeedsFirstCustomer')); return; }
      if (newSaleSplitError === 'second_buyer_missing') { setSaleMessage(t('splitCustomerRequired')); return; }
      if (newSaleSplitError === 'same_buyer') { setSaleMessage(t('splitNeedsDifferentCustomers')); return; }
    }

    const resolveDefaultCostPerUsdt = () => {
      if (priceMode === 'manual') {
        const manual = parseFloat(manualBuyPrice);
        return Number.isFinite(manual) && manual > 0 ? manual : 0;
      }

      const previewAvg = salePreview?.avgBuy;
      if (Number.isFinite(previewAvg) && previewAvg > 0) return previewAvg;

      const previewTrade: Trade = {
        id: '__alloc_cost_preview__',
        ts,
        inputMode: 'USDT',
        amountUSDT,
        sellPriceQAR: sell,
        feeQAR: feeQar,
        note: '',
        voided: false,
        usesStock: true,
        revisions: [],
        customerId: '',
        linkedRelId: merchantOrderEnabled && linkedRelId ? linkedRelId : undefined,
        linkedMerchantId: merchantOrderEnabled && linkedCounterpartyId ? linkedCounterpartyId : undefined,
      };
      const calc = computeFIFO(state.batches, [...state.trades, previewTrade], state.usdtTransfers).tradeCalc.get(previewTrade.id);
      const fifoAvg = calc?.ok ? calc.avgBuyQAR : NaN;
      return Number.isFinite(fifoAvg) && fifoAvg > 0 ? fifoAvg : 0;
    };
    const defaultCostPerUsdt = resolveDefaultCostPerUsdt();
    const resolveAllocationCostPerUsdt = (rawCost: string) => {
      const manualCost = parseFloat(rawCost);
      if (Number.isFinite(manualCost) && manualCost > 0) return manualCost;
      return defaultCostPerUsdt;
    };

    // Merchant-linked validation
    const isNewAllocFlow = selectedTemplateId === 'profit_share_family' || selectedTemplateId === 'sales_deal_family';
    if (merchantOrderEnabled && !isNewAllocFlow && !linkedRelId) { setSaleMessage(`${t('fixFields')} ${t('relationship')}`); return; }
    if (merchantOrderEnabled && !selectedTemplateId) { setSaleMessage(`${t('fixFields')} ${t('agreementTypeRequired')}`); return; }

    // Multi-merchant allocation validation
    if (merchantOrderEnabled && isNewAllocFlow) {
      if (allocations.length === 0) { setSaleMessage(t('addAtLeastOneAlloc')); return; }
      const totalAllocated = allocations.reduce((s, a) => s + (parseFloat(a.allocatedUsdt) || 0), 0);
      if (Math.abs(totalAllocated - amountUSDT) > 0.01) {
        setSaleMessage(`${t('allocMismatch')}: ${t('allocMismatchDetail').replace('{0}', totalAllocated.toFixed(2)).replace('{1}', amountUSDT.toFixed(2))}`);
        return;
      }
      for (const alloc of allocations) {
        const resolvedCostPerUsdt = resolveAllocationCostPerUsdt(alloc.merchantCostPerUsdt);
        if (!alloc.relationshipId) { setSaleMessage(t('allocNeedsMerchant')); return; }
        if (alloc.family === 'profit_share' && !alloc.agreementId) {
          setSaleMessage(`${t('profitShareLabel')} ${alloc.merchantName || t('merchant')} ${t('allocNeedsAgreement')}`);
          return;
        }
        if (!(parseFloat(alloc.allocatedUsdt) > 0)) { setSaleMessage(t('allocNeedsUsdt')); return; }
        // Profit Share flow does not expose manual merchant cost entry in the UI.
        // In that case, use FIFO average buy as fallback so validation matches preview behavior.
        if (!(resolvedCostPerUsdt > 0)) { setSaleMessage(t('allocNeedsCost')); return; }
      }
    }

    let nextCustomers = state.customers;
    const nextTrades = state.trades;
    const nextCustomerLoans = state.customerLoans;
    const nextDeletedCustomerIds = state.deletedCustomerIds;
    const materializedBuyer = materializeOrderBuyer(allBuyerOptions, buyerName, buyerId, nextCustomers);
    const customerId = materializedBuyer.id;
    nextCustomers = materializedBuyer.customers;
    if (!hasSavedOrderBuyer(nextCustomers, customerId)) {
      setSaleMessage(t('orderBuyerPickRequired'));
      return;
    }

    // The sale's second fiat leg, if any. An imported exchange order already
    // carries the exchange's own fiat figures; otherwise a multi-currency
    // buyer's EGP sale stores the EGP amount they paid the same way, so every
    // downstream view (orders table, statements, customer portal) treats it
    // exactly like a P2P EGP order.
    const importedFiatLeg = pendingImport?.kind === 'order' && pendingImport.originalFiat
      ? { fiat: pendingImport.originalFiat, amount: pendingImport.originalFiatAmount, price: pendingImport.originalFiatPriceUSDT }
      : null;
    // `multiCurrencyBuyer` is what showed the EGP panel; keying the saved leg
    // off it (rather than only the materialized row) keeps what was entered
    // and what is saved identical, even when the buyer resolves through a
    // portal-linked duplicate row that does not carry the flag itself.
    const egpLeg = !importedFiatLeg && multiCurrencyBuyer && saleEgpEnabled
      ? buildEgpFiatLeg(amountUSDT, saleEgpPriceNum)
      : null;

    // Remember which customer this exchange counterparty resolved to, so the
    // next import from the same person prefills correctly on its own --
    // whatever name the sale actually got saved under (auto-matched,
    // hand-edited, or picked from the list) is what gets remembered.
    if (pendingImport?.exchangeCounterparty && customerId && buyerName.trim()) {
      saveCounterpartyMapping({
        exchange: pendingImport.exchange,
        counterpartyName: pendingImport.exchangeCounterparty,
        entityType: 'customer',
        entityId: customerId,
        entityName: buyerName.trim(),
      }).then(invalidateCounterpartyMap);
    }

    // The buyer's portal account, if linked: stamped on the trade so the
    // order lands in their customer portal (and stays attributable to that
    // account even if the customer record is later renamed).
    const tradePortalUserId = customerId
      ? resolveCustomerPortalUserId(nextCustomers, resolveCustomerPortalLinks(nextCustomers, connectedCustomers), customerId)
      : null;

    // Build trade with agreement fields if merchant-linked
    const tmpl = selectedTemplateId ? AGREEMENT_TEMPLATES.find(t => t.id === selectedTemplateId) : null;
    const isNewAllocFlowActive = isNewAllocFlow && allocations.length > 0;

    const baseTrade: Trade = {
      id: uid(), ts, inputMode: saleEntryMode === 'price_vol' ? saleMode : 'USDT', amountUSDT, sellPriceQAR: sell, feeQAR: feeQar,
      note: [
        isInsufficientStock && canSubmitSale
          ? `manual_cost_basis: true | fifo_uncovered_qty: ${stockCoverage.stockShortfall} | stock_shortfall_override: true`
          : '',
        pendingImport?.note || '',
      ].filter(Boolean).join(' | '),
      importedFrom: pendingImport?.exchange,
      originalFiat: importedFiatLeg?.fiat ?? egpLeg?.fiat,
      originalFiatAmount: importedFiatLeg ? importedFiatLeg.amount : egpLeg?.amount,
      originalFiatPriceUSDT: importedFiatLeg ? importedFiatLeg.price : egpLeg?.price,
      exchangeOrderNumber: pendingImport?.kind === 'order' ? pendingImport.exchangeOrderNumber : undefined,
      exchangeCounterparty: pendingImport?.kind === 'order' ? pendingImport.exchangeCounterparty : undefined,
      voided: false, usesStock: useStock, revisions: [], customerId,
      ...(tradePortalUserId ? { buyerType: 'connected_customer' as const, connectedCustomerId: tradePortalUserId } : {}),
      manualBuyPrice: priceMode === 'manual' ? (parseFloat(manualBuyPrice) || 0) : undefined,
      linkedRelId: merchantOrderEnabled ? (isNewAllocFlowActive ? allocations[0]?.relationshipId : linkedRelId) || undefined : undefined,
      linkedMerchantId: merchantOrderEnabled ? (isNewAllocFlowActive ? (allocations[0]?.merchantId || linkedCounterpartyId) : linkedCounterpartyId) || undefined : undefined,
      agreementFamily: isNewAllocFlowActive
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ? (selectedTemplateId === 'profit_share_family' ? 'profit_share' : 'sales_deal') as any
        : tmpl?.family as 'profit_share' | 'sales_deal' | 'capital_transfer' | undefined,
      agreementTemplateId: isNewAllocFlowActive ? undefined : tmpl?.id,
      partnerPct: isNewAllocFlowActive ? undefined : (tmpl ? (tmpl.defaults.counterparty_share_pct ?? tmpl.defaults.partner_ratio) : undefined),
      merchantPct: isNewAllocFlowActive ? undefined : (tmpl ? (tmpl.defaults.merchant_share_pct ?? tmpl.defaults.merchant_ratio) : undefined),
      approvalStatus: merchantOrderEnabled ? 'pending_approval' : undefined,
    };
    // The live sync below mirrors this trade (with the buyer's notification);
    // the background backfill must not race it with a silent one.
    if (baseTrade.connectedCustomerId) {
      backfillAttemptedTradeIdsRef.current.set(baseTrade.id, portalSignature(baseTrade, baseTrade.connectedCustomerId));
    }

    // ─── NEW: Multi-Merchant Allocation Flow ─────────────────────────
    if (merchantOrderEnabled && isNewAllocFlowActive) {
      try {
        const saleGroupId = crypto.randomUUID();
        const fee = feeQar;
        const customerName = buyerName.trim() || t('buyer');
        const fifoCost = Number.isFinite(salePreview?.cost) ? salePreview.cost : 0;
        const avgBuy = priceMode === 'manual' ? (parseFloat(manualBuyPrice) || 0) : (Number.isFinite(salePreview?.avgBuy) ? (salePreview?.avgBuy || 0) : 0);

        // Create a merchant_deals record for EACH allocation so it shows in partner's inbox
        const createdDealIds: string[] = [];
        for (const alloc of allocations) {
          const usdt = parseFloat(alloc.allocatedUsdt) || 0;
          const costPerUsdt = resolveAllocationCostPerUsdt(alloc.merchantCostPerUsdt);
          const familyLabel = alloc.family === 'profit_share' ? t('profitShareLabel') : t('salesDealLabel');
          const ratioStr = `${alloc.partnerSharePct}/${alloc.merchantSharePct}`;
          const title = `${familyLabel} · ${customerName} · ${ratioStr}`;
          // This deal's share of the sale's fee and FIFO cost, not the whole sale's.
          const leg = dealLegOfSale({ quantity: amountUSDT, fee, fifoCost }, usdt);

          const noteLines = [
            `template: ${alloc.family}_family`,
            `customer: ${customerName}`,
            `local_trade: ${baseTrade.id}`,
            `trade_date: ${new Date(ts).toISOString()}`,
            `quantity: ${usdt}`,
            `sell_price: ${sell}`,
            `fifo_cost: ${leg.fifoCost}`,
            `avg_buy: ${avgBuy}`,
            `fee: ${leg.fee}`,
            ...(isInsufficientStock && canSubmitSale
              ? [
                  'manual_cost_basis: true',
                  `fifo_uncovered_qty: ${stockCoverage.stockShortfall}`,
                  'stock_shortfall_override: true',
                ]
              : []),
            `merchant_cost: ${costPerUsdt}`,
            alloc.family === 'profit_share'
              ? `partner_ratio: ${alloc.partnerSharePct}, merchant_ratio: ${alloc.merchantSharePct}`
              : `counterparty_share: ${alloc.partnerSharePct}%, merchant_share: ${alloc.merchantSharePct}%`,
          ].join(' | ');

          const dbDealType = alloc.family === 'profit_share' ? 'profit_share' : 'investment';

          const { data: dealData, error: dealError } = await supabase.from('merchant_deals').insert({
            relationship_id: alloc.relationshipId,
            deal_type: dbDealType,
            title,
            amount: usdt * sell,
            currency: 'USDT',
            status: 'pending',
            created_by: userId!,
            notes: noteLines,
            metadata: (() => {
              const selAgreement = alloc.agreementId ? allAgreements.find(a => a.id === alloc.agreementId) : null;
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const base: Record<string, any> = {
                quantity: usdt,
                sell_price: sell,
                avg_buy: avgBuy,
                fee: leg.fee,
                merchant_cost: costPerUsdt,
                partner_ratio: alloc.partnerSharePct,
                merchant_ratio: alloc.merchantSharePct,
                manual_cost_basis: isInsufficientStock && canSubmitSale,
                fifo_uncovered_qty: isInsufficientStock && canSubmitSale ? stockCoverage.stockShortfall : 0,
                stock_shortfall_override: isInsufficientStock && canSubmitSale,
              };
              if (selAgreement?.agreement_type === 'operator_priority') {
                base.agreement_type = 'operator_priority';
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                base.operator_ratio = (selAgreement as any).operator_ratio ?? 0;
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                base.operator_contribution = (selAgreement as any).operator_contribution ?? 0;
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                base.lender_contribution = (selAgreement as any).lender_contribution ?? 0;
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                base.operator_merchant_id = (selAgreement as any).operator_merchant_id ?? '';
              }
              return base;
            })(),
          }).select('id').single();

          if (dealError) throw dealError;
          if (dealData) createdDealIds.push(dealData.id);
        }

        // Now create allocation records linked to the deals
        const allocationInputs: CreateAllocationInput[] = allocations.map((alloc, idx) => {
          const usdt = parseFloat(alloc.allocatedUsdt) || 0;
          const costPerUsdt = resolveAllocationCostPerUsdt(alloc.merchantCostPerUsdt);
          const selAgreement = alloc.agreementId ? allAgreements.find(a => a.id === alloc.agreementId) : null;
          const isOpPriority = selAgreement?.agreement_type === 'operator_priority';
          const calc = isOpPriority
            ? calculateOperatorPriorityAllocationEconomics({
                allocatedUsdt: usdt,
                merchantCostPerUsdt: costPerUsdt,
                sellPrice: sell,
                totalFee: fee,
                totalUsdt: amountUSDT,
                family: alloc.family,
                partnerSharePct: alloc.partnerSharePct,
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                operatorRatio: (selAgreement as any)?.operator_ratio ?? 0,
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                operatorContribution: (selAgreement as any)?.operator_contribution ?? 0,
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                lenderContribution: (selAgreement as any)?.lender_contribution ?? 0,
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                isOperator: (selAgreement as any)?.operator_merchant_id === merchantProfile?.merchant_id,
              })
            : calculateAllocationEconomics({
                allocatedUsdt: usdt,
                merchantCostPerUsdt: costPerUsdt,
                sellPrice: sell,
                totalFee: fee,
                totalUsdt: amountUSDT,
                family: alloc.family,
                partnerSharePct: alloc.partnerSharePct,
              });

          return {
            sale_group_id: saleGroupId,
            order_id: createdDealIds[idx] || baseTrade.id,
            relationship_id: alloc.relationshipId,
            merchant_id: alloc.merchantId,
            family: alloc.family,
            profit_share_agreement_id: alloc.agreementId || null,
            allocated_usdt: usdt,
            merchant_cost_per_usdt: costPerUsdt,
            sell_price: sell,
            fee_share: calc.feeShare,
            allocation_revenue: calc.revenue,
            allocation_cost: calc.cost,
            allocation_fee: calc.feeShare,
            allocation_net: calc.net,
            partner_share_pct: calc.partnerSharePct,
            merchant_share_pct: calc.merchantSharePct,
            partner_amount: calc.partnerAmount,
            merchant_amount: calc.merchantAmount,
            agreement_ratio_snapshot: alloc.agreementId ? `${alloc.partnerSharePct}/${alloc.merchantSharePct}` : null,
            deal_terms_snapshot: alloc.family === 'sales_deal' ? { partnerSharePct: alloc.partnerSharePct, merchantCostPerUsdt: costPerUsdt } : null,
            note: alloc.note || null,
          };
        });

        await createAllocations.mutateAsync(allocationInputs);

        // Save local trade with linked deal ID
        const persistedTrade: Trade = {
          ...baseTrade,
          linkedDealId: createdDealIds[0] || undefined,
        };
        const next: TrackerState = {
          ...state,
          customers: nextCustomers,
          deletedCustomerIds: nextDeletedCustomerIds,
          customerLoans: nextCustomerLoans,
          trades: [...nextTrades, persistedTrade],
          range: inRange(ts, state.range) ? state.range : 'all'
        };
        applyState(applyCashDeposit(next, sell, amountUSDT, persistedTrade.id));
        await reloadMerchantData();
        const _allocPartner = allocations[0]?.merchantName || relationships.find(r => r.id === allocations[0]?.relationshipId)?.counterparty?.display_name;
        showSaleToast({ amountUSDT, sell, net: salePreview?.net, partnerName: _allocPartner, isApproval: true });

        // Sync to customer portal (only if buyer is a connected customer)
        if (baseTrade.connectedCustomerId) await syncNewTradeLive(baseTrade);

        // Reset
        setSaleAmount('');
        setMerchantOrderEnabled(false);
        setLinkedRelId('');
        setSelectedTemplateId(null);
        setAllocations([]);
        resetSalePricing();
        if (isMobile || design === 'taheito') setNewSaleSheetOpen(false);
        return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } catch (err: any) {
        console.error('Failed to create allocations:', err);
        toast.error(err.message || t('failedCreateAllocations'));
        return;
      }
    }

    // ─── Legacy: Single-merchant template flow ───────────────────────
    if (merchantOrderEnabled && tmpl) {
      // Create backend deal first so local outgoing state only exists when partner can actually receive it.
      try {
        const customerName = buyerName.trim() || t('buyer');
        const currency = saleMode === 'USDT' ? 'USDT' : baseFiat;
        const sell = saleDraft.sellPriceQar;
        const fee = feeQar;

        const familyLabel = tmpl.family === 'profit_share' ? t('profitShareLabel') : t('salesDealLabel');
        const title = `${familyLabel} · ${customerName} · ${tmpl.ratioDisplay}`;

        // Store trade data in notes so partner can see qty/sell/cost
        const fifoCost = Number.isFinite(salePreview?.cost) ? salePreview.cost : 0;
        const avgBuy = priceMode === 'manual' ? (parseFloat(manualBuyPrice) || 0) : (Number.isFinite(salePreview?.avgBuy) ? (salePreview?.avgBuy || 0) : 0);

        const noteLines = [
          `template: ${tmpl.id}`,
          `customer: ${customerName}`,
          `local_trade: ${baseTrade.id}`,
          `trade_date: ${new Date(ts).toISOString()}`,
          `quantity: ${baseTrade.amountUSDT}`,
          `sell_price: ${sell}`,
          `fifo_cost: ${fifoCost}`,
          `avg_buy: ${avgBuy}`,
          `fee: ${fee}`,
          ...(isInsufficientStock && canSubmitSale
            ? [
                'manual_cost_basis: true',
                `fifo_uncovered_qty: ${stockCoverage.stockShortfall}`,
                'stock_shortfall_override: true',
              ]
            : []),
          tmpl.dealType === 'partnership'
            ? `partner_ratio: ${tmpl.defaults.partner_ratio}, merchant_ratio: ${tmpl.defaults.merchant_ratio}`
            : `counterparty_share: ${tmpl.defaults.counterparty_share_pct}%, merchant_share: ${tmpl.defaults.merchant_share_pct}%`,
        ].join(' | ');

        const dbDealType = tmpl.dealType === 'partnership' ? 'profit_share' : 'investment';

        const { data, error } = await supabase.from('merchant_deals').insert({
          relationship_id: linkedRelId,
          deal_type: dbDealType,
          title,
          amount: baseTrade.amountUSDT * sell,
          currency,
          status: 'pending',
          created_by: userId!,
          notes: noteLines,
          metadata: {
            quantity: baseTrade.amountUSDT,
            sell_price: sell,
            avg_buy: avgBuy,
            fee,
            manual_cost_basis: isInsufficientStock && canSubmitSale,
            fifo_uncovered_qty: isInsufficientStock && canSubmitSale ? stockCoverage.stockShortfall : 0,
            stock_shortfall_override: isInsufficientStock && canSubmitSale,
            partner_ratio: tmpl.defaults.counterparty_share_pct ?? tmpl.defaults.partner_ratio ?? null,
            merchant_ratio: tmpl.defaults.merchant_share_pct ?? tmpl.defaults.merchant_ratio ?? null,
          },
        }).select('id').single();

        if (error) throw error;

        // Per-order settlement period creation
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const dealCadence = (tmpl as any)?.defaults?.settlement_period || 'monthly';
        if (dealCadence === 'per_order' && data?.id) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const partnerPct = (tmpl as any).defaults?.counterparty_share_pct ?? (tmpl as any).defaults?.partner_ratio ?? 0;
          const rev = baseTrade.amountUSDT * sell;
          const netProfit = rev - fifoCost - fee;
          const partnerAmt = netProfit * (partnerPct / 100);

          const { data: periodData } = await supabase.from('settlement_periods').insert({
            deal_id: data.id,
            relationship_id: linkedRelId,
            cadence: 'per_order',
            period_key: `order:${baseTrade.id}`,
            period_start: new Date(ts).toISOString(),
            period_end: new Date(ts).toISOString(),
            due_at: new Date(ts + 86400000).toISOString(),
            trade_count: 1,
            gross_volume: rev,
            total_cost: fifoCost,
            net_profit: netProfit,
            total_fees: fee,
            partner_amount: partnerAmt,
            merchant_amount: rev - partnerAmt,
            status: settleImmediately ? 'settled' : 'due',
            resolution: settleImmediately ? 'payout' : null,
            resolved_by: settleImmediately ? userId : null,
            resolved_at: settleImmediately ? new Date().toISOString() : null,
            settled_amount: settleImmediately ? partnerAmt : 0,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any).select('id').single();

          if (settleImmediately && periodData?.id) {
            await supabase.from('merchant_settlements').insert({
              deal_id: data.id,
              relationship_id: linkedRelId,
              amount: partnerAmt,
              currency: 'USDT',
              settled_by: userId!,
              notes: `Immediate settlement for order ${baseTrade.id}`,
              status: 'pending',
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any);
          }
        }

        const persistedTrade: Trade = {
          ...baseTrade,
          linkedDealId: data?.id,
        };
        const next: TrackerState = {
          ...state,
          customers: nextCustomers,
          deletedCustomerIds: nextDeletedCustomerIds,
          customerLoans: nextCustomerLoans,
          trades: [...nextTrades, persistedTrade],
          range: inRange(ts, state.range) ? state.range : 'all'
        };
        applyState(applyCashDeposit(next, sell, baseTrade.amountUSDT, persistedTrade.id));

        await reloadMerchantData();
        const _legacyPartner = relationships.find(r => r.id === linkedRelId)?.counterparty?.display_name;
        showSaleToast({ amountUSDT: baseTrade.amountUSDT, sell, net: salePreview?.net, partnerName: _legacyPartner, isApproval: true });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } catch (err: any) {
        console.error('Failed to create deal:', err);
        toast.error(err.message || t('failedCreateDeal'));
      }
    } else if (newSaleSplitOpen) {
      // Register the sale already carved into two trades -- the first
      // customer keeps the remainder, the second receives the split-off
      // amount -- each with its own loan and cash deposit.
      //
      // baseTrade.amountUSDT is the first customer's share (the quantity
      // field mirrors it), so the true pre-split total is the frozen
      // newSaleSplitAnchorTotal, and that is what splitOrder carves from.
      const secondParty = resolveSplitParty(newSaleSplitCustomerId, newSaleSplitCustomerText, nextCustomers);
      const splitCustomers = secondParty.customers;
      const secondCustomerId = secondParty.id;
      if (!hasSavedOrderBuyer(splitCustomers, secondCustomerId) || secondCustomerId === customerId) {
        setSaleMessage(t('splitNeedsDifferentCustomers'));
        return;
      }
      const secondPortalUserId = resolveCustomerPortalUserId(splitCustomers, resolveCustomerPortalLinks(splitCustomers, connectedCustomers), secondCustomerId);

      const { primaryTrade, secondTrade } = splitOrder({
        trade: {
          ...baseTrade,
          amountUSDT: newSaleSplitAnchorTotal,
          // baseTrade's EGP amount was computed for the first buyer's
          // remainder; the split is carved from the frozen pre-split total,
          // so the fiat leg must be scaled to that total before splitOrder
          // divides it between the two halves.
          ...(egpLeg ? { originalFiatAmount: round2(newSaleSplitAnchorTotal * egpLeg.price) } : {}),
        },
        splitAmountUsdt: splitAmountNum,
        targetCustomerId: secondCustomerId,
        newTradeId: uid(),
        atRegistration: true,
        secondSellPriceQAR: splitPriceBNum > 0 ? splitPriceBNum : undefined,
      });
      // The split-off trade starts without the first buyer's portal link;
      // it carries the second buyer's own, when they have one.
      if (secondPortalUserId) {
        secondTrade.buyerType = 'connected_customer';
        secondTrade.connectedCustomerId = secondPortalUserId;
      }
      const secondBuyerName = (() => { const sc = splitCustomers.find(c => c.id === secondCustomerId); return sc ? resolveCustomerName(sc, t.lang) : ''; })() || newSaleSplitCustomerText.trim();

      // One loan per loaned half, each for its own amount at its own price.
      const splitLoans: CustomerLoan[] = [];
      const loanFor = (trade: Trade): CustomerLoan => ({
        id: uid(), ts, customerId: trade.customerId, tradeId: trade.id,
        principal: legLoanPrincipal(trade.amountUSDT, trade.sellPriceQAR, trade.feeQAR),
        ...(isEmergencySale ? { emergency: true } : {}),
        currency: baseFiat as CashCurrency,
        note: `${t('loanFromOrder')} ${fmtU(trade.amountUSDT)} USDT @ ${fmtP(trade.sellPriceQAR)}`,
        repayments: [], status: 'open', createdAt: Date.now(),
      });
      if (isLoanSale && primaryTrade.customerId) splitLoans.push(loanFor(primaryTrade));
      if (newSaleSplitIsLoan && secondTrade.customerId) splitLoans.push(loanFor(secondTrade));

      let next: TrackerState = {
        ...state,
        customers: splitCustomers,
        deletedCustomerIds: nextDeletedCustomerIds,
        trades: [...state.trades, primaryTrade, secondTrade],
        customerLoans: splitLoans.length ? [...(state.customerLoans || []), ...splitLoans] : state.customerLoans,
        range: inRange(ts, state.range) ? state.range : 'all'
      };
      // Each half deposits its own proceeds into its own chosen account.
      const depositFor = (trade: Trade, mode: SplitCashMode, amountRaw: string, accountId: string) => applyOrderCashDeposit({
        nextState: next,
        cashDepositMode: mode,
        cashDepositAmountRaw: amountRaw,
        cashDepositAccountId: accountId,
        sell: trade.sellPriceQAR,
        amountUSDT: trade.amountUSDT,
        tradeId: trade.id,
        baseFiatCurrency: baseFiat,
        note: `${t('saleProceeds')}: ${fmtU(trade.amountUSDT)} ${localCur('USDT', t.lang)} @ ${fmtP(trade.sellPriceQAR)}`,
      });
      next = skipBankCredit ? next : depositFor(primaryTrade, cashDepositMode, cashDepositAmount, cashDepositAccountId);
      next = depositFor(secondTrade, newSaleSplitCashMode, newSaleSplitCashAmount, newSaleSplitCashAccountId);
      await applyStateAndCommit(next, { restoreBuyerIds: [primaryTrade.customerId, secondTrade.customerId] });
      latestStateRef.current = next;
      showSaleToast({ amountUSDT: primaryTrade.amountUSDT + secondTrade.amountUSDT, sell: primaryTrade.sellPriceQAR, net: salePreview?.net });
      toast.success(t('splitSuccess'));
      if (pendingImport?.kind === 'order') {
        // Each split-off amount gets its own link record, exactly like a
        // partial save followed by another partial save would -- the inbox
        // sees this Binance order as fully accounted for across both buyers.
        addOrderLink(pendingImport.orderId, 'trade', primaryTrade.id, primaryTrade.amountUSDT, buyerName.trim() || undefined)
          .catch((err) => console.warn('Failed to mark exchange order as linked', err));
        addOrderLink(pendingImport.orderId, 'trade', secondTrade.id, secondTrade.amountUSDT, secondBuyerName || undefined)
          .catch((err) => console.warn('Failed to mark exchange order as linked', err));
        setPendingImport(null);
      } else if (pendingImport?.kind === 'transfer') {
        markTransfersLinked(pendingImport.transferIds.map((transferId) => ({ transferId, entityType: 'trade' as const, entityId: primaryTrade.id }))).catch((err) => console.warn('Failed to mark exchange transfer as linked', err));
        setPendingImport(null);
      }
    } else {
      let next: TrackerState = {
        ...state,
        customers: nextCustomers,
        deletedCustomerIds: nextDeletedCustomerIds,
        customerLoans: nextCustomerLoans,
        trades: [...nextTrades, baseTrade],
        range: inRange(ts, state.range) ? state.range : 'all'
      };
      next = applyCashDeposit(next, sell, baseTrade.amountUSDT, baseTrade.id);
      if (isLoanSale && customerId) {
        const principal = Math.max(0, sell * baseTrade.amountUSDT - feeQar);
        const loan: CustomerLoan = {
          id: uid(), ts, customerId, tradeId: baseTrade.id,
          principal, currency: baseFiat as CashCurrency,
          ...(isEmergencySale ? { emergency: true } : {}),
          note: `${t('loanFromOrder')} ${fmtU(baseTrade.amountUSDT)} USDT @ ${fmtP(sell)}`,
          repayments: [], status: 'open', createdAt: Date.now(),
        };
        next = { ...next, customerLoans: [...(next.customerLoans || []), loan] };
      }
      await applyStateAndCommit(next, { restoreBuyerIds: [baseTrade.customerId] });
      latestStateRef.current = next;
      showSaleToast({ amountUSDT: baseTrade.amountUSDT, sell, net: salePreview?.net });
      if (pendingImport?.kind === 'order') {
        // Best-effort: the trade note embeds the order number, so the inbox
        // recognizes this row as imported (via importedReferences) even if this
        // update fails -- don't let a flaky network call block or duplicate the save.
        // Recording the actual saved amount (not necessarily the full order
        // amount) is what lets one order be split across multiple customers --
        // each partial save adds its own link instead of overwriting the last.
        addOrderLink(pendingImport.orderId, 'trade', baseTrade.id, baseTrade.amountUSDT, buyerName.trim() || undefined)
          .catch((err) => console.warn('Failed to mark exchange order as linked', err));
        setPendingImport(null);
      } else if (pendingImport?.kind === 'transfer') {
        markTransfersLinked(pendingImport.transferIds.map((transferId) => ({ transferId, entityType: 'trade' as const, entityId: baseTrade.id }))).catch((err) => console.warn('Failed to mark exchange transfer as linked', err));
        setPendingImport(null);
      }
    }

    // ─── Sync to customer_orders when buyer is a connected customer ──────────
    // This makes the trade visible on the customer portal side.
    if (baseTrade.connectedCustomerId) await syncNewTradeLive(baseTrade);

    // Reset form
    setSaleAmount('');
    setIsLoanSale(false);
    setIsEmergencySale(false);
    setMerchantOrderEnabled(false);
    setLinkedRelId('');
    setSelectedTemplateId(null);
    setAllocations([]);
    setCashDepositMode(defaultSaleAccountId ? 'full' : 'none');
    setCashDepositAmount('');
    setCashDepositAccountId(defaultSaleAccountId);
    setStockOverrideEnabled(false);
    setStockOverrideConfirmed(false);
    resetSalePricing();
    resetNewSaleSplit();
    // Close mobile sheet after successful submission
    if (isMobile || design === 'taheito') setNewSaleSheetOpen(false);
  };

  const exportCsv = () => {
    const rows = filtered.map(t => {
      const c = derived.tradeCalc.get(t.id);
      const revenue = t.amountUSDT * t.sellPriceQAR;
      const cost = c?.slices.reduce((s, x) => s + x.cost, 0) || 0;
      const net = c?.ok ? saleProfit(t).net : NaN;
      return [new Date(t.ts).toISOString(), t.amountUSDT, t.sellPriceQAR, revenue, Number.isFinite(cost) ? cost : '', Number.isFinite(net) ? net : ''].join(',');
    });
    const lc = (c: string) => localCur(c, t.lang);
    const csv = `Date,Qty ${lc('USDT')},Sell ${lc(baseFiat)},Revenue ${lc(baseFiat)},Cost ${lc(baseFiat)},Net ${lc(baseFiat)}\n${rows.join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `orders-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(a.href);
  };

  const [exportingXlsx, setExportingXlsx] = useState(false);

  const reportLabels = useMemo(() => ordersReportLabels(t), [t]);
  const reportPeriodLabel = useMemo(() => {
    if (selectedMonth === 'all') return reportLabels.allPeriod;
    const [y, mm] = selectedMonth.split('-');
    return new Date(parseInt(y), parseInt(mm) - 1).toLocaleString(t.lang === 'ar' ? 'ar-EG' : 'en-US', { month: 'long', year: 'numeric' });
  }, [selectedMonth, reportLabels, t.lang]);
  const reportBusinessName = merchantProfile?.display_name || merchantProfile?.nickname || '';

  const handleExportXlsx = async () => {
    if (exportingXlsx || subFilteredMy.length === 0) return;
    setExportingXlsx(true);
    try {
      await exportOrdersToXlsx(subFilteredMy, state.customers, derived, baseFiat, t.lang, reportLabels, reportPeriodLabel);
    } catch (err) {
      console.error('[OrdersPage] xlsx export failed:', err);
      toast.error(t('exportFailed'));
    } finally {
      setExportingXlsx(false);
    }
  };

  const [exportingPdf, setExportingPdf] = useState(false);

  const handleExportPdf = async () => {
    if (exportingPdf || subFilteredMy.length === 0) return;
    setExportingPdf(true);
    try {
      const html = buildOrdersReportHtml(subFilteredMy, state.customers, derived, baseFiat, t.lang, reportLabels, reportPeriodLabel, reportBusinessName);
      await exportOrdersReportPdf(html, `orders-report-${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch (err) {
      console.error('[OrdersPage] pdf export failed:', err);
      toast.error(t('exportFailed'));
    } finally {
      setExportingPdf(false);
    }
  };

  const openEdit = (id: string) => {
    const tr = state.trades.find(x => x.id === id);
    if (!tr) return;
    // Allow editing approved trades — will trigger re-approval
    const cn = customerLabel(tr.customerId) || t('orderBuyerMissing');
    setEditingTradeId(id);
    setEditDate(toInputFromTs(tr.ts));
    setEditQty(String(tr.amountUSDT));
    setEditSell(String(tr.sellPriceQAR));
    setEditBuyer(cn);
    setEditUsesStock(tr.usesStock);
    setEditFee(String(tr.feeQAR ?? 0));
    setEditNote(tr.note ?? '');
    setEditCustomerId(tr.customerId ?? '');
    // Initialize manual buy price from trade (used when usesStock is false)
    setEditManualBuyPrice(tr.manualBuyPrice != null ? String(tr.manualBuyPrice) : '');
    setEditAdditions([]);
    // Reflect whether this order is already loaned
    setEditIsLoan(loanedTradeIds.has(id));
    setEditIsEmergency(!!loanByTradeId.get(id)?.emergency);
    // Reset link-to-partner state
    setEditLinkEnabled(false);
    setEditLinkedRelId('');
    setEditSelectedTemplateId(null);
    setEditSelectedAgreementId(null);
    setEditSettleImmediately(false);
    // Reset cash deposit state
    setEditCashDepositMode('none');
    setEditCashDepositAmount('');
    setEditCashDepositAccountId(defaultSaleAccountId);
    // Reset split-order state
    setSplitOpen(false);
    setSplitAmount('');
    setSplitCustomerId('');
    setSplitSellPrice('');
    setSplitFirstText('');
    setSplitCustomerText('');
    setSplitIsLoan(false);
    setSplitCashMode('none');
    setSplitCashAmount('');
    setSplitCashAccountId(defaultSaleAccountId);
    setSplitTried(false);
  };

  // ─── Two-customer split window (edit) ──────────────────────────────
  // The first customer is the trade being edited (its own buyer, quantity,
  // price, loan and cash fields); the second is a new trade carved from it.
  // Both carry the same options, and "Split and save" applies the edit and
  // the split together.
  const editingTradeForSplit = state.trades.find(tr => tr.id === editingTradeId) || null;
  const editSplitTotal = editingTradeForSplit?.amountUSDT ?? 0;
  const editQtyANum = Number(editQty) || 0;
  const editQtyBNum = Number(splitAmount) || 0;
  const editPriceANum = Number(editSell) || 0;
  const editPriceBNum = Number(splitSellPrice) || 0;
  const editFeeNum = Number(editFee) || 0;

  const toggleEditSplit = (checked: boolean) => {
    setSplitOpen(checked);
    setSplitTried(false);
    if (!checked || !editingTradeForSplit) {
      if (editingTradeForSplit) setEditQty(String(editingTradeForSplit.amountUSDT));
      setSplitAmount('');
      setSplitSellPrice('');
      return;
    }
    const [a, b] = evenSplit(editingTradeForSplit.amountUSDT);
    const first = state.customers.find(c => c.id === editCustomerId);
    setEditQty(a);
    setSplitAmount(b);
    setSplitSellPrice(editSell);
    setSplitFirstText(first ? first.name : '');
    setSplitCustomerId('');
    setSplitCustomerText('');
    setSplitIsLoan(false);
    setSplitCashMode('none');
    setSplitCashAmount('');
    setSplitCashAccountId(defaultSaleAccountId);
  };

  const editSplitLegA: SplitLegState = {
    buyerText: splitFirstText, buyerId: editCustomerId, qty: editQty, sellPrice: editSell,
    isLoan: editIsLoan, cashMode: editCashDepositMode, cashAmount: editCashDepositAmount, cashAccountId: editCashDepositAccountId,
  };
  const editSplitLegB: SplitLegState = {
    buyerText: splitCustomerText, buyerId: splitCustomerId, qty: splitAmount, sellPrice: splitSellPrice,
    isLoan: splitIsLoan, cashMode: splitCashMode, cashAmount: splitCashAmount, cashAccountId: splitCashAccountId,
  };
  const editSplitHandlerA: SplitLegHandlers = {
    onBuyerText: v => { setSplitFirstText(v); setEditCustomerId(''); },
    onBuyerPick: o => { setSplitFirstText(o.name); setEditCustomerId(o.id); },
    onQty: v => { setEditQty(v); setSplitAmount(otherHalf(editSplitTotal, v)); },
    onSellPrice: setEditSell,
    onLoan: setEditIsLoan,
    onCashMode: mode => {
      const d = cashDefaults(mode, editQtyANum * editPriceANum, editCashDepositAccountId);
      setEditCashDepositMode(mode); setEditCashDepositAmount(d.amount); setEditCashDepositAccountId(d.accountId);
    },
    onCashAmount: setEditCashDepositAmount,
    onCashAccount: setEditCashDepositAccountId,
  };
  const editSplitHandlerB: SplitLegHandlers = {
    onBuyerText: v => { setSplitCustomerText(v); setSplitCustomerId(''); },
    onBuyerPick: o => { setSplitCustomerText(o.name); setSplitCustomerId(o.id); },
    onQty: v => { setSplitAmount(v); setEditQty(otherHalf(editSplitTotal, v)); },
    onSellPrice: setSplitSellPrice,
    onLoan: setSplitIsLoan,
    onCashMode: mode => {
      const d = cashDefaults(mode, editQtyBNum * editPriceBNum, splitCashAccountId);
      setSplitCashMode(mode); setSplitCashAmount(d.amount); setSplitCashAccountId(d.accountId);
    },
    onCashAmount: setSplitCashAmount,
    onCashAccount: setSplitCashAccountId,
  };
  const evenEditSplit = () => {
    const [a, b] = evenSplit(editSplitTotal);
    setEditQty(a);
    setSplitAmount(b);
  };
  const swapEditSplitCustomers = () => {
    const aText = splitFirstText; const aId = editCustomerId;
    setSplitFirstText(splitCustomerText); setEditCustomerId(splitCustomerId);
    setSplitCustomerText(aText); setSplitCustomerId(aId);
  };
  const editSplitError = !splitOpen ? null : validateSplitPlan({
    total: editSplitTotal, qtyA: editQtyANum, qtyB: editQtyBNum, priceA: editPriceANum, priceB: editPriceBNum,
    hasBuyerA: !!editCustomerId, hasBuyerB: !!splitCustomerId,
    sameBuyer: (!!editCustomerId && editCustomerId === splitCustomerId)
      || (!!splitFirstText.trim() && splitFirstText.trim().toLowerCase() === splitCustomerText.trim().toLowerCase()),
  });

  const applyEditTotals = ({ list, totals }: { list: EditAddition[]; totals: { qty: number; sell: number } }) => {
    setEditAdditions(list);
    setEditQty(String(totals.qty));
    setEditSell(String(totals.sell));
  };

  const addToEdit = (next: EditAddition) => {
    applyEditTotals(addEditAddition(editAdditions, { qty: Number(editQty) || 0, sell: Number(editSell) || 0 }, next));
  };

  const addExchangeOrderToEdit = (o: ExchangeOrderPayload) => addToEdit({
    kind: 'order', exchange: o.exchange, ids: [o.orderId], amountUSDT: o.amountUSDT, price: o.priceFiat,
    originalFiat: o.originalFiat,
    originalFiatAmount: o.originalTotalFiat != null ? round2(o.originalTotalFiat * o.amountUSDT / (o.orderTotalUSDT || o.amountUSDT)) : undefined,
    note: buildImportNote({
      exchange: o.exchange, orderNumber: o.orderNumber, ts: o.ts, assigneeName: o.assigneeName, side: 'sold',
      quoteFiat: baseFiat, priceFiat: o.priceFiat, amountUSDT: o.amountUSDT, needsQarRate: o.needsQarRate,
      originalFiat: o.originalFiat, originalPriceFiat: o.originalPriceFiat, originalTotalFiat: o.originalTotalFiat,
    }),
  });

  const addExchangeTransferToEdit = (p: ExchangeTransferPayload) => {
    const via = { pay: 'Pay', p2p: 'P2P', internal: 'internal transfer', network: 'network' }[p.kind] ?? 'network';
    addToEdit({
      kind: 'transfer', exchange: p.exchange, ids: p.transferIds, amountUSDT: p.amountUSDT, price: 0,
      note: `Sent via ${EXCHANGE_LABELS[p.exchange]} ${via} (ref ${p.reference}) — counterparty ${p.assigneeName?.trim() || 'unknown counterparty'} — ${new Date(p.ts).toLocaleString()}`,
    });
  };

  /** Marks the exchange records added in this edit as belonging to the order. */
  const linkEditAdditions = (additions: EditAddition[], tradeId: string, buyer: string | undefined) => {
    if (!additions.length) return;
    void Promise.all(additions.map(a => a.kind === 'order'
      ? addOrderLink(a.ids[0], 'trade', tradeId, a.amountUSDT, buyer)
      : markTransfersLinked(a.ids.map(transferId => ({ transferId, entityType: 'trade' as const, entityId: tradeId })))))
      .catch(err => console.warn('Failed to mark added exchange records as linked', err))
      .finally(() => {
        for (const key of ['exchange-p2p-orders', 'exchange-transfers', 'exchange-p2p-order-links']) {
          void queryClient.invalidateQueries({ queryKey: [key] });
        }
      });
  };

  const saveTradeEdit = async () => {
    if (!editingTradeId) return;
    // Keep the exact placement time unless the merchant really changed the date: the field only
    // holds minutes, so rewriting it would drop the seconds and reshuffle same-minute orders.
    const originalTs = state.trades.find(t => t.id === editingTradeId)?.ts;
    const ts = originalTs != null && editDate === toInputFromTs(originalTs) ? originalTs : new Date(editDate).getTime();
    let qty = Number(editQty);
    const sell = Number(editSell);
    let fee = Number(editFee) || 0;

    const existingTrade = state.trades.find(t => t.id === editingTradeId);
    if (!existingTrade) return;

    // ── Split: carve part of this order off to a second customer ──
    // Runs through the same save as any other correction, so the date, price,
    // fee, note, loan flag and cash-deposit edits made in this form are kept
    // rather than discarded, and "Save Correction" can never save the
    // remainder as the whole order and lose the moved USDT.
    const splitMoved = splitOpen ? Number(splitAmount) || 0 : 0;
    let splitResult: ReturnType<typeof splitOrder> | null = null;
    // The split window lets either customer be picked or typed, so both are
    // resolved to stored customers up front (a typed name that matches nobody
    // becomes a new customer) and used for the whole save.
    let customerIdForSave = editCustomerId;
    let secondCustomerIdForSave = splitCustomerId;
    let customersForSave = state.customers;
    if (splitOpen) {
      setSplitTried(true);
      if (editSplitError === 'qty_invalid') { toast.error(t('splitAmountInvalid')); return; }
      if (editSplitError === 'qty_too_large') { toast.error(t('splitAmountTooLarge')); return; }
      if (editSplitError === 'price_invalid') { toast.error(t('splitNeedsPrice')); return; }
      if (editSplitError === 'buyer_missing') { toast.error(t('splitNeedsFirstCustomer')); return; }
      if (editSplitError === 'second_buyer_missing') { toast.error(t('splitCustomerRequired')); return; }
      if (editSplitError === 'same_buyer') { toast.error(t('splitNeedsDifferentCustomers')); return; }
      const firstParty = resolveSplitParty(editCustomerId, splitFirstText, state.customers);
      const secondParty = resolveSplitParty(splitCustomerId, splitCustomerText, firstParty.customers);
      customerIdForSave = firstParty.id;
      secondCustomerIdForSave = secondParty.id;
      customersForSave = secondParty.customers;
    }
    if (splitOpen && splitMoved > 0) {
      const validationError = validateSplitOrder(splitMoved, existingTrade.amountUSDT, secondCustomerIdForSave);
      if (validationError === 'invalid_amount') { toast.error(t('splitAmountInvalid')); return; }
      if (validationError === 'amount_too_large') { toast.error(t('splitAmountTooLarge')); return; }
      if (validationError === 'no_target_customer') { toast.error(t('splitCustomerRequired')); return; }
      if (customerIdGroup(customersForSave, customerIdForSave).has(secondCustomerIdForSave)) { toast.error(t('splitSameCustomer')); return; }
      const blockReason = editLinkEnabled ? 'linked_deal' : getSplitBlockReason(state, existingTrade);
      if (blockReason === 'linked_deal') { toast.error(t('splitBlockedLinkedDeal')); return; }
      if (blockReason === 'loan_has_repayments') { toast.error(t('splitBlockedLoanRepaid')); return; }
      if (!(sell > 0)) return;
      splitResult = splitOrder({
        trade: {
          ...existingTrade,
          exchangeOrderNumber: existingTrade.exchangeOrderNumber || extractImportedReference(existingTrade.note) || undefined,
          ts, sellPriceQAR: sell, feeQAR: fee, note: editNote,
          customerId: customerIdForSave, usesStock: editUsesStock,
          manualBuyPrice: !editUsesStock ? (parseFloat(editManualBuyPrice) || 0) : undefined,
        },
        splitAmountUsdt: splitMoved,
        targetCustomerId: secondCustomerIdForSave,
        newTradeId: uid(),
        secondSellPriceQAR: parseFloat(splitSellPrice) || undefined,
      });
      // The split-off trade carries its own buyer's portal link, not the
      // first buyer's.
      const portalLinks = resolveCustomerPortalLinks(customersForSave, connectedCustomers);
      const secondPortalUserId = resolveCustomerPortalUserId(customersForSave, portalLinks, secondCustomerIdForSave);
      if (secondPortalUserId) {
        splitResult.secondTrade.buyerType = 'connected_customer';
        splitResult.secondTrade.connectedCustomerId = secondPortalUserId;
      }
      qty = splitResult.primaryTrade.amountUSDT;
      fee = splitResult.primaryTrade.feeQAR;
    }
    if (!Number.isFinite(ts) || !(qty > 0) || !(sell > 0)) return;
    if (!hasSavedOrderBuyer(customersForSave, customerIdForSave)
      || (splitResult && !hasSavedOrderBuyer(customersForSave, secondCustomerIdForSave))) {
      toast.error(t('orderBuyerPickRequired'));
      return;
    }

    // ── Loaned-order guards (checked before anything is mutated) ──
    const existingLoan = loanByTradeId.get(editingTradeId);
    if (editIsLoan && !customerIdForSave) {
      toast.error(t('loanEditNeedsBuyer'));
      return;
    }
    if (!editIsLoan && existingLoan && getLoanRepaid(existingLoan) > 0) {
      toast.error(t('loanEditHasRepayments'));
      return;
    }

    const noteForSave = [editNote, ...editAdditions.map(a => a.note)].filter(Boolean).join(' | ');
    const addedFiat = editAdditions.reduce((sum, a) => sum + (a.originalFiat === existingTrade.originalFiat ? a.originalFiatAmount ?? 0 : 0), 0);

    // Build base updated fields
    let updatedFields: Partial<Trade> = {
      ts, amountUSDT: qty, sellPriceQAR: sell, feeQAR: fee, note: noteForSave,
      customerId: customerIdForSave, usesStock: editUsesStock,
      ...(addedFiat > 0 ? { originalFiatAmount: round2((existingTrade.originalFiatAmount ?? 0) + addedFiat) } : {}),
      ...(editAdditions.length && !existingTrade.importedFrom ? { importedFrom: editAdditions[0].exchange } : {}),
      ...(splitResult ? { note: splitResult.primaryTrade.note, originalFiatAmount: splitResult.primaryTrade.originalFiatAmount } : {}),
      // Include manual buy price when not using FIFO stock
      manualBuyPrice: !editUsesStock ? (parseFloat(editManualBuyPrice) || 0) : undefined,
    };

    // ── Handle linking to partner deal ──
    if (editLinkEnabled && editLinkedRelId && editSelectedTemplateId) {
      const isEditProfitShare = editSelectedTemplateId === 'profit_share_family';
      const isEditSalesDeal = editSelectedTemplateId === 'sales_deal_family';

      // Profit share requires an approved agreement
      if (isEditProfitShare && !editSelectedAgreementId) {
        toast.error(t('noApprovedAgreement'));
        return;
      }

      // Resolve ratios from approved agreement (profit_share) or default 50/50 (sales_deal)
      const editAgreement = isEditProfitShare
        ? allAgreements.find(a => a.id === editSelectedAgreementId)
        : null;
      const partnerPct = isEditProfitShare
        ? (editAgreement?.partner_ratio ?? 0)
        : 50;
      const merchantPct = isEditProfitShare
        ? (editAgreement?.merchant_ratio ?? 0)
        : 50;
      const dealType = isEditProfitShare ? 'profit_share' : 'investment';
      const familyLabel = isEditProfitShare ? t('profitShareLabel') : t('salesDealLabel');
      const cadence = isEditProfitShare
        ? (editAgreement?.settlement_cadence || 'monthly')
        : 'per_order';

      try {
        const editCustomer = state.customers.find(c => c.id === editCustomerId);
        const customerName = editCustomer ? resolveCustomerName(editCustomer, t.lang) : t('buyer');
        const rev = qty * sell;

        const tempCalc = computeFIFO(state.batches, state.trades, state.usdtTransfers);
        const calc = tempCalc.tradeCalc.get(editingTradeId);
        const fifoCost = calc?.ok ? calc.slices.reduce((s, x) => s + x.cost, 0) : 0;
        const avgBuy = calc?.ok ? calc.avgBuyQAR : 0;

        const ratioDisplay = `${partnerPct}/${merchantPct}`;
        const title = `${familyLabel} · ${customerName} · ${ratioDisplay}`;

        const noteLines = [
          `template: ${isEditProfitShare ? 'profit_share_family' : 'sales_deal_family'}`,
          `customer: ${customerName}`,
          `local_trade: ${editingTradeId}`,
          `trade_date: ${new Date(ts).toISOString()}`,
          `quantity: ${qty}`,
          `sell_price: ${sell}`,
          `fifo_cost: ${fifoCost}`,
          `avg_buy: ${avgBuy}`,
          `fee: ${fee}`,
          isEditProfitShare
            ? `partner_ratio: ${partnerPct}, merchant_ratio: ${merchantPct}`
            : `counterparty_share: ${partnerPct}%, merchant_share: ${merchantPct}%`,
        ].join(' | ');

        const { data: dealData, error: dealError } = await supabase.from('merchant_deals').insert({
          relationship_id: editLinkedRelId,
          deal_type: dealType,
          title,
          amount: rev,
          currency: baseFiat,
          status: 'pending',
          created_by: userId!,
          notes: noteLines,
          metadata: {
            quantity: qty,
            sell_price: sell,
            avg_buy: avgBuy,
            fee,
            partner_ratio: partnerPct,
            merchant_ratio: merchantPct,
            ...(editAgreement ? { profit_share_agreement_id: editAgreement.id, settlement_cadence: editAgreement.settlement_cadence } : {}),
          },
        }).select('id').single();

        if (dealError) throw dealError;

        updatedFields = {
          ...updatedFields,
          linkedRelId: editLinkedRelId,
          linkedDealId: dealData?.id,
          agreementFamily: (isEditProfitShare ? 'profit_share' : 'sales_deal') as 'profit_share' | 'sales_deal',
          agreementTemplateId: undefined,
          partnerPct,
          merchantPct,
          approvalStatus: 'pending_approval' as LinkedTradeStatus,
        };

        // Create settlement period for per_order deals
        if (cadence === 'per_order' && dealData?.id) {
          const netProfit = rev - fifoCost - fee;
          const isEditOpPriority = editAgreement?.agreement_type === 'operator_priority';
          let partnerAmt: number;
          let merchantAmt: number;
          if (isEditOpPriority) {
            const opResult = calculateOperatorPriorityProfit({
              grossProfit: netProfit,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              operatorRatio: (editAgreement as any).operator_ratio ?? 0,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              operatorContribution: (editAgreement as any).operator_contribution ?? 0,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              lenderContribution: (editAgreement as any).lender_contribution ?? 0,
            });
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const isOperator = (editAgreement as any).operator_merchant_id === merchantProfile?.merchant_id;
            partnerAmt = isOperator ? opResult.lenderTotal : opResult.operatorTotal;
            merchantAmt = isOperator ? opResult.operatorTotal : opResult.lenderTotal;
          } else {
            partnerAmt = isEditProfitShare
              ? netProfit * (partnerPct / 100)
              : rev * (partnerPct / 100);
            merchantAmt = (isEditProfitShare ? netProfit : rev) - partnerAmt;
          }

          const { data: periodData } = await supabase.from('settlement_periods').insert({
            deal_id: dealData.id,
            relationship_id: editLinkedRelId,
            cadence: 'per_order',
            period_key: `order:${editingTradeId}`,
            period_start: new Date(ts).toISOString(),
            period_end: new Date(ts).toISOString(),
            due_at: new Date(ts + 86400000).toISOString(),
            trade_count: 1,
            gross_volume: rev,
            total_cost: fifoCost,
            net_profit: netProfit,
            total_fees: fee,
            partner_amount: partnerAmt,
            merchant_amount: merchantAmt,
            status: editSettleImmediately ? 'settled' : 'due',
            resolution: editSettleImmediately ? 'payout' : null,
            resolved_by: editSettleImmediately ? userId : null,
            resolved_at: editSettleImmediately ? new Date().toISOString() : null,
            settled_amount: editSettleImmediately ? partnerAmt : 0,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any).select('id').single();

          if (editSettleImmediately && periodData?.id) {
            await supabase.from('merchant_settlements').insert({
              deal_id: dealData.id,
              relationship_id: editLinkedRelId,
              amount: partnerAmt,
              currency: 'USDT',
              settled_by: userId!,
              notes: `Immediate settlement for linked order ${editingTradeId}`,
              status: 'pending',
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any);
          }
        }

        toast.success(t('orderLinkedToPartner') || 'Order linked to partner deal');
        reloadMerchantData();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } catch (err: any) {
        toast.error(err.message);
        return; // Don't save local trade if deal creation failed
      }
    }

    const nextTrades = state.trades.map(tr => {
      if (tr.id !== editingTradeId) return tr;
      return {
        ...tr,
        ...updatedFields,
        exchangeOrderNumber: tr.exchangeOrderNumber || extractImportedReference(tr.note) || undefined,
        revisions: [{ at: Date.now(), before: { ts: tr.ts, amountUSDT: tr.amountUSDT, sellPriceQAR: tr.sellPriceQAR, customerId: tr.customerId, usesStock: tr.usesStock, feeQAR: tr.feeQAR, note: tr.note } }, ...tr.revisions].slice(0, 20),
      };
    });
    if (splitResult) nextTrades.push(splitResult.secondTrade);
    const baseNextState = { ...state, customers: customersForSave, trades: nextTrades };
    const existingTradeDeposits = (state.cashLedger || [])
      .filter(e =>
        e.type === 'sale_deposit'
        && e.direction === 'in'
        && (
          e.tradeId === editingTradeId
          || (e.linkedEntityType === 'trade' && e.linkedEntityId === editingTradeId)
        )
      );
    const previousDeposited = existingTradeDeposits.reduce((sum, entry) => sum + entry.amount, 0);
    const previousDepositAccount = [...existingTradeDeposits].sort((a, b) => b.ts - a.ts)[0];

    const stateWithEditDeposit = applyOrderCashDeposit({
      nextState: baseNextState,
      cashDepositMode: editCashDepositMode,
      cashDepositAmountRaw: editCashDepositAmount,
      cashDepositAccountId: editCashDepositAccountId,
      sell,
      amountUSDT: qty,
      tradeId: editingTradeId,
      baseFiatCurrency: baseFiat,
      note: `${t('saleProceeds')}: ${fmtU(qty)} USDT @ ${fmtP(sell)}`,
    });

    const previousRevenue = existingTrade.amountUSDT * existingTrade.sellPriceQAR;
    const nextRevenue = qty * sell;
    let finalState = stateWithEditDeposit;
    if (editCashDepositMode === 'none' && previousRevenue > 0 && previousDeposited > 0 && previousDepositAccount) {
      const depositRatio = Math.max(0, Math.min(1, previousDeposited / previousRevenue));
      const targetDeposited = nextRevenue * depositRatio;
      const adjustment = targetDeposited - previousDeposited;
      if (Math.abs(adjustment) >= 0.01) {
        const adjustmentEntry = {
          id: uid(),
          ts: Date.now(),
          type: 'stock_edit_adjust' as const,
          accountId: previousDepositAccount.accountId,
          direction: adjustment > 0 ? 'in' as const : 'out' as const,
          amount: Math.abs(adjustment),
          currency: previousDepositAccount.currency,
          linkedEntityType: 'trade' as const,
          linkedEntityId: editingTradeId,
          tradeId: editingTradeId,
          note: `${t('ledgerEditAdjust') || 'Order edit adjustment'}: ${fmtU(existingTrade.amountUSDT)}→${fmtU(qty)} USDT, ${fmtP(existingTrade.sellPriceQAR)}→${fmtP(sell)}`,
        };
        const adjustedLedger = [...(stateWithEditDeposit.cashLedger || []), adjustmentEntry];
        finalState = {
          ...stateWithEditDeposit,
          cashLedger: adjustedLedger,
          cashQAR: deriveCashQAR(stateWithEditDeposit.cashAccounts, adjustedLedger),
        };
      }
    }

    // ── Sync the loaned-order flag with this trade's customer loan ──
    const loanSync = syncOrderLoan({
      nextState: finalState,
      tradeId: editingTradeId,
      isLoan: editIsLoan,
      customerId: customerIdForSave,
      ts,
      amountUSDT: qty,
      sell,
      fee,
      currency: baseFiat as CashCurrency,
      note: `${t('loanFromOrder')} ${fmtU(qty)} USDT @ ${fmtP(sell)}`,
      emergency: editIsEmergency,
    });
    finalState = loanSync.state;
    if (splitResult) {
      // The primary half's loan and deposit were just rescaled to the
      // remainder; the split-off half gets its own in the same proportion.
      const secondTrade = splitResult.secondTrade;
      finalState = applySplitOffFinancials({
        nextState: finalState,
        secondTrade,
        // Each customer's loan switch is their own.
        isLoan: splitIsLoan,
        // An order that already had proceeds deposited shares them out in
        // proportion, unless the second customer's own deposit was chosen.
        depositRatio: editCashDepositMode === 'none' && splitCashMode === 'none' && previousRevenue > 0
          ? Math.max(0, Math.min(1, previousDeposited / previousRevenue))
          : 0,
        depositAccount: previousDepositAccount,
        currency: baseFiat as CashCurrency,
        loanNote: `${t('loanFromOrder')} ${fmtU(secondTrade.amountUSDT)} USDT @ ${fmtP(secondTrade.sellPriceQAR)}`,
        depositNote: `${t('saleProceeds')}: ${fmtU(secondTrade.amountUSDT)} USDT @ ${fmtP(secondTrade.sellPriceQAR)}`,
      });
      // The second customer's own cash deposit, chosen in the split window.
      finalState = applyOrderCashDeposit({
        nextState: finalState,
        cashDepositMode: splitCashMode,
        cashDepositAmountRaw: splitCashAmount,
        cashDepositAccountId: splitCashAccountId,
        sell: secondTrade.sellPriceQAR,
        amountUSDT: secondTrade.amountUSDT,
        tradeId: secondTrade.id,
        baseFiatCurrency: baseFiat,
        note: `${t('saleProceeds')}: ${fmtU(secondTrade.amountUSDT)} USDT @ ${fmtP(secondTrade.sellPriceQAR)}`,
      });
    }
    const loanToast = loanSync.outcome === 'created' ? t('loanEditCreated')
      : loanSync.outcome === 'removed' ? t('loanEditRemoved')
      : loanSync.outcome === 'updated' ? t('loanEditUpdated')
      : null;

    // Propagate edits to linked server deal and trigger re-approval
    if (existingTrade.linkedDealId && !editLinkEnabled) {
      try {
        const updatedCalc = computeFIFO(state.batches, nextTrades, state.usdtTransfers).tradeCalc.get(editingTradeId!);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const updatedFifoCost = updatedCalc?.ok ? updatedCalc.slices.reduce((s: number, x: any) => s + x.cost, 0) : 0;
        // Every live deal made from this sale (one per partner it was shared
        // with) follows the edit, each keeping its own share of the sale.
        const saleDeals = allMerchantDeals.filter(d =>
          (d.id === existingTrade.linkedDealId || parseDealMeta(d.notes).local_trade === existingTrade.id)
          && isCreatorInMyMerchant(d.created_by)
          && d.status !== 'cancelled' && (d.status as string) !== 'voided');
        for (const existingDeal of saleDeals) {
          const oldMeta = parseDealMeta(existingDeal.notes);
          const updatedAvgBuy = updatedCalc?.ok ? updatedCalc.avgBuyQAR : (existingTrade.manualBuyPrice || Number(oldMeta.avg_buy) || 0);
          const leg = dealLegAfterSaleEdit(
            { saleQuantity: existingTrade.amountUSDT, dealQuantity: Number(oldMeta.quantity) || existingTrade.amountUSDT },
            { quantity: qty, fee, fifoCost: updatedFifoCost },
          );
          const preservedKeys = ['template', 'customer', 'local_trade', 'merchant_cost', 'partner_ratio', 'merchant_ratio', 'counterparty_share', 'merchant_share'];
          const preserved = preservedKeys
            .filter(k => oldMeta[k] != null)
            .map(k => `${k}: ${oldMeta[k]}`);
          const dealNoteLines = [
            ...preserved,
            `trade_date: ${new Date(ts).toISOString()}`,
            `quantity: ${leg.quantity}`,
            `sell_price: ${sell}`,
            `fifo_cost: ${leg.fifoCost}`,
            `avg_buy: ${updatedAvgBuy}`,
            `fee: ${leg.fee}`,
          ].join(' | ');
          const { error: dealUpdateError } = await supabase.from('merchant_deals').update({
            amount: leg.quantity * sell,
            notes: dealNoteLines,
            status: 'pending',
          }).eq('id', existingDeal.id);
          if (dealUpdateError) throw dealUpdateError;
          // Same as editing the deal itself: stored allocations hold the old figures.
          await supabase.from('order_allocations').delete().eq('order_id', existingDeal.id);
        }
        const resetTrades = nextTrades.map(tr =>
          tr.id === editingTradeId ? { ...tr, approvalStatus: 'pending_approval' as LinkedTradeStatus } : tr
        );
        applyState({ ...finalState, trades: resetTrades });
        await reloadMerchantData();
        // Invalidate dashboard deal KPIs so they reflect the updated quantities immediately
        void queryClient.invalidateQueries({ queryKey: ['dashboard-merchant-deals'] });
        toast.success(t('dealUpdatedReapproval'));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } catch (err: any) {
        console.error('Failed to update linked deal:', err);
        toast.error(t('dealUpdateFailed') || t('dealUpdatedReapprovalFailed') || 'Failed to update linked deal');
        return;
      }
    } else {
      applyState(finalState);
    }

    linkEditAdditions(editAdditions, editingTradeId, customerLabel(customerIdForSave) || undefined);

    if (splitResult) {
      toast.success(t('splitSuccess'));
      const { primaryTrade, secondTrade } = splitResult;
      const secondBuyerName = customerLabel(secondTrade.customerId);
      // An imported exchange order is tracked per allocation: shrink the
      // original's share and register the moved amount, so the inbox still
      // sees the whole order accounted for.
      void (async () => {
        const { data: links } = await supabase
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .from('exchange_p2p_order_links' as any)
          .select('order_id')
          .eq('entity_id', primaryTrade.id);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const link of ((links || []) as any[])) {
          await supabase
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            .from('exchange_p2p_order_links' as any)
            .update({ allocated_amount: primaryTrade.amountUSDT })
            .eq('order_id', link.order_id)
            .eq('entity_id', primaryTrade.id);
          await addOrderLink(link.order_id, 'trade', secondTrade.id, secondTrade.amountUSDT, secondBuyerName || undefined);
        }
      })().catch(err => console.warn('Failed to update exchange order links after split', err));
    }
    if (loanToast) toast.success(loanToast);
    setEditingTradeId(null);
  };

  const deleteTrade = () => {
    if (!editingTradeId) return;
    const tr = state.trades.find(x => x.id === editingTradeId);
    if (tr?.approvalStatus === 'approved') {
      toast.error(t('cannotDeleteApprovedTrade'));
      return;
    }
    // Mark as voided instead of removing — preserves audit trail and releases FIFO stock
    const nextTrades = state.trades.map(t =>
      t.id === editingTradeId ? { ...t, voided: true, approvalStatus: 'cancelled' as LinkedTradeStatus } : t
    );
    // See handleCancelTrade -- a loan from this trade otherwise outlives the
    // deletion and keeps showing in the buyer's portal; tombstoned so a
    // stale tab's next autosave can't bring it back.
    const removedLoanIds = (state.customerLoans || [])
      .filter(l => l.tradeId === editingTradeId && getLoanRepaid(l) === 0)
      .map(l => l.id);
    const nextLoans = (state.customerLoans || []).filter(l => !removedLoanIds.includes(l.id));
    const nextDeletedLoanIds = removedLoanIds.length
      ? Array.from(new Set([...(state.deletedLoanIds || []), ...removedLoanIds])).slice(-500)
      : state.deletedLoanIds;
    applyState({ ...state, trades: nextTrades, customerLoans: nextLoans, deletedLoanIds: nextDeletedLoanIds });
    setEditingTradeId(null);
  };

  // ─── Cancel / Cancellation Request ────────────────────────────────
  const handleCancelTrade = async (tradeId: string) => {
    const tr = state.trades.find(x => x.id === tradeId);
    if (!tr) return;

    // Approved trades should go through the cancellation-request confirmation flow,
    // not immediate server-side cancellation.
    if (tr.approvalStatus === 'approved') {
      setCancelTradeId(tradeId);
      return;
    }

    // If trade has a linked deal, cancel on server
    if (tr.linkedDealId) {
      try {
        await setDealStatus(tr.linkedDealId, 'cancelled');
        await reloadMerchantData();
        toast.success(t('tradeCancelled'));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } catch (err: any) { toast.error(err.message); return; }
    }

    // Also update local trade state — set voided so FIFO releases stock
    const nextTrades = state.trades.map(t =>
      t.id === tradeId ? { ...t, voided: true, approvalStatus: 'cancelled' as LinkedTradeStatus } : t
    );
    // A loan created from this trade (loanFromOrder) is otherwise never
    // cleared once the trade is cancelled -- it has no dependency on
    // trade.voided, so it keeps showing in the buyer's own portal statement
    // forever as a ghost order. Drop it here too, but only when nothing has
    // been repaid against it yet -- once a real payment exists the loan is
    // no longer purely a byproduct of this trade.
    const removedLoanIds = (state.customerLoans || [])
      .filter(l => l.tradeId === tradeId && getLoanRepaid(l) === 0)
      .map(l => l.id);
    const nextLoans = (state.customerLoans || []).filter(l => !removedLoanIds.includes(l.id));
    // A plain removal isn't enough to make the delete stick across
    // tabs/devices -- mergeArrayById on the next autosave from any other
    // open tab would just bring the loan back. See TrackerState.deletedLoanIds.
    const nextDeletedLoanIds = removedLoanIds.length
      ? Array.from(new Set([...(state.deletedLoanIds || []), ...removedLoanIds])).slice(-500)
      : state.deletedLoanIds;
    applyState({ ...state, trades: nextTrades, customerLoans: nextLoans, deletedLoanIds: nextDeletedLoanIds });
    if (!tr.linkedDealId) toast.success(t('tradeCancelled'));
  };

  const submitCancellationRequest = async () => {
    if (!cancelTradeId) return;
    const tr = state.trades.find(x => x.id === cancelTradeId);
    if (tr?.linkedDealId) {
      try {
        await setDealStatus(tr.linkedDealId, 'cancelled');
        await reloadMerchantData();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } catch (err: any) { toast.error(err.message); setCancelTradeId(null); return; }
    }
    // Set voided so FIFO releases stock
    const nextTrades = state.trades.map(t =>
      t.id === cancelTradeId ? { ...t, voided: true, approvalStatus: 'cancelled' as LinkedTradeStatus } : t
    );
    // See handleCancelTrade above -- a loan from this trade otherwise
    // outlives the cancellation and keeps showing in the buyer's portal,
    // and must be tombstoned or a stale tab's next autosave brings it back.
    const removedLoanIds = (state.customerLoans || [])
      .filter(l => l.tradeId === cancelTradeId && getLoanRepaid(l) === 0)
      .map(l => l.id);
    const nextLoans = (state.customerLoans || []).filter(l => !removedLoanIds.includes(l.id));
    const nextDeletedLoanIds = removedLoanIds.length
      ? Array.from(new Set([...(state.deletedLoanIds || []), ...removedLoanIds])).slice(-500)
      : state.deletedLoanIds;
    applyState({ ...state, trades: nextTrades, customerLoans: nextLoans, deletedLoanIds: nextDeletedLoanIds });
    setCancelTradeId(null);
    toast.success(t('tradeCancelled'));
  };

  const setDealStatus = async (dealId: string, status: string) => {
    const { error } = await supabase.rpc('set_merchant_deal_status', {
      _deal_id: dealId,
      _status: status,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    if (error) throw error;
  };

  // Server-side approve/reject for incoming merchant deals
  const approveIncomingDeal = async (dealId: string) => {
    try {
      await setDealStatus(dealId, 'approved');
      await reloadMerchantData();
      toast.success(t('tradeApproved'));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) { toast.error(err.message); }
  };

  const rejectIncomingDeal = async (dealId: string) => {
    try {
      await setDealStatus(dealId, 'rejected');
      await reloadMerchantData();
      toast.success(t('tradeRejected'));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) { toast.error(err.message); }
  };

  // ─── Merchant Deal Edit/Delete Handlers ───────────────────────────
  const openDealEdit = (deal: MerchantDeal) => {
    setEditingDealId(deal.id);
    setEditDealTitle(deal.title || '');
    setEditDealAmount(String(deal.amount || 0));
    const meta = parseDealMeta(deal.notes);
    setEditDealQty(meta.quantity || String(deal.amount || ''));
    setEditDealSell(meta.sell_price || '');
    setEditDealFee(meta.fee || '0');
    setEditDealNote(meta.note || '');
  };

  const saveDealEdit = async () => {
    if (!editingDealId) return;
    const qty = Number(editDealQty);
    const sell = Number(editDealSell);
    const fee = Number(editDealFee) || 0;
    if (!(qty > 0) || !(sell > 0)) { toast.error(t('fixFields') + ' ' + t('qty') + ', ' + t('sell')); return; }
    try {
      // Preserve immutable fields from existing notes (avg_buy, customer, local_trade, trade_date, etc.)
      // Only overwrite the editable numeric fields.
      const deal = allMerchantDeals.find(d => d.id === editingDealId);
      const existing = parseDealMeta(deal?.notes);
      const preserved = [
        existing.avg_buy ? `avg_buy: ${existing.avg_buy}` : null,
        existing.customer ? `customer: ${existing.customer}` : null,
        existing.local_trade ? `local_trade: ${existing.local_trade}` : null,
        existing.trade_date ? `trade_date: ${existing.trade_date}` : null,
        existing.template ? `template: ${existing.template}` : null,
        existing.counterparty_share ? `counterparty_share: ${existing.counterparty_share}` : null,
        existing.partner_ratio ? `partner_ratio: ${existing.partner_ratio}` : null,
        existing.merchant_ratio ? `merchant_ratio: ${existing.merchant_ratio}` : null,
        existing.merchant_share ? `merchant_share: ${existing.merchant_share}` : null,
        existing.counterparty_share_pct ? `counterparty_share_pct: ${existing.counterparty_share_pct}` : null,
        existing.merchant_share_pct ? `merchant_share_pct: ${existing.merchant_share_pct}` : null,
      ].filter(Boolean).join(' | ');
      // Use canonical key names (quantity/sell_price) so all readers work correctly
      const editedFields = `quantity: ${qty} | sell_price: ${sell} | fee: ${fee} | note: ${editDealNote}`;
      const metaNote = [preserved, editedFields].filter(Boolean).join(' | ');
      const { error } = await supabase.from('merchant_deals').update({
        title: editDealTitle,
        amount: qty * sell,
        notes: metaNote,
        status: 'pending',
      }).eq('id', editingDealId);
      if (error) throw error;
      // Purge stale order_allocations so the dashboard recalculates from updated notes.
      // Allocation records store the OLD qty/sell values and won't auto-update otherwise.
      await supabase.from('order_allocations').delete().eq('order_id', editingDealId);
      await reloadMerchantData();
      void queryClient.invalidateQueries({ queryKey: ['dashboard-merchant-deals'] });
      setEditingDealId(null);
      toast.success(t('saveCorrection'));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) { toast.error(err.message); }
  };

  const deleteDeal = async (dealId: string) => {
    try {
      await setDealStatus(dealId, 'cancelled');
      await reloadMerchantData();
      setDeleteDealConfirm(null);
      setEditingDealId(null);
      toast.success(t('dealCancelled'));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) { toast.error(err.message); }
  };

  const renderDetail = (tr: Trade, c?: TradeCalcResult) => {
    const linkedDeal = resolveLinkedOutgoingDeal(tr);
    const linkedRow = linkedDeal
      ? buildDealRowModel({ deal: linkedDeal, perspective: 'outgoing', locale: t.isRTL ? 'ar' : 'en', resolveAvgBuy: resolveDealAvgBuy, agreements: allAgreements })
      : null;
    const fifoOk = !!c?.ok;
    const ok = fifoOk || !!linkedRow?.hasAvgBuy;
    const revenue = linkedRow?.volume ?? (tr.amountUSDT * tr.sellPriceQAR);
    const cost = linkedRow?.cost ?? (c?.slices.reduce((s, sl) => s + sl.cost, 0) || 0);
    const fee = linkedRow?.fee ?? tr.feeQAR;
    const net = ok ? revenue - cost - fee : NaN;
    const slicesWithBatch = (c?.slices || []).map(sl => {
      const b = state.batches.find(x => x.id === sl.batchId);
      return { ...sl, source: b?.source || '—', price: b?.buyPriceQAR || 0, ts: b?.ts || tr.ts, pct: b && b.initialUSDT > 0 ? (sl.qty / b.initialUSDT) * 100 : 0 };
    });
    const cycleMs = slicesWithBatch.length ? tr.ts - Math.min(...slicesWithBatch.map(s => s.ts)) : null;
    return (
      <div className="tradeDetail">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 8 }}>
          <span className="pill">{new Date(tr.ts).toLocaleString()}</span>
          {ok && <span className="pill">{t('avgBuy')} {fmtP(c!.avgBuyQAR)}</span>}
          <span className="pill">{t('revenue')} {fmtC(revenue)}</span>
          {fee > 0 && <span className="pill">{t('fee')} {fmtC(fee)}</span>}
          {ok && <span className="pill">{t('cost')} {fmtC(cost)}</span>}
          <span className={`pill ${Number.isFinite(net) ? (net >= 0 ? 'good' : 'bad') : ''}`}>{t('net')} {Number.isFinite(net) ? `${net >= 0 ? '+' : ''}${fmtC(net)}` : '—'}</span>
          {cycleMs !== null && <span className="cycle-badge">{t('cycle')} {fmtDur(cycleMs)}</span>}
        </div>
        {tr.originalFiat && tr.originalFiatAmount != null && (
          <div style={{ fontSize: 10, color: 'var(--muted)', marginBottom: 8, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <span>{t('originalExchangeOrder')}:</span>
            <span className="mono" style={{ fontWeight: 700, color: 'var(--text)' }}>
              {fmtP(tr.originalFiatAmount)} {tr.originalFiat}
            </span>
            {tr.originalFiatPriceUSDT != null && (
              <span className="mono">@ {fmtP(tr.originalFiatPriceUSDT)} {tr.originalFiat}/USDT</span>
            )}
            {tr.exchangeOrderNumber && <span className="mono" style={{ opacity: 0.7 }}>#{tr.exchangeOrderNumber}</span>}
            {tr.exchangeCounterparty && <span style={{ opacity: 0.7 }}>· {tr.exchangeCounterparty}</span>}
          </div>
        )}
        {/* Show partner allocation for all linked trades */}
        {tr.linkedRelId && ok && (() => {
          const linkedRel = relationships.find(r => r.id === tr.linkedRelId);
          const counterpartyName = linkedRel?.counterparty?.display_name || '—';
          const myName = merchantProfile?.display_name || 'Me';

          // Prefer linkedRow (deal model) for op-priority; fall back to agreement lookup; then trade fields
          if (linkedRow && linkedRow.isOperatorPriority && linkedRow.operatorFee != null) {
            const names = resolveOpNames(linkedRow, linkedRel, merchantProfile?.merchant_id, merchantProfileMap, myName);
            return (
              <div style={{ display: 'grid', gap: 6, marginBottom: 8 }}>
                <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--warn) 10%, transparent)', fontSize: 10 }}>
                  ⚙️ {t('simOperatorFee')}: <strong style={{ color: 'var(--warn)', marginLeft: 4 }}>{fmtC(linkedRow.operatorFee)}</strong>
                </div>
                <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--good) 10%, transparent)', fontSize: 10 }}>
                  📊 {names.operatorName}: <strong style={{ color: 'var(--good)', marginLeft: 4 }}>{fmtC(linkedRow.operatorTotal ?? 0)}</strong>
                </div>
                <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--brand) 10%, transparent)', fontSize: 10 }}>
                  🤝 {names.lenderName}: <strong style={{ color: 'var(--brand)', marginLeft: 4 }}>{fmtC(linkedRow.lenderTotal ?? 0)}</strong>
                </div>
              </div>
            );
          }

          // Check agreement directly for op-priority (when no linked deal exists)
          const matchedAgr = allAgreements?.find(a =>
            a.relationship_id === tr.linkedRelId && a.agreement_type === 'operator_priority'
          );
          if (matchedAgr && Number.isFinite(net) && net > 0) {
            const opResult = calculateOperatorPriorityProfit({
              grossProfit: net,
              operatorRatio: Number(matchedAgr.operator_ratio) || 0,
              operatorContribution: Number(matchedAgr.operator_contribution) || 0,
              lenderContribution: Number(matchedAgr.lender_contribution) || 0,
            });
            const opMid = matchedAgr.operator_merchant_id || '';
            const opProfile = merchantProfileMap.get(opMid);
            const operatorName = opProfile?.display_name || opProfile?.nickname || opMid || 'Operator';
            let lenderMid = '';
            if (linkedRel) {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              lenderMid = (linkedRel as any).merchant_a_id === opMid ? (linkedRel as any).merchant_b_id : (linkedRel as any).merchant_a_id;
            }
            const lenderProfile = merchantProfileMap.get(lenderMid);
            const lenderName = lenderProfile?.display_name || lenderProfile?.nickname || lenderMid || 'Lender';
            return (
              <div style={{ display: 'grid', gap: 6, marginBottom: 8 }}>
                <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--warn) 10%, transparent)', fontSize: 10 }}>
                  ⚙️ {t('simOperatorFee')}: <strong style={{ color: 'var(--warn)', marginLeft: 4 }}>{fmtC(opResult.operatorFee)}</strong>
                </div>
                <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--good) 10%, transparent)', fontSize: 10 }}>
                  📊 {operatorName}: <strong style={{ color: 'var(--good)', marginLeft: 4 }}>{fmtC(opResult.operatorTotal)}</strong>
                </div>
                <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--brand) 10%, transparent)', fontSize: 10 }}>
                  🤝 {lenderName}: <strong style={{ color: 'var(--brand)', marginLeft: 4 }}>{fmtC(opResult.lenderTotal)}</strong>
                </div>
              </div>
            );
          }

          // Standard split — use percentages from linkedRow > trade fields > 50/50 default
          const effectiveMerchantPct = linkedRow?.merchantPct ?? tr.merchantPct ?? 50;
          const effectivePartnerPct = linkedRow?.partnerPct ?? tr.partnerPct ?? (100 - effectiveMerchantPct);
          const netForSplit = Number.isFinite(net) ? net : (linkedRow?.fullNet ?? 0);
          return (
            <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
              <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--good) 10%, transparent)', fontSize: 10 }}>
                📊 {myName} ({effectiveMerchantPct}%): <strong style={{ color: 'var(--good)' }}>
                  {fmtC(netForSplit * (effectiveMerchantPct / 100))}
                </strong>
              </div>
              <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--brand) 10%, transparent)', fontSize: 10 }}>
                🤝 {counterpartyName} ({effectivePartnerPct}%): <strong style={{ color: 'var(--brand)' }}>
                  {fmtC(netForSplit * (effectivePartnerPct / 100))}
                </strong>
              </div>
            </div>
          );
        })()}
        <div style={{ fontSize: 9, fontWeight: 900, letterSpacing: '.8px', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 5 }}>{t('fifoSlices')}</div>
        {fifoOk && slicesWithBatch.length ? slicesWithBatch.map(sl => (
          <div key={`${tr.id}-${sl.batchId}-${sl.qty}`} className="muted" style={{ fontSize: 10, margin: '2px 0' }}>
            {sl.source} · <span className="mono">{fmtU(sl.qty)}</span> @ <span className="mono">{fmtP(sl.price)}</span> <span className="cycle-badge">{sl.pct.toFixed(1)}{t('ofBatch')}</span>
          </div>
        )) : (
          <div className="msg">
            {linkedRow?.hasAvgBuy ? 'Cost derived from linked order details' : t('noSlices')}
          </div>
        )}
      </div>
    );
  };

  // ─── Helper styles for tables ───
  const thStyle = (right?: boolean): React.CSSProperties => ({
    padding: '7px 10px', fontSize: 9, color: 'var(--muted)', textTransform: 'uppercase',
    fontWeight: 800, letterSpacing: '.3px', whiteSpace: 'nowrap',
    textAlign: right ? 'right' : 'left',
  });
  const tdStyle = (right?: boolean): React.CSSProperties => ({
    padding: '9px 10px', fontSize: 11,
    textAlign: right ? 'right' : 'left',
    borderTop: '1px solid color-mix(in srgb, var(--line) 55%, transparent)',
  });
  const renderMargin = (margin: number) => {
    const pct = Number.isFinite(margin) ? Math.min(1, Math.abs(margin) / 0.05) : 0;
    return Number.isFinite(margin) ? (
      <td style={tdStyle()}>
        <div className={`prog ${margin < 0 ? 'neg' : ''}`} style={{ maxWidth: 70 }}><span style={{ width: `${(pct * 100).toFixed(0)}%` }} /></div>
        <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 2 }}>{(margin * 100).toFixed(2)}%</div>
      </td>
    ) : <td style={tdStyle()}><span style={{ color: 'var(--muted)', fontSize: 9 }}>—</span></td>;
  };

  const getApprovalStatusBadge = (status?: LinkedTradeStatus) => {
    if (!status) return null;
    const colors: Record<LinkedTradeStatus, { bg: string; color: string; label: string }> = {
      pending_approval: { bg: 'color-mix(in srgb, var(--warn) 15%, transparent)', color: 'var(--warn)', label: t('pendingApprovalStatus') },
      approved: { bg: 'color-mix(in srgb, var(--good) 15%, transparent)', color: 'var(--good)', label: t('approvedStatus') },
      rejected: { bg: 'color-mix(in srgb, var(--bad) 15%, transparent)', color: 'var(--bad)', label: t('rejectedStatus') },
      cancellation_pending: { bg: 'color-mix(in srgb, var(--warn) 15%, transparent)', color: 'var(--warn)', label: t('cancellationPendingStatus') },
      cancelled: { bg: 'color-mix(in srgb, var(--muted) 15%, transparent)', color: 'var(--muted)', label: t('cancelledStatus') },
    };
    const s = colors[status];
    return <span className="pill" style={{ fontSize: 8, background: s.bg, color: s.color, fontWeight: 700 }}>{s.label}</span>;
  };

  // ─── KPI computations ───

  const outKpi = useMemo(() => {
    let vol = 0, netVal = 0;
    for (const deal of subFilteredOutDeals) {
      const row = buildDealRowModel({ deal, perspective: 'outgoing', myMerchantId: merchantProfile?.merchant_id, locale: t.isRTL ? 'ar' : 'en', resolveAvgBuy: resolveDealAvgBuy, agreements: allAgreements });
      vol += row.volume;
      netVal += row.myNet ?? 0;
    }
    return { count: subFilteredOutDeals.length, vol, net: netVal };
  }, [subFilteredOutDeals, resolveDealAvgBuy, t.isRTL]);

  const renderMyOrderMobileCard = useCallback((tr: Trade) => {
    const c = derived.tradeCalc.get(tr.id);
    const linkedDeal = resolveLinkedOutgoingDeal(tr);
    const linkedRow = linkedDeal
      ? buildDealRowModel({ deal: linkedDeal, perspective: 'outgoing', locale: t.isRTL ? 'ar' : 'en', resolveAvgBuy: resolveDealAvgBuy, agreements: allAgreements })
      : null;
    const ok = !!c?.ok || !!linkedRow?.hasAvgBuy;
    const rev = linkedRow?.volume ?? (tr.amountUSDT * tr.sellPriceQAR);
    const isMerchantLinked = !!(tr.agreementFamily || tr.linkedDealId || tr.linkedRelId);
    const { rawNet, net } = saleProfit(tr, linkedRow?.fullNet);
    const cn = customerLabel(tr.customerId) || t('orderBuyerMissing');
    const linkedRel = isMerchantLinked ? relationships.find(r => r.id === tr.linkedRelId) : null;
    const isExpanded = !!expandedCards[tr.id];
    const qty = linkedRow?.quantity ?? tr.amountUSDT;
    const rate = linkedRow?.sellPrice ?? tr.sellPriceQAR;
    const loan = loanByTradeId.get(tr.id);
    const isLoaned = !!loan;
    const loanPct = loan ? Math.min(100, Math.round((getLoanRepaid(loan) / (loan.principal || 1)) * 100)) : 0;

    return (
      <div key={`mobile-trade-${tr.id}`} className="panel" style={{ margin: '0 0 8px', overflow: 'hidden', ...(isLoaned ? { borderLeft: '3px solid var(--warn)', background: 'color-mix(in srgb, var(--warn) 6%, var(--panel))' } : {}) }}>
        {/* ── Header: buyer name + edit/details + date ── */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, padding: '9px 12px' }}>
          <div style={{ fontSize: 13, fontWeight: 700, minWidth: 0, overflow: 'hidden', letterSpacing: '-0.01em', flex: 1, display: 'flex', alignItems: 'center', gap: 4 }}>
            {isMerchantLinked && <span style={{ fontSize: 10, verticalAlign: 'middle', flexShrink: 0 }}>🤝</span>}
            <span title={cn} style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cn}</span>
            {tr.importedFrom && (
              <span title={`Imported from ${EXCHANGE_LABELS[tr.importedFrom]}`} style={{ fontSize: 10, flexShrink: 0, lineHeight: 1 }}>
                {tr.importedFrom === 'binance' ? '⚡' : '🔶'}
              </span>
            )}
            {!tr.importedFrom && <ManualBadge iconOnly className="manual-mark-sm" />}
            {loan && (
              <span
                className={`pill ${loan.status === 'closed' ? 'good' : 'warn'}`}
                title={`${t('loanRepaymentHistory')}: ${fmtTotal(getLoanRepaid(loan))} / ${fmtTotal(loan.principal)} ${loan.currency}`}
                style={{ fontSize: 9, flexShrink: 0, whiteSpace: 'nowrap' }}
              >
                🤝 {loan.status === 'closed' ? `✅ ${t('loanStatusClosed')}` : `${loanPct}%`}
              </span>
            )}
            {loan?.emergency && <span className="pill bad" title={t('emergencyTag')} aria-label={t('emergencyTag')} style={{ fontSize: 9, flexShrink: 0, padding: '1px 4px', lineHeight: 1.2 }}>🚨</span>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
            <button className="rowBtn" style={{ padding: '2px 6px', fontSize: 9, minHeight: 22, lineHeight: 1 }}
              onClick={(e) => { e.stopPropagation(); setDetailsOpen(prev => ({ ...prev, [tr.id]: !prev[tr.id] })); }}>
              {detailsOpen[tr.id] ? t('hideDetails') : t('details')}
            </button>
            {(!tr.approvalStatus || tr.approvalStatus === 'pending_approval') && (
              <button className="rowBtn" style={{ padding: '2px 6px', fontSize: 9, minHeight: 22, lineHeight: 1 }}
                onClick={(e) => { e.stopPropagation(); openEdit(tr.id); }}>
                {t('edit')}
              </button>
            )}
            <div className="mono" style={{ fontSize: 10, color: 'var(--muted)', marginLeft: 2 }}>{fmtDate(tr.ts)}</div>
          </div>
        </div>

        {/* ── Data grid: 4 columns ── */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 0, borderTop: '1px solid var(--line2)', borderBottom: detailsOpen[tr.id] ? '1px solid var(--line2)' : undefined }}>
          <div style={{ padding: '8px 8px', borderRight: '1px solid var(--line2)' }}>
            <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 3 }}>{t('qty')}</div>
            <div className="mono" style={{ fontSize: 12, fontWeight: 800 }}>{fmtU(qty)}</div>
          </div>
          <div style={{ padding: '8px 8px', borderRight: '1px solid var(--line2)', textAlign: 'center' }}>
            <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 3 }}>{t('otcRate')}</div>
            <div className="mono" style={{ fontSize: 12, fontWeight: 800 }}>{fmtP(rate)}</div>
          </div>
          <div style={{ padding: '8px 8px', borderRight: '1px solid var(--line2)', textAlign: 'center' }}>
            <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 3 }}>{t('volume')}</div>
            <div className="mono" style={{ fontSize: 12, fontWeight: 800, color: 'var(--warn)' }}>{fmtC(rev)}</div>
          </div>
          <div style={{ padding: '8px 8px', textAlign: 'right' }}>
            <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 3 }}>{t('net')}</div>
            <div className="mono" style={{ fontSize: 12, fontWeight: 800, color: Number.isFinite(net) ? (net >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--muted2)' }}>
              {Number.isFinite(net) ? `${net >= 0 ? '+' : ''}${fmtC(net)}` : '—'}
            </div>
          </div>
        </div>

        {/* ── Details (inline, no expand needed) ── */}
        {detailsOpen[tr.id] && (
          <div style={{ padding: '10px 12px' }}>
            {isMerchantLinked && linkedRel && (
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 8, fontSize: 11 }}>
                <span className="muted">{t('merchant')}</span>
                <strong style={{ textAlign: 'right' }}>{linkedRel.counterparty?.display_name || '—'}</strong>
              </div>
            )}
            {loan && (
              <div style={{ marginBottom: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--muted)', marginBottom: 3 }}>
                  <span>{t('loanRepaymentHistory')}</span>
                  <span className="mono">{fmtTotal(getLoanRepaid(loan))} / {fmtTotal(loan.principal)} {loan.currency}</span>
                </div>
                <div className="prog" style={{ height: 6 }}>
                  <span style={{ width: `${loanPct}%`, background: loan.status === 'closed' ? 'var(--good)' : 'var(--warn)' }} />
                </div>
              </div>
            )}
            {renderDetail(tr, c)}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
              {tr.approvalStatus === 'pending_approval' && (
                <button className="rowBtn" style={{ color: 'var(--bad)', minHeight: 34 }} onClick={() => handleCancelTrade(tr.id)}>{t('cancel')}</button>
              )}
              {tr.approvalStatus === 'approved' && (
                <button className="rowBtn" style={{ color: 'var(--warn)', minHeight: 34 }} onClick={() => handleCancelTrade(tr.id)}>{t('requestCancellation')}</button>
              )}
              {resolveTradePortalUserId(tr, state.customers, portalLinks) && (
                <button className="rowBtn" style={{ minHeight: 34, color: 'var(--brand)' }} onClick={() => pushTradeToClient(tr)}>
                  📤 {t('pushToClientPortal')}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }, [derived.tradeCalc, resolveLinkedOutgoingDeal, resolveDealAvgBuy, relationships, state.customers, t, detailsOpen, expandedCards, renderDetail, openEdit, handleCancelTrade, pushTradeToClient, connectedCustomers, portalLinks, fmtC, fmtU, fmtP, loanByTradeId]);

  const renderOrdersMobileCard = useCallback((deal: MerchantDeal, perspective: 'incoming' | 'outgoing') => {
    const rel = relationships.find(r => r.id === deal.relationship_id);
    const row = buildDealRowModel({ deal, perspective, myMerchantId: merchantProfile?.merchant_id, locale: t.isRTL ? 'ar' : 'en', resolveAvgBuy: resolveDealAvgBuy, agreements: allAgreements });
    const merchantName = rel?.counterparty?.display_name || '—';
    const marginLabel = row.margin != null && row.margin !== 0 ? `${(row.margin * 100).toFixed(2)}%` : null;

    const cardKey = `deal-${deal.id}`;
    const isExpanded = !!expandedCards[cardKey];
    const netDisplay = !row.hasAvgBuy ? null : (row.myNet ?? row.fullNet ?? null);
    const statusPillCls = deal.status === 'approved' ? 'good' : deal.status === 'rejected' ? 'bad' : 'warn';

    return (
      <div key={`mobile-${deal.id}`} id={cardKey} data-deal-id={deal.id} className="panel" style={{ margin: '0 0 8px', overflow: 'hidden' }}>
        {/* ── Header: merchant name + status + date ── */}
        <button
          onClick={() => setExpandedCards(prev => ({ ...prev, [cardKey]: !prev[cardKey] }))}
          style={{ width: '100%', background: 'none', border: 'none', padding: '10px 12px 0', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', WebkitTapHighlightColor: 'transparent' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <div style={{ fontSize: 13, fontWeight: 700, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', letterSpacing: '-0.01em' }}>
              {merchantName}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <span className={`pill ${statusPillCls}`} style={{ fontSize: 9 }}>{deal.status}</span>
              <div className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>{row.dateLabel}</div>
            </div>
          </div>

          {/* ── Data grid: 4 columns ── */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 0, borderTop: '1px solid var(--line2)', borderBottom: '1px solid var(--line2)' }}>
            <div style={{ padding: '8px 8px', borderRight: '1px solid var(--line2)' }}>
              <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 3 }}>{t('qty')}</div>
              <div className="mono" style={{ fontSize: 12, fontWeight: 800 }}>{fmtU(row.quantity)}</div>
            </div>
            <div style={{ padding: '8px 8px', borderRight: '1px solid var(--line2)', textAlign: 'center' }}>
              <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 3 }}>{t('otcRate')}</div>
              <div className="mono" style={{ fontSize: 12, fontWeight: 800 }}>{row.sellPrice > 0 ? fmtP(row.sellPrice) : '—'}</div>
            </div>
            <div style={{ padding: '8px 8px', borderRight: '1px solid var(--line2)', textAlign: 'center' }}>
              <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 3 }}>{t('volume')}</div>
              <div className="mono" style={{ fontSize: 12, fontWeight: 800, color: 'var(--warn)' }}>{fmtC(row.volume)}</div>
            </div>
            <div style={{ padding: '8px 8px', textAlign: 'right' }}>
              <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 3 }}>{t('net')}</div>
              <div className="mono" style={{ fontSize: 12, fontWeight: 800, color: netDisplay != null ? (netDisplay >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--muted2)' }}>
                {netDisplay != null ? `${netDisplay >= 0 ? '+' : ''}${fmtC(netDisplay)}` : '—'}
              </div>
            </div>
          </div>

          {/* ── Footer: margin + chevron ── */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 10px', gap: 8 }}>
            <div>
              {marginLabel && <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>{marginLabel}</span>}
            </div>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--brand)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ transform: isExpanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s cubic-bezier(0.4,0,0.2,1)', opacity: 0.5, flexShrink: 0 }}><path d="M6 9l6 6 6-6"/></svg>
          </div>
        </button>
        {/* ── Expanded detail ── */}
        {isExpanded && (
          <div style={{ borderTop: '1px solid var(--line2)', padding: '10px 12px' }}>
            <div style={{ display: 'grid', gap: 6, marginBottom: 10, fontSize: 11 }}>
              {row.buyer && (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span className="muted">{t('buyer')}</span>
                  <strong style={{ textAlign: 'right', maxWidth: '62%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.buyer}</strong>
                </div>
              )}
              {row.myPct != null && row.fullNet != null && row.myNet != null && row.fullNet !== row.myNet && (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span className="muted">{t('net')} ({t('myCut')})</span>
                  <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1 }}>
                    <span style={{ color: 'var(--muted)', fontSize: 9, textDecoration: 'line-through' }}>{row.fullNet >= 0 ? '+' : ''}{fmtC(row.fullNet)}</span>
                    <strong style={{ color: row.myNet >= 0 ? 'var(--good)' : 'var(--bad)' }}>{row.myNet >= 0 ? '+' : ''}{fmtC(row.myNet)}</strong>
                  </span>
                </div>
              )}
            </div>
            <button
              className="rowBtn"
              style={{ width: '100%', minHeight: 36, marginBottom: 8, fontSize: 11 }}
              onClick={() => setDetailsOpen(prev => ({ ...prev, [cardKey]: !prev[cardKey] }))}
            >
              {detailsOpen[cardKey] ? t('hideDetails') : t('details')}
            </button>
            {detailsOpen[cardKey] && (
              <div style={{ marginBottom: 8, padding: 8, background: 'color-mix(in srgb, var(--panel2) 60%, transparent)', borderRadius: 6 }}>
                {row.hasAvgBuy && row.fullNet != null && (
                  <div style={{ display: 'grid', gap: 6, marginBottom: 8 }}>
                    {(() => {
                      const names = resolveOpNames(row, rel, merchantProfile?.merchant_id, merchantProfileMap, merchantProfile?.display_name || 'Me');
                      return row.isOperatorPriority && row.operatorFee != null ? (
                        <>
                          <div style={{ padding: '6px 10px', borderRadius: 4, background: 'color-mix(in srgb, var(--warn) 10%, transparent)', fontSize: 11 }}>
                            ⚙️ {t('simOperatorFee')}: <strong style={{ color: 'var(--warn)', marginLeft: 4 }}>{fmtC(row.operatorFee)}</strong>
                          </div>
                          <div style={{ padding: '6px 10px', borderRadius: 4, background: 'color-mix(in srgb, var(--good) 10%, transparent)', fontSize: 11 }}>
                            📊 {names.operatorName} ({t('operatorGets')}): <strong style={{ color: 'var(--good)', marginLeft: 4 }}>{fmtC(row.operatorTotal ?? 0)}</strong>
                          </div>
                          <div style={{ padding: '6px 10px', borderRadius: 4, background: 'color-mix(in srgb, var(--brand) 10%, transparent)', fontSize: 11 }}>
                            🤝 {names.lenderName} ({t('lenderGets')}): <strong style={{ color: 'var(--brand)', marginLeft: 4 }}>{fmtC(row.lenderTotal ?? 0)}</strong>
                          </div>
                        </>
                      ) : (
                        <>
                          <div style={{ padding: '6px 10px', borderRadius: 4, background: 'color-mix(in srgb, var(--good) 10%, transparent)', fontSize: 11 }}>
                            📊 {perspective === 'outgoing' ? (merchantProfile?.display_name || 'Me') : merchantName} ({row.merchantPct}%):
                            <strong style={{ color: 'var(--good)', marginLeft: 4 }}>{fmtC(row.fullNet * (row.merchantPct! / 100))}</strong>
                          </div>
                          <div style={{ padding: '6px 10px', borderRadius: 4, background: 'color-mix(in srgb, var(--brand) 10%, transparent)', fontSize: 11 }}>
                            🤝 {perspective === 'outgoing' ? merchantName : (merchantProfile?.display_name || 'Me')} ({row.partnerPct}%):
                            <strong style={{ color: 'var(--brand)', marginLeft: 4 }}>{fmtC(row.fullNet * (row.partnerPct! / 100))}</strong>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                )}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  <span className="pill">{row.dateLabel}</span>
                  {row.hasAvgBuy && <span className="pill">{t('avgBuy')} {fmtP(row.avgBuy)}</span>}
                  <span className="pill">{t('revenue')} {fmtC(row.volume)}</span>
                  {row.fee > 0 && <span className="pill">{t('fee')} {fmtC(row.fee)}</span>}
                  {row.hasAvgBuy && row.cost > 0 && <span className="pill">{t('cost')} {fmtC(row.cost)}</span>}
                  <span className={`pill ${row.fullNet != null ? (row.fullNet >= 0 ? 'good' : 'bad') : ''}`}>
                    {t('net')} {row.fullNet != null ? `${row.fullNet >= 0 ? '+' : ''}${fmtC(row.fullNet)}` : '—'}
                  </span>
                </div>
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
              {perspective === 'incoming' && deal.status === 'pending' && (
                <>
                  <button className="rowBtn" style={{ color: 'var(--good)', fontWeight: 700, minHeight: 40 }} onClick={() => approveIncomingDeal(deal.id)}>{t('approve')}</button>
                  <button className="rowBtn" style={{ color: 'var(--bad)', minHeight: 40 }} onClick={() => rejectIncomingDeal(deal.id)}>{t('reject')}</button>
                </>
              )}
              {perspective === 'incoming' && deal.status === 'approved' && (
                <span className="pill" style={{ fontSize: 10, background: 'color-mix(in srgb, var(--good) 15%, transparent)', color: 'var(--good)', fontWeight: 700, gridColumn: '1 / -1', textAlign: 'center' }}>✅ {t('approvedStatus')}</span>
              )}
              {perspective === 'incoming' && deal.status === 'rejected' && (
                <span className="pill" style={{ fontSize: 10, background: 'color-mix(in srgb, var(--bad) 15%, transparent)', color: 'var(--bad)', fontWeight: 700, gridColumn: '1 / -1', textAlign: 'center' }}>❌ {t('rejectedStatus')}</span>
              )}
              {perspective === 'outgoing' && deal.status === 'pending' && (
                <>
                  <button className="rowBtn" onClick={() => openDealEdit(deal)} style={{ minHeight: 40 }}>{t('edit')}</button>
                  <button className="rowBtn" style={{ color: 'var(--bad)', minHeight: 40 }} onClick={() => setDeleteDealConfirm(deal.id)}>{t('cancel')}</button>
                </>
              )}
              {perspective === 'outgoing' && deal.status === 'approved' && (
                <button className="rowBtn" style={{ color: 'var(--bad)', minHeight: 40, gridColumn: '1 / -1' }} onClick={() => setDeleteDealConfirm(deal.id)}>{t('cancel')}</button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }, [relationships, t, resolveDealAvgBuy, approveIncomingDeal, rejectIncomingDeal, openDealEdit, detailsOpen, expandedCards, fmtC, fmtP, fmtU, merchantProfile, merchantProfileMap, allAgreements]);

  const inKpi = useMemo(() => {
    let vol = 0, netVal = 0;
    for (const deal of subFilteredInDeals) {
      const row = buildDealRowModel({ deal, perspective: 'incoming', myMerchantId: merchantProfile?.merchant_id, locale: t.isRTL ? 'ar' : 'en', resolveAvgBuy: resolveDealAvgBuy, agreements: allAgreements });
      vol += row.volume;
      netVal += row.myNet ?? 0;
    }
    return { count: subFilteredInDeals.length, vol, net: netVal };
  }, [subFilteredInDeals, resolveDealAvgBuy, t.isRTL]);

  // The unit is only ever QAR/EGP/USDT and is already implied by the label
  // (VOLUME, NET P&L, TOTAL EGP...) -- keeping it in the value made long
  // numbers overflow the narrow KPI box and run into the next card.
  const stripUnit = (s: string) => s.replace(/\s*(QAR|EGP|USDT)$/i, '');
  const renderKpiBar = (kpi: { count: number; qty?: number; vol: number; net: number; egpTotal?: number | null }) => {
    if (v2) return null; // the redesigned layout draws its figures at the top of the page
    const avgDeal = kpi.qty == null && kpi.count > 0 ? kpi.vol / kpi.count : null;
    const kpis = [
      { label: 'COUNT', value: String(kpi.count) },
      ...(kpi.qty != null ? [{ label: 'USDT QTY', value: fmtU(kpi.qty) }] : []),
      { label: 'VOLUME', value: stripUnit(fmtC(kpi.vol)) },
      netHidden
        ? { label: 'NET P&L', value: MASK, eye: true }
        : { label: 'NET P&L', value: `${kpi.net >= 0 ? '+' : ''}${stripUnit(fmtC(kpi.net))}`, color: kpi.net >= 0 ? 'var(--good)' : 'var(--bad)', eye: true },
      ...(avgDeal != null ? [{ label: 'AVG DEAL', value: stripUnit(fmtC(avgDeal)) }] : []),
      ...(kpi.egpTotal != null ? [{ label: 'TOTAL EGP', value: fmtTotal(kpi.egpTotal) }] : []),
    ];
    return (
      <div className="orders-kpi-bar" style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
        {kpis.map(k => (
          <div key={k.label} style={{
            flex: '1 1 60px', minWidth: 60,
            padding: '5px 9px',
            background: 'color-mix(in srgb, var(--brand) 5%, transparent)',
            border: '1px solid color-mix(in srgb, var(--brand) 14%, transparent)',
            borderRadius: 8,
          }}>
            <div style={{ fontSize: 7, color: 'var(--muted)', fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 2, whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>{k.label}{'eye' in k && k.eye && <NetProfitToggle className="inline" />}</div>
            <div className="mono" style={{ fontSize: 12, fontWeight: 800, color: ('color' in k && k.color) || 'var(--fg)', whiteSpace: 'nowrap' }}>{k.value}</div>
          </div>
        ))}
      </div>
    );
  };


  // ── Redesigned phone layout: figures, months and cards, all from the same data as the classic layout ──
  const v2Months = useMemo(() => availableMonths.map(m => {
    const [y, mm] = m.split('-');
    const d = new Date(parseInt(y), parseInt(mm) - 1);
    const loc = t.lang === 'ar' ? 'ar-EG' : 'en-US';
    return { key: m, label: d.toLocaleString(loc, { month: 'short', year: '2-digit' }), long: d.toLocaleString(loc, { month: 'long', year: 'numeric' }) };
  }), [availableMonths, t.lang]);

  /** Incoming and outgoing merchant deals share one tab; a small switch inside it picks the direction. */
  const tabGroup: 'my' | 'deals' | 'usdt' | 'customers' | 'calendar' = activeTab === 'incoming' || activeTab === 'outgoing' ? 'deals' : activeTab;
  const selectTabGroup = (id: 'my' | 'deals' | 'usdt' | 'customers' | 'calendar') => {
    setSearchParams(previous => { const next = new URLSearchParams(previous); next.set('tab', id); return next; });
    setThShown(40);
    if (id === 'my') { setActiveTab('my'); setMerchantOrderEnabled(false); }
    else if (id === 'customers' || id === 'usdt' || id === 'calendar') { setActiveTab(id); setMerchantOrderEnabled(false); }
    else { setActiveTab(activeTab === 'outgoing' ? 'outgoing' : 'incoming'); setMerchantOrderEnabled(true); setLinkedRelId(''); setSelectedTemplateId(null); setSaleAmount(''); }
  };
  const waitingInDeals = filteredIncomingMerchantDeals.filter(d => d.status === 'pending').length;
  const dealDirectionSwitch = (activeTab === 'incoming' || activeTab === 'outgoing') ? (
    <div className="deal-dir-switch" role="tablist" aria-label={t('tabMerchantDeals')}>
      {([['incoming', t('incomingOrders'), '📥'], ['outgoing', t('outgoingOrders'), '📤']] as const).map(([id, label, ic]) => (
        <button key={id} type="button" role="tab" aria-selected={activeTab === id} className={activeTab === id ? 'on' : ''}
          onClick={() => { setThShown(40); setActiveTab(id); setMerchantOrderEnabled(true); setLinkedRelId(''); setSelectedTemplateId(null); setSaleAmount(''); }}>
          {ic} {label}{id === 'incoming' && waitingInDeals > 0 ? <b>{waitingInDeals}</b> : null}
        </button>
      ))}
    </div>
  ) : null;
  const usdtTransfersTab = (
    <UsdtTransfersTab
      state={state}
      derived={derived}
      applyStateAndCommit={applyStateAndCommit}
      initialWorkspace={(routerLocation.state as { merchantWorkspace?: string } | null)?.merchantWorkspace === 'consignments' ? 'consignments' : 'loans'}
      onImportPurchase={() => { navigate('/trading/stock'); toast(t('mloanImportPurchaseHint')); }}
    />
  );

  const v2KpiSource = activeTab === 'incoming' ? inKpi : activeTab === 'outgoing' ? outKpi : myKpi;
  const v2Kpis: V2Kpi[] = (() => {
    if (!(v2 || taheito) || activeTab === 'customers' || activeTab === 'usdt' || activeTab === 'calendar') return [];
    const isMy = activeTab === 'my';
    const rows = isMy ? subFilteredMy : [];
    const sparkOf = (pick: (tr: Trade) => number) => bucketSeries(rows.map(tr => ({ ts: tr.ts, value: pick(tr) })));
    const netOf = (tr: Trade) => {
      const { net } = saleProfit(tr);
      return Number.isFinite(net) ? net : 0;
    };
    const change = isMy ? orderCountChange(allTrades.filter(tr => !tr.voided && tr.approvalStatus !== 'cancelled').map(tr => tr.ts), selectedMonth, Date.now()) : null;
    const k = v2KpiSource as { count: number; qty?: number; vol: number; net: number };
    const cards: V2Kpi[] = [
      { key: 'count', label: t('ov2TotalOrders'), Icon: ListChecks, tone: 'brand', sparkTone: 'good', value: String(k.count), delta: change, deltaLabel: t('ov2VsLast'), spark: isMy ? sparkOf(() => 1) : undefined, kind: 'line' },
      ...(k.qty != null ? [{ key: 'qty', label: t('ov2UsdtQty'), Icon: Layers, tone: 'good' as const, sparkTone: 'brand' as const, value: fmtU(k.qty), unit: 'USDT', spark: sparkOf(tr => tr.amountUSDT) }] : []),
      { key: 'vol', label: t('ov2TotalVolume'), Icon: ArrowLeftRightIcon, tone: 'brand2', value: splitMoney(fmtC(k.vol)).n, unit: splitMoney(fmtC(k.vol)).u || undefined, spark: sparkOf(tr => tr.amountUSDT * tr.sellPriceQAR) },
      netHidden
        ? { key: 'net', label: t('ov2NetProfit'), Icon: TrendingUp, tone: 'good', value: MASK, action: <NetProfitToggle className="inline" /> }
        : { key: 'net', label: t('ov2NetProfit'), Icon: TrendingUp, tone: 'good', sparkWide: true, valueTone: k.net >= 0 ? 'good' : 'bad', value: `${k.net >= 0 ? '+' : ''}${splitMoney(fmtC(k.net)).n}`, unit: splitMoney(fmtC(k.net)).u || undefined, spark: sparkOf(netOf), kind: 'line', action: <NetProfitToggle className="inline" /> },
    ];
    return cards;
  })();
  const v2Extras = !(v2 || taheito) ? [] : [
    ...(activeTab === 'my' && buyerFilter && myKpi.egpTotal != null ? [{ key: 'egp', label: t('ov2TotalEgp'), value: fmtTotal(myKpi.egpTotal) }] : []),
    ...(activeTab !== 'my' && activeTab !== 'customers' && activeTab !== 'usdt' && activeTab !== 'calendar' && v2KpiSource.count > 0 ? [{ key: 'avg', label: t('ov2AvgDeal'), value: stripUnit(fmtC(v2KpiSource.vol / v2KpiSource.count)) }] : []),
  ];

  const tradeFigures = (tr: Trade) => {
    const c = derived.tradeCalc.get(tr.id);
    const linkedDeal = resolveLinkedOutgoingDeal(tr);
    const linkedRow = linkedDeal
      ? buildDealRowModel({ deal: linkedDeal, perspective: 'outgoing', locale: t.isRTL ? 'ar' : 'en', resolveAvgBuy: resolveDealAvgBuy, agreements: allAgreements })
      : null;
    const rev = linkedRow?.volume ?? (tr.amountUSDT * tr.sellPriceQAR);
    const isMerchantLinked = !!(tr.agreementFamily || tr.linkedDealId || tr.linkedRelId);
    const { rawNet, net } = saleProfit(tr, linkedRow?.fullNet);
    const name = customerLabel(tr.customerId) || t('orderBuyerMissing');
    const linkedRel = isMerchantLinked ? relationships.find(r => r.id === tr.linkedRelId) : null;
    const qty = linkedRow?.quantity ?? tr.amountUSDT;
    const rate = linkedRow?.sellPrice ?? tr.sellPriceQAR;
    const loan = loanByTradeId.get(tr.id);
    const loanPct = loan ? Math.min(100, Math.round((getLoanRepaid(loan) / (loan.principal || 1)) * 100)) : 0;
    const reference = orderRefs.get(tr.id) ?? '';
    const portalUser = resolveTradePortalUserId(tr, state.customers, portalLinks);
    const locale = t.lang === 'ar' ? 'ar-u-nu-latn' : 'en-US';
    const when = new Date(tr.ts);
    return { c, linkedDeal, linkedRow, rev, isMerchantLinked, rawNet, net, name, linkedRel, qty, rate, loan, loanPct, reference, portalUser, locale, when };
  };

  const tradeStatus = (tr: Trade, loan: CustomerLoan | undefined): { label: string; kind: 'good' | 'warn' | 'bad' } => {
    if (tr.voided || tr.approvalStatus === 'cancelled') return { label: t('ov2Cancelled'), kind: 'bad' as const };
    if (!hasSavedOrderBuyer(state.customers, tr.customerId)) return { label: t('orderBuyerMissing'), kind: 'bad' as const };
    if (tr.approvalStatus === 'pending_approval') return { label: t('ov2Pending'), kind: 'warn' as const };
    if (tr.approvalStatus === 'rejected') return { label: t('ov2Rejected'), kind: 'bad' as const };
    if (loan) {
      const remaining = getLoanRemaining(loan);
      return remaining > 0
        ? { label: `${t('ov2Due')} ${fmtTotal(remaining)} ${localCur(loan.currency, t.lang)}`, kind: 'warn' as const }
        : { label: t('ov2Repaid'), kind: 'good' as const };
    }
    return { label: t('ov2CashSale'), kind: 'good' as const };
  };

  const renderMyOrderV2Card = (tr: Trade) => {
    const { c, linkedDeal, linkedRow, rev, isMerchantLinked, net, name, linkedRel, qty, rate, loan, loanPct, reference, portalUser, locale, when } = tradeFigures(tr);

    const menu: V2MenuItem[] = [
      ...((!tr.approvalStatus || tr.approvalStatus === 'pending_approval') ? [{ key: 'edit', label: t('edit'), onClick: () => openEdit(tr.id) }] : []),
      ...(tr.approvalStatus === 'pending_approval' ? [{ key: 'cancel', label: t('cancel'), tone: 'bad' as const, onClick: () => handleCancelTrade(tr.id) }] : []),
      ...(tr.approvalStatus === 'approved' ? [{ key: 'reqcancel', label: t('requestCancellation'), tone: 'warn' as const, onClick: () => handleCancelTrade(tr.id) }] : []),
      ...(portalUser ? [{ key: 'push', label: `📤 ${t('pushToClientPortal')}`, tone: 'brand' as const, onClick: () => pushTradeToClient(tr) }] : []),
      { key: 'details', label: detailsOpen[tr.id] ? t('ov2Hide') : t('ov2Details'), onClick: () => setDetailsOpen(prev => ({ ...prev, [tr.id]: !prev[tr.id] })) },
      { key: 'copy', label: t('ov2Copy'), onClick: () => { void navigator.clipboard?.writeText(reference); toast.success(t('ov2Copied')); } },
    ];

    const secondaryMarks = (
      <>
        <span className="ov2-mark-relation">{isMerchantLinked && <span style={{ fontSize: 'calc(9 * var(--cpx))' }}>🤝</span>}</span>
        <span className="ov2-mark-loan">{loan && (
          <span
            className={`pill ${loan.status === 'closed' ? 'good' : 'warn'}`}
            title={`${t('loanRepaymentHistory')}: ${fmtTotal(getLoanRepaid(loan))} / ${fmtTotal(loan.principal)} ${loan.currency}`}
            style={{ fontSize: 'calc(7.5 * var(--cpx))', whiteSpace: 'nowrap', padding: 'calc(1 * var(--cpx)) calc(6 * var(--cpx))' }}
          >
            🤝 {loan.status === 'closed' ? `✅ ${t('loanStatusClosed')}` : `${loanPct}%`}
          </span>
        )}</span>
        <span className="ov2-mark-alert">{loan?.emergency && <span className="pill bad" title={t('emergencyTag')} aria-label={t('emergencyTag')} style={{ fontSize: 'calc(7.5 * var(--cpx))' }}>🚨</span>}</span>
      </>
    );

    const status = tradeStatus(tr, loan);

    return (
      <OrdersV2Card
        compactHeader
        alignedMarks
        key={`v2-trade-${tr.id}`}
        id={tr.id}
        name={name}
        initial={initialOf(name)}
        tone={avatarTone(name, 5)}
        marks={<span className="ov2-mark-source">{tr.importedFrom ? <ImportedBadge exchange={tr.importedFrom} /> : <ManualBadge />}</span>}
        secondaryMarks={secondaryMarks}
        reference={reference}
        statusLabel={status.label}
        statusKind={status.kind}
        dateText={when.toLocaleDateString(locale)}
        timeText={when.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })}
        qty={`${fmtU(qty)} USDT`}
        rate={`${fmtP(rate)} ${splitMoney(fmtC(1)).u}`.trim()}
        volume={fmtC(rev)}
        net={Number.isFinite(net) ? `${net >= 0 ? '+' : ''}${fmtC(net)}` : '—'}
        netTone={Number.isFinite(net) ? (net >= 0 ? 'good' : 'bad') : 'muted'}
        labels={{ qty: t('qty'), rate: t('otcRate'), volume: t('volume'), net: t('net') }}
        detailsLabel={detailsOpen[tr.id] ? t('ov2Hide') : t('ov2Details')}
        detailsOpen={!!detailsOpen[tr.id]}
        onDetails={() => setDetailsOpen(prev => ({ ...prev, [tr.id]: !prev[tr.id] }))}
        menu={menu}
        menuLabel={t('ov2Menu')}
        onChat={portalUser ? () => navigate('/chat') : undefined}
        chatLabel={t('ov2Chat')}
        copyLabel={t('ov2Copy')}
        copiedLabel={t('ov2Copied')}
        highlight={loan ? 'loan' : null}
      >
        {isMerchantLinked && linkedRel && (
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 8, fontSize: 12 }}>
            <span className="muted">{t('merchant')}</span>
            <strong style={{ textAlign: 'right' }}>{linkedRel.counterparty?.display_name || '—'}</strong>
          </div>
        )}
        {loan && (
          <div style={{ marginBottom: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--muted)', marginBottom: 3 }}>
              <span>{t('loanRepaymentHistory')}</span>
              <span className="mono">{fmtTotal(getLoanRepaid(loan))} / {fmtTotal(loan.principal)} {loan.currency}</span>
            </div>
            <div className="prog" style={{ height: 6 }}>
              <span style={{ width: `${loanPct}%`, background: loan.status === 'closed' ? 'var(--good)' : 'var(--warn)' }} />
            </div>
          </div>
        )}
        {renderDetail(tr, c)}
      </OrdersV2Card>
    );
  };

  const v2SearchValue = settings.searchQuery || '';
  const v2FiltersActive = Boolean(buyerFilter || dayFilter);

  // ═══ Taheito design ═══ the page drawn from the kit: hero, main card (tabs, months, tools, tiles), stripe cards, detail sheet.
  const thLang: 'en' | 'ar' = t.lang === 'ar' ? 'ar' : 'en';
  const thTone = (kind: 'good' | 'warn' | 'bad'): ThTone => (kind === 'good' ? 'ok' : kind);
  const thStripe = (kind: 'good' | 'warn' | 'bad'): ThStripe => (kind === 'good' ? 'done' : kind === 'bad' ? 'alert' : 'prep');
  const thMoney = (n: number) => splitMoney(fmtC(n));

  const thDealStatus = (deal: MerchantDeal): { label: string; kind: 'good' | 'warn' | 'bad' } =>
    deal.status === 'approved' ? { label: t('approved'), kind: 'good' }
      : deal.status === 'rejected' ? { label: t('rejected'), kind: 'bad' }
        : { label: t('ov2Pending'), kind: 'warn' };

  /** Approved partner deals that have no order of their own in the list, as the phone list shows them. */
  const thUnlinkedDeals = () => {
    const localTradeIds = new Set(subFilteredMy.map(tr => tr.id));
    const linked = new Set<string>();
    allMerchantDeals.forEach(d => {
      const lt = parseDealMeta(d.notes).local_trade;
      if (lt && localTradeIds.has(lt)) linked.add(d.id);
    });
    return allMerchantDeals.filter(d => {
      if (!isDealVisible(d) || linked.has(d.id) || d.status !== 'approved') return false;
      if (selectedMonth === 'all') return true;
      const dd = new Date(d.created_at);
      return `${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, '0')}` === selectedMonth;
    });
  };

  const thTradeCard = (tr: Trade) => {
    const f = tradeFigures(tr);
    const status = tradeStatus(tr, f.loan);
    const vol = thMoney(f.rev);
    const net = Number.isFinite(f.net) ? thMoney(f.net) : null;
    return (
      <ThCard
        key={`th-trade-${tr.id}`} id={`order-${tr.id}`} stripe={thStripe(status.kind)} no={f.reference || undefined} name={f.name}
        date={f.when.toLocaleDateString(f.locale)} tag={{ label: status.label, tone: thTone(status.kind) }}
        columns={[
          { k: t('qty'), v: fmtU(f.qty), unit: 'USDT' },
          { k: t('otcRate'), v: fmtP(f.rate) },
          { k: t('volume'), v: vol.n, unit: vol.u || undefined },
          { k: t('net'), v: net ? `${f.net >= 0 ? '+' : ''}${thMoney(f.net).n}` : '—', unit: net?.u || undefined, tone: net ? (f.net >= 0 ? 'good' : 'bad') : 'muted', end: true },
        ]}
        foot={<>
          {tr.importedFrom ? <ImportedBadge exchange={tr.importedFrom} /> : <ManualBadge />}
          {f.isMerchantLinked && <span title={t('merchant')} aria-label={t('merchant')}>🤝</span>}
          {f.loan && (
            <span className="th-bar" title={`${t('loanRepaymentHistory')}: ${fmtTotal(getLoanRepaid(f.loan))} / ${fmtTotal(f.loan.principal)} ${f.loan.currency}`}>
              <div className="co-track"><i className={f.loan.status === 'closed' ? 'g' : 'a'} style={{ width: `${f.loanPct}%` }} /></div>
              <b>{f.loan.status === 'closed' ? t('loanStatusClosed') : `${f.loanPct}%`}</b>
            </span>
          )}
          {f.loan?.emergency && <span className="co-pill bad" title={t('emergencyTag')} aria-label={t('emergencyTag')}>🚨</span>}
        </>}
        goLabel={t('ov2Details')} onOpen={() => setThOpen({ kind: 'trade', id: tr.id })}
      />
    );
  };

  const thDealCard = (deal: MerchantDeal, perspective: 'incoming' | 'outgoing') => {
    const rel = relationships.find(r => r.id === deal.relationship_id);
    const row = buildDealRowModel({ deal, perspective, myMerchantId: merchantProfile?.merchant_id, locale: t.isRTL ? 'ar' : 'en', resolveAvgBuy: resolveDealAvgBuy, agreements: allAgreements });
    const status = thDealStatus(deal);
    const net = !row.hasAvgBuy ? null : (row.myNet ?? row.fullNet ?? null);
    const vol = thMoney(row.volume);
    return (
      <ThCard
        key={`th-deal-${deal.id}`} id={`deal-${deal.id}`} stripe={thStripe(status.kind)} name={rel?.counterparty?.display_name || '—'}
        date={row.dateLabel} tag={{ label: status.label, tone: thTone(status.kind) }}
        columns={[
          { k: t('qty'), v: fmtU(row.quantity), unit: 'USDT' },
          { k: t('otcRate'), v: row.sellPrice > 0 ? fmtP(row.sellPrice) : '—' },
          { k: t('volume'), v: vol.n, unit: vol.u || undefined },
          { k: t('net'), v: net != null ? `${net >= 0 ? '+' : ''}${thMoney(net).n}` : '—', tone: net == null ? 'muted' : net >= 0 ? 'good' : 'bad', end: true },
        ]}
        foot={<span>{perspective === 'incoming' ? t('incomingOrders') : t('outgoingOrders')}{row.buyer ? ` · ${row.buyer}` : ''}</span>}
        goLabel={t('ov2Details')}
        onOpen={() => { setExpandedCards(p => ({ ...p, [`deal-${deal.id}`]: true })); setThOpen({ kind: 'deal', id: deal.id, perspective }); }}
      />
    );
  };

  const renderTaheitoList = () => {
    const showMore = (total: number) => (total > thShown
      ? <div style={{ textAlign: 'center', marginTop: 12 }}><button type="button" className="co-tool" onClick={() => setThShown(n => n + 40)}>{t('thShowMore').replace('{n}', String(total - thShown))}</button></div>
      : null);
    if (activeTab === 'my') {
      const deals = thUnlinkedDeals();
      const total = subFilteredMy.length + deals.length;
      if (filtered.length === 0 && deals.length === 0) {
        return <ThEmpty icon={<ShoppingCart aria-hidden="true" />} title={t('noTradesYet')} text={t('addBatchThenSale')}>
          <button type="button" className="co-new" onClick={() => setNewSaleSheetOpen(true)}><PlusIcon strokeWidth={2.2} />{t('newSale').replace(/^\+\s*/, '')}</button>
        </ThEmpty>;
      }
      if (total === 0) return <p className="th-none">{t('thNoMatch')}</p>;
      const ordered = v2Oldest ? [...subFilteredMy].reverse() : subFilteredMy;
      return (
        <>
          <ThHead title={t('ov2AllOrders')} count={total} action={hasActiveOrderFilters ? { label: t('clearFilters'), onClick: clearOrderFilters } : undefined} />
          <ThList>
            {ordered.slice(0, thShown).map(thTradeCard)}
            {deals.slice(0, Math.max(0, thShown - ordered.length)).map(d => thDealCard(d, isCreatorInMyMerchant(d.created_by) ? 'outgoing' : 'incoming'))}
          </ThList>
          {showMore(total)}
        </>
      );
    }
    const deals = activeTab === 'incoming' ? subFilteredInDeals : subFilteredOutDeals;
    const perspective = activeTab === 'incoming' ? 'incoming' as const : 'outgoing' as const;
    if (deals.length === 0) {
      return <ThEmpty icon={perspective === 'incoming' ? <ArrowDownToLine aria-hidden="true" /> : <ArrowUpFromLine aria-hidden="true" />}
        title={perspective === 'incoming' ? t('noIncomingTrades') : t('noOutgoingTrades')} text={perspective === 'incoming' ? t('incomingTradesDesc') : t('outgoingTradesDesc')} />;
    }
    return (
      <>
        <ThHead title={perspective === 'incoming' ? t('incomingOrders') : t('outgoingOrders')} count={deals.length} />
        <ThList>{deals.slice(0, thShown).map(d => thDealCard(d, perspective))}</ThList>
        {showMore(deals.length)}
      </>
    );
  };

  const renderTaheitoPage = () => {
    const waitingIn = filteredIncomingMerchantDeals.filter(d => d.status === 'pending').length;
    const waitingMine = subFilteredMy.filter(tr => tr.approvalStatus === 'pending_approval').length;
    const waiting = waitingIn + waitingMine;
    const tones = ['t1', 't3', 't2', 't4'];
    const tiles = v2Kpis.map((k, i) => ({ key: k.key, cls: tones[i % 4], icon: k.Icon, label: k.label, value: k.value, unit: k.unit, action: k.action, tone: k.valueTone === 'bad' ? 'bad' as const : k.valueTone === 'good' ? 'good' as const : undefined }));
    const chips = [{ key: 'all', label: t('allMonths') }, ...v2Months.map(m => ({ key: m.key, label: m.label }))];
    return (
      <ThRoot lang={thLang} className="th-orders-page">
        {isMobile && (
          <MerchantHero
            lang={thLang} icon={<ShoppingCart className="co-ttl-ic" strokeWidth={1.7} />} title={t('orders')} subtitle={t('thOrdersSub')}
            trendDown={waiting > 0} trendTitle={waiting > 0 ? t('thHeroWaiting').replace('{n}', String(waiting)) : t('thHeroClear')}
            trendText={waiting > 0 ? t('thHeroWaitingHint') : t('thHeroClearHint').replace('{n}', String(subFilteredMy.length))}
          />
        )}
        <ThMain
          label={t('orders')}
          primary={activeTab === 'my' ? { label: t('newSale').replace(/^\+\s*/, ''), icon: <PlusIcon strokeWidth={2.2} />, onClick: () => setNewSaleSheetOpen(true) } : undefined}
          tabs={
            <ThTabs
              label={t('orders')} active={tabGroup}
              onSelect={selectTabGroup}
              tabs={[
                { id: 'my', label: t('ov2AllOrders'), icon: ListChecks },
                { id: 'deals', label: t('tabMerchantDeals'), icon: ArrowLeftRightIcon, count: waitingIn },
                { id: 'usdt', label: t('tabUsdtTransfers'), icon: Handshake },
                { id: 'customers', label: t('customers'), icon: UsersIcon },
                { id: 'calendar', label: t('calendar'), icon: CalendarDaysIcon },
              ]}
            />
          }
        >
          {dealDirectionSwitch}
          {activeTab !== 'customers' && activeTab !== 'usdt' && activeTab !== 'calendar' && (
            <>
              <div className="th-bar">
              <ThChips chips={chips} selected={selectedMonth} onSelect={k => { setThShown(40); if (k === 'all') selectAllMonths(); else selectMonth(k); }} />
              {activeTab === 'my' && (
                <ThTools>
                  <ThSearch value={v2SearchValue} onChange={v => update({ searchQuery: v })} placeholder={t('ov2Search')} label={t('ov2Search')} />
                  <ExchangeReferenceSearch state={state} scope="orders" compact value={v2SearchValue} onValueChange={v => update({ searchQuery: v })} hideInput />
                  <span className="th-select">
                    <ModernSelect compact value={buyerFilter} onChange={e => setBuyerFilter(e.target.value)}>
                      <option value="">{t('allBuyers')}</option>
                      {buyerFilterOptions.map(c => <option key={c.id} value={c.id}>{resolveCustomerName(c, t.lang)}</option>)}
                    </ModernSelect>
                  </span>
                  <PeriodPicker
                    from={dayFilter} to={dayFilterTo} onChange={(from, to) => { setDayFilter(from); setDayFilterTo(to); }}
                    lang={thLang} title={t('filterByDay')} emptyLabel={t('filterByDate')} triggerClassName="co-tool" triggerActiveClassName="active"
                  />
                  <P2PAuditButton state={state} monthKey={selectedMonth} lang={thLang} side="sell" onRegister={applyExchangeOrderPrefill} />
                  <button type="button" className="co-tool xlsx" onClick={handleExportXlsx} disabled={exportingXlsx || subFilteredMy.length === 0}><FileSpreadsheet />{exportingXlsx ? t('exporting') : t('exportXlsx')}</button>
                  <button type="button" className="co-tool pdf" onClick={handleExportPdf} disabled={exportingPdf || subFilteredMy.length === 0}><FileTextIcon />{exportingPdf ? t('exporting') : t('exportPdf')}</button>
                </ThTools>
              )}
              </div>
              {tiles.length > 0 && <ThTiles tiles={tiles} />}
            </>
          )}
        </ThMain>
        {activeTab === 'customers'
          ? <div className="th-embed th-customers"><CustomersPanel state={state} applyState={applyState} derived={derived} /></div>
          : activeTab === 'calendar' ? <div className="th-embed"><Suspense fallback={null}><CalendarView state={state} derived={derived} /></Suspense></div>
          : activeTab === 'usdt' ? usdtTransfersTab : renderTaheitoList()}
      </ThRoot>
    );
  };

  const renderTaheitoSheet = () => {
    if (!thOpen) return null;
    const close = () => setThOpen(null);
    if (thOpen.kind === 'deal') {
      const deal = allMerchantDeals.find(d => d.id === thOpen.id);
      if (!deal) return null;
      const rel = relationships.find(r => r.id === deal.relationship_id);
      const status = thDealStatus(deal);
      return (
        <ThSheet open lang={thLang} onClose={close} title={rel?.counterparty?.display_name || '—'} tag={{ label: status.label, tone: thTone(status.kind) }}
          subtitle={thOpen.perspective === 'incoming' ? t('incomingOrders') : t('outgoingOrders')}>
          <ThBox><div className="th-embed tracker-root">{renderOrdersMobileCard(deal, thOpen.perspective ?? 'outgoing')}</div></ThBox>
        </ThSheet>
      );
    }
    const tr = state.trades.find(x => x.id === thOpen.id);
    if (!tr) return null;
    const f = tradeFigures(tr);
    const status = tradeStatus(tr, f.loan);
    const act = (fn: () => void) => () => { close(); fn(); };
    const actions: Array<{ key: string; label: string; tone?: 'bad' | 'warn'; run: () => void }> = [
      ...((!tr.approvalStatus || tr.approvalStatus === 'pending_approval') ? [{ key: 'edit', label: t('edit'), run: act(() => openEdit(tr.id)) }] : []),
      ...(tr.approvalStatus === 'pending_approval' ? [{ key: 'cancel', label: t('cancel'), tone: 'bad' as const, run: act(() => { void handleCancelTrade(tr.id); }) }] : []),
      ...(tr.approvalStatus === 'approved' ? [{ key: 'reqcancel', label: t('requestCancellation'), tone: 'warn' as const, run: act(() => { void handleCancelTrade(tr.id); }) }] : []),
      ...(f.portalUser ? [{ key: 'push', label: t('pushToClientPortal'), run: act(() => { void pushTradeToClient(tr); }) }, { key: 'chat', label: t('ov2Chat'), run: act(() => navigate('/chat')) }] : []),
      { key: 'copy', label: t('ov2Copy'), run: () => { void navigator.clipboard?.writeText(f.reference); toast.success(t('ov2Copied')); } },
    ];
    const vol = thMoney(f.rev);
    const net = Number.isFinite(f.net) ? thMoney(f.net) : null;
    return (
      <ThSheet open lang={thLang} onClose={close} title={f.reference || f.name} tag={{ label: status.label, tone: thTone(status.kind) }} subtitle={`\u2068${f.name}\u2069 · ${f.when.toLocaleString(f.locale)}`}>
        <ThBox>
          <ThTiles tiles={[
            { key: 'qty', cls: 't1', icon: Layers, label: t('qty'), value: fmtU(f.qty), unit: 'USDT' },
            { key: 'rate', cls: 't2', icon: ArrowLeftRightIcon, label: t('otcRate'), value: fmtP(f.rate) },
            { key: 'vol', cls: 't3', icon: ListChecks, label: t('volume'), value: vol.n, unit: vol.u || undefined },
            { key: 'net', cls: 't4', icon: TrendingUp, label: t('net'), value: net ? `${f.net >= 0 ? '+' : ''}${thMoney(f.net).n}` : '—', unit: net?.u || undefined, tone: net ? (f.net >= 0 ? 'good' : 'bad') : undefined },
          ]} />
        </ThBox>
        {f.isMerchantLinked && f.linkedRel && <ThBox title={t('merchant')}><strong>{f.linkedRel.counterparty?.display_name || '—'}</strong></ThBox>}
        {f.loan && (
          <ThBox title={t('loanRepaymentHistory')} note={`${fmtTotal(getLoanRepaid(f.loan))} / ${fmtTotal(f.loan.principal)} ${f.loan.currency}`}>
            <div className="co-track"><i className={f.loan.status === 'closed' ? 'g' : 'a'} style={{ width: `${f.loanPct}%` }} /></div>
          </ThBox>
        )}
        <ThBox title={t('ov2Details')}><div className="th-embed tracker-root">{renderDetail(tr, f.c)}</div></ThBox>
        <ThBox>
          <div className="th-actions">
            {actions.map(a => <button key={a.key} type="button" className={`co-tool${a.tone ? ` th-${a.tone}` : ''}`} onClick={a.run}>{a.label}</button>)}
          </div>
        </ThBox>
      </ThSheet>
    );
  };

  return (
    <div className={`tracker-root${isMobile && !taheito ? ' orders-mobile-root' : ''}${v2 ? ' ov2' : ''}${taheito ? ` th-orders${newSaleSheetOpen ? ' th-sale-open' : ''}` : ''}${isMobile && !taheito && newSaleSheetOpen ? ' sale-sheet-open' : ''}`} dir={t.isRTL ? 'rtl' : 'ltr'} style={{ padding: isMobile ? '6px 0' : '6px 10px', display: 'flex', flexDirection: 'column', gap: 8, minHeight: '100%' }}>

      <P2POrderAlertsToggle />

      {taheito ? renderTaheitoPage() : v2 ? (
        <>
          {v2Kpis.length > 0 && <OrdersV2Kpis compact cards={v2Kpis} extras={v2Extras} />}
          <OrdersV2Tabs
            active={tabGroup}
            onSelect={selectTabGroup}
            tabs={[
              { id: 'my', label: t('ov2AllOrders'), Icon: ListChecks },
              { id: 'deals', label: t('tabMerchantDeals'), Icon: ArrowLeftRightIcon },
              { id: 'usdt', label: t('tabUsdtTransfers'), Icon: Handshake },
              { id: 'customers', label: t('customers'), Icon: UsersIcon },
              { id: 'calendar', label: t('calendar'), Icon: CalendarDaysIcon },
            ]}
          />
          {dealDirectionSwitch}
          {activeTab === 'my' && (
            <>
              <OrdersV2SearchBar
                value={v2SearchValue}
                onChange={v => update({ searchQuery: v })}
                placeholder={t('ov2Search')}
                onFilter={() => setV2FilterOpen(true)}
                filterActive={v2FiltersActive}
                filterLabel={t('ov2Filters')}
              />
              <ExchangeReferenceSearch state={state} scope="orders" compact value={v2SearchValue} onValueChange={v => update({ searchQuery: v })} hideInput />
            </>
          )}
        </>
      ) : (
        <>
      {activeTab !== 'usdt' && activeTab !== 'calendar' && <ExchangeReferenceSearch state={state} scope="orders" compact />}

      {/* ─── TAB BAR ─── */}
      <div className="orders-tab-bar">
        <button
          onClick={() => selectTabGroup('my')}
          className={`orders-tab-btn ${activeTab === 'my' ? 'active' : ''}`}
        >
          👤 {t('myOrders')}
        </button>
        <button
          onClick={() => selectTabGroup('deals')}
          className={`orders-tab-btn ${tabGroup === 'deals' ? 'active' : ''}`}
        >
          🔁 {t('tabMerchantDeals')}
        </button>
        <button
          onClick={() => selectTabGroup('usdt')}
          className={`orders-tab-btn ${tabGroup === 'usdt' ? 'active' : ''}`}
        >
          🤝 {t('tabUsdtTransfers')}
        </button>
        <button
          onClick={() => selectTabGroup('customers')}
          className={`orders-tab-btn ${activeTab === 'customers' ? 'active' : ''}`}
        >
          👥 {t('customers')}
        </button>
        <button
          onClick={() => selectTabGroup('calendar')}
          className={`orders-tab-btn ${activeTab === 'calendar' ? 'active' : ''}`}
        >
          📅 {t('calendar')}
        </button>
      </div>
      {dealDirectionSwitch}
        </>
      )}

      {/* ── USDT TRANSFERS TAB ── */}
      {!taheito && activeTab === 'usdt' && usdtTransfersTab}

      {/* ── CALENDAR TAB — moved here from its own page ── */}
      {!taheito && activeTab === 'calendar' && <Suspense fallback={null}><CalendarView state={state} derived={derived} /></Suspense>}

      {/* ── CUSTOMERS TAB — moved here from the old combined CRM page ── */}
      {!taheito && activeTab === 'customers' && (
        <CustomersPanel state={state} applyState={applyState} derived={derived} />
      )}

      <div className="twoColPage orders-two-col" style={activeTab === 'customers' || activeTab === 'usdt' || activeTab === 'calendar' ? { display: 'none' } : undefined}>

        {/* ═══════════ LEFT PANEL ═══════════ */}
        <div>

          {/* ── MY ORDERS TAB ── */}
          {!taheito && activeTab === 'my' && (
            <>
              {v2 ? (
                <OrdersV2Months months={v2Months} selected={selectedMonth} onSelect={selectMonth} allLabel={t('allMonths')} />
              ) : (
              <div className="month-filter-row">
                <button
                  onClick={selectAllMonths}
                  className={`month-pill ${selectedMonth === 'all' ? 'active' : ''}`}
                >
                  {t('allMonths')}
                </button>
                {availableMonths.map(m => {
                  const [y, mm] = m.split('-');
                  const label = new Date(parseInt(y), parseInt(mm) - 1).toLocaleString(t.lang === 'ar' ? 'ar-EG' : 'en-US', { month: 'short', year: '2-digit' });
                  return (
                    <button
                      key={m}
                      onClick={() => selectMonth(m)}
                      className={`month-pill ${selectedMonth === m ? 'active' : ''}`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              )}

              <div className="orders-filter-row" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', margin: '4px 0' }}>
                <ModernSelect compact
                  value={buyerFilter}
                  onChange={e => setBuyerFilter(e.target.value)}
                >
                  <option value="">{t('allBuyers')}</option>
                  {buyerFilterOptions.map(c => (
                    <option key={c.id} value={c.id}>{resolveCustomerName(c, t.lang)}</option>
                  ))}
                </ModernSelect>
                <PeriodPicker
                  from={dayFilter}
                  to={dayFilterTo}
                  onChange={(from, to) => { setDayFilter(from); setDayFilterTo(to); }}
                  lang={t.lang === 'ar' ? 'ar' : 'en'}
                  title={t('filterByDay')}
                  emptyLabel={t('filterByDate')}
                  triggerClassName={v2 ? 'ov2-chipbtn' : undefined}
                  triggerActiveClassName={v2 ? 'on' : undefined}
                />
                {hasActiveOrderFilters && (
                  <button className="rowBtn" onClick={clearOrderFilters}>{t('clearFilters')}</button>
                )}
                <P2PAuditButton state={state} monthKey={selectedMonth} lang={t.lang === 'ar' ? 'ar' : 'en'} side="sell" onRegister={applyExchangeOrderPrefill} />
                <button className="rowBtn ov2-xlsx" onClick={handleExportXlsx} disabled={exportingXlsx || subFilteredMy.length === 0}>
                  {v2 && <FileSpreadsheet />}{exportingXlsx ? t('exporting') : t('exportXlsx')}
                </button>
                <button className="rowBtn ov2-pdf" onClick={handleExportPdf} disabled={exportingPdf || subFilteredMy.length === 0}>
                  {v2 && <FileTextIcon />}{exportingPdf ? t('exporting') : t('exportPdf')}
                </button>
              </div>

              {renderKpiBar({ count: myKpi.count, qty: myKpi.qty, vol: myKpi.vol, net: myKpi.net, egpTotal: buyerFilter ? myKpi.egpTotal : null })}


              {filtered.length === 0 ? (
                <div className="empty">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M7 4h10M7 8h10M7 12h10M7 16h10M7 20h10" /></svg>
                  <div className="empty-t">{t('noTradesYet')}</div>
                  <div className="empty-s">{t('addBatchThenSale')}</div>
                </div>
              ) : isMobile ? (
                <>
                {v2 && (
                  <OrdersV2ListHeader
                    count={subFilteredMy.length}
                    word={t('ov2OrdersWord')}
                    sortLabel={v2Oldest ? t('ov2OldestFirst') : t('ov2LatestFirst')}
                    sortAsc={v2Oldest}
                    onSort={() => setV2Oldest(o => !o)}
                    view={v2View}
                    onView={setV2View}
                  />
                )}
                <div className={`orders-cards-list${v2 && v2View === 'grid' ? ' grid' : ''}`} style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom, 0px))' }}>
                  {(v2 && v2Oldest ? [...paginatedOrders].reverse() : paginatedOrders).map((tr) => (v2 ? renderMyOrderV2Card(tr) : renderMyOrderMobileCard(tr)))}
                  {/* Unlinked merchant deals (same logic as desktop) */}
                  {(() => {
                    const localTradeIds = new Set(subFilteredMy.map(tr => tr.id));
                    const dealsAlreadyLinked = new Set<string>();
                    allMerchantDeals.forEach(d => {
                      const lt = parseDealMeta(d.notes).local_trade;
                      if (lt && localTradeIds.has(lt)) dealsAlreadyLinked.add(d.id);
                    });
                    const unlinkedDeals = allMerchantDeals.filter(d => {
                      if (!isDealVisible(d)) return false;
                      if (dealsAlreadyLinked.has(d.id)) return false;
                      if (d.status !== 'approved') return false;
                      if (selectedMonth !== 'all') {
                        const dd = new Date(d.created_at);
                        const key = `${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, '0')}`;
                        if (key !== selectedMonth) return false;
                      }
                      return true;
                    });
                    return unlinkedDeals.map(deal => {
                      const perspective = isCreatorInMyMerchant(deal.created_by) ? 'outgoing' as const : 'incoming' as const;
                      return renderOrdersMobileCard(deal, perspective);
                    });
                  })()}
                </div>
                </>
              ) : (
                <div className="tableWrap ledgerWrap">
                  <table>
                    <thead>
                      <tr>
                        <th>{t('date')}</th><th>{t('buyer')}</th><th className="r">{t('qty')}</th><th className="r hide-mobile">{t('avgBuy')}</th><th className="r">{t('sell')}</th><th className="r hide-mobile">{t('volume')}</th><th className="r hide-mobile">EGP {t('total')}</th><th className="r">{t('net')}</th><th className="hide-mobile">{t('margin')}</th><th>{t('actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedOrders.map(tr => {
                        const c = derived.tradeCalc.get(tr.id);
                        const ok = !!c?.ok;
                        const rev = tr.amountUSDT * tr.sellPriceQAR;
                        const isMerchantLinked = !!(tr.agreementFamily || tr.linkedDealId || tr.linkedRelId);
                        const { rawNet, net } = saleProfit(tr);
                        const margin = Number.isFinite(net) && rev > 0 ? net / rev : NaN;
                        const pct = Number.isFinite(margin) ? Math.min(1, Math.abs(margin) / 0.05) : 0;
                        const cn = customerLabel(tr.customerId) || t('orderBuyerMissing');
                        const linkedRel = isMerchantLinked ? relationships.find(r => r.id === tr.linkedRelId) : null;
                        const loan = loanByTradeId.get(tr.id);
                        const isLoaned = !!loan;
                        const loanPct = loan ? Math.min(100, Math.round((getLoanRepaid(loan) / (loan.principal || 1)) * 100)) : 0;
                        return (
                          <React.Fragment key={tr.id}>
                            <tr id={`order-${tr.id}`} data-order-id={tr.id} style={isLoaned ? { background: 'color-mix(in srgb, var(--warn) 8%, transparent)', borderLeft: '3px solid var(--warn)' } : isMerchantLinked ? { background: 'color-mix(in srgb, var(--brand) 4%, transparent)' } : undefined}>
                            <td>
                              <span style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'nowrap' }}>
                                <span className="mono" style={{ whiteSpace: 'nowrap' }}>{fmtDate(tr.ts)}</span>
                                {!ok && <span className="pill bad" style={{ fontSize: 9 }}>!</span>}
                                {loan && (
                                  <span
                                    className={`pill ${loan.status === 'closed' ? 'good' : 'warn'}`}
                                    style={{ fontSize: 9, whiteSpace: 'nowrap' }}
                                    title={`${t('loanRepaymentHistory')}: ${fmtTotal(getLoanRepaid(loan))} / ${fmtTotal(loan.principal)} ${loan.currency}`}
                                  >
                                    🤝 {t('loanLinkedOrderBadge')} · {loan.status === 'closed' ? `✅ ${t('loanStatusClosed')}` : `${loanPct}%`}
                                  </span>
                                )}
                                {loan?.emergency && <span className="pill bad" title={t('emergencyTag')} aria-label={t('emergencyTag')} style={{ fontSize: 9, padding: '1px 4px', lineHeight: 1.2 }}>🚨</span>}
                              </span>
                            </td>
                            <td>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                {isMerchantLinked && <span title={t('type')} style={{ fontSize: 12 }}>🤝</span>}
                                {cn ? <span className="tradeBuyerChip" title={cn} style={{ width: 130 }}>{cn}</span> : <span style={{ color: 'var(--muted)', fontSize: 9 }}>—</span>}
                                {tr.importedFrom ? <ImportedBadge exchange={tr.importedFrom} /> : <ManualBadge />}
                              </span>
                            </td>
                            <td className="mono r">{fmtU(tr.amountUSDT)}</td>
                            <td className="mono r hide-mobile">{ok ? fmtP(c!.avgBuyQAR) : '—'}</td>
                            <td className="mono r">{fmtP(tr.sellPriceQAR)}</td>
                            <td className="mono r hide-mobile">{fmtC(rev)}</td>
                            <td className="mono r hide-mobile">{tr.originalFiat === 'EGP' && tr.originalFiatAmount ? `${fmtTotal(tr.originalFiatAmount)} EGP` : '—'}</td>
                            <td className="mono r" style={{ color: Number.isFinite(net) ? (net >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--muted)', fontWeight: 700 }}>{Number.isFinite(net) ? (net >= 0 ? '+' : '') + fmtC(net) : '—'}</td>
                            <td className="hide-mobile">
                              <div className={`prog ${Number.isFinite(margin) && margin < 0 ? 'neg' : ''}`} style={{ maxWidth: 90 }}><span style={{ width: `${(pct * 100).toFixed(0)}%` }} /></div>
                              <div className="muted" style={{ fontSize: 9, marginTop: 2 }}>{Number.isFinite(margin) ? `${(margin * 100).toFixed(2)}% ${t('marginLabel')}` : '—'}</div>
                            </td>
                            <td>
                              <div className="actionsRow">
                                <button className="rowBtn" onClick={() => setDetailsOpen(prev => ({ ...prev, [tr.id]: !prev[tr.id] }))}>
                                  {detailsOpen[tr.id] ? t('hideDetails') : t('details')}
                                </button>
                                {(!tr.approvalStatus || tr.approvalStatus === 'pending_approval') && (
                                  <button className="rowBtn" onClick={() => openEdit(tr.id)}>{t('edit')}</button>
                                )}
                                {tr.approvalStatus === 'pending_approval' && (
                                  <button className="rowBtn" style={{ color: 'var(--bad)' }} onClick={() => handleCancelTrade(tr.id)}>{t('cancel')}</button>
                                )}
                                {tr.approvalStatus === 'approved' && (
                                  <button className="rowBtn" style={{ color: 'var(--warn)' }} onClick={() => handleCancelTrade(tr.id)}>{t('requestCancellation')}</button>
                                )}
                              </div>
                            </td>
                          </tr>
                          {detailsOpen[tr.id] && (
                            <tr>
                              <td colSpan={9} style={{ padding: 0 }}>
                                {renderDetail(tr, c)}
                              </td>
                            </tr>
                          )}
                          </React.Fragment>
                        );
                      })}
                      {/* ── Incoming & Outgoing merchant deals (no local trade) ── */}
                      {(() => {
                        const localTradeIds = new Set(subFilteredMy.map(tr => tr.id));
                        const dealsAlreadyLinked = new Set<string>();
                        allMerchantDeals.forEach(d => {
                          const lt = parseDealMeta(d.notes).local_trade;
                          if (lt && localTradeIds.has(lt)) dealsAlreadyLinked.add(d.id);
                        });
                        const unlinkedDeals = allMerchantDeals.filter(d => {
                          if (!isDealVisible(d)) return false;
                          if (dealsAlreadyLinked.has(d.id)) return false;
                          if (d.status !== 'approved') return false;
                          if (selectedMonth !== 'all') {
                            const dd = new Date(d.created_at);
                            const key = `${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, '0')}`;
                            if (key !== selectedMonth) return false;
                          }
                          return true;
                        });
                        return unlinkedDeals.map(deal => {
                          const perspective = isCreatorInMyMerchant(deal.created_by) ? 'outgoing' as const : 'incoming' as const;
                          const row = buildDealRowModel({ deal, perspective, myMerchantId: merchantProfile?.merchant_id, locale: t.isRTL ? 'ar' : 'en', resolveAvgBuy: resolveDealAvgBuy, agreements: allAgreements });
                          const rel = relationships.find(r => r.id === deal.relationship_id);
                          const merchantName = rel?.counterparty?.display_name || '';
                          const marginPct = row.margin != null ? Math.min(1, Math.abs(row.margin) / 0.05) : 0;
                          return (
                            <React.Fragment key={`md-${deal.id}`}>
                              <tr id={`deal-${deal.id}`} data-deal-id={deal.id} style={{ background: 'color-mix(in srgb, var(--brand) 4%, transparent)' }}>
                                <td><span className="mono" style={{ whiteSpace: 'nowrap' }}>{row.dateLabel}</span></td>
                                <td>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                    <span title={t('type')} style={{ fontSize: 12 }}>🤝</span>
                                    {row.buyer ? <span className="tradeBuyerChip" style={{ width: 130 }}>{row.buyer}</span> : merchantName ? <span className="tradeBuyerChip" style={{ width: 130 }}>{merchantName}</span> : <span style={{ color: 'var(--muted)', fontSize: 9 }}>—</span>}
                                  </span>
                                </td>
                                <td className="mono r">{fmtU(row.quantity)}</td>
                                <td className="mono r hide-mobile">{row.hasAvgBuy ? fmtP(row.avgBuy) : '—'}</td>
                                <td className="mono r">{row.sellPrice > 0 ? fmtP(row.sellPrice) : '—'}</td>
                                <td className="mono r hide-mobile">{fmtC(row.volume)}</td>
                                <td className="mono r">
                                  {!row.hasAvgBuy ? (
                                    <span style={{ color: 'var(--muted)', fontSize: 9 }}>—</span>
                                  ) : row.myPct != null && row.fullNet != null && row.myNet != null && row.fullNet !== row.myNet ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1 }}>
                                      <span style={{ color: 'var(--muted)', fontSize: 9, textDecoration: 'line-through' }}>{row.fullNet >= 0 ? '+' : ''}{fmtC(row.fullNet)}</span>
                                      <span style={{ color: row.myNet >= 0 ? 'var(--good)' : 'var(--bad)', fontWeight: 700 }}>{row.myNet >= 0 ? '+' : ''}{fmtC(row.myNet)} <span style={{ fontSize: 8, opacity: 0.7 }}>{t('myCut')}</span></span>
                                    </div>
                                  ) : (
                                    <span style={{ color: (row.myNet ?? 0) >= 0 ? 'var(--good)' : 'var(--bad)', fontWeight: 700 }}>{row.myNet != null && row.myNet !== 0 ? `${row.myNet >= 0 ? '+' : ''}${fmtC(row.myNet)}` : '—'}</span>
                                  )}
                                </td>
                                <td className="hide-mobile">
                                  <div className={`prog ${row.margin != null && row.margin < 0 ? 'neg' : ''}`} style={{ maxWidth: 90 }}><span style={{ width: `${(marginPct * 100).toFixed(0)}%` }} /></div>
                                  <div className="muted" style={{ fontSize: 9, marginTop: 2 }}>{row.margin != null && row.margin !== 0 ? `${(row.margin * 100).toFixed(2)}% ${t('marginLabel')}` : '—'}</div>
                                </td>
                                <td>
                                  <div className="actionsRow">
                                    <button className="rowBtn" onClick={() => setDetailsOpen(prev => ({ ...prev, [`deal-${deal.id}`]: !prev[`deal-${deal.id}`] }))}>
                                      {detailsOpen[`deal-${deal.id}`] ? t('hideDetails') : t('details')}
                                    </button>
                                    <span className="pill" style={{ fontSize: 8, background: 'color-mix(in srgb, var(--good) 15%, transparent)', color: 'var(--good)', fontWeight: 700 }}>✅ {perspective === 'incoming' ? '📥' : '📤'}</span>
                                  </div>
                                </td>
                              </tr>
                              {detailsOpen[`deal-${deal.id}`] && (
                                <tr><td colSpan={9} style={{ padding: 8 }}>
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                    {row.hasAvgBuy && <span className="pill">{t('avgBuy')} {fmtP(row.avgBuy)}</span>}
                                    <span className="pill">{t('revenue')} {fmtC(row.volume)}</span>
                                    {row.fee > 0 && <span className="pill">{t('fee')} {fmtC(row.fee)}</span>}
                                    {row.hasAvgBuy && row.cost > 0 && <span className="pill">{t('cost')} {fmtC(row.cost)}</span>}
                                    <span className={`pill ${row.fullNet != null ? (row.fullNet >= 0 ? 'good' : 'bad') : ''}`}>
                                      {t('net')} {row.fullNet != null ? `${row.fullNet >= 0 ? '+' : ''}${fmtC(row.fullNet)}` : '—'}
                                    </span>
                                  </div>
                                  {row.hasAvgBuy && row.fullNet != null && (
                                    <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                                      {(() => { const names = resolveOpNames(row, rel, merchantProfile?.merchant_id, merchantProfileMap, merchantProfile?.display_name || 'Me'); return row.isOperatorPriority && row.operatorFee != null ? (
                                        <>
                                          <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--warn) 10%, transparent)', fontSize: 10 }}>⚙️ {t('simOperatorFee')}: <strong style={{ color: 'var(--warn)' }}>{fmtC(row.operatorFee)}</strong></div>
                                          <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--good) 10%, transparent)', fontSize: 10 }}>📊 {names.operatorName}: <strong style={{ color: 'var(--good)' }}>{fmtC(row.operatorTotal ?? 0)}</strong></div>
                                          <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--brand) 10%, transparent)', fontSize: 10 }}>🤝 {names.lenderName}: <strong style={{ color: 'var(--brand)' }}>{fmtC(row.lenderTotal ?? 0)}</strong></div>
                                        </>
                                      ) : (
                                        <>
                                          <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--good) 10%, transparent)', fontSize: 10 }}>📊 {perspective === 'outgoing' ? (merchantProfile?.display_name || 'Me') : merchantName} ({row.merchantPct}%): <strong style={{ color: 'var(--good)' }}>{fmtC(row.fullNet * (row.merchantPct! / 100))}</strong></div>
                                          <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--brand) 10%, transparent)', fontSize: 10 }}>🤝 {perspective === 'outgoing' ? merchantName : (merchantProfile?.display_name || 'Me')} ({row.partnerPct}%): <strong style={{ color: 'var(--brand)' }}>{fmtC(row.fullNet * (row.partnerPct! / 100))}</strong></div>
                                        </>
                                      ); })()}
                                    </div>
                                  )}
                                </td></tr>
                              )}
                            </React.Fragment>
                          );
                        });
                      })()}
                    </tbody>
                  </table>
                </div>
              )}

              {/* ── Pagination Controls ── */}
              {!isMobile && subFilteredMy.length > ORDERS_PER_PAGE && (
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, padding: '8px 0', fontSize: 12 }}>
                  <button
                    className="btn secondary"
                    style={{ fontSize: 11, padding: '4px 12px', minHeight: 30 }}
                    disabled={ordersPage <= 1}
                    onClick={() => setOrdersPage(p => Math.max(1, p - 1))}
                  >
                    {t.lang === 'ar' ? '→' : '←'} {t('prev')}
                  </button>
                  <span style={{ fontWeight: 700, color: 'var(--fg)', minWidth: 80, textAlign: 'center' }}>
                    {ordersPage} / {totalOrderPages}
                  </span>
                  <button
                    className="btn secondary"
                    style={{ fontSize: 11, padding: '4px 12px', minHeight: 30 }}
                    disabled={ordersPage >= totalOrderPages}
                    onClick={() => setOrdersPage(p => Math.min(totalOrderPages, p + 1))}
                  >
                    {t('next')} {t.lang === 'ar' ? '←' : '→'}
                  </button>
                </div>
              )}
            </>
          )}

          {/* ── INCOMING ORDERS TAB ── */}
          {!taheito && activeTab === 'incoming' && (
            <>
              {v2 ? (
                <OrdersV2Months months={v2Months} selected={selectedMonth} onSelect={selectMonth} allLabel={t('allMonths')} />
              ) : (
              <div className="month-filter-row">
                <button
                  onClick={selectAllMonths}
                  className={`month-pill ${selectedMonth === 'all' ? 'active' : ''}`}
                >
                  {t('allMonths')}
                </button>
                {availableMonths.map(m => {
                  const [y, mm] = m.split('-');
                  const label = new Date(parseInt(y), parseInt(mm) - 1).toLocaleString(t.lang === 'ar' ? 'ar-EG' : 'en-US', { month: 'short', year: '2-digit' });
                  return (
                    <button
                      key={m}
                      onClick={() => selectMonth(m)}
                      className={`month-pill ${selectedMonth === m ? 'active' : ''}`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              )}

              {renderKpiBar({ count: inKpi.count, vol: inKpi.vol, net: inKpi.net })}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 800 }}>📥 {t('incomingOrders')}</div>
                  <div style={{ fontSize: 10, color: 'var(--muted)' }}>{t('partnerTradesAwaitingApproval')}</div>
                </div>
                <span className="pill">{subFilteredInDeals.length} {t('trades')}</span>
              </div>

              {subFilteredInDeals.length === 0 ? (
                <div className="empty">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M7 4h10M7 8h10M7 12h10M7 16h10M7 20h10" /></svg>
                  <div className="empty-t">{t('noIncomingTrades')}</div>
                  <div className="empty-s">{t('incomingTradesDesc')}</div>
                </div>
              ) : isMobile ? (
                <div className="orders-cards-list" style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom, 0px))' }}>
                  {subFilteredInDeals.map((deal) => renderOrdersMobileCard(deal, 'incoming'))}
                </div>
              ) : (
                <div className="tableWrap ledgerWrap">
                  <table>
                    <thead>
                      <tr>
                        {/* Identical header columns as Outgoing tab */}
                        <th>{t('date')}</th><th>{t('merchant')}</th><th className="hide-mobile">{t('buyer')}</th><th className="r">{t('qty')}</th><th className="r hide-mobile">{t('avgBuy')}</th><th className="r">{t('sell')}</th><th className="r hide-mobile">{t('volume')}</th><th className="r hide-mobile">EGP {t('total')}</th><th className="r">{t('net')}</th><th className="hide-mobile">{t('margin')}</th><th>{t('actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {subFilteredInDeals.map(deal => {
                        const rel = relationships.find(r => r.id === deal.relationship_id);
                        const row = buildDealRowModel({ deal, perspective: 'incoming', myMerchantId: merchantProfile?.merchant_id, locale: t.isRTL ? 'ar' : 'en', resolveAvgBuy: resolveDealAvgBuy, agreements: allAgreements });
                        const marginPct = row.margin != null ? Math.min(1, Math.abs(row.margin) / 0.05) : 0;
                        const merchantName = rel?.counterparty?.display_name || '—';

                        // Same status colour map as Outgoing
                        const statusColors: Record<string, { bg: string; color: string }> = {
                          pending: { bg: 'color-mix(in srgb, var(--warn) 15%, transparent)', color: 'var(--warn)' },
                          approved: { bg: 'color-mix(in srgb, var(--good) 15%, transparent)', color: 'var(--good)' },
                          rejected: { bg: 'color-mix(in srgb, var(--bad) 15%, transparent)', color: 'var(--bad)' },
                          cancelled: { bg: 'color-mix(in srgb, var(--muted) 15%, transparent)', color: 'var(--muted)' },
                        };
                        const sc = statusColors[deal.status] || statusColors.pending;

                        return (
                          <React.Fragment key={deal.id}>
                          <tr id={`deal-${deal.id}`} data-deal-id={deal.id}>
                            {/* DATE cell — identical layout to Outgoing: date + status pill + deal-type pill + split pill */}
                            <td>
                              <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
                                <span className="mono">{row.dateLabel}</span>
                                <span className="pill" style={{ fontSize: 8, background: sc.bg, color: sc.color, fontWeight: 700 }}>{deal.status}</span>
                                <span className="pill" style={{ fontSize: 8, color: 'var(--brand)' }}>{row.familyIcon} {row.familyLabel}</span>
                                {row.splitLabel && <span className="pill" style={{ fontSize: 8, color: 'var(--brand)' }}>{row.splitLabel}</span>}
                              </div>
                            </td>
                            {/* MERCHANT — counterparty who created the deal */}
                            <td>{merchantName !== '—' ? <span className="tradeBuyerChip" style={{ width: 130 }}>{merchantName}</span> : <span style={{ color: 'var(--muted)', fontSize: 9 }}>—</span>}</td>
                            {/* BUYER — same customer field stored in deal notes */}
                            <td className="hide-mobile">{row.buyer ? <span className="tradeBuyerChip" style={{ width: 130 }}>{row.buyer}</span> : <span style={{ color: 'var(--muted)', fontSize: 9 }}>—</span>}</td>
                            <td className="mono r">{fmtU(row.quantity)}</td>
                            <td className="mono r hide-mobile">{row.hasAvgBuy ? fmtP(row.avgBuy) : '—'}</td>
                            <td className="mono r">{row.sellPrice > 0 ? fmtP(row.sellPrice) : '—'}</td>
                            <td className="mono r hide-mobile">{fmtC(row.volume)}</td>
                            {/* NET — same dual display as Outgoing: crossed-out full net + "my cut" */}
                            <td className="mono r">
                              {!row.hasAvgBuy ? (
                                <span style={{ color: 'var(--muted)', fontSize: 9 }}>—</span>
                              ) : row.myPct != null && row.fullNet != null && row.myNet != null && row.fullNet !== row.myNet ? (
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1 }}>
                                  <span style={{ color: 'var(--muted)', fontSize: 9, textDecoration: 'line-through' }}>
                                    {row.fullNet >= 0 ? '+' : ''}{fmtC(row.fullNet)}
                                  </span>
                                  <span style={{ color: row.myNet >= 0 ? 'var(--good)' : 'var(--bad)', fontWeight: 700 }}>
                                     {row.myNet >= 0 ? '+' : ''}{fmtC(row.myNet)} <span style={{ fontSize: 8, opacity: 0.7 }}>{t('myCut')}</span>
                                  </span>
                                </div>
                              ) : (
                                <span style={{ color: (row.myNet ?? 0) >= 0 ? 'var(--good)' : 'var(--bad)', fontWeight: 700 }}>
                                  {row.myNet != null && row.myNet !== 0 ? `${row.myNet >= 0 ? '+' : ''}${fmtC(row.myNet)}` : '—'}
                                </span>
                              )}
                            </td>
                            <td className="hide-mobile">
                              <div className={`prog ${row.margin != null && row.margin < 0 ? 'neg' : ''}`} style={{ maxWidth: 90 }}><span style={{ width: `${(marginPct * 100).toFixed(0)}%` }} /></div>
                              <div className="muted" style={{ fontSize: 9, marginTop: 2 }}>{row.margin != null && row.margin !== 0 ? `${(row.margin * 100).toFixed(2)}% ${t('marginLabel')}` : '—'}</div>
                            </td>
                            <td>
                              <div className="actionsRow">
                                <button className="rowBtn" onClick={() => setDetailsOpen(prev => ({ ...prev, [`deal-${deal.id}`]: !prev[`deal-${deal.id}`] }))}>
                                  {detailsOpen[`deal-${deal.id}`] ? t('hideDetails') : t('details')}
                                </button>
                                {deal.status === 'pending' && (
                                  <>
                                    <button className="rowBtn" style={{ color: 'var(--good)', fontWeight: 700 }} onClick={() => approveIncomingDeal(deal.id)}>{t('approve')}</button>
                                    <button className="rowBtn" style={{ color: 'var(--bad)' }} onClick={() => rejectIncomingDeal(deal.id)}>{t('reject')}</button>
                                  </>
                                )}
                                {deal.status === 'approved' && (
                                  <span className="pill" style={{ fontSize: 8, background: 'color-mix(in srgb, var(--good) 15%, transparent)', color: 'var(--good)', fontWeight: 700 }}>✅ {t('approvedStatus')}</span>
                                )}
                                {deal.status === 'rejected' && (
                                  <span className="pill" style={{ fontSize: 8, background: 'color-mix(in srgb, var(--bad) 15%, transparent)', color: 'var(--bad)', fontWeight: 700 }}>❌ {t('rejectedStatus')}</span>
                                )}
                              </div>
                            </td>
                          </tr>
                          {detailsOpen[`deal-${deal.id}`] && (
                            <tr><td colSpan={10} style={{ padding: 8 }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                {row.hasAvgBuy && <span className="pill">{t('avgBuy')} {fmtP(row.avgBuy)}</span>}
                                <span className="pill">{t('revenue')} {fmtC(row.volume)}</span>
                                {row.fee > 0 && <span className="pill">{t('fee')} {fmtC(row.fee)}</span>}
                                {row.hasAvgBuy && row.cost > 0 && <span className="pill">{t('cost')} {fmtC(row.cost)}</span>}
                                <span className={`pill ${row.fullNet != null ? (row.fullNet >= 0 ? 'good' : 'bad') : ''}`}>
                                  {t('net')} {row.fullNet != null ? `${row.fullNet >= 0 ? '+' : ''}${fmtC(row.fullNet)}` : '—'}
                                </span>
                              </div>
                              {row.hasAvgBuy && row.fullNet != null && (
                                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                                  {(() => { const names = resolveOpNames(row, rel, merchantProfile?.merchant_id, merchantProfileMap, merchantProfile?.display_name || 'Me'); return row.isOperatorPriority && row.operatorFee != null ? (
                                    <>
                                      <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--warn) 10%, transparent)', fontSize: 10 }}>⚙️ {t('simOperatorFee')}: <strong style={{ color: 'var(--warn)' }}>{fmtC(row.operatorFee)}</strong></div>
                                      <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--good) 10%, transparent)', fontSize: 10 }}>📊 {names.operatorName}: <strong style={{ color: 'var(--good)' }}>{fmtC(row.operatorTotal ?? 0)}</strong></div>
                                      <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--brand) 10%, transparent)', fontSize: 10 }}>🤝 {names.lenderName}: <strong style={{ color: 'var(--brand)' }}>{fmtC(row.lenderTotal ?? 0)}</strong></div>
                                    </>
                                  ) : (
                                    <>
                                      <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--good) 10%, transparent)', fontSize: 10 }}>📊 {merchantName} ({row.merchantPct}%): <strong style={{ color: 'var(--good)' }}>{fmtC(row.fullNet * (row.merchantPct! / 100))}</strong></div>
                                      <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--brand) 10%, transparent)', fontSize: 10 }}>🤝 {merchantProfile?.display_name || 'Me'} ({row.partnerPct}%): <strong style={{ color: 'var(--brand)' }}>{fmtC(row.fullNet * (row.partnerPct! / 100))}</strong></div>
                                    </>
                                  ); })()}
                                </div>
                              )}
                            </td></tr>
                          )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* ── OUTGOING ORDERS TAB (Server-Only) ── */}
          {!taheito && activeTab === 'outgoing' && (
            <>
              {v2 ? (
                <OrdersV2Months months={v2Months} selected={selectedMonth} onSelect={selectMonth} allLabel={t('allMonths')} />
              ) : (
              <div className="month-filter-row">
                <button
                  onClick={selectAllMonths}
                  className={`month-pill ${selectedMonth === 'all' ? 'active' : ''}`}
                >
                  {t('allMonths')}
                </button>
                {availableMonths.map(m => {
                  const [y, mm] = m.split('-');
                  const label = new Date(parseInt(y), parseInt(mm) - 1).toLocaleString(t.lang === 'ar' ? 'ar-EG' : 'en-US', { month: 'short', year: '2-digit' });
                  return (
                    <button
                      key={m}
                      onClick={() => selectMonth(m)}
                      className={`month-pill ${selectedMonth === m ? 'active' : ''}`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              )}

              {renderKpiBar({ count: outKpi.count, vol: outKpi.vol, net: outKpi.net })}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 800 }}>📤 {t('outgoingOrders')}</div>
                  <div style={{ fontSize: 10, color: 'var(--muted)' }}>{t('yourMerchantLinkedTrades')}</div>
                </div>
                <span className="pill">{subFilteredOutDeals.length} {t('trades')}</span>
              </div>

              {subFilteredOutDeals.length === 0 ? (
                <div className="empty">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M7 4h10M7 8h10M7 12h10M7 16h10M7 20h10" /></svg>
                  <div className="empty-t">{t('noOutgoingTrades')}</div>
                  <div className="empty-s">{t('outgoingTradesDesc')}</div>
                </div>
              ) : isMobile ? (
                <div className="orders-cards-list" style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom, 0px))' }}>
                  {subFilteredOutDeals.map((deal) => renderOrdersMobileCard(deal, 'outgoing'))}
                </div>
              ) : (
                <div className="tableWrap ledgerWrap">
                  <table>
                    <thead>
                      <tr>
                        <th>{t('date')}</th><th>{t('merchant')}</th><th className="hide-mobile">{t('buyer')}</th><th className="r">{t('qty')}</th><th className="r hide-mobile">{t('avgBuy')}</th><th className="r">{t('sell')}</th><th className="r hide-mobile">{t('volume')}</th><th className="r hide-mobile">EGP {t('total')}</th><th className="r">{t('net')}</th><th className="hide-mobile">{t('margin')}</th><th>{t('actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {subFilteredOutDeals.map(deal => {
                        const rel = relationships.find(r => r.id === deal.relationship_id);
                        const row = buildDealRowModel({ deal, perspective: 'outgoing', myMerchantId: merchantProfile?.merchant_id, locale: t.isRTL ? 'ar' : 'en', resolveAvgBuy: resolveDealAvgBuy, agreements: allAgreements });
                        const marginPct = row.margin != null ? Math.min(1, Math.abs(row.margin) / 0.05) : 0;
                        const merchantName = rel?.counterparty?.display_name || '—';

                        const statusColors: Record<string, { bg: string; color: string }> = {
                          pending: { bg: 'color-mix(in srgb, var(--warn) 15%, transparent)', color: 'var(--warn)' },
                          approved: { bg: 'color-mix(in srgb, var(--good) 15%, transparent)', color: 'var(--good)' },
                          rejected: { bg: 'color-mix(in srgb, var(--bad) 15%, transparent)', color: 'var(--bad)' },
                          cancelled: { bg: 'color-mix(in srgb, var(--muted) 15%, transparent)', color: 'var(--muted)' },
                        };
                        const sc = statusColors[deal.status] || statusColors.pending;

                        return (
                          <React.Fragment key={`deal-${deal.id}`}>
                          <tr id={`deal-${deal.id}`} data-deal-id={deal.id}>
                            <td>
                              <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
                                <span className="mono">{row.dateLabel}</span>
                                <span className="pill" style={{ fontSize: 8, background: sc.bg, color: sc.color, fontWeight: 700 }}>{deal.status}</span>
                                <span className="pill" style={{ fontSize: 8, color: 'var(--brand)' }}>{row.familyIcon} {row.familyLabel}</span>
                                {row.splitLabel && <span className="pill" style={{ fontSize: 8, color: 'var(--brand)' }}>{row.splitLabel}</span>}
                              </div>
                            </td>
                            <td>{merchantName !== '—' ? <span className="tradeBuyerChip" style={{ width: 130 }}>{merchantName}</span> : <span style={{ color: 'var(--muted)', fontSize: 9 }}>—</span>}</td>
                            <td className="hide-mobile">{row.buyer ? <span className="tradeBuyerChip" style={{ width: 130 }}>{row.buyer}</span> : <span style={{ color: 'var(--muted)', fontSize: 9 }}>—</span>}</td>
                            <td className="mono r">{fmtU(row.quantity)}</td>
                            <td className="mono r hide-mobile">{row.hasAvgBuy ? fmtP(row.avgBuy) : '—'}</td>
                            <td className="mono r">{row.sellPrice > 0 ? fmtP(row.sellPrice) : '—'}</td>
                            <td className="mono r hide-mobile">{fmtC(row.volume)}</td>
                            <td className="mono r">
                              {!row.hasAvgBuy ? (
                                <span style={{ color: 'var(--muted)', fontSize: 9 }}>—</span>
                              ) : row.myPct != null && row.fullNet != null && row.myNet != null && row.fullNet !== row.myNet ? (
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1 }}>
                                  <span style={{ color: 'var(--muted)', fontSize: 9, textDecoration: 'line-through' }}>
                                    {row.fullNet >= 0 ? '+' : ''}{fmtC(row.fullNet)}
                                  </span>
                                  <span style={{ color: row.myNet >= 0 ? 'var(--good)' : 'var(--bad)', fontWeight: 700 }}>
                                    {row.myNet >= 0 ? '+' : ''}{fmtC(row.myNet)} <span style={{ fontSize: 8, opacity: 0.7 }}>{t('myCut')}</span>
                                  </span>
                                </div>
                              ) : (
                                <span style={{ color: (row.myNet ?? 0) >= 0 ? 'var(--good)' : 'var(--bad)', fontWeight: 700 }}>
                                  {row.myNet != null && row.myNet !== 0 ? `${row.myNet >= 0 ? '+' : ''}${fmtC(row.myNet)}` : '—'}
                                </span>
                              )}
                            </td>
                            <td className="hide-mobile">
                              <div className={`prog ${row.margin != null && row.margin < 0 ? 'neg' : ''}`} style={{ maxWidth: 90 }}><span style={{ width: `${(marginPct * 100).toFixed(0)}%` }} /></div>
                              <div className="muted" style={{ fontSize: 9, marginTop: 2 }}>{row.margin != null && row.margin !== 0 ? `${(row.margin * 100).toFixed(2)}% ${t('marginLabel')}` : '—'}</div>
                            </td>
                            <td>
                              <div className="actionsRow">
                                <button className="rowBtn" onClick={() => setDetailsOpen(prev => ({ ...prev, [`deal-${deal.id}`]: !prev[`deal-${deal.id}`] }))}>
                                  {detailsOpen[`deal-${deal.id}`] ? t('hideDetails') : t('details')}
                                </button>
                                {deal.status === 'pending' && (
                                  <>
                                    <button className="rowBtn" onClick={() => openDealEdit(deal)}>{t('edit')}</button>
                                    <button className="rowBtn" style={{ color: 'var(--bad)' }} onClick={() => setDeleteDealConfirm(deal.id)}>{t('cancel')}</button>
                                  </>
                                )}
                                {deal.status === 'approved' && (
                                  <button className="rowBtn" style={{ color: 'var(--bad)' }} onClick={() => setDeleteDealConfirm(deal.id)}>{t('cancel')}</button>
                                )}
                              </div>
                            </td>
                          </tr>
                          {detailsOpen[`deal-${deal.id}`] && (
                            <tr><td colSpan={10} style={{ padding: 8 }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                {row.hasAvgBuy && <span className="pill">{t('avgBuy')} {fmtP(row.avgBuy)}</span>}
                                <span className="pill">{t('revenue')} {fmtC(row.volume)}</span>
                                {row.fee > 0 && <span className="pill">{t('fee')} {fmtC(row.fee)}</span>}
                                {row.hasAvgBuy && row.cost > 0 && <span className="pill">{t('cost')} {fmtC(row.cost)}</span>}
                                <span className={`pill ${row.fullNet != null ? (row.fullNet >= 0 ? 'good' : 'bad') : ''}`}>
                                  {t('net')} {row.fullNet != null ? `${row.fullNet >= 0 ? '+' : ''}${fmtC(row.fullNet)}` : '—'}
                                </span>
                              </div>
                              {row.hasAvgBuy && row.fullNet != null && (
                                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                                  {(() => { const names = resolveOpNames(row, rel, merchantProfile?.merchant_id, merchantProfileMap, merchantProfile?.display_name || 'Me'); return row.isOperatorPriority && row.operatorFee != null ? (
                                    <>
                                      <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--warn) 10%, transparent)', fontSize: 10 }}>⚙️ {t('simOperatorFee')}: <strong style={{ color: 'var(--warn)' }}>{fmtC(row.operatorFee)}</strong></div>
                                      <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--good) 10%, transparent)', fontSize: 10 }}>📊 {names.operatorName}: <strong style={{ color: 'var(--good)' }}>{fmtC(row.operatorTotal ?? 0)}</strong></div>
                                      <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--brand) 10%, transparent)', fontSize: 10 }}>🤝 {names.lenderName}: <strong style={{ color: 'var(--brand)' }}>{fmtC(row.lenderTotal ?? 0)}</strong></div>
                                    </>
                                  ) : (
                                    <>
                                      <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--good) 10%, transparent)', fontSize: 10 }}>📊 {merchantProfile?.display_name || 'Me'} ({row.merchantPct}%): <strong style={{ color: 'var(--good)' }}>{fmtC(row.fullNet * (row.merchantPct! / 100))}</strong></div>
                                      <div style={{ padding: '4px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--brand) 10%, transparent)', fontSize: 10 }}>🤝 {merchantName} ({row.partnerPct}%): <strong style={{ color: 'var(--brand)' }}>{fmtC(row.fullNet * (row.partnerPct! / 100))}</strong></div>
                                    </>
                                  ); })()}
                                </div>
                              )}
                            </td></tr>
                          )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

        </div>

        {/* ═══════════ RIGHT PANEL ═══════════ */}
        <div>

          {/* ── MY ORDERS: New Sale Form ── */}
          {activeTab === 'my' && (
            <div id="new-sale-form" className="formPanel salePanel">
              <div className="hdr" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>{t('newSale')}</span>
                {(isMobile || taheito) && <button onClick={() => setNewSaleSheetOpen(false)} style={{ background: 'none', border: 'none', fontSize: 22, color: 'var(--muted)', cursor: 'pointer', lineHeight: 1, padding: '0 4px' }}>×</button>}
              </div>
              <div className="inner" style={isMobile ? { paddingBottom: 'max(14px, env(safe-area-inset-bottom, 0px))' } : undefined}>
                {/* Normal sale form — hidden when Capital Transfer is selected */}
                {!isCapitalTransfer && (<>

                {/* Price mode toggle: FIFO vs Manual */}
                <div className="bannerRow" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
                    {priceMode === 'fifo' ? (
                      availableFifoUsdt > 0 ? (
                        <>
                          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                            <span className="bVal" style={{ fontSize: 16 }}>
                              {saleDraft.quantityUsdt > 0 && Number.isFinite(fifoDisplayUnitCost)
                                ? fmtP(fifoDisplayUnitCost as number)
                                : '—'}
                            </span>
                            <span className="bLbl" style={{ fontSize: 9, opacity: 0.6 }}>FIFO</span>
                          </div>
                          {saleDraft.quantityUsdt > 0 && stockCoverage.stockShortfall > 0 && (
                            <div style={{ fontSize: 10, color: 'var(--bad)', fontWeight: 700 }}>
                              −{fmtU(stockCoverage.stockShortfall)} USDT
                            </div>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => navigate('/trading/stock')}
                          className="bVal"
                          style={{ fontSize: 11, color: 'var(--accent)', background: 'none', border: '1px dashed var(--accent)', borderRadius: 6, padding: '3px 10px', cursor: 'pointer', fontWeight: 700, whiteSpace: 'nowrap' }}
                        >
                          + {t('addBatch') || 'Add Batches'}
                        </button>
                      )
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                        <span className="bVal" style={{ fontSize: 16 }}>
                          {manualSellPrice ? fmtP(Number(manualSellPrice) || 0) : '—'}
                        </span>
                        <span className="bLbl" style={{ fontSize: 9, opacity: 0.6 }}>{t(getCurrencyLabel('sellPrice', activeSaleFiat as any))}</span>
                      </div>
                    )}
                  </div>
                  <div className="modeToggle" style={{ fontSize: 9 }}>
                     <button type="button" className={priceMode === 'fifo' ? 'active' : ''} onClick={() => { setPriceMode('fifo'); setUseStock(true); }} style={mobileActionStyle}>{t('fifoLabel')}</button>
                     <button type="button" className={priceMode === 'manual' ? 'active' : ''} onClick={() => { setPriceMode('manual'); setUseStock(false); }} style={mobileActionStyle}>{t('manualLabel')}</button>
                  </div>
                </div>

                <div className="field2">
                  <ExchangeInbox
                    side="sell"
                    onPick={applyExchangeOrderPrefill}
                    onPickTransfer={applyExchangeTransferPrefill}
                    activeEntityIds={activeTradeIds}
                    importedReferences={importedExchangeRefs}
                    trackerAmounts={savedExchangeAmounts}
                    customerNames={state.customers.map((c) => c.name)}
                    monthKey={selectedMonth}
                    onLoanClick={(src) => setLoanSources([src])}
                    onMerchantTransferClick={setMerchantTransferSource}
                  />
                </div>

                <div className="field2">
                  <div className="lbl">{t('dateTime')}</div>
                  <div className="inputBox"><input type="datetime-local" value={saleDate} onChange={e => setSaleDate(e.target.value)} style={mobileInputStyle} /></div>
                </div>

                {!newSaleSplitOpen && (<>
                <div className="field2">
                  <div className="lbl">{t('inputMode')}</div>
                  <div className="modeToggle">
                    <button className={saleEntryMode === 'price_vol' ? 'active' : ''} type="button" onClick={() => setSaleEntryMode('price_vol')} style={mobileActionStyle}>{t('entryModePriceVol')}</button>
                    <button className={saleEntryMode === 'qty_total' ? 'active' : ''} type="button" onClick={() => setSaleEntryMode('qty_total')} style={mobileActionStyle}>{saleEntryModeLabel}</button>
                    <button className={saleEntryMode === 'qty_price' ? 'active' : ''} type="button" onClick={() => setSaleEntryMode('qty_price')} style={mobileActionStyle}>{t('entryModeUsdtPrice')}</button>
                    <button className={saleEntryMode === 'qty_markup' ? 'active' : ''} type="button" onClick={() => setSaleEntryMode('qty_markup')} style={mobileActionStyle}>{t('entryModeUsdtMarkup')}</button>
                  </div>
                </div>

                {saleEntryMode === 'price_vol' && (
                  <div className="g2tight">
                    <div className="field2">
                      <div className="lbl">{t(getCurrencyLabel('amount', saleMode as any))}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="0.00" value={saleAmount} onChange={handleSaleAmountChange} style={mobileInputStyle} /></div>
                      <div className="modeToggle" style={{ marginTop: 4, fontSize: 9 }}>
                        <button className={saleMode === 'USDT' ? 'active' : ''} type="button" onClick={() => handleSaleModeToggle('USDT')} style={mobileActionStyle}>{localCur('USDT', t.lang)}</button>
                        <button className={saleMode !== 'USDT' ? 'active' : ''} type="button" onClick={() => handleSaleModeToggle(baseFiat as 'QAR' | 'EGP')} style={mobileActionStyle}>{localCur(baseFiat, t.lang)}</button>
                      </div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{t(getCurrencyLabel('sellPrice', activeSaleFiat as any))}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="0.00" value={saleSell} onChange={handleSaleSellChange} style={mobileInputStyle} /></div>
                    </div>
                  </div>
                )}

                {saleEntryMode === 'qty_total' && (
                  <div className="g2tight">
                    <div className="field2">
                      <div className="lbl">{t('totalUsdtSold')}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="0.00" value={saleUsdtQty} onChange={handleSaleUsdtQtyChange} style={mobileInputStyle} /></div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{totalReceivedLabel}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="0.00" value={saleAmount} onChange={numericOnly(setSaleAmount)} style={mobileInputStyle} /></div>
                      {Number(saleUsdtQty) > 0 && Number(saleAmount) > 0 && (
                        <div style={{ fontSize: 9, color: 'var(--good)', marginTop: 2 }}>
                          {t('autoCalcSellPrice')}: {fmtPrice(Number(saleAmount) / Number(saleUsdtQty))} {activeSaleFiat}/USDT
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {saleEntryMode === 'qty_price' && (
                  <div className="g2tight">
                    <div className="field2">
                      <div className="lbl">{t('totalUsdtSold')}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="0.00" value={saleUsdtQty} onChange={handleSaleUsdtQtyChange} style={mobileInputStyle} /></div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{t(getCurrencyLabel('sellPrice', activeSaleFiat as any))}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="0.00" value={saleSell} onChange={numericOnly(setSaleSell)} style={mobileInputStyle} /></div>
                      {Number(saleUsdtQty) > 0 && Number(saleSell) > 0 && (
                        <div style={{ fontSize: 9, color: 'var(--good)', marginTop: 2 }}>
                          {autoCalcTotalLabel}: {fmtTotal(Number(saleUsdtQty) * Number(saleSell))} {activeSaleFiat}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {saleEntryMode === 'qty_markup' && (
                  <div className="g2tight">
                    <div className="field2">
                      <div className="lbl">{t('totalUsdtSold')}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="0.00" value={saleUsdtQty} onChange={handleSaleUsdtQtyChange} style={mobileInputStyle} /></div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{t('markupPctLabel')}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="5" value={saleMarkupPct} onChange={numericOnly(setSaleMarkupPct)} style={mobileInputStyle} /></div>
                      {markupPricing?.notEnoughStock && (
                        <div style={{ fontSize: 9, color: 'var(--bad)', marginTop: 2 }}>{t('markupNotEnoughStock')}</div>
                      )}
                      {markupPricing && markupPricing.price > 0 && (
                        <div style={{ fontSize: 9, color: 'var(--good)', marginTop: 2, lineHeight: 1.4 }}>
                          {t('markupCostLabel')} {fmtPrice(markupPricing.unitCost)} → {t('markupSellLabel')} <strong>{fmtPrice(markupPricing.price)}</strong> {activeSaleFiat}/USDT
                          <br />
                          {t('markupNetLabel')} ≈ {fmtTotal(markupPricing.price * Number(saleUsdtQty) - markupPricing.unitCost * Number(saleUsdtQty) - (Number(saleFee) || 0))} {activeSaleFiat}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                </>)}

                {priceMode === 'manual' && (
                  <div className="g2tight">
                    <div className="field2">
                      <div className="lbl">{t('buyPrice')}</div>
                      <div className={`inputBox ${needsManualBuyPrice ? 'manualPriceMissingBlink' : ''}`}>
                        <input
                          inputMode="decimal"
                          placeholder="0.00"
                          value={manualBuyPrice}
                          onChange={numericOnly(setManualBuyPrice)}
                          style={{
                            ...mobileInputStyle,
                            color: needsManualBuyPrice ? 'var(--bad)' : undefined,
                            fontWeight: needsManualBuyPrice ? 700 : undefined,
                          }}
                        />
                      </div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{feeLabel}</div>
                      <div className="inputBox"><input inputMode="decimal" placeholder="0" value={saleFee} onChange={numericOnly(setSaleFee)} style={mobileInputStyle} /></div>
                    </div>
                  </div>
                )}

                {priceMode === 'fifo' && (
                  <div className="field2">
                    <div className="lbl">{feeLabel}</div>
                    <div className="inputBox"><input inputMode="decimal" placeholder="0" value={saleFee} onChange={numericOnly(setSaleFee)} style={mobileInputStyle} /></div>
                  </div>
                )}

                {!newSaleSplitOpen && (<>
                <div className="field2">
                  <div className="lbl">{t('buyerName')} <span style={{ color: 'var(--bad)', fontWeight: 700 }}>*</span></div>
                  <div className="lookupShell" ref={buyerShellRef}>
                    <div className="inputBox lookupBox" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input placeholder={t('searchOrTypeBuyer')} autoComplete="off" value={buyerName}
                        onFocus={() => { setBuyerShowAll(false); setBuyerMenuOpen(true); }}
                        onChange={e => { setBuyerName(e.target.value); setBuyerId(''); setBuyerShowAll(false); setBuyerMenuOpen(true); }}
                        onBlur={() => window.setTimeout(() => setBuyerMenuOpen(false), 150)}
                        style={isMobile ? { flex: 1, paddingRight: 0, fontSize: 16, minHeight: 40 } : { flex: 1, paddingRight: 0 }}
                      />
                      <button className="sideAction" title={t('buyer')} type="button" onClick={() => { setBuyerShowAll(true); setBuyerMenuOpen(v => !v); }} onMouseDown={e => e.preventDefault()} style={isMobile ? { minWidth: 40, minHeight: 40 } : undefined}>⌄</button>
                      <button className="sideAction" title={t('addBuyerTitle')} type="button" onClick={() => { setNewBuyerName(buyerName); setAddBuyerOpen(v => !v); }} style={isMobile ? { minWidth: 40, minHeight: 40 } : undefined}>+</button>
                    </div>
                    {buyerMenuOpen && (
                      <LookupMenuPortal anchorRef={buyerShellRef} onClose={() => setBuyerMenuOpen(false)}>
                        {filteredCustomers.length ? filteredCustomers.map(c => (
                          <button key={c.id} className="lookupItem" type="button" onClick={() => { setBuyerName(resolveCustomerName(c, t.lang)); setBuyerId(c.source === 'connected' ? c.customerUserId : c.id); setBuyerMenuOpen(false); }} style={isMobile ? { minHeight: 44 } : undefined}>
                            <span>{resolveCustomerName(c, t.lang)}</span><span className="lookupMeta">{portalUsernameFor(c) ? `@${portalUsernameFor(c)}` : c.source === 'connected' ? 'Connected customer' : c.phone || c.tier}</span>
                          </button>
                        )) : <div className="lookupItem" style={{ cursor: 'default' }}><span>{t('noBuyersYet')}</span></div>}
                      </LookupMenuPortal>
                    )}
                  </div>
                </div>

                {multiCurrencyBuyer && !pendingImport?.originalFiat && (
                  <div className="previewBox" style={{ marginTop: 6, borderColor: 'var(--warn)' }}>
                    <div className="pt" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      💱 {t('egpSaleTitle')}
                      <span style={{ fontSize: 9, color: 'var(--muted)', fontWeight: 400 }}>{t('egpSaleLikeP2p')}</span>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, cursor: 'pointer', color: saleEgpEnabled ? 'var(--warn)' : 'var(--muted)', fontWeight: saleEgpEnabled ? 700 : 400 }}>
                      <input type="checkbox" checked={saleEgpEnabled} onChange={e => setSaleEgpEnabled(e.target.checked)} />
                      {t('egpSaleToggle')}
                    </label>
                    {saleEgpEnabled && (
                      <div style={{ marginTop: 6 }}>
                        <div className="g2tight">
                          <div className="field2">
                            <div className="lbl">{t('egpSalePrice')}</div>
                            <div className="inputBox"><input inputMode="decimal" placeholder="0.00" value={saleEgpPrice} onChange={numericOnly(setSaleEgpPrice)} style={mobileInputStyle} /></div>
                          </div>
                          <div className="field2">
                            <div className="lbl">{t('egpSaleTotal')}</div>
                            <div className="inputBox" style={{ display: 'flex', alignItems: 'center', fontWeight: 700 }}>
                              {saleEgpTotal > 0 ? `${fmtTotal(saleEgpTotal)} EGP` : '—'}
                            </div>
                          </div>
                        </div>
                        {saleEgpPerQar > 0 && (
                          <div style={{ fontSize: 9, color: 'var(--good)', marginTop: 3 }}>
                            {t('egpSaleImplied').replace('{rate}', saleEgpPerQar.toFixed(2))}
                          </div>
                        )}
                        <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 3 }}>{t('egpSaleHint')}</div>
                      </div>
                    )}
                  </div>
                )}

                <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, cursor: 'pointer', color: isLoanSale ? 'var(--warn)' : 'var(--muted)', marginTop: 6, fontWeight: isLoanSale ? 700 : 400 }}>
                  <input type="checkbox" checked={isLoanSale} onChange={e => { setIsLoanSale(e.target.checked); if (!e.target.checked) setIsEmergencySale(false); }} />
                  🤝 {t('loanSaleCheckbox')}
                </label>
                {isLoanSale && <SaleTypeToggle emergency={isEmergencySale} onChange={setIsEmergencySale} />}

                </>)}

                {!merchantOrderEnabled && (
                  <div style={{ marginTop: 10 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: newSaleSplitOpen ? 10 : 0 }}>
                      <input
                        type="checkbox"
                        checked={newSaleSplitOpen}
                        onChange={e => toggleNewSaleSplit(e.target.checked)}
                        style={{ accentColor: 'var(--good)', width: 18, height: 18, cursor: 'pointer' }}
                      />
                      <span style={{ fontSize: isMobile ? 13 : 11, fontWeight: 700, color: 'var(--text)' }}>{t('splitOrderToggle')}</span>
                    </label>
                    {newSaleSplitOpen && (
                      <SplitOrderPanel
                        t={t}
                        total={newSaleSplitAnchorTotal}
                        registeredUsdt={pendingImport?.kind === 'order' ? pendingImport.registeredUsdt ?? 0 : 0}
                        fee={Number(saleFee) || 0}
                        legs={[splitLegA, splitLegB]}
                        handlers={[splitHandlerA, splitHandlerB]}
                        options={splitPanelOptions}
                        cashAccounts={splitCashAccounts}
                        fmtMoney={fmtC}
                        fmtQty={fmtU}
                        currencyLabel={baseFiat}
                        isMobile={isMobile}
                        error={newSaleSplitTried ? newSaleSplitError : (newSaleSplitError === 'qty_too_large' || newSaleSplitError === 'qty_invalid' ? newSaleSplitError : null)}
                        onEven={evenNewSaleSplit}
                        onSwap={swapNewSaleSplitCustomers}
                      />
                    )}
                  </div>
                )}

                {addBuyerOpen && (
                  <div className="previewBox" style={{ marginTop: 2 }}>
                    <div className="pt">{t('addBuyerTitle')}</div>
                    <div className="g2tight" style={{ marginBottom: 6 }}>
                      <div className="field2"><div className="lbl">{t('name')}</div><div className="inputBox"><input value={newBuyerName} onChange={e => setNewBuyerName(e.target.value)} placeholder={t('buyerNamePlaceholder')} style={mobileInputStyle} /></div></div>
                      <div className="field2"><div className="lbl">{t('phone')}</div><div className="inputBox"><input value={newBuyerPhone} onChange={e => setNewBuyerPhone(e.target.value)} placeholder="+974 ..." style={mobileInputStyle} /></div></div>
                    </div>
                    <div className="field2">
                      <div className="lbl">{t('tier')}</div>
                      <div className="modeToggle">{['A', 'B', 'C', 'D'].map(tier => (<button key={tier} type="button" className={newBuyerTier === tier ? 'active' : ''} onClick={() => setNewBuyerTier(tier)} style={mobileActionStyle}>{tier}</button>))}</div>
                    </div>
                    <div className="formActions"><button className="btn secondary" onClick={() => setAddBuyerOpen(false)} style={mobileActionStyle}>{t('cancel')}</button><button className="btn" onClick={addBuyerFromModal} style={mobileActionStyle}>{t('addBuyerTitle')}</button></div>
                  </div>
                )}

                </>)}

                {/* ─── MERCHANT-LINKED TRADE (NEW: MULTI-MERCHANT ALLOCATION) ─── */}
                <div className="previewBox" style={{ marginTop: 6, borderColor: merchantOrderEnabled ? 'var(--brand)' : undefined }}>
                  <div className="pt" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    🤝 {t('linkToPartner')}
                    <span style={{ fontSize: 9, color: 'var(--muted)' }}>{t('optional')}</span>
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 10, cursor: 'pointer', color: 'var(--muted)', marginBottom: merchantOrderEnabled ? 8 : 0 }}>
                    <input
                      type="checkbox"
                      checked={merchantOrderEnabled}
                      onChange={e => {
                        const nextEnabled = e.target.checked;
                        setMerchantOrderEnabled(nextEnabled);
                        if (!nextEnabled) {
                          setSettleImmediately(false);
                          setLinkedRelId('');
                          setSelectedTemplateId(null);
                          setAllocations([]);
                        }
                      }}
                      style={{ accentColor: 'var(--brand)' }}
                    /> {t('isThisSaleLinked')}
                  </label>
                  {merchantOrderEnabled && (
                    <>
                      {/* ─── Step 1: Select Partner (Merchant) ─── */}
                      <div className="field2" style={{ marginBottom: 6 }}>
                        <div className="lbl">{t('selectPartner')} <span style={{ color: 'var(--bad)', fontWeight: 700 }}>*</span></div>
                        <ModernSelect
                          value={linkedRelId}
                          onChange={e => {
                            setLinkedRelId(e.target.value);
                            setSelectedTemplateId(null);
                            setAllocations([]);
                          }}
                          style={{ width: '100%', padding: '6px 8px', fontSize: 11, borderRadius: 4, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--t1)' }}
                        >
                          <option value="">{t('noneSelected')}</option>
                          {relationships.map(r => (
                            <option key={r.id} value={r.id}>{r.counterparty?.display_name || r.id}</option>
                          ))}
                        </ModernSelect>
                      </div>

                      {/* ─── Step 2: Deal Family (only after merchant selected) ─── */}
                      {linkedRelId && (() => {
                        const selectedRel = relationships.find(r => r.id === linkedRelId);
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        const cpName = selectedRel?.counterparty?.display_name || (selectedRel as any)?.counterparty_name || t('partner');
                        const cpId = selectedRel ? (selectedRel.merchant_a_id === merchantProfile?.merchant_id ? selectedRel.merchant_b_id : selectedRel.merchant_a_id) : '';
                        const relApprovedAgreements = allAgreements.filter(a =>
                          a.relationship_id === linkedRelId && isAgreementActive(a)
                        );

                        return (
                          <>
                            <div className="field2" style={{ marginBottom: 6 }}>
                              <div className="lbl">{t('dealFamilyLabel')} <span style={{ color: 'var(--bad)', fontWeight: 700 }}>*</span></div>
                              <ModernSelect
                                value={selectedTemplateId || ''}
                                onChange={e => {
                                  const val = e.target.value || null;
                                  setSelectedTemplateId(val);
                                  setAllocations([]);
                                  // Auto-create allocation row for profit_share/sales_deal
                                  if (val === 'profit_share_family' || val === 'sales_deal_family') {
                                    setAllocations([{
                                      id: `alloc_${Date.now()}`,
                                      relationshipId: linkedRelId,
                                      merchantName: cpName,
                                      merchantId: cpId,
                                      family: val === 'profit_share_family' ? 'profit_share' : 'sales_deal',
                                      agreementId: null,
                                      agreementLabel: '',
                                      allocatedUsdt: saleDraft.quantityUsdt > 0 ? String(saleDraft.quantityUsdt) : '',
                                      merchantCostPerUsdt: '',
                                      partnerSharePct: 0,
                                      merchantSharePct: 0,
                                      note: '',
                                    }]);
                                  }
                                }}
                                style={{ width: '100%', padding: '6px 8px', fontSize: 11, borderRadius: 4, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--t1)' }}
                              >
                                <option value="">{t('selectDealFamily')}</option>
                                <option value="profit_share_family">🤝 {t('profitShareRequiresAgreement')} {relApprovedAgreements.length > 0 ? `(${relApprovedAgreements.length})` : ''}</option>
                                <option value="sales_deal_family">📊 {t('salesDealNoApproval')}</option>
                                <option value="capital_transfer">💸 {t('capitalTransferFamily')}</option>
                              </ModernSelect>
                            </div>

                            {/* ─── Profit Share: Show approved agreements for this merchant ─── */}
                            {selectedTemplateId === 'profit_share_family' && (
                              <div style={{ marginTop: 4 }}>
                                <div style={{
                                  padding: '6px 10px', borderRadius: 4, fontSize: 9, lineHeight: 1.4, marginBottom: 8,
                                  background: 'color-mix(in srgb, var(--brand) 6%, transparent)',
                                  border: '1px solid color-mix(in srgb, var(--brand) 15%, transparent)',
                                  color: 'var(--muted)',
                                }}>
                                  <strong style={{ color: 'var(--brand)' }}>{t('profitShare')}:</strong> {t('profitShareInfoBanner')}
                                </div>

                                {relApprovedAgreements.length === 0 ? (
                                  <div style={{ fontSize: 10, color: 'var(--bad)', padding: '8px 10px', borderRadius: 6, background: 'color-mix(in srgb, var(--bad) 6%, transparent)', border: '1px solid color-mix(in srgb, var(--bad) 15%, transparent)' }}>
                                    ⚠️ {t('noApprovedAgreement')} <strong>{cpName}</strong>. {t('createInWorkspaceFirst')}
                                  </div>
                                ) : (
                                  <>
                                    <div className="field2" style={{ marginBottom: 4 }}>
                                      <div className="lbl" style={{ fontSize: 9 }}>{t('approvedAgreement')} <span style={{ color: 'var(--bad)' }}>*</span></div>
                                      {relApprovedAgreements.length === 1 ? (
                                        <div style={{ width: '100%', padding: '6px 8px', fontSize: 10, borderRadius: 4, border: '1px solid color-mix(in srgb, var(--good) 35%, transparent)', background: 'color-mix(in srgb, var(--good) 8%, transparent)', color: 'var(--t1)' }}>
                                          {relApprovedAgreements[0].agreement_type === 'operator_priority'
                                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                            ? `⚙️ Operator Priority · ${(relApprovedAgreements[0] as any).operator_ratio ?? 0}% fee — ${relApprovedAgreements[0].settlement_cadence}`
                                            : `🤝 ${relApprovedAgreements[0].partner_ratio}/${relApprovedAgreements[0].merchant_ratio} — ${relApprovedAgreements[0].settlement_cadence}`}
                                        </div>
                                      ) : (
                                        <ModernSelect
                                          value={allocations[0]?.agreementId || ''}
                                          onChange={e => {
                                            const agr = relApprovedAgreements.find(a => a.id === e.target.value);
                                            setAllocations(prev => {
                                              const base = prev[0] || {
                                                id: `alloc_${Date.now()}`, relationshipId: linkedRelId, merchantName: cpName, merchantId: cpId,
                                                family: 'profit_share' as const, allocatedUsdt: saleDraft.quantityUsdt > 0 ? String(saleDraft.quantityUsdt) : '', merchantCostPerUsdt: '', note: '',
                                              };
                                              return [{
                                                ...base,
                                                agreementId: agr?.id || null,
                                                agreementLabel: agr ? getAgreementLabel(agr) : '',
                                                partnerSharePct: agr?.partner_ratio || 0,
                                                merchantSharePct: agr?.merchant_ratio || 0,
                                              }];
                                            });
                                          }}
                                          style={{ width: '100%', padding: '4px 6px', fontSize: 10, borderRadius: 4, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--t1)' }}
                                        >
                                          <option value="">{t('selectAgreement')}</option>
                                          {relApprovedAgreements.map(agr => (
                                            <option key={agr.id} value={agr.id}>
                                              {agr.agreement_type === 'operator_priority'
                                                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                                ? `⚙️ Operator Priority · ${(agr as any).operator_ratio ?? 0}% fee — ${agr.settlement_cadence}`
                                                : `🤝 ${agr.partner_ratio}/${agr.merchant_ratio} — ${agr.settlement_cadence}`}
                                            </option>
                                          ))}
                                        </ModernSelect>
                                      )}
                                    </div>
                                    {allocations[0]?.agreementId && (() => {
                                      const selAgr = relApprovedAgreements.find(a => a.id === allocations[0]?.agreementId);
                                      const isOp = selAgr?.agreement_type === 'operator_priority';
                                      return (
                                        <div style={{ fontSize: 9, color: 'var(--brand)', marginTop: 2, fontWeight: 600, marginBottom: 6 }}>
                                          {isOp
                                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                            ? `⚙️ Operator Fee ${(selAgr as any)?.operator_ratio ?? 0}% · then split by capital weight`
                                            : `${t('lockedRatio')} ${allocations[0].partnerSharePct}% / ${t('youShare')} ${allocations[0].merchantSharePct}%`}
                                        </div>
                                      );
                                    })()}
                                  </>
                                )}

                              </div>
                            )}

                            {/* ─── Sales Deal: Template presets + multi-merchant ─── */}
                            {selectedTemplateId === 'sales_deal_family' && (
                              <div style={{ marginTop: 4 }}>
                                <div style={{
                                  padding: '6px 10px', borderRadius: 4, fontSize: 9, lineHeight: 1.4, marginBottom: 8,
                                  background: 'color-mix(in srgb, var(--good) 6%, transparent)',
                                  border: '1px solid color-mix(in srgb, var(--good) 15%, transparent)',
                                  color: 'var(--muted)',
                                }}>
                                  <strong style={{ color: 'var(--good)' }}>{t('salesDeal')}:</strong> {t('salesDealInfoBanner')}
                                </div>

                                {/* Template presets */}
                                <div className="lbl" style={{ fontSize: 9, marginBottom: 4 }}>{t('quickTemplate')}</div>
                                <div style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
                                   <button type="button" className="btn secondary" style={{ fontSize: 9, padding: '4px 10px', flex: 1, border: allocations[0]?.partnerSharePct === 50 ? '1.5px solid var(--brand)' : undefined }}
                                     onClick={() => setAllocations(prev => prev.map((a, i) => i === 0 ? {
                                       ...a,
                                       partnerSharePct: 50,
                                       merchantSharePct: 50,
                                       allocatedUsdt: saleDraft.quantityUsdt > 0 ? String(saleDraft.quantityUsdt) : a.allocatedUsdt,
                                     } : a))}>{t('equalSplit')}
                                  </button>
                                  <button type="button" className="btn secondary" style={{ fontSize: 9, padding: '4px 10px', flex: 1, border: allocations.length > 1 ? '1.5px solid var(--brand)' : undefined }}
                                    onClick={() => {
                                      if (allocations.length <= 1) {
                                        // Add a second merchant row
                                        setAllocations(prev => [...prev, {
                                          id: `alloc_${Date.now()}`,
                                          relationshipId: '',
                                          merchantName: '',
                                          merchantId: '',
                                          family: 'sales_deal',
                                          agreementId: null,
                                          agreementLabel: '',
                                          allocatedUsdt: '',
                                          merchantCostPerUsdt: '',
                                          partnerSharePct: 0,
                                          merchantSharePct: 0,
                                          note: '',
                                        }]);
                                      }
                                     }}>
                                     {t('customMultiMerchant')}
                                  </button>
                                </div>

                                {/* Allocation rows */}
                                {allocations.map((alloc, idx) => (
                                  <div key={alloc.id} style={{
                                    padding: '8px 10px', borderRadius: 6, marginBottom: 6,
                                    background: 'color-mix(in srgb, var(--good) 4%, transparent)',
                                    border: '1px solid color-mix(in srgb, var(--good) 12%, transparent)',
                                  }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                                      <span style={{ fontSize: 9, fontWeight: 700, color: 'var(--good)' }}>
                                        {idx === 0 ? `📊 ${cpName}` : `📊 ${t('merchantN')} ${idx + 1}`}
                                      </span>
                                      {idx > 0 && (
                                        <button type="button" style={{ fontSize: 9, color: 'var(--bad)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700 }}
                                          onClick={() => setAllocations(prev => prev.filter((_, i) => i !== idx))}>
                                          {t('removeMerchant')}
                                        </button>
                                      )}
                                    </div>

                                    {/* Merchant selector for additional allocations */}
                                    {idx > 0 && (
                                      <div className="field2" style={{ marginBottom: 4 }}>
                                        <div className="lbl" style={{ fontSize: 9 }}>{t('merchantN')}</div>
                                        <ModernSelect
                                          value={alloc.relationshipId}
                                          onChange={e => {
                                            const rel = relationships.find(r => r.id === e.target.value);
                                            const relCpId = rel ? (rel.merchant_a_id === merchantProfile?.merchant_id ? rel.merchant_b_id : rel.merchant_a_id) : '';
                                            setAllocations(prev => prev.map((a, i) => i === idx ? {
                                              ...a,
                                              relationshipId: e.target.value,
                                              merchantName: rel?.counterparty?.display_name || '',
                                              merchantId: relCpId,
                                            } : a));
                                          }}
                                          style={{ width: '100%', padding: '4px 6px', fontSize: 10, borderRadius: 4, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--t1)' }}
                                        >
                                          <option value="">{t('selectMerchantPlaceholder')}</option>
                                          {relationships.filter(r => r.id !== linkedRelId).map(r => (
                                            <option key={r.id} value={r.id}>{r.counterparty?.display_name || r.id}</option>
                                          ))}
                                        </ModernSelect>
                                      </div>
                                    )}

                                    <div className="g2tight" style={{ marginBottom: 4 }}>
                                      <div className="field2">
                                        <div className="lbl" style={{ fontSize: 9 }}>{t('allocPartnerSharePct')}</div>
                                        <div className="inputBox" style={{ padding: '3px 6px' }}>
                                          <input
                                            type="number" min="0" max="100" placeholder="50"
                                            value={alloc.partnerSharePct || ''}
                                            onChange={e => {
                                              const pct = Number(e.target.value) || 0;
                                              setAllocations(prev => prev.map((a, i) => i === idx ? { ...a, partnerSharePct: pct, merchantSharePct: 100 - pct } : a));
                                            }}
                                            style={{ fontSize: 10 }}
                                          />
                                        </div>
                                      </div>
                                      <div className="field2">
                                        <div className="lbl" style={{ fontSize: 9 }}>{t('allocYourSharePct')}</div>
                                        <div className="inputBox" style={{ padding: '3px 6px' }}>
                                          <input type="number" disabled value={100 - (alloc.partnerSharePct || 0)} style={{ fontSize: 10, opacity: 0.6 }} />
                                        </div>
                                      </div>
                                    </div>

                                    <div className="g2tight" style={{ marginTop: 4 }}>
                                      <div className="field2">
                                        <div className="lbl" style={{ fontSize: 9 }}>USDT {t('quantity')}</div>
                                        <div className="inputBox" style={{ padding: '3px 6px' }}>
                                          <input
                                            type="text" placeholder="0"
                                            value={alloc.allocatedUsdt}
                                            onChange={e => {
                                              if (e.target.value === '' || /^-?\d*\.?\d*$/.test(e.target.value))
                                                setAllocations(prev => prev.map((a, i) => i === idx ? { ...a, allocatedUsdt: e.target.value } : a));
                                            }}
                                            style={{ fontSize: 10 }}
                                          />
                                        </div>
                                      </div>
                                      <div className="field2">
                                        <div className="lbl" style={{ fontSize: 9 }}>{t('costBasisQar')}</div>
                                        <div className="inputBox" style={{ padding: '3px 6px' }}>
                                          <input
                                            type="text" placeholder="3.65"
                                            value={alloc.merchantCostPerUsdt}
                                            onChange={e => {
                                              if (e.target.value === '' || /^-?\d*\.?\d*$/.test(e.target.value))
                                                setAllocations(prev => prev.map((a, i) => i === idx ? { ...a, merchantCostPerUsdt: e.target.value } : a));
                                            }}
                                            style={{ fontSize: 10 }}
                                          />
                                        </div>
                                      </div>
                                    </div>

                                    <div className="field2" style={{ marginTop: 4 }}>
                                      <div className="lbl" style={{ fontSize: 9 }}>{t('noteOptional')}</div>
                                      <div className="inputBox" style={{ padding: '3px 6px' }}>
                                        <input
                                          value={alloc.note}
                                          onChange={e => setAllocations(prev => prev.map((a, i) => i === idx ? { ...a, note: e.target.value } : a))}
                                          placeholder={t('optionalNotePlaceholder')}
                                          style={{ fontSize: 10 }}
                                        />
                                      </div>
                                    </div>
                                  </div>
                                ))}

                                {/* Add more merchants button */}
                                {allocations.length > 1 && (
                                  <button type="button" className="btn secondary" style={{ fontSize: 9, padding: '4px 10px', width: '100%', marginBottom: 4 }}
                                    onClick={() => setAllocations(prev => [...prev, {
                                      id: `alloc_${Date.now()}`,
                                      relationshipId: '',
                                      merchantName: '',
                                      merchantId: '',
                                      family: 'sales_deal',
                                      agreementId: null,
                                      agreementLabel: '',
                                      allocatedUsdt: '',
                                      merchantCostPerUsdt: '',
                                      partnerSharePct: 0,
                                      merchantSharePct: 0,
                                      note: '',
                                    }])}>
                                    {t('addAnotherMerchant')}
                                  </button>
                                )}
                              </div>
                            )}

                            {/* ─── Capital Transfer ─── */}
                            {isCapitalTransfer && (
                              <div style={{ marginTop: 8 }}>
                                {(() => {
                                  const myName = merchantProfile?.display_name || t('you') || 'You';
                                  return (
                                    <div className="field2" style={{ marginBottom: 6 }}>
                                      <div className="lbl">{t('direction')}</div>
                                      <ModernSelect
                                        value={transferDirection}
                                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                        onChange={e => setTransferDirection(e.target.value as any)}
                                        style={{ width: '100%', padding: isMobile ? '9px 10px' : '4px 6px', fontSize: isMobile ? 13 : 11, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--t1)', minHeight: isMobile ? 44 : undefined }}
                                      >
                                        <option value="lender_to_operator">💸 {cpName} → {myName}</option>
                                        <option value="operator_to_lender">↩️ {myName} → {cpName}</option>
                                      </ModernSelect>
                                    </div>
                                  );
                                })()}
                                <div className="field2">
                                  <div className="lbl">USDT {t('amount')}</div>
                                  <div className="inputBox">
                                    <input type="number" value={transferAmount} onChange={e => setTransferAmount(e.target.value)} placeholder="0" style={mobileInputStyle} />
                                  </div>
                                </div>
                                <div className="field2" style={{ marginTop: 6 }}>
                                  <div className="lbl">{t('noteOptional')}</div>
                                  <div className="inputBox">
                                    <input value={transferNote} onChange={e => setTransferNote(e.target.value)} placeholder={t('noteOptional')} style={mobileInputStyle} />
                                  </div>
                                </div>
                                <button className="btn" style={{ marginTop: 8, width: '100%', minHeight: isMobile ? 44 : undefined, fontSize: isMobile ? 13 : undefined }} onClick={handleCapitalTransfer} disabled={submitCapitalTransfer.isPending}>
                                  💸 {t('submitTransfer')}
                                </button>
                              </div>
                            )}

                            {/* ─── Live Preview for PS/SD ─── */}
                            {(selectedTemplateId === 'profit_share_family' || selectedTemplateId === 'sales_deal_family') && allocations.length > 0 && salePreview && (() => {
                              const alloc = allocations[0];
                              const usdt = parseFloat(alloc.allocatedUsdt) || 0;
                              const costPerUsdt = parseFloat(alloc.merchantCostPerUsdt) || (salePreview?.avgBuy ?? 0);
                              const sellP = saleDraft.sellPriceQar;
                              const totalFee = saleDraft.feeQar;

                              if (!(usdt > 0) || !(sellP > 0)) return null;

                              const selAgr = alloc.agreementId ? relApprovedAgreements.find(a => a.id === alloc.agreementId) : null;
                              const isOpPriority = selAgr?.agreement_type === 'operator_priority';

                              const calc = isOpPriority
                                ? calculateOperatorPriorityAllocationEconomics({
                                    allocatedUsdt: usdt,
                                    merchantCostPerUsdt: costPerUsdt,
                                    sellPrice: sellP,
                                    totalFee,
                                    totalUsdt: salePreview.qty,
                                    family: alloc.family,
                                    partnerSharePct: alloc.partnerSharePct,
                                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                    operatorRatio: (selAgr as any)?.operator_ratio ?? 0,
                                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                    operatorContribution: (selAgr as any)?.operator_contribution ?? 0,
                                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                    lenderContribution: (selAgr as any)?.lender_contribution ?? 0,
                                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                    isOperator: (selAgr as any)?.operator_merchant_id === merchantProfile?.merchant_id,
                                  })
                                : calculateAllocationEconomics({
                                    allocatedUsdt: usdt,
                                    merchantCostPerUsdt: costPerUsdt,
                                    sellPrice: sellP,
                                    totalFee,
                                    totalUsdt: salePreview.qty,
                                    family: alloc.family,
                                    partnerSharePct: alloc.partnerSharePct,
                                  });

                              // eslint-disable-next-line @typescript-eslint/no-explicit-any
                              const opCalc = isOpPriority ? (calc as any) : null;
                              // eslint-disable-next-line @typescript-eslint/no-explicit-any
                              const isOpViewer = !!selAgr && (selAgr as any).operator_merchant_id === merchantProfile?.merchant_id;

                              return (
                                <div style={{
                                  padding: '8px 10px', borderRadius: 6, marginTop: 8,
                                  background: 'color-mix(in srgb, var(--brand) 8%, transparent)',
                                  border: '1px solid color-mix(in srgb, var(--good) 30%, transparent)',
                                }}>
                                  <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: '.5px', textTransform: 'uppercase', color: 'var(--brand)', marginBottom: 4 }}>
                                    {t('allocSummary')}
                                  </div>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, marginBottom: 2 }}>
                                    <span className="muted">{t('allocRev')}:</span>
                                    <strong className="mono">{fmtC(calc.revenue)}</strong>
                                  </div>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, marginBottom: 2 }}>
                                    <span className="muted">{t('allocNet')}:</span>
                                    <strong className="mono" style={{ color: calc.net >= 0 ? 'var(--good)' : 'var(--bad)' }}>{calc.net >= 0 ? '+' : ''}{fmtC(calc.net)}</strong>
                                  </div>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, marginBottom: 2 }}>
                                    <span className="muted" style={{ color: 'var(--good)' }}>📊 {t('youShare')} ({isOpPriority ? `${calc.merchantSharePct.toFixed(1)}%` : `${alloc.merchantSharePct}%`}):</span>
                                    <strong className="mono" style={{ color: 'var(--good)' }}>{fmtC(calc.merchantAmount)}</strong>
                                  </div>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10 }}>
                                    <span className="muted" style={{ color: 'var(--bad)' }}>🛡️ {cpName} ({isOpPriority ? `${calc.partnerSharePct.toFixed(1)}%` : `${alloc.partnerSharePct}%`}):</span>
                                    <strong className="mono" style={{ color: 'var(--bad)' }}>{fmtC(calc.partnerAmount)}</strong>
                                  </div>
                                  {isOpPriority && opCalc && (
                                    <div style={{ fontSize: 8, color: 'var(--muted)', marginTop: 4, borderTop: '1px solid color-mix(in srgb, var(--line) 30%, transparent)', paddingTop: 4 }}>
                                      ⚙️ Operator Fee: {fmtC(opCalc.operatorFee)} · Capital split: You {fmtC(isOpViewer ? opCalc.operatorCapitalShare : opCalc.lenderCapitalShare)} / {cpName} {fmtC(isOpViewer ? opCalc.lenderCapitalShare : opCalc.operatorCapitalShare)}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </>
                        );
                      })()}
                    </>
                  )}
                </div>

                {/* The sections below are hidden when Capital Transfer is selected */}
                {!isCapitalTransfer && (<>

                {/* Settle immediately option (Sales Deal + per_order cadence only) */}
                {merchantOrderEnabled && (() => {
                  const tmpl = AGREEMENT_TEMPLATES.find(t => t.id === selectedTemplateId);
                  if (!tmpl || tmpl.family !== 'sales_deal') return null;
                  return (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: 10, color: 'var(--muted)', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={settleImmediately}
                        onChange={e => setSettleImmediately(e.target.checked)}
                        style={{ accentColor: 'var(--brand)' }}
                      />
                      {t('settleThisTradeNow')}
                    </label>
                  );
                })()}

                {/* Allocation Preview - enhanced with icons when partner linked */}
                {allocationPreview && (
                  <div style={{ background: 'color-mix(in srgb, var(--brand) 8%, transparent)', borderRadius: 4, padding: '6px 8px', marginTop: 4 }}>
                    <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: '.5px', textTransform: 'uppercase', color: 'var(--brand)', marginBottom: 3 }}>{t('estimatedAllocation')}</div>
                    {'incomplete' in allocationPreview ? (
                      <div style={{ fontSize: 10, color: 'var(--bad)', lineHeight: 1.5 }}>
                        <div><strong>⚠️ {t('fifoCoverageIncomplete')}</strong></div>
                        <div>{t('coveredQtyLabel')}: {fmtU(allocationPreview.coveredQty)} USDT</div>
                        <div>{t('uncoveredQtyLabel')}: {fmtU(allocationPreview.uncoveredQty)} USDT</div>
                        <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 2 }}>{t('allocationNetWithheld')}</div>
                      </div>
                    ) : (
                      <>
                        <div className="prev-row"><span className="muted">{t('estSaleAmount')}</span><strong style={{ fontSize: 10 }}>{fmtC(allocationPreview.revenue)}</strong></div>
                        {allocationPreview.fifoCost != null && <div className="prev-row"><span className="muted">{t('estFifoCost')}</span><strong style={{ fontSize: 10 }}>{fmtC(allocationPreview.fifoCost)}</strong></div>}
                        {allocationPreview.baseLabel === 'net_profit' && (
                          <div className="prev-row"><span className="muted">{t('estNetProfit')}</span><strong style={{ fontSize: 10, color: allocationPreview.base >= 0 ? 'var(--good)' : 'var(--bad)' }}>{allocationPreview.base >= 0 ? '+' : ''}{fmtC(allocationPreview.base)}</strong></div>
                        )}
                        {/* Iconic profit split summary */}
                        <div style={{ borderTop: '1px solid color-mix(in srgb, var(--brand) 15%, transparent)', paddingTop: 5, marginTop: 4 }}>
                          <div className="prev-row"><span style={{ fontWeight: 700, color: 'var(--good)', fontSize: 10 }}>📊 {t('merchantNetProfit')}</span><strong style={{ color: 'var(--good)', fontSize: 11 }}>{fmtC(allocationPreview.merchantAmount)}</strong></div>
                          <div className="prev-row"><span style={{ fontWeight: 700, color: 'var(--bad)', fontSize: 10 }}>🛡️ {t('partnerNetProfit')} ({allocationPreview.counterpartyName})</span><strong style={{ color: 'var(--bad)', fontSize: 11 }}>{fmtC(allocationPreview.partnerAmount)}</strong></div>
                        </div>
                        <div style={{ fontSize: 8, color: 'var(--muted)', marginTop: 3 }}>{t('tradeWillBeSentForApproval')}</div>
                      </>
                    )}
                  </div>
                )}

                {/* Live Preview */}
                {(
                <div className="previewBox" style={isMobile ? { padding: 12 } : undefined}>
                  <div className="pt">{t('livePreview')}</div>
                  {newSaleSplitOpen && salePreview && (
                    <div style={{ fontSize: 9, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.4px', marginBottom: 4 }}>
                      {t('splitPreviewStaysHeading')}
                    </div>
                  )}
                  {!salePreview ? <div className="muted" style={{ fontSize: 11 }}>{t('enterDetails')}</div> : (
                    <>
                      {isInsufficientStock && (
                        <div style={{
                          marginBottom: 6,
                          padding: '8px 10px',
                          borderRadius: 6,
                          border: '1px solid color-mix(in srgb, var(--bad) 45%, transparent)',
                          background: 'color-mix(in srgb, var(--bad) 10%, transparent)',
                          color: 'var(--bad)',
                          fontSize: 10,
                          lineHeight: 1.45,
                        }}>
                          <div style={{ fontWeight: 800, marginBottom: 2 }}>{t('insufficientStockTitle')}</div>
                          <div>{t('orderExceedsStockBy').replace('{qty}', fmtU(stockCoverage.stockShortfall))} <strong>USDT</strong>.</div>
                          <div>{t('fifoCannotFullyPrice')}</div>
                          <div>{t('toContinueEither')}</div>
                          <ul style={{ margin: '2px 0 0 14px', padding: 0 }}>
                            <li>{t('addStockFirst')}</li>
                            <li>{t('enableManualSellPriceOverride')}</li>
                          </ul>
                          <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                            <button type="button" className="btn secondary" style={{ fontSize: 10, padding: '4px 10px' }} onClick={() => navigate('/trading/stock')}>
                              {t('addStockCta')}
                            </button>
                            <button
                              type="button"
                              className="btn secondary"
                              style={{ fontSize: 10, padding: '4px 10px', borderColor: stockOverrideEnabled ? 'var(--bad)' : undefined }}
                              onClick={() => {
                                setStockOverrideEnabled(true);
                                setStockOverrideConfirmed(false);
                              }}
                            >
                              {t('useManualSellPriceCta')}
                            </button>
                          </div>
                          {stockOverrideEnabled && (
                            <label style={{ marginTop: 6, display: 'flex', gap: 6, alignItems: 'center', fontSize: 9, color: 'var(--t1)' }}>
                              <input
                                type="checkbox"
                                checked={stockOverrideConfirmed}
                                onChange={e => {
                                  const checked = e.target.checked;
                                  setStockOverrideConfirmed(checked);
                                  if (checked) {
                                    setPriceMode('manual');
                                    setUseStock(false);
                                  }
                                }}
                                style={{ accentColor: 'var(--bad)' }}
                              />
                              {t('stockOverrideConfirm')}
                            </label>
                          )}
                        </div>
                      )}
                      {Number.isFinite(salePreview.avgBuy) && <div className="prev-row"><span className="muted">{t('avgBuy')}</span><strong style={{ color: 'var(--bad)' }}>{fmtP(salePreview.avgBuy)} QAR</strong></div>}
                      <div className="prev-row"><span className="muted">{t('qty')}</span><strong>{fmtU(salePreview.qty)} USDT</strong></div>
                      <div className="prev-row"><span className="muted">{t('revenue')}</span><strong>{fmtC(salePreview.revenue)}</strong></div>
                      {fiatConversion && (
                        <div className="prev-row" data-testid="fiat-conversion-preview" style={{ padding: '4px 6px', borderRadius: 6, background: 'color-mix(in srgb, var(--brand, var(--good)) 12%, transparent)' }}>
                          <span className="muted">{t.lang === 'ar' ? `سعر التحويل ${localCur('QAR', t.lang)} ← ${localCur(fiatConversion.fiat, t.lang)}` : `QAR → ${fiatConversion.fiat} rate`}{fiatConversion.market ? (t.lang === 'ar' ? ' (السوق)' : ' (market)') : ''}</span>
                          <strong className="mono">
                            {fiatConversion.rate.toFixed(2)}
                            {fiatConversion.impliedQarPerUsdt != null && <span className="muted" style={{ fontWeight: 400, marginInlineStart: 6 }}>≈ {fiatConversion.impliedQarPerUsdt.toFixed(2)} {localCur('QAR', t.lang)}/USDT</span>}
                          </strong>
                        </div>
                      )}
                      {isInsufficientStock && (
                        <>
                          <div className="prev-row"><span className="muted">{t('coveredFifoQty')}</span><strong>{fmtU(salePreview.coveredQty || 0)} USDT</strong></div>
                          <div className="prev-row"><span className="muted">{t('uncoveredQty')}</span><strong style={{ color: 'var(--bad)' }}>{fmtU(salePreview.uncoveredQty || 0)} USDT</strong></div>
                          <div style={{ fontSize: 9, color: 'var(--warn)', marginBottom: 4 }}>
                            {t('netIncompleteUncovered')}
                          </div>
                        </>
                      )}
                      <div className="prev-row"><span className="muted">{t('costFifo')}</span><strong>{Number.isFinite(salePreview.cost) ? fmtC(salePreview.cost) : '—'}</strong></div>
                      {salePreview.consumed.length > 0 && (
                        <div style={{ marginTop: 6, marginBottom: 4 }}>
                          <div style={{ fontSize: 9, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.4px', marginBottom: 4 }}>
                            {t('fifoSlices')}
                          </div>
                          {salePreview.consumed.map((row, idx) => (
                            <div key={`${row.layerId}-${idx}`} className="prev-row" style={{ fontSize: 10 }}>
                              <span className="muted">#{idx + 1} · {row.layerId.slice(0, 8)}</span>
                              <strong>{fmtU(row.qty)} @ {fmtP(row.buyPrice)} = {fmtC(row.cost)}</strong>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="prev-row" style={{ borderTop: '1px solid color-mix(in srgb,var(--brand) 20%,transparent)', paddingTop: 5 }}>
                        <span className="muted">{t('net')}</span>
                        <strong style={{ color: Number.isFinite(salePreview.net) ? (salePreview.net >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--muted)' }}>
                          {Number.isFinite(salePreview.net) ? `${salePreview.net >= 0 ? '+' : ''}${fmtC(salePreview.net)}` : '—'}
                        </strong>
                      </div>
                      {newSaleSplitPreview && (
                        <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px dashed color-mix(in srgb,var(--warn) 30%,transparent)' }}>
                          <div style={{ fontSize: 9, fontWeight: 700, color: 'var(--warn)', textTransform: 'uppercase', letterSpacing: '.4px', marginBottom: 4 }}>
                            {t('splitPreviewMovesHeading')}{newSaleSplitCustomerId ? ` — ${state.customers.find(c => c.id === newSaleSplitCustomerId)?.name || ''}` : ''}
                          </div>
                          {Number.isFinite(newSaleSplitPreview.split.avgBuy) && (
                            <div className="prev-row"><span className="muted">{t('avgBuy')}</span><strong style={{ color: 'var(--bad)' }}>{fmtP(newSaleSplitPreview.split.avgBuy)} QAR</strong></div>
                          )}
                          <div className="prev-row"><span className="muted">{t('qty')}</span><strong>{fmtU(newSaleSplitPreview.split.qty)} USDT</strong></div>
                          <div className="prev-row"><span className="muted">{t(getCurrencyLabel('sellPrice', activeSaleFiat as any))}</span><strong>{fmtP(newSaleSplitPreview.split.sell)}</strong></div>
                          <div className="prev-row"><span className="muted">{t('revenue')}</span><strong>{fmtC(newSaleSplitPreview.split.revenue)}</strong></div>
                          <div className="prev-row">
                            <span className="muted">{t('net')}</span>
                            <strong style={{ color: Number.isFinite(newSaleSplitPreview.split.net) ? (newSaleSplitPreview.split.net >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--muted)' }}>
                              {Number.isFinite(newSaleSplitPreview.split.net) ? `${newSaleSplitPreview.split.net >= 0 ? '+' : ''}${fmtC(newSaleSplitPreview.split.net)}` : '—'}
                            </strong>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
                )}

                {/* Cash Deposit Option -- each half of a split has its own, inside the split window */}
                {!newSaleSplitOpen && salePreview && salePreview.revenue > 0 && (
                  <div style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'color-mix(in srgb, var(--good) 6%, transparent)',
                    border: '1px solid color-mix(in srgb, var(--good) 20%, transparent)',
                    marginBottom: 6,
                  }}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--good)', marginBottom: 6 }}>{t('addSaleProceedsToCash')}</div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {(['none', 'full', 'partial'] as const).map(mode => (
                        <button
                          key={mode}
                          onClick={() => {
                            setCashDepositMode(mode);
                            if (mode === 'full') setCashDepositAmount(String(Math.round(salePreview.revenue * 100) / 100));
                            if (mode === 'none') { setCashDepositAmount(''); setCashDepositAccountId(''); }
                            if (mode !== 'none' && !cashDepositAccountId) {
                              const target = defaultSaleAccountId || saleCashAccounts[0]?.id;
                              if (target) setCashDepositAccountId(target);
                            }
                          }}
                          style={{
                            padding: isMobile ? '8px 10px' : '4px 10px',
                            borderRadius: 6,
                            fontSize: isMobile ? 11 : 10,
                            fontWeight: 600,
                            cursor: 'pointer',
                            minHeight: isMobile ? 40 : undefined,
                            border: cashDepositMode === mode
                              ? '1.5px solid var(--good)'
                              : '1px solid var(--line)',
                            background: cashDepositMode === mode
                              ? 'color-mix(in srgb, var(--good) 15%, transparent)'
                              : 'var(--panel2)',
                            color: cashDepositMode === mode ? 'var(--good)' : 'var(--t2)',
                          }}
                        >
                          {mode === 'none' ? t('dontAdd') : mode === 'full' ? `${t('fullAmount')} (${fmtC(salePreview.revenue)})` : t('customAmount')}
                        </button>
                      ))}
                    </div>
                    {cashDepositMode === 'partial' && (
                      <div style={{ marginTop: 6 }}>
                        <div className="inputBox" style={{ maxWidth: isMobile ? '100%' : 180 }}>
                          <input
                            inputMode="decimal"
                            placeholder={t('amountInQar')}
                            value={cashDepositAmount}
                            onChange={numericOnly(setCashDepositAmount)}
                            style={mobileInputStyle}
                          />
                        </div>
                        {parseFloat(cashDepositAmount) > salePreview.revenue && (
                          <div style={{ fontSize: 9, color: 'var(--warn)', marginTop: 2 }}>{t('amountExceedsSaleRevenue')}</div>
                        )}
                      </div>
                    )}
                    {cashDepositMode !== 'none' && saleCashAccounts.length > 0 && (
                      <div style={{ marginTop: 6 }}>
                        <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--t2)', marginBottom: 4 }}>{t('depositTo')}</div>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {saleCashAccounts.map(acc => {
                            const isSelected = cashDepositAccountId === acc.id;
                            const isDefault = defaultSaleAccountId === acc.id;
                            const typeIcon = acc.type === 'hand' ? '💵' : acc.type === 'bank' ? '🏦' : '🔐';
                            const bal = (state.cashLedger || [])
                              .filter(e => e.accountId === acc.id)
                              .reduce((s, e) => s + (e.direction === 'in' ? e.amount : -e.amount), 0);
                            return (
                              <button
                                key={acc.id}
                                onClick={() => setCashDepositAccountId(acc.id)}
                                style={{
                                  padding: '5px 10px',
                                  borderRadius: 8,
                                  fontSize: 10,
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  border: isSelected ? '1.5px solid var(--good)' : '1px solid var(--line)',
                                  background: isSelected ? 'color-mix(in srgb, var(--good) 12%, transparent)' : 'var(--panel2)',
                                  color: isSelected ? 'var(--good)' : 'var(--t2)',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  alignItems: 'flex-start',
                                  gap: 2,
                                  minWidth: 90,
                                }}
                              >
                                <span style={isMobile ? { fontSize: 11 } : undefined}>{typeIcon} {acc.name}{isDefault ? ` · ⚡ ${t('defaultBadge')}` : ''}</span>
                                <span style={{ fontSize: 9, fontWeight: 400, color: 'var(--muted)' }}>{fmtC(bal)}</span>
                              </button>
                            );
                          })}
                        </div>
                        {cashDepositAccountId && cashDepositAccountId !== defaultSaleAccountId && (
                          <button
                            type="button"
                            onClick={() => {
                              applyState(withDefaultCashAccount(state, 'sale', cashDepositAccountId));
                              toast.success(t('defaultAccountSaved'));
                            }}
                            style={{ marginTop: 6, padding: '4px 8px', borderRadius: 6, border: '1px dashed var(--line)', background: 'transparent', color: 'var(--good)', fontSize: 9, fontWeight: 700, cursor: 'pointer' }}
                          >
                            ⚡ {t('setAsDefault')}
                          </button>
                        )}
                      </div>
                    )}
                    {cashDepositMode !== 'none' && depositAccountFollowsSms && (
                      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 8, fontSize: isMobile ? 12 : 11, cursor: 'pointer', color: 'var(--text)' }}>
                        <input type="checkbox" checked={proceedsAlreadyCredited} onChange={e => setProceedsAlreadyCredited(e.target.checked)} style={{ marginTop: 2, width: 16, height: 16, flexShrink: 0 }} />
                        <span>
                          <strong>{t('creditedByBankLbl')}</strong>
                          <span style={{ display: 'block', color: 'var(--muted)', fontSize: isMobile ? 11 : 10, marginTop: 2 }}>{proceedsAlreadyCredited ? t('creditedByBankOnHint') : t('creditedByBankOffHint')}</span>
                        </span>
                      </label>
                    )}
                    {cashDepositMode !== 'none' && (
                      <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 4 }}>
                        {(() => {
                          const selectedAcc = state.cashAccounts?.find(a => a.id === cashDepositAccountId);
                          if (selectedAcc) {
                            const bal = (state.cashLedger || [])
                              .filter(e => e.accountId === selectedAcc.id)
                              .reduce((s, e) => s + (e.direction === 'in' ? e.amount : -e.amount), 0);
                            const deposit = skipBankCredit ? 0 : cashDepositMode === 'full' ? salePreview.revenue : parseFloat(cashDepositAmount) || 0;
                            return `${selectedAcc.name}: ${fmtC(bal)} → ${fmtC(bal + deposit)}`;
                          }
                          const deposit = cashDepositMode === 'full' ? salePreview.revenue : parseFloat(cashDepositAmount) || 0;
                          return `${t('cashBalanceLbl')}: ${fmtC(state.cashQAR || 0)} → ${fmtC((state.cashQAR || 0) + deposit)} ${baseFiat}`;
                        })()}
                      </div>
                    )}
                  </div>
                )}

                <div
                  className="formActions"
                  style={isMobile ? { position: 'static', background: 'var(--panel)', paddingTop: 8, paddingBottom: 'max(8px, env(safe-area-inset-bottom, 0px))', zIndex: 20 } : undefined}
                >
                  <button className="btn" onClick={addTrade} disabled={orderSaving || !cloudLoaded} aria-busy={orderSaving} style={isMobile ? { width: '100%', minHeight: 44, fontSize: 13 } : undefined}>
                    {orderSaving ? t('saving') : !cloudLoaded ? t('loading') : merchantOrderEnabled ? t('sendForApproval') : t('addTrade')}
                  </button>
                </div>
                <div role="alert" className={`msg ${saleMessage.includes(t('fixFields')) ? 'bad' : ''}`}>{saleMessage}</div>

                </>)}
              </div>
            </div>
          )}

          {/* ── INCOMING: Partner trade details ── */}
          {activeTab === 'incoming' && (
            <div className="formPanel salePanel">
              <div className="hdr">📥 {t('approvalInbox')}</div>
              <div className="inner">
                {subFilteredInDeals.length === 0 ? (
                  <div className="muted" style={{ fontSize: 11, textAlign: 'center', padding: 20 }}>{t('noIncomingTrades')}</div>
                ) : (
                  <div style={{ fontSize: 10, color: 'var(--muted)', lineHeight: 1.5 }}>
                    <p>{t('incomingTradesHelp')}</p>
                    <div style={{ marginTop: 12 }}>
                      {filteredIncomingMerchantDeals.filter(d => d.status === 'pending').map(deal => {
                        const cfg = DEAL_TYPE_CONFIGS[deal.deal_type];
                        const rel = relationships.find(r => r.id === deal.relationship_id);
                        const { partnerPct } = getDealShares(deal);
                        return (
                          <div key={deal.id} className="previewBox" style={{ marginBottom: 6 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <div>
                                <span style={{ fontWeight: 600, fontSize: 11 }}>{cfg?.icon} {deal.title}</span>
                                <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 2 }}>
                                  {rel?.counterparty?.display_name || '—'} · {partnerPct != null ? `${partnerPct}%/${100 - partnerPct}%` : '—'}
                                </div>
                              </div>
                              <div className="mono" style={{ fontWeight: 700, fontSize: 12 }}>{fmtTotal(deal.amount)} {deal.currency}</div>
                            </div>
                            <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                              <button className="btn" style={{ fontSize: 10, padding: '4px 12px' }} onClick={() => approveIncomingDeal(deal.id)}>{t('approve')}</button>
                              <button className="btn secondary" style={{ fontSize: 10, padding: '4px 12px', color: 'var(--bad)' }} onClick={() => rejectIncomingDeal(deal.id)}>{t('reject')}</button>
                            </div>
                          </div>
                        );
                      })}
                      {filteredIncomingMerchantDeals.filter(d => d.status === 'pending').length === 0 && (
                        <div style={{ textAlign: 'center', padding: 12, color: 'var(--muted)' }}>{t('noPendingApprovals')}</div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ── OUTGOING: Summary ── */}
          {activeTab === 'outgoing' && (
            <div className="formPanel salePanel">
              <div className="hdr">📤 {t('outgoingTradesSummary')}</div>
              <div className="inner">
                <div style={{ fontSize: 10, color: 'var(--muted)', lineHeight: 1.5, marginBottom: 12 }}>
                  <p>{t('outgoingTradesHelp')}</p>
                </div>
                {filteredOutgoingMerchantDeals.filter(d => d.status === 'pending').length > 0 && (
                  <div className="previewBox" style={{ borderColor: 'var(--warn)' }}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--warn)', marginBottom: 4 }}>⏳ {t('pendingApprovalCount').replace('{n}', String(filteredOutgoingMerchantDeals.filter(d => d.status === 'pending').length))}</div>
                    <div style={{ fontSize: 9, color: 'var(--muted)' }}>{t('awaitingPartnerApproval')}</div>
                  </div>
                )}
                {filteredOutgoingMerchantDeals.filter(d => d.status === 'approved').length > 0 && (
                  <div className="previewBox" style={{ borderColor: 'var(--good)', marginTop: 6 }}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--good)', marginBottom: 4 }}>✅ {filteredOutgoingMerchantDeals.filter(d => d.status === 'approved').length} {t('approvedTrades')}</div>
                    <div style={{ fontSize: 9, color: 'var(--muted)' }}>{t('permanentSharedRecords')}</div>
                  </div>
                )}
              </div>
            </div>
          )}

        </div>
      </div>

      {/* ─── EDIT TRADE DIALOG ─── */}
      {(() => {
        const editingTrade = editingTradeId ? state.trades.find(x => x.id === editingTradeId) : null;
        const editCalc = editingTradeId ? derived.tradeCalc.get(editingTradeId) : null;
        const currentVolume = editingTrade ? editingTrade.amountUSDT * editingTrade.sellPriceQAR : 0;
        const currentNet = editCalc?.ok ? editCalc.netQAR : null;
        const isApproved = editingTrade?.approvalStatus === 'approved';
        return (
          <Dialog open={!!editingTradeId} onOpenChange={open => !open && setEditingTradeId(null)}>
            <DialogContent className="tracker-root" style={{ maxWidth: 500, background: 'var(--bg)', border: '1px solid color-mix(in srgb, var(--good) 25%, var(--line))', borderRadius: 12, padding: 24, gap: 0, ...mobileDialogContentStyle }}>
              <DialogHeader style={{ marginBottom: 14 }}>
                <DialogTitle style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)' }}>{t('correctTradeTitle')}</DialogTitle>
              </DialogHeader>

              {isApproved && (
                <div style={{ background: 'color-mix(in srgb, var(--bad) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--bad) 28%, transparent)', borderRadius: 6, padding: '8px 12px', fontSize: 11, color: 'var(--bad)', marginBottom: 14, lineHeight: 1.5 }}>
                  {t('cannotEditApprovedTrade')}
                </div>
              )}

              {!isApproved && (
                <div style={{ background: 'color-mix(in srgb, var(--warn) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--warn) 28%, transparent)', borderRadius: 6, padding: '8px 12px', fontSize: 11, color: 'var(--warn)', marginBottom: 14, lineHeight: 1.5 }}>
                  {t('editInPlaceWarning')}
                </div>
              )}

              {editingTrade && (
                <div style={{ background: 'color-mix(in srgb, var(--good) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--good) 25%, transparent)', borderRadius: 8, padding: '10px 14px', marginBottom: 16 }}>
                  <div style={{ fontSize: 8, fontWeight: 800, letterSpacing: '.7px', textTransform: 'uppercase', color: 'var(--good)', marginBottom: 8 }}>{t('currentStatsLabel')}</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                     <span style={{ fontSize: 12, color: 'var(--text)' }}>{t('volumeLabel')}</span>
                    <strong style={{ fontFamily: 'var(--lt-font-mono)', fontSize: 13, color: 'var(--text)' }}>{fmtC(currentVolume)}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                     <span style={{ fontSize: 12, color: 'var(--text)' }}>{t('netLabel')}</span>
                    <strong style={{ fontFamily: 'var(--lt-font-mono)', fontSize: 13, color: currentNet != null ? (currentNet >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--muted)' }}>
                      {currentNet != null ? `${currentNet >= 0 ? '+' : ''}${fmtC(currentNet)}` : '—'}
                    </strong>
                  </div>
                </div>
              )}

              {/* Add another exchange record to this order */}
              {!isApproved && editingTrade && !splitOpen && (
                <div style={{ marginBottom: 10, display: 'grid', gap: 6 }}>
                  <div className="lbl">{t('editAddFromExchange')}</div>
                  <ExchangeInbox
                    side="sell"
                    onPick={addExchangeOrderToEdit}
                    onPickTransfer={addExchangeTransferToEdit}
                    activeEntityIds={activeTradeIds}
                    importedReferences={importedExchangeRefs}
                    trackerAmounts={savedExchangeAmounts}
                    customerNames={state.customers.map((c) => c.name)}
                    monthKey={selectedMonth}
                  />
                  {editAdditions.map((a, i) => (
                    <div key={a.ids.join()} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, border: '1px solid color-mix(in srgb, var(--good) 30%, transparent)', borderRadius: 6, padding: '6px 10px', fontSize: 11, color: 'var(--text)' }}>
                      <span>
                        + {fmtU(a.amountUSDT)} USDT{a.price > 0 ? ` @ ${fmtP(a.price)}` : ''} · {EXCHANGE_LABELS[a.exchange]}
                        {a.originalFiat ? ` · ${t('editAddCheckPrice')}` : ''}
                      </span>
                      <button type="button" className="rowBtn" onClick={() => applyEditTotals(removeEditAddition(editAdditions, { qty: Number(editQty) || 0, sell: Number(editSell) || 0 }, i))}>
                        {t('remove')}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="field2" style={{ marginBottom: 10 }}>
                <div className="lbl">{t('dateTime')}</div>
                <div className="inputBox"><input type="datetime-local" value={editDate} onChange={e => setEditDate(e.target.value)} disabled={isApproved} style={mobileInputStyle} /></div>
              </div>

              {!splitOpen && (<>
              <div className="field2" style={{ marginBottom: 10 }}>
                <div className="lbl">{t('buyerLabel')} <span aria-hidden="true">*</span></div>
                <ModernSelect value={editCustomerId} onChange={e => setEditCustomerId(e.target.value)} disabled={isApproved}
                  style={{ width: '100%', padding: '8px 32px 8px 10px', fontSize: isMobile ? 14 : 12, minHeight: isMobile ? 44 : undefined, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--input-bg)', color: 'var(--text)', appearance: 'none', cursor: 'pointer', outline: 'none' }}
                >
                  <option value="">{t('noCustomerSelected')}</option>
                  {sortedCustomers.map(c => (
                    <option key={c.id} value={c.id}>{resolveCustomerName(c, t.lang)}{c.phone ? ` · ${c.phone}` : ''}</option>
                  ))}
                </ModernSelect>
              </div>

              <div className="g2tight" style={{ marginBottom: 10 }}>
                <div className="field2">
                  <div className="lbl">{t('qtyUsdt')}{splitOpen ? ` · ${t('splitRemainsOnOrder') || 'remains on this order'}` : ''}</div>
                  <div className="inputBox">
                    <input
                      inputMode="decimal"
                      value={editQty}
                      onChange={e => {
                        const v = e.target.value;
                        if (v !== '' && !/^-?\d*\.?\d*$/.test(v)) return;
                        setEditQty(v);
                        // Two-way mirror with "Amount to move": whichever
                        // field the merchant types into, the other recomputes
                        // from the order's real saved total so they always
                        // add back up to the original amount.
                        if (splitOpen && editingTrade) {
                          const stays = Number(v) || 0;
                          const moved = Math.round(Math.max(0, editingTrade.amountUSDT - stays) * 1e8) / 1e8;
                          setSplitAmount(String(moved));
                        }
                      }}
                      disabled={isApproved}
                      style={mobileInputStyle}
                    />
                  </div>
                </div>
                <div className="field2">
                  <div className="lbl">{t(getCurrencyLabel('sellPrice', activeSaleFiat as any))}</div>
                  <div className="inputBox"><input inputMode="decimal" value={editSell} onChange={numericOnly(setEditSell)} disabled={isApproved} style={mobileInputStyle} /></div>
                </div>
              </div>

              </>)}

              {/* Manual Buy Price — shown when not using FIFO stock */}
              {!editUsesStock && (
                <div className="field2" style={{ marginBottom: 10 }}>
                  <div className="lbl">{t('buyPrice')}</div>
                  <div className="inputBox">
                    <input
                      inputMode="decimal"
                      placeholder="0.00"
                      value={editManualBuyPrice}
                      onChange={numericOnly(setEditManualBuyPrice)}
                      disabled={isApproved}
                      style={mobileInputStyle}
                    />
                  </div>
                  <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 2 }}>{t('manualBuyPriceHint') || 'Cost basis per USDT when not using FIFO stock'}</div>
                </div>
              )}

              <div className="g2tight" style={{ marginBottom: 10 }}>
                <div className="field2">
                  <div className="lbl">{feeLabel}</div>
                  <div className="inputBox"><input inputMode="decimal" value={editFee} onChange={numericOnly(setEditFee)} disabled={isApproved} style={mobileInputStyle} /></div>
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 6, gap: 10 }}>
                  <input type="checkbox" id="editUsesStockChk" checked={editUsesStock} onChange={e => setEditUsesStock(e.target.checked)} disabled={isApproved} style={{ accentColor: 'var(--good)', width: 15, height: 15, cursor: 'pointer', flexShrink: 0, marginBottom: 2 }} />
                  <label htmlFor="editUsesStockChk" style={{ cursor: 'pointer', lineHeight: 1.3 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text)' }}>{t('useFifoStock')}</div>
                    <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 1 }}>{t('deductFromInventory')}</div>
                  </label>
                </div>
              </div>

              <div className="field2" style={{ marginBottom: 16 }}>
                <div className="lbl">{t('note')}</div>
                <div className="inputBox" style={{ padding: 0 }}>
                  <textarea
                    value={editNote}
                    onChange={e => setEditNote(e.target.value)}
                    rows={2}
                    disabled={isApproved}
                    style={{ width: '100%', padding: '7px 10px', resize: 'none', background: 'transparent', border: 'none', color: 'var(--text)', fontSize: isMobile ? 14 : 12, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
                  />
                </div>
              </div>

              {/* Split into two customers */}
              {!isApproved && editingTrade && editAdditions.length === 0 && (
                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: splitOpen ? 10 : 0 }}>
                    <input
                      type="checkbox"
                      checked={splitOpen}
                      onChange={e => toggleEditSplit(e.target.checked)}
                      style={{ accentColor: 'var(--good)', width: 18, height: 18, cursor: 'pointer' }}
                    />
                    <span style={{ fontSize: isMobile ? 13 : 11, fontWeight: 700, color: 'var(--text)' }}>{t('splitOrderToggle')}</span>
                  </label>
                  {splitOpen && (
                    <SplitOrderPanel
                      t={t}
                      total={editSplitTotal}
                      fee={editFeeNum}
                      legs={[editSplitLegA, editSplitLegB]}
                      handlers={[editSplitHandlerA, editSplitHandlerB]}
                      options={splitPanelOptions}
                      cashAccounts={splitCashAccounts}
                      fmtMoney={fmtC}
                      fmtQty={fmtU}
                      currencyLabel={baseFiat}
                      isMobile={isMobile}
                      error={splitTried ? editSplitError : (editSplitError === 'qty_too_large' || editSplitError === 'qty_invalid' ? editSplitError : null)}
                      onEven={evenEditSplit}
                      onSwap={swapEditSplitCustomers}
                    />
                  )}
                </div>
              )}

              {/* Cash Deposit Option -- inside the split window while splitting */}
              {!isApproved && !splitOpen && (() => {
                const editRevenue = (Number(editQty) || 0) * (Number(editSell) || 0);
                if (!(editRevenue > 0)) return null;
                return (
                  <div style={{
                    padding: '8px 10px', borderRadius: 8, marginBottom: 16,
                    background: 'color-mix(in srgb, var(--good) 6%, transparent)',
                    border: '1px solid color-mix(in srgb, var(--good) 20%, transparent)',
                  }}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--good)', marginBottom: 6 }}>{t('addSaleProceedsToCash')}</div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {(['none', 'full', 'partial'] as const).map(mode => (
                        <button
                          key={mode}
                          onClick={() => {
                            setEditCashDepositMode(mode);
                            if (mode === 'full') setEditCashDepositAmount(String(Math.round(editRevenue * 100) / 100));
                            if (mode === 'none') { setEditCashDepositAmount(''); setEditCashDepositAccountId(''); }
                            if (mode !== 'none' && !editCashDepositAccountId) {
                              const first = state.cashAccounts?.find(a => a.status === 'active');
                              if (first) setEditCashDepositAccountId(first.id);
                            }
                          }}
                          style={{
                            padding: isMobile ? '8px 10px' : '4px 10px', borderRadius: 6,
                            fontSize: isMobile ? 11 : 10, fontWeight: 600, cursor: 'pointer',
                            minHeight: isMobile ? 40 : undefined,
                            border: editCashDepositMode === mode ? '1.5px solid var(--good)' : '1px solid var(--line)',
                            background: editCashDepositMode === mode ? 'color-mix(in srgb, var(--good) 15%, transparent)' : 'var(--panel2)',
                            color: editCashDepositMode === mode ? 'var(--good)' : 'var(--t2)',
                          }}
                        >
                          {mode === 'none' ? t('dontAdd') : mode === 'full' ? `${t('fullAmount')} (${fmtC(editRevenue)})` : t('customAmount')}
                        </button>
                      ))}
                    </div>
                    {editCashDepositMode === 'partial' && (
                      <div style={{ marginTop: 6 }}>
                        <div className="inputBox" style={{ maxWidth: isMobile ? '100%' : 180 }}>
                          <input
                            inputMode="decimal"
                            placeholder={t('amountInQar')}
                            value={editCashDepositAmount}
                            onChange={numericOnly(setEditCashDepositAmount)}
                            style={mobileInputStyle}
                          />
                        </div>
                        {parseFloat(editCashDepositAmount) > editRevenue && (
                          <div style={{ fontSize: 9, color: 'var(--warn)', marginTop: 2 }}>{t('amountExceedsSaleRevenue')}</div>
                        )}
                      </div>
                    )}
                    {editCashDepositMode !== 'none' && (state.cashAccounts?.filter(a => a.status === 'active').length ?? 0) > 0 && (
                      <div style={{ marginTop: 6 }}>
                        <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--t2)', marginBottom: 4 }}>{t('depositTo')}</div>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {state.cashAccounts!.filter(a => a.status === 'active').map(acc => {
                            const isSelected = editCashDepositAccountId === acc.id;
                            const typeIcon = acc.type === 'hand' ? '💵' : acc.type === 'bank' ? '🏦' : '🔐';
                            const bal = (state.cashLedger || [])
                              .filter(e => e.accountId === acc.id)
                              .reduce((s, e) => s + (e.direction === 'in' ? e.amount : -e.amount), 0);
                            return (
                              <button
                                key={acc.id}
                                onClick={() => setEditCashDepositAccountId(acc.id)}
                                style={{
                                  padding: '5px 10px', borderRadius: 8, fontSize: 10, fontWeight: 600,
                                  cursor: 'pointer', display: 'flex', flexDirection: 'column',
                                  alignItems: 'flex-start', gap: 2, minWidth: 90,
                                  border: isSelected ? '1.5px solid var(--good)' : '1px solid var(--line)',
                                  background: isSelected ? 'color-mix(in srgb, var(--good) 12%, transparent)' : 'var(--panel2)',
                                  color: isSelected ? 'var(--good)' : 'var(--t2)',
                                }}
                              >
                                <span style={isMobile ? { fontSize: 11 } : undefined}>{typeIcon} {acc.name}</span>
                                <span style={{ fontSize: 9, fontWeight: 400, color: 'var(--muted)' }}>{fmtC(bal)}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {editCashDepositMode !== 'none' && (() => {
                      const selectedAcc = state.cashAccounts?.find(a => a.id === editCashDepositAccountId);
                      if (!selectedAcc) return null;
                      const bal = (state.cashLedger || [])
                        .filter(e => e.accountId === selectedAcc.id)
                        .reduce((s, e) => s + (e.direction === 'in' ? e.amount : -e.amount), 0);
                      const deposit = editCashDepositMode === 'full' ? editRevenue : (parseFloat(editCashDepositAmount) || 0);
                      return (
                        <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 4 }}>
                          {selectedAcc.name}: {fmtC(bal)} → {fmtC(bal + deposit)} QAR
                        </div>
                      );
                    })()}
                  </div>
                );
              })()}

              {/* Loaned order — customer pays later (inside the split window while splitting) */}
              {editingTrade && !isApproved && !splitOpen && (() => {
                const existingLoan = loanByTradeId.get(editingTrade.id);
                const repaid = existingLoan ? getLoanRepaid(existingLoan) : 0;
                const locked = !!existingLoan && repaid > 0;
                const owed = Math.max(0, (Number(editQty) || 0) * (Number(editSell) || 0) - (Number(editFee) || 0));
                const editBuyer = state.customers.find(c => c.id === editCustomerId);
                const editBuyerName = editBuyer ? resolveCustomerName(editBuyer, t.lang) : '';
                return (
                  <div style={{
                    marginBottom: 16, padding: 10, borderRadius: 8,
                    border: editIsLoan ? '1px solid var(--warn)' : '1px solid var(--line)',
                    background: editIsLoan ? 'color-mix(in srgb, var(--warn) 5%, transparent)' : 'transparent',
                  }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, cursor: locked ? 'not-allowed' : 'pointer', color: editIsLoan ? 'var(--warn)' : 'var(--muted)', fontWeight: editIsLoan ? 700 : 400 }}>
                      <input
                        type="checkbox"
                        checked={editIsLoan}
                        disabled={locked}
                        onChange={e => setEditIsLoan(e.target.checked)}
                        style={{ accentColor: 'var(--warn)', flexShrink: 0 }}
                      />
                      🤝 {t('loanSaleCheckbox')}
                    </label>

                    {editIsLoan && <SaleTypeToggle emergency={editIsEmergency} onChange={setEditIsEmergency} disabled={locked} />}

                    {editIsLoan && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10, color: 'var(--t2)', marginTop: 8 }}>
                        <span>
                          {t('loanEditAmountOwed')}
                          {editBuyerName ? ` — ${editBuyerName}` : ''}
                        </span>
                        <strong className="mono" style={{ color: 'var(--warn)' }}>{fmtC(owed)}</strong>
                      </div>
                    )}

                    {editIsLoan && !editCustomerId && (
                      <div style={{ fontSize: 9, color: 'var(--bad)', marginTop: 4 }}>{t('loanEditNeedsBuyer')}</div>
                    )}

                    {editIsLoan && editCashDepositMode !== 'none' && (
                      <div style={{ fontSize: 9, color: 'var(--warn)', marginTop: 4 }}>⚠️ {t('loanEditCashConflict')}</div>
                    )}

                    {existingLoan && repaid > 0 && (
                      <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>
                        {t('loanRepaymentHistory')}: <span className="mono">{fmtTotal(repaid)} / {fmtTotal(existingLoan.principal)} {existingLoan.currency}</span>
                        <div style={{ color: 'var(--warn)' }}>{t('loanEditRepaymentsLocked')}</div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Already linked indicator */}
              {editingTrade && (editingTrade.agreementFamily || editingTrade.linkedDealId) && (
                <div style={{
                  marginBottom: 16, padding: '8px 12px', borderRadius: 8,
                  background: 'color-mix(in srgb, var(--brand) 8%, transparent)',
                  border: '1px solid color-mix(in srgb, var(--brand) 25%, transparent)',
                  fontSize: 10, color: 'var(--brand)',
                }}>
                  🤝 {t('alreadyLinkedToPartner')}
                  {editingTrade.agreementFamily && (
                    <span style={{ marginLeft: 8 }}>
                      ({editingTrade.agreementFamily === 'profit_share' ? t('profitShareLabel') : t('salesDealLabel')}
                      {editingTrade.partnerPct != null ? ` · ${editingTrade.partnerPct}/${editingTrade.merchantPct}` : ''})
                    </span>
                  )}
                </div>
              )}

              {/* Link to Partner — only for self orders, not approved */}
              {editingTrade && !editingTrade.agreementFamily && !editingTrade.linkedDealId && !editingTrade.linkedRelId && !isApproved && (
                <div style={{
                  marginBottom: 16, padding: 10, borderRadius: 8,
                  border: editLinkEnabled ? '1px solid var(--brand)' : '1px solid var(--line)',
                  background: editLinkEnabled ? 'color-mix(in srgb, var(--brand) 4%, transparent)' : 'transparent',
                }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, cursor: 'pointer', color: 'var(--muted)', marginBottom: editLinkEnabled ? 10 : 0 }}>
                    <input
                      type="checkbox"
                      checked={editLinkEnabled}
                      onChange={e => {
                        setEditLinkEnabled(e.target.checked);
                        if (!e.target.checked) {
                          setEditLinkedRelId('');
                          setEditSelectedTemplateId(null);
                          setEditSettleImmediately(false);
                        }
                      }}
                      style={{ accentColor: 'var(--brand)' }}
                    />
                    🤝 {t('linkExistingOrderToPartner')}
                  </label>

                  {editLinkEnabled && (
                    <>
                      {/* Step 1: Select partner */}
                      <div className="field2" style={{ marginBottom: 6 }}>
                        <div className="lbl">{t('selectPartner')}</div>
                        <ModernSelect
                          value={editLinkedRelId}
                          onChange={e => { setEditLinkedRelId(e.target.value); setEditSelectedTemplateId(null); }}
                          style={{ width: '100%', padding: '4px 6px', fontSize: 11, borderRadius: 4, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--t1)' }}
                        >
                          <option value="">{t('noneSelected')}</option>
                          {relationships.map(r => (
                            <option key={r.id} value={r.id}>{r.counterparty?.display_name || r.id}</option>
                          ))}
                        </ModernSelect>
                      </div>

                      {/* Step 2: Select deal family */}
                      {editLinkedRelId && (() => {
                        const editRel = relationships.find(r => r.id === editLinkedRelId);
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        const editCpName = editRel?.counterparty?.display_name || (editRel as any)?.counterparty_name || t('partner');
                        const editRelApprovedAgreements = editApprovedAgreements;

                        return (
                        <div style={{ marginTop: 4 }}>
                          <div className="lbl" style={{ marginBottom: 4 }}>{t('dealFamilyLabel')} <span style={{ color: 'var(--bad)', fontWeight: 700 }}>*</span></div>
                          <ModernSelect
                            value={editSelectedTemplateId || ''}
                            onChange={e => { setEditSelectedTemplateId(e.target.value || null); setEditSelectedAgreementId(null); }}
                            style={{ width: '100%', padding: '6px 8px', fontSize: 11, borderRadius: 4, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--t1)' }}
                          >
                            <option value="">{t('selectDealFamily')}</option>
                            <option value="profit_share_family">🤝 {t('profitShareRequiresAgreement')} {editRelApprovedAgreements.length > 0 ? `(${editRelApprovedAgreements.length})` : ''}</option>
                            <option value="sales_deal_family">📊 {t('salesDealNoApproval')}</option>
                          </ModernSelect>

                          {/* ─── Profit Share: approved agreement picker ─── */}
                          {editSelectedTemplateId === 'profit_share_family' && (
                            <div style={{ marginTop: 6 }}>
                              {editRelApprovedAgreements.length === 0 ? (
                                <div style={{ fontSize: 10, color: 'var(--bad)', padding: '8px 10px', borderRadius: 6, background: 'color-mix(in srgb, var(--bad) 6%, transparent)', border: '1px solid color-mix(in srgb, var(--bad) 15%, transparent)' }}>
                                  ⚠️ {t('noApprovedAgreement')} <strong>{editCpName}</strong>. {t('createInWorkspaceFirst')}
                                </div>
                              ) : (
                                <>
                                  <div className="field2" style={{ marginBottom: 4 }}>
                                    <div className="lbl" style={{ fontSize: 9 }}>{t('approvedAgreement')} <span style={{ color: 'var(--bad)' }}>*</span></div>
                                    {editRelApprovedAgreements.length === 1 ? (
                                      <div style={{ width: '100%', padding: '6px 8px', fontSize: 10, borderRadius: 4, border: '1px solid color-mix(in srgb, var(--good) 35%, transparent)', background: 'color-mix(in srgb, var(--good) 8%, transparent)', color: 'var(--t1)' }}>
                                        {editRelApprovedAgreements[0].agreement_type === 'operator_priority'
                                          // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                          ? `⚙️ Operator Priority · ${(editRelApprovedAgreements[0] as any).operator_ratio ?? 0}% fee — ${editRelApprovedAgreements[0].settlement_cadence}`
                                          : `🤝 ${editRelApprovedAgreements[0].partner_ratio}/${editRelApprovedAgreements[0].merchant_ratio} — ${editRelApprovedAgreements[0].settlement_cadence}`}
                                      </div>
                                    ) : (
                                      <ModernSelect
                                        value={editSelectedAgreementId || ''}
                                        onChange={e => setEditSelectedAgreementId(e.target.value || null)}
                                        style={{ width: '100%', padding: '4px 6px', fontSize: 10, borderRadius: 4, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--t1)' }}
                                      >
                                        <option value="">{t('selectAgreement')}</option>
                                        {editRelApprovedAgreements.map(agr => (
                                          <option key={agr.id} value={agr.id}>
                                            {agr.agreement_type === 'operator_priority'
                                              // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                              ? `⚙️ Operator Priority · ${(agr as any).operator_ratio ?? 0}% fee — ${agr.settlement_cadence}`
                                              : `🤝 ${agr.partner_ratio}/${agr.merchant_ratio} — ${agr.settlement_cadence}`}
                                          </option>
                                        ))}
                                      </ModernSelect>
                                    )}
                                  </div>
                                  {editSelectedAgreementId && (() => {
                                    const agr = editRelApprovedAgreements.find(a => a.id === editSelectedAgreementId);
                                    if (!agr) return null;
                                    const isOp = agr.agreement_type === 'operator_priority';
                                    const qty = Number(editQty) || 0;
                                    const sell = Number(editSell) || 0;
                                    const rev = qty * sell;
                                    const editCalcPreview = derived.tradeCalc.get(editingTradeId!);
                                    const fifoCost = editCalcPreview?.ok ? editCalcPreview.slices.reduce((s, x) => s + x.cost, 0) : 0;
                                    const netProfit = rev - fifoCost - (Number(editFee) || 0);
                                    let partnerAmt: number;
                                    let merchantAmt: number;
                                    if (isOp) {
                                      const opResult = calculateOperatorPriorityProfit({
                                        grossProfit: netProfit,
                                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                        operatorRatio: (agr as any).operator_ratio ?? 0,
                                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                        operatorContribution: (agr as any).operator_contribution ?? 0,
                                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                        lenderContribution: (agr as any).lender_contribution ?? 0,
                                      });
                                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                      const isOperator = (agr as any).operator_merchant_id === merchantProfile?.merchant_id;
                                      partnerAmt = isOperator ? opResult.lenderTotal : opResult.operatorTotal;
                                      merchantAmt = isOperator ? opResult.operatorTotal : opResult.lenderTotal;
                                    } else {
                                      partnerAmt = netProfit * (agr.partner_ratio / 100);
                                      merchantAmt = netProfit - partnerAmt;
                                    }
                                    return (
                                      <div style={{ marginTop: 6, padding: '8px 10px', borderRadius: 6, background: 'color-mix(in srgb, var(--brand) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--brand) 30%, transparent)' }}>
                                        <div style={{ fontSize: 10, color: 'var(--brand)', fontWeight: 600, marginBottom: 3 }}>
                                          {isOp
                                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                            ? `⚙️ Operator Fee ${(agr as any).operator_ratio ?? 0}% · then split by capital weight`
                                            : `${t('lockedRatio')} ${agr.partner_ratio}% / ${t('youShare')} ${agr.merchant_ratio}%`}
                                        </div>
                                        {rev > 0 && (
                                          <div style={{ marginTop: 6, fontSize: 10 }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                              <span className="muted">{t('partnerShare')}:</span>
                                              <span className="mono" style={{ fontWeight: 700 }}>{fmtC(partnerAmt)}</span>
                                            </div>
                                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                              <span className="muted">{t('merchantShareDist')}:</span>
                                              <span className="mono" style={{ fontWeight: 700 }}>{fmtC(merchantAmt)}</span>
                                            </div>
                                          </div>
                                        )}
                                        <div style={{ fontSize: 8, color: 'var(--muted)', marginTop: 4, fontStyle: 'italic' }}>
                                          {t('tradeWillBeSentForApproval')}
                                        </div>
                                      </div>
                                    );
                                  })()}
                                </>
                              )}
                            </div>
                          )}

                          {/* ─── Sales Deal: template details + preview ─── */}
                          {editSelectedTemplateId === 'sales_deal_family' && (() => {
                            const qty = Number(editQty) || 0;
                            const sell = Number(editSell) || 0;
                            const rev = qty * sell;
                            const editCalcPreview = derived.tradeCalc.get(editingTradeId!);
                            const fifoCost = editCalcPreview?.ok ? editCalcPreview.slices.reduce((s, x) => s + x.cost, 0) : 0;
                            const netProfit = rev - fifoCost - (Number(editFee) || 0);
                            // Sales deal defaults to 50/50 unless user changes
                            const partnerPct = 50;
                            const partnerAmt = netProfit * (partnerPct / 100);
                            const merchantAmt = netProfit - partnerAmt;
                            return (
                              <div style={{ marginTop: 6, padding: '8px 10px', borderRadius: 6, background: 'color-mix(in srgb, var(--good) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--good) 30%, transparent)' }}>
                                <div style={{ fontSize: 10, color: 'var(--good)', fontWeight: 600, marginBottom: 3 }}>
                                  📊 {t('salesDealNoApproval')} — 50/50
                                </div>
                                {rev > 0 && (
                                  <div style={{ marginTop: 6, fontSize: 10 }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                      <span className="muted">{t('partnerShare')}:</span>
                                      <span className="mono" style={{ fontWeight: 700 }}>{fmtC(partnerAmt)}</span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                      <span className="muted">{t('merchantShareDist')}:</span>
                                      <span className="mono" style={{ fontWeight: 700 }}>{fmtC(merchantAmt)}</span>
                                    </div>
                                  </div>
                                )}
                                <div style={{ fontSize: 8, color: 'var(--muted)', marginTop: 4, fontStyle: 'italic' }}>
                                  {t('tradeWillBeSentForApproval')}
                                </div>
                              </div>
                            );
                          })()}

                          {/* Settle immediately (Sales Deal only) */}
                          {editSelectedTemplateId === 'sales_deal_family' && (
                            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: 10, color: 'var(--muted)', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={editSettleImmediately}
                                onChange={e => setEditSettleImmediately(e.target.checked)}
                                style={{ accentColor: 'var(--brand)' }}
                              />
                              {t('settleThisTradeNow')}
                            </label>
                          )}
                        </div>
                        );
                      })()}
                    </>
                  )}
                </div>
              )}

              {(() => {
                const loanTrade = state.trades.find(x => x.id === editingTradeId);
                if (!loanTrade || loanTrade.voided || !isTradeTaggable(loanTrade)) return null;
                return (
                  <button
                    type="button"
                    className="rowBtn"
                    style={{ alignSelf: 'flex-start', fontSize: 11, fontWeight: 700, marginTop: 6 }}
                    onClick={() => {
                      setLoanSources([{ type: 'trade', tradeId: loanTrade.id, available: loanTrade.amountUSDT, ts: loanTrade.ts }]);
                      setEditingTradeId(null);
                    }}
                  >
                    🤝 {t('mloanOrderWasLoan')}
                  </button>
                );
              })()}
              <DialogFooter style={{ gap: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', ...mobileDialogFooterStyle }}>
                {!isApproved && (
                  <button
                    onClick={deleteTrade}
                    style={{ padding: '7px 12px', borderRadius: 6, background: 'color-mix(in srgb, var(--bad) 12%, transparent)', border: '1px solid color-mix(in srgb, var(--bad) 30%, transparent)', color: 'var(--bad)', fontWeight: 600, fontSize: 11, cursor: 'pointer', minHeight: isMobile ? 42 : undefined, width: isMobile ? '100%' : undefined }}
                  >
                    {t('delete')}
                  </button>
                )}
                <div style={{ display: 'flex', gap: 8, marginLeft: 'auto', width: isMobile ? '100%' : undefined }}>
                  <button className="btn secondary" style={{ minWidth: 80, minHeight: isMobile ? 42 : undefined, width: isMobile ? '100%' : undefined }} onClick={() => setEditingTradeId(null)}>{t('cancel')}</button>
                  {!isApproved && (
                    <button
                      onClick={saveTradeEdit}
                      disabled={!editCustomerId || (splitOpen && !splitCustomerId)}
                      style={{ minWidth: 130, padding: '9px 18px', borderRadius: 6, background: 'var(--good)', color: '#000', fontWeight: 700, fontSize: 12, border: 'none', cursor: 'pointer', minHeight: isMobile ? 42 : undefined, width: isMobile ? '100%' : undefined }}
                    >
                      {splitOpen ? t('splitConfirmEdit') : t('saveCorrection')}
                    </button>
                  )}
                </div>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        );
      })()}

      {/* ─── CANCELLATION REQUEST DIALOG ─── */}
      <Dialog open={!!cancelTradeId} onOpenChange={open => !open && setCancelTradeId(null)}>
        <DialogContent className="tracker-root" style={{ maxWidth: 420, background: 'var(--bg)', border: '1px solid color-mix(in srgb, var(--warn) 25%, var(--line))', borderRadius: 12, padding: 24, gap: 0, ...mobileDialogContentStyle }}>
          <DialogHeader style={{ marginBottom: 14 }}>
            <DialogTitle style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)' }}>{t('requestCancellationTitle')}</DialogTitle>
          </DialogHeader>
          <div style={{ background: 'color-mix(in srgb, var(--warn) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--warn) 28%, transparent)', borderRadius: 6, padding: '8px 12px', fontSize: 11, color: 'var(--warn)', marginBottom: 14, lineHeight: 1.5 }}>
            {t('cancellationRequestExplainer')}
          </div>
          <DialogFooter style={{ gap: 8, flexDirection: 'row', justifyContent: 'flex-end', ...mobileDialogFooterStyle }}>
            <button className="btn secondary" onClick={() => setCancelTradeId(null)} style={isMobile ? { minHeight: 42, width: '100%' } : undefined}>{t('cancel')}</button>
            <button
              onClick={submitCancellationRequest}
              style={{ padding: '9px 18px', borderRadius: 6, background: 'var(--warn)', color: '#000', fontWeight: 700, fontSize: 12, border: 'none', cursor: 'pointer', minHeight: isMobile ? 42 : undefined, width: isMobile ? '100%' : undefined }}
            >
              {t('submitCancellationRequest')}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── MERCHANT DEAL EDIT DIALOG ─── */}
      {(() => {
        const editingDeal = editingDealId ? allMerchantDeals.find(d => d.id === editingDealId) : null;
        if (!editingDeal) return null;
        const dealVol = Number(editDealQty) * Number(editDealSell);
        const dealCost = Number(parseDealMeta(editingDeal.notes).fifo_cost) || 0;
        const dealNet = dealVol - dealCost - Number(editDealFee);
        return (
          <Dialog open={!!editingDealId} onOpenChange={open => !open && setEditingDealId(null)}>
            <DialogContent className="tracker-root" style={{ maxWidth: 500, background: 'var(--bg)', border: '1px solid color-mix(in srgb, var(--good) 25%, var(--line))', borderRadius: 12, padding: 24, gap: 0, ...mobileDialogContentStyle }}>
              <DialogHeader style={{ marginBottom: 14 }}>
                <DialogTitle style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)' }}>{t('correctTradeTitle')}</DialogTitle>
              </DialogHeader>

              <div style={{ background: 'color-mix(in srgb, var(--warn) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--warn) 28%, transparent)', borderRadius: 6, padding: '8px 12px', fontSize: 11, color: 'var(--warn)', marginBottom: 14, lineHeight: 1.5 }}>
                {t('editInPlaceWarning')}
              </div>

              <div style={{ background: 'color-mix(in srgb, var(--good) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--good) 25%, transparent)', borderRadius: 8, padding: '10px 14px', marginBottom: 16 }}>
                <div style={{ fontSize: 8, fontWeight: 800, letterSpacing: '.7px', textTransform: 'uppercase', color: 'var(--good)', marginBottom: 8 }}>{t('currentStatsLabel')}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                  <span style={{ fontSize: 12, color: 'var(--text)' }}>{t('volumeLabel')}</span>
                  <strong style={{ fontFamily: 'var(--lt-font-mono)', fontSize: 13, color: 'var(--text)' }}>{fmtC(Number.isFinite(dealVol) ? dealVol : 0)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: 'var(--text)' }}>{t('netLabel')}</span>
                  <strong style={{ fontFamily: 'var(--lt-font-mono)', fontSize: 13, color: Number.isFinite(dealNet) ? (dealNet >= 0 ? 'var(--good)' : 'var(--bad)') : 'var(--muted)' }}>
                    {Number.isFinite(dealNet) ? `${dealNet >= 0 ? '+' : ''}${fmtC(dealNet)}` : '—'}
                  </strong>
                </div>
              </div>

              <div className="g2tight" style={{ marginBottom: 10 }}>
                <div className="field2">
                  <div className="lbl">{t('qtyUsdt')}</div>
                  <div className="inputBox"><input inputMode="decimal" value={editDealQty} onChange={numericOnly(setEditDealQty)} style={mobileInputStyle} /></div>
                </div>
                <div className="field2">
                  <div className="lbl">{t(getCurrencyLabel('sellPrice', baseFiat as any))}</div>
                  <div className="inputBox"><input inputMode="decimal" value={editDealSell} onChange={numericOnly(setEditDealSell)} style={mobileInputStyle} /></div>
                </div>
              </div>

              <div className="field2" style={{ marginBottom: 10 }}>
                <div className="lbl">{baseFiat === 'EGP' ? t('feeEgpLabel') : t('feeQarLabel')}</div>
                <div className="inputBox"><input inputMode="decimal" value={editDealFee} onChange={numericOnly(setEditDealFee)} style={mobileInputStyle} /></div>
              </div>

              <div className="field2" style={{ marginBottom: 16 }}>
                <div className="lbl">{t('note')}</div>
                <div className="inputBox" style={{ padding: 0 }}>
                  <textarea
                    value={editDealNote}
                    onChange={e => setEditDealNote(e.target.value)}
                    rows={2}
                    style={{ width: '100%', padding: '7px 10px', resize: 'none', background: 'transparent', border: 'none', color: 'var(--text)', fontSize: isMobile ? 14 : 12, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
                  />
                </div>
              </div>

              <DialogFooter style={{ gap: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', ...mobileDialogFooterStyle }}>
                <button
                  onClick={() => setDeleteDealConfirm(editingDealId)}
                  style={{ padding: '7px 12px', borderRadius: 6, background: 'color-mix(in srgb, var(--bad) 12%, transparent)', border: '1px solid color-mix(in srgb, var(--bad) 30%, transparent)', color: 'var(--bad)', fontWeight: 600, fontSize: 11, cursor: 'pointer', minHeight: isMobile ? 42 : undefined, width: isMobile ? '100%' : undefined }}
                >
                  {t('delete')}
                </button>
                <div style={{ display: 'flex', gap: 8, marginLeft: 'auto', width: isMobile ? '100%' : undefined }}>
                  <button className="btn secondary" style={{ minWidth: 80, minHeight: isMobile ? 42 : undefined, width: isMobile ? '100%' : undefined }} onClick={() => setEditingDealId(null)}>{t('cancel')}</button>
                  <button
                    onClick={saveDealEdit}
                    style={{ minWidth: 130, padding: '9px 18px', borderRadius: 6, background: 'var(--good)', color: '#000', fontWeight: 700, fontSize: 12, border: 'none', cursor: 'pointer', minHeight: isMobile ? 42 : undefined, width: isMobile ? '100%' : undefined }}
                  >
                    {t('saveCorrection')}
                  </button>
                </div>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        );
      })()}

      {/* ─── DELETE DEAL CONFIRMATION DIALOG ─── */}
      <Dialog open={!!deleteDealConfirm} onOpenChange={open => !open && setDeleteDealConfirm(null)}>
        <DialogContent className="tracker-root" style={{ maxWidth: 420, background: 'var(--bg)', border: '1px solid color-mix(in srgb, var(--bad) 25%, var(--line))', borderRadius: 12, padding: 24, gap: 0, ...mobileDialogContentStyle }}>
          <DialogHeader style={{ marginBottom: 14 }}>
            <DialogTitle style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)' }}>{t('confirmDeleteDeal')}</DialogTitle>
          </DialogHeader>
          <div style={{ background: 'color-mix(in srgb, var(--bad) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--bad) 28%, transparent)', borderRadius: 6, padding: '8px 12px', fontSize: 11, color: 'var(--bad)', marginBottom: 14, lineHeight: 1.5 }}>
            {t('deleteDealWarning')}
          </div>
          <DialogFooter style={{ gap: 8, flexDirection: 'row', justifyContent: 'flex-end', ...mobileDialogFooterStyle }}>
            <button className="btn secondary" onClick={() => setDeleteDealConfirm(null)} style={isMobile ? { minHeight: 42, width: '100%' } : undefined}>{t('cancel')}</button>
            <button
              onClick={() => deleteDealConfirm && deleteDeal(deleteDealConfirm)}
              style={{ padding: '9px 18px', borderRadius: 6, background: 'var(--bad)', color: '#fff', fontWeight: 700, fontSize: 12, border: 'none', cursor: 'pointer', minHeight: isMobile ? 42 : undefined, width: isMobile ? '100%' : undefined }}
            >
              {t('delete')}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Sale Sheet Backdrop ── */}
      {(isMobile || taheito) && newSaleSheetOpen && (
        <div className={taheito ? 'th-sale-backdrop' : 'sale-sheet-backdrop'} onClick={() => setNewSaleSheetOpen(false)} />
      )}

      {/* ── FAB: open New Sale sheet (mobile only) ── */}
      {isMobile && !taheito && activeTab === 'my' && (
        <button
          onClick={() => setNewSaleSheetOpen(true)}
          title="New Sale"
          style={{
            position: 'fixed', bottom: 'max(76px, calc(64px + env(safe-area-inset-bottom, 0px)))', right: 16,
            zIndex: 40, width: 48, height: 48, borderRadius: '50%',
            background: 'var(--brand)', color: 'var(--bg)',
            border: 'none', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 4px 16px var(--glow), 0 2px 6px rgba(0,0,0,0.4)',
            fontSize: 26, lineHeight: 1, fontWeight: 400,
            transition: 'transform 0.15s, box-shadow 0.15s',
          }}
          onPointerDown={e => (e.currentTarget.style.transform = 'scale(0.92)')}
          onPointerUp={e => (e.currentTarget.style.transform = '')}
        >
          +
        </button>
      )}

      {/* ── Redesigned layout: the filters sheet behind the funnel, and the way back to the classic layout ── */}
      {v2 && (
        <OrdersV2Sheet open={v2FilterOpen} title={t('ov2Filters')} onClose={() => setV2FilterOpen(false)} doneLabel={t('ov2Done')}>
          <label>{t('buyer')}
            <ModernSelect value={buyerFilter} onChange={e => setBuyerFilter(e.target.value)}>
              <option value="">{t('allBuyers')}</option>
              {buyerFilterOptions.map(c => (
                <option key={c.id} value={c.id}>{resolveCustomerName(c, t.lang)}</option>
              ))}
            </ModernSelect>
          </label>
          <label>{t('filterByDate')}
            <PeriodPicker
              from={dayFilter}
              to={dayFilterTo}
              onChange={(from, to) => { setDayFilter(from); setDayFilterTo(to); }}
              lang={t.lang === 'ar' ? 'ar' : 'en'}
              title={t('filterByDay')}
              emptyLabel={t('filterByDate')}
              triggerClassName="ov2-chipbtn"
              triggerActiveClassName="on"
            />
          </label>
          {hasActiveOrderFilters && <button type="button" className="rowBtn" onClick={clearOrderFilters}>{t('clearFilters')}</button>}
        </OrdersV2Sheet>
      )}

      {taheito && renderTaheitoSheet()}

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

    </div>
  );
}
