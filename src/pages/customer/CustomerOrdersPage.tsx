import { displayQarEgpRate } from '@/features/customer/display-rate';
import { BankMisrRateKpi } from '@/features/customer/bank-rate/BankMisrRateKpi';
import { OrderRetractControls } from '@/features/orders/components/OrderRetractControls';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Banknote, Coins, ArrowUpRight, ArrowDownRight, Bell, CalendarDays, CalendarPlus, ChartNoAxesColumn, Check, CheckCircle2, ChevronDown, ChevronLeft, ClipboardList, Clock, FileText, Loader2, Package, Plus, Share2, User, Wallet, X, XCircle, FileDown, FileSpreadsheet, Filter, Pencil, CalendarIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { OrderVerificationModal } from './components/OrderVerificationModal';
import { useAuth } from '@/features/auth/auth-context';
import { useIsMobile } from '@/hooks/use-mobile';
import { useTheme } from '@/lib/theme-context';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { useMonthlyStatementExport } from '@/features/stock/utils/useMonthlyStatementExport';
import {
  createSharedOrderRequest,
  respondSharedOrder,
  editSharedOrder,
  listSharedOrdersForActor,
  getOrderHistory,
  getCashAccountsForUser,
  canApproveOrder,
  canRejectOrder,
  canEditOrder,
  type WorkflowOrder,
} from '@/features/orders/shared-order-workflow';
import { formatCustomerDate, formatCustomerNumber, resolveCustomerDisplayName } from '@/features/customer/customer-portal';
import { ZoomControls } from '@/components/shared/ZoomControls';
import { PeriodPicker } from '@/components/shared/PeriodPicker';
import { statementKey, statementQueryOptions } from '@/features/customer/statements-api';
import { growth, monthFigures, previousMonth } from '@/features/customer/orders/orders-growth';
import { balanceAsOf, endOfLocalDay } from '@/features/customer/orders/orders-as-of';
import type { PublicStatement } from '@/features/stock/components/PublicStatementReport';
import { LoanStatementSheet } from '@/features/customer/components/StatementSheets';
import { CustomerShareSheet } from '@/features/customer/share/CustomerShareSheet';
import {
  balanceAccountsFromStatements, balanceShareText, buildBalanceCardHtml,
} from '@/features/customer/share/customerShareDocuments';

/** The loan statement plus the opt-in sale rows returned for ?sales=1. */
type HistoryStatement = PublicStatement & {
  saleOnly?: boolean;
  saleOrders?: Array<{
    tradeId: string;
    orderNumber: string;
    date: string | number | null;
    fiat: string;
    fiatAmount: number;
    fiatPrice: number;
    qarRate?: number;
  }>;
};
import { getP2PRates } from '@/lib/p2p-rates';
import { ParentOrderCard } from '@/features/parent-order-fulfillment/components/ParentOrderCard';
import { PhasedClientOrderCard } from '@/features/parent-order-fulfillment/components/PhasedClientOrderCard';
import { AcceptOrderModal } from '@/features/parent-order-fulfillment/components/AcceptOrderModal';
import { MobileInstallBanner } from '@/features/parent-order-fulfillment/components/MobileInstallBanner';
import { useParentOrderSummary } from '@/features/parent-order-fulfillment/hooks/useParentOrderSummary';
import { useOrderExecutions } from '@/features/parent-order-fulfillment/hooks/useOrderExecutions';
import { triggerVaultBackup } from '@/lib/vault-auto-trigger';
import { BiometricsService } from '@/platform/biometrics';
import { triggerHapticSuccess, triggerHapticError, triggerHapticWarning } from '@/platform/haptics';
import { offlineSyncQueue } from '@/services/offlineSyncQueue';
import { ModernSelect } from '@/components/shared/ModernSelect';
import { comparePlacement } from '@/lib/order-sequence';
import { useNotifications } from '@/hooks/useNotifications';
import '@/styles/customer-home.css';
import '@/styles/customer-orders.css';
import '@/styles/customer-theme.css';

// ── LinkCashModal — assign received EGP to a cash account ────────

function LinkCashModal({ orderId, egpAmount, receiveCurrency, lang, onClose }: {
  orderId: string; egpAmount: number; receiveCurrency: string; lang: 'en' | 'ar'; onClose: () => void;
}) {
  const L = (en: string, ar: string) => lang === 'ar' ? ar : en;
  const { userId } = useAuth();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState('bank');
  const [newCurrency, setNewCurrency] = useState(receiveCurrency || 'EGP');

  const { data: accounts = [], isLoading } = useQuery({
    queryKey: ['c-cash-accounts', userId],
    queryFn: async () => { if (!userId) return []; return getCashAccountsForUser(userId); },
    enabled: !!userId,
  });

  const createAccMutation = useMutation({
    mutationFn: async () => {
      if (!userId || !newName.trim()) throw new Error(L('Enter account name', 'أدخل اسم الحساب'));
      const newId = Math.random().toString(36).slice(2, 10);
      const { data, error } = await supabase.from('cash_accounts').insert({ id: newId, user_id: userId, name: newName.trim(), type: newType, currency: newCurrency, status: 'active', created_at: Date.now() }).select().single();
      if (error) throw error;
      return data;
    },
    onSuccess: (data: any) => {
      qc.invalidateQueries({ queryKey: ['c-cash-accounts', userId] });
      qc.invalidateQueries({ queryKey: ['customer-cash-accounts', userId] });
      setSelectedId(data.id);
      setCreating(false);
      setNewName(''); setNewType('bank'); setNewCurrency(receiveCurrency || 'EGP');
      toast.success(L('Account created', 'تم إنشاء الحساب'));
    },
    onError: (e: any) => toast.error(e?.message),
  });

  const linkMutation = useMutation({
    mutationFn: async () => {
      if (!selectedId || !userId) throw new Error(L('Select an account', 'اختر حساباً'));
      const ledgerId = Math.random().toString(36).slice(2, 10);
      const { error } = await supabase.from('cash_ledger').insert({
        id: ledgerId, user_id: userId, account_id: selectedId, ts: Date.now(),
        type: 'order_receipt', direction: 'in', amount: egpAmount,
        currency: receiveCurrency || 'EGP',
        note: L('Order receipt', 'استلام طلب'),
        linked_entity_id: orderId, linked_entity_type: 'customer_order',
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(L('Linked to cash account', 'تم الربط بالحساب النقدي'));
      qc.invalidateQueries({ queryKey: ['customer-cash-ledger', userId] });
      qc.invalidateQueries({ queryKey: ['customer-cash-accounts', userId] });
      qc.invalidateQueries({ queryKey: ['c-order-cash-links', userId] });
      onClose();
    },
    onError: (e: any) => toast.error(e?.message),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-md rounded-t-2xl bg-background flex flex-col" style={{ maxHeight: '80dvh' }} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 pt-4 pb-3 border-b border-border/40 shrink-0">
          <div>
            <p className="text-sm font-bold">{L('Link to Cash Account', 'ربط بحساب نقدي')}</p>
            <p className="text-[10px] text-muted-foreground">{L('Credit', 'إضافة')} {egpAmount.toLocaleString()} {receiveCurrency}</p>
          </div>
          <button onClick={onClose} className="rounded-full p-1.5 hover:bg-muted"><X className="h-4 w-4" /></button>
        </div>

        <div className="overflow-y-auto flex-1 px-4 py-4 space-y-3">
          {creating ? (
            <div className="space-y-3">
              <p className="text-sm font-bold">{L('New Account', 'حساب جديد')}</p>
              <input autoFocus value={newName} onChange={e => setNewName(e.target.value)} placeholder={L('Account name', 'اسم الحساب')}
                className="h-11 w-full rounded-xl border border-border/50 bg-card px-3 text-sm outline-none focus:ring-2 focus:ring-primary/30" />
              <div className="grid grid-cols-2 gap-2">
                <ModernSelect value={newType} onChange={e => setNewType(e.target.value)} className="h-10 rounded-lg border border-border/50 bg-card px-2 text-sm outline-none">
                  {[['bank','Bank','بنك'],['hand','Cash','نقد'],['mobile_wallet','Mobile Wallet','محفظة موبايل'],['other','Other','أخرى']].map(([v,en,ar]) => (
                    <option key={v} value={v}>{lang === 'ar' ? ar : en}</option>
                  ))}
                </ModernSelect>
                <ModernSelect value={newCurrency} onChange={e => setNewCurrency(e.target.value)} className="h-10 rounded-lg border border-border/50 bg-card px-2 text-sm outline-none">
                  {['EGP','QAR','USD'].map(c => <option key={c} value={c}>{c}</option>)}
                </ModernSelect>
              </div>
              <div className="flex gap-2">
                <button onClick={() => setCreating(false)} className="flex-1 h-10 rounded-xl border border-border/50 text-sm font-semibold hover:bg-muted">{L('Back', 'رجوع')}</button>
                <button onClick={() => createAccMutation.mutate()} disabled={createAccMutation.isPending} className="flex-1 h-10 rounded-xl bg-primary text-sm font-bold text-primary-foreground disabled:opacity-50">
                  {createAccMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin mx-auto" /> : L('Create', 'إنشاء')}
                </button>
              </div>
            </div>
          ) : (
            <>
              {isLoading ? <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div> : (
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">{L('Select account to receive funds', 'اختر الحساب لاستلام الأموال')}</p>
                  {accounts.map((acc: any) => (
                    <button key={acc.id} type="button" onClick={() => setSelectedId(acc.id === selectedId ? null : acc.id)}
                      className={cn('w-full text-left rounded-xl border px-4 py-3 transition-colors',
                        acc.id === selectedId ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border/50 hover:border-primary/50')}>
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-semibold text-sm">{acc.name}</p>
                          <p className="text-xs text-muted-foreground">{acc.type} · {acc.currency}</p>
                        </div>
                        {acc.id === selectedId && <Check className="h-4 w-4 text-primary" />}
                      </div>
                    </button>
                  ))}
                  <button onClick={() => setCreating(true)}
                    className="flex w-full items-center gap-2 rounded-xl border border-dashed border-border/50 px-4 py-2.5 text-xs text-muted-foreground hover:border-primary/40">
                    <Plus className="h-3.5 w-3.5" />{L('Add new account', 'إضافة حساب جديد')}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {!creating && (
          <div className="px-4 pb-6 pt-3 border-t border-border/40 shrink-0 flex gap-2">
            <button onClick={onClose} className="flex-1 h-11 rounded-xl border border-border/50 text-sm font-semibold hover:bg-muted">{L('Cancel', 'إلغاء')}</button>
            <button disabled={!selectedId || linkMutation.isPending} onClick={() => linkMutation.mutate()}
              className="flex-1 h-11 rounded-xl bg-emerald-600 text-sm font-bold text-white disabled:opacity-50">
              {linkMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin mx-auto" /> : L('Link & Credit', 'ربط وإضافة')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// 'YYYY-MM' in the viewer's own local timezone. toISOString() converts to
// UTC first, so a payment/order timestamped just after local midnight (e.g.
// 12:01 AM local on the 1st, in a timezone ahead of UTC) rolls back to the
// previous month's UTC date — silently misfiling it under the wrong month
// pill. Local Date getters don't have that problem.
function localMonthKey(date: number | string): string {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// Same local-timezone reasoning as localMonthKey, one level finer — used by
// the day/amount filter below to match against a buyer-picked calendar day.
function localDayKey(date: number | string): string {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDayLong(day: string, lang: 'en' | 'ar'): string {
  return new Date(`${day}T00:00`).toLocaleDateString(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function groupByDay(orders: WorkflowOrder[], lang: 'en' | 'ar'): { label: string; date: string; orders: WorkflowOrder[] }[] {
  const map = new Map<string, WorkflowOrder[]>();
  for (const o of orders) {
    const d = new Date(o.created_at);
    const key = d.toISOString().slice(0, 10);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(o);
  }
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  return [...map.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, orders]) => ({
      date,
      orders,
      label: date === today
        ? (lang === 'ar' ? 'اليوم' : 'Today')
        : date === yesterday
        ? (lang === 'ar' ? 'أمس' : 'Yesterday')
        : new Date(date).toLocaleDateString(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { weekday: 'long', month: 'short', day: 'numeric' }),
    }));
}

function getLocalizedWorkflowStatusLabel(status: WorkflowOrder['workflow_status'], lang: 'en' | 'ar') {
  switch (status) {
    case 'pending_customer_approval':
      return lang === 'ar' ? 'بانتظار موافقة العميل' : 'Awaiting Customer Approval';
    case 'pending_merchant_approval':
      return lang === 'ar' ? 'بانتظار موافقة التاجر' : 'Awaiting Merchant Approval';
    case 'approved':
      return lang === 'ar' ? 'تمت الموافقة' : 'Approved';
    case 'rejected':
      return lang === 'ar' ? 'مرفوض' : 'Rejected';
    case 'cancelled':
      return lang === 'ar' ? 'ملغي' : 'Cancelled';
    default:
      return lang === 'ar' ? 'غير معروف' : 'Unknown';
  }
}

export function NewOrderForm({ connections, userId, lang, onClose, onCreated }: {
  connections: any[]; userId: string; lang: 'en' | 'ar'; onClose: () => void; onCreated: () => void;
}) {
  const L = (en: string, ar: string) => lang === 'ar' ? ar : en;
  const [merchantId, setMerchantId] = useState(connections[0]?.merchant_id ?? '');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [customerCashAccountId, setCustomerCashAccountId] = useState('none');
  const qc = useQueryClient();

  const { data: cashAccounts = [] } = useQuery({
    queryKey: ['c-cash-accounts', userId],
    queryFn: async () => getCashAccountsForUser(userId),
    enabled: !!userId,
  });

  // Load live QAR -> EGP FX from the P2P rates store for this customer flow.
  const { data: liveRate, isLoading: isRateLoading, isError: isRateError } = useQuery({
    queryKey: ['live-fx-rate', 'QAR', 'EGP'],
    queryFn: async () => {
      const rates = await getP2PRates();
      return {
        rate: rates.qarToEgp,
        fetchedAt: new Date(rates.timestamp).toISOString(),
        isEstimate: false,
      };
    },
    staleTime: 60000, // 1 minute
    retry: 2,
  });

  const create = useMutation({
    mutationFn: async () => {
      if (!merchantId || !amount || parseFloat(amount) <= 0) throw new Error(L('Enter amount and select merchant', 'أدخل المبلغ واختر التاجر'));

      const conn = connections.find((c: any) => c.merchant_id === merchantId);
      if (!conn) throw new Error(L('Merchant not found', 'التاجر غير موجود'));

      // Use exact InstaPay V1 market rate (no transformation)
      if (!liveRate || liveRate.rate == null || !Number.isFinite(liveRate.rate) || liveRate.rate <= 0) {
        throw new Error(L('Live market rate unavailable', 'سعر السوق غير متوفر'));
      }
      const fxRateToUse = liveRate.rate;

      const order = await createSharedOrderRequest({
        connectionId: conn.id,
        placedByRole: 'customer',
        amount: parseFloat(amount),
        orderType: 'buy',
        sendCountry: 'Qatar',
        receiveCountry: 'Egypt',
        sendCurrency: 'QAR',
        receiveCurrency: 'EGP',
        payoutRail: 'bank_transfer',
        fxRate: fxRateToUse,
        note: note || null,
        customerCashAccountId: customerCashAccountId === 'none' ? null : customerCashAccountId,
      });

      return { order, merchantId };
    },
    onSuccess: (result) => {
      if (result?.order) {
        qc.setQueryData<WorkflowOrder[]>(
          ['c-orders', userId],
          (current = []) => [result.order, ...current.filter((existing) => existing.id !== result.order.id)],
        );
        qc.invalidateQueries({ queryKey: ['merchant-customer-orders', result.merchantId] });
      }
      toast.success(L('Order placed and sent to merchant', 'تم تقديم الطلب وإرساله للتاجر'));
      qc.invalidateQueries({ queryKey: ['c-orders', userId] });
      triggerVaultBackup('order placed');
      onCreated();
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-lg rounded-t-3xl bg-background p-5 pb-8 space-y-4" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">{L('New Order', 'طلب جديد')}</h2>
          <button onClick={onClose} className="rounded-full p-1.5 hover:bg-muted"><X className="h-4 w-4" /></button>
        </div>
        <div className="flex items-center gap-2 rounded-xl bg-primary/10 px-3 py-2">
          <span className="text-sm font-bold text-primary">{L('QAR → EGP', 'ريال → مصري')}</span>
          <span className="text-xs text-muted-foreground">{L('Qatar to Egypt', 'قطر إلى مصر')}</span>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-muted-foreground">{L('Merchant', 'التاجر')}</label>
          <ModernSelect value={merchantId} onChange={e => setMerchantId(e.target.value)}
            className="h-11 w-full rounded-xl border border-border/50 bg-card px-3 text-sm outline-none focus:ring-2 focus:ring-primary/30">
            {connections.map((c: any) => <option key={c.merchant_id} value={c.merchant_id}>{c.merchant_display_name || c.merchant_id}</option>)}
          </ModernSelect>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-muted-foreground">{L('Amount (QAR)', 'المبلغ (ريال)')}</label>
          <div className="relative">
            <input value={amount} onChange={e => setAmount(e.target.value)} type="number" min="0" placeholder="0"
              className="h-11 w-full rounded-xl border border-border/50 bg-card px-3 pe-16 text-sm outline-none focus:ring-2 focus:ring-primary/30" />
            <span className="absolute end-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground">{L('QAR', 'ريال')}</span>
          </div>
        </div>

        {/* Live FX Rate Display - exact InstaPay V1 value, no transformation */}
        {isRateLoading ? (
          <div className="flex items-center gap-2 h-11 px-3 rounded-xl border border-border/50 bg-card">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            <span className="text-sm text-muted-foreground">{L('Loading rate...', 'جاري تحميل السعر...')}</span>
          </div>
        ) : isRateError || !liveRate || liveRate.rate == null || !Number.isFinite(liveRate.rate) ? (
          <div className="rounded-lg bg-amber-500/10 px-3 py-3 space-y-2 border border-amber-500/20">
            <div className="text-xs font-medium text-amber-700">{L('Market rate unavailable', 'سعر السوق غير متوفر')}</div>
            <div className="text-[11px] text-amber-600">{L('Please try again shortly.', 'يرجى المحاولة لاحقًا.')}</div>
          </div>
        ) : (
          <div className="rounded-lg bg-blue-500/10 px-3 py-3 space-y-2 border border-blue-500/20">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-blue-700">{L('Market Rate (InstaPay V1)', 'سعر السوق (InstaPay V1)')}</span>
              <span className="text-sm font-bold text-blue-700">1 {L('QAR', 'ريال')} = {liveRate.rate.toFixed(4)} جنية</span>
            </div>
            {amount && (
              <div className="pt-2 border-t border-blue-500/20">
                <div className="text-[11px] text-blue-600 mb-1">{L('Estimated delivery (may change)', 'التسليم المتوقع (قد يتغير)')}</div>
                <div className="text-lg font-bold text-blue-700">
                  {(parseFloat(amount) * liveRate.rate).toFixed(2)} جنية
                </div>
                <div className="text-[10px] text-blue-600 mt-1">{L('Merchant sets final rate', 'التاجر يحدد السعر النهائي')}</div>
              </div>
            )}
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-xs font-medium text-muted-foreground">{L('Note (optional)', 'ملاحظة (اختيارية)')}</label>
          <textarea value={note} onChange={e => setNote(e.target.value)} placeholder={L('Add details about this order', 'أضف تفاصيل عن الطلب')}
            className="min-h-20 w-full rounded-xl border border-border/50 bg-card px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/30" />
        </div>

        <div className="rounded-xl border border-blue-500/20 bg-blue-500/5 px-4 py-3 space-y-2">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-blue-600">💰 {L('Your Cash Account', 'حسابك')}</div>
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              {/* No Account Option */}
              <button
                type="button"
                onClick={() => setCustomerCashAccountId('none')}
                className={cn(
                  'rounded-lg border px-3 py-2 text-left text-xs transition-colors',
                  customerCashAccountId === 'none'
                    ? 'border-blue-500 bg-blue-500/10 text-blue-700'
                    : 'border-border/50 bg-card text-muted-foreground hover:border-blue-500/40',
                )}
              >
                <div className="font-semibold text-foreground">{L('No Account', 'بدون حساب')}</div>
                <div className="text-[11px] opacity-80">{L('Skip account linking', 'تخطي ربط الحساب')}</div>
              </button>

              {/* Cash Accounts */}
              {cashAccounts.map((account: any) => {
                const isSelected = customerCashAccountId === account.id;
                return (
                  <button
                    key={account.id}
                    type="button"
                    onClick={() => setCustomerCashAccountId(account.id)}
                    className={cn(
                      'rounded-lg border px-3 py-2 text-left text-xs transition-colors',
                      isSelected
                        ? 'border-blue-500 bg-blue-500/10 text-blue-700'
                        : 'border-border/50 bg-card text-muted-foreground hover:border-blue-500/40',
                    )}
                  >
                    <div className="font-semibold text-foreground">{account.name}</div>
                    <div className="text-[11px] opacity-80">{account.currency}</div>
                  </button>
                );
              })}
            </div>
            {cashAccounts.length === 0 && (
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2">
                <p className="text-xs text-amber-700">
                  {L('No active cash accounts found. Select "No Account" above or add one in Wallet.', 'لا توجد حسابات نقدية نشطة. اختر "بدون حساب" أعلاه أو أضف واحدًا في المحفظة.')}
                </p>
              </div>
            )}
          </div>
        </div>

        <button
          onClick={() => create.mutate()}
          disabled={create.isPending || !merchantId || !amount}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-primary-foreground disabled:opacity-50"
        >
          {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          {L('Place Order', 'تقديم الطلب')}
        </button>
      </div>
    </div>
  );
}

export default function CustomerOrdersPage() {
  const { customerProfile, userId } = useAuth();
  const isMobile = useIsMobile();
  const { settings, update } = useTheme();
  const navigate = useNavigate();
  const shell = useOutletContext<{ openMenu?: () => void } | null>();
  const { unreadCount } = useNotifications();
  const lang = settings.language;
  const L = (en: string, ar: string) => lang === 'ar' ? ar : en;
  const qc = useQueryClient();
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [actioningId, setActioningId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editAmount, setEditAmount] = useState('');
  // 'YYYY-MM' or null = all months. Defaults to the current month, matching
  // the merchant Orders page's own default — but falls back to the most
  // recent month that actually has activity once data loads (see the
  // effect below availableMonths), so a buyer whose entire history
  // predates the current calendar month doesn't land on a silently empty page.
  const [selectedMonth, setSelectedMonth] = useState<string | null>(() => localMonthKey(Date.now()));
  const userPickedMonth = useRef(false);
  const [acceptingOrder, setAcceptingOrder] = useState<WorkflowOrder | null>(null);
  const [linkingOrder, setLinkingOrder] = useState<WorkflowOrder | null>(null);
  const [showOrderHistory, setShowOrderHistory] = useState(false);
  const [orderHistory, setOrderHistory] = useState<WorkflowOrder[]>([]);
  const [selectedOrderForHistory, setSelectedOrderForHistory] = useState<WorkflowOrder | null>(null);
  const [verifyingOrder, setVerifyingOrder] = useState<WorkflowOrder | null>(null);
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  const toggleRow = (key: string) => setOpenRows(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });

  // Query cash ledger entries linked to customer orders — used to show linked account name
  const { data: orderCashLinks = [] } = useQuery({
    queryKey: ['c-order-cash-links', userId],
    queryFn: async () => {
      if (!userId) return [];
      const { data, error } = await supabase
        .from('cash_ledger')
        .select('linked_entity_id, account_id, amount, currency')
        .eq('user_id', userId)
        .eq('linked_entity_type', 'customer_order')
        .eq('type', 'order_receipt');
      if (error) return [];
      return data ?? [];
    },
    enabled: !!userId,
  });

  // Map order ID → cash link info
  const orderCashLinkMap = useMemo(() => {
    const map = new Map<string, { accountId: string; amount: number; currency: string }>();
    for (const link of orderCashLinks) {
      if (link.linked_entity_id) {
        map.set(link.linked_entity_id, { accountId: link.account_id, amount: link.amount, currency: link.currency });
      }
    }
    return map;
  }, [orderCashLinks]);

  // Query cash accounts for name lookup
  const { data: allCashAccounts = [] } = useQuery({
    queryKey: ['c-cash-accounts', userId],
    queryFn: async () => { if (!userId) return []; return getCashAccountsForUser(userId); },
    enabled: !!userId,
  });

  const cashAccountNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of allCashAccounts) map.set((acc as any).id, (acc as any).name);
    return map;
  }, [allCashAccounts]);

  const { data: connections = [] } = useQuery({
    queryKey: ['c-connections', userId],
    queryFn: async () => {
      if (!userId) return [];
      const { data, error } = await supabase
        .from('customer_merchant_connections')
        .select('merchant_id, status, nickname, created_at')
        .eq('customer_user_id', userId)
        .in('status', ['pending', 'active'])
        .order('created_at', { ascending: false });
      if (error) throw error;

      const merchantIds = [...new Set((data ?? []).map(r => r.merchant_id))];
      const { data: profiles } = await supabase
        .from('merchant_profiles')
        .select('merchant_id, display_name, name')
        .in('merchant_id', merchantIds);

      const profileMap = new Map((profiles ?? []).map((p: any) => [p.merchant_id, p]));
      return (data ?? []).map((row: any) => ({
        ...row,
        merchant_display_name: profileMap.get(row.merchant_id)?.display_name || row.merchant_id,
      }));
    },
    enabled: !!userId,
  });

  const { data: orders = [], isLoading: isOrdersQueryLoading } = useQuery({
    queryKey: ['c-orders', userId],
    queryFn: async () => {
      if (!userId) return [];
      return listSharedOrdersForActor({ customerUserId: userId });
    },
    enabled: !!userId,
  });
  // react-query's own isLoading is false while the query is disabled (i.e.
  // before `userId` resolves from auth), so without `!userId` this briefly
  // renders "No orders yet" on every load, before flashing to the real list.
  const isLoading = isOrdersQueryLoading || !userId;

  // Historical EGP-side orders a merchant has recorded for this buyer before
  // the portal order workflow existed, shared via customer-loan-statement —
  // the same server-redacted data (no USDT quantity, no QAR conversion
  // rate) the old /c/loan page showed, now folded into this page.
  // This data comes from the merchant's raw tracker state via an edge
  // function, not a table the customer's client can read directly, so there
  // is no postgres_changes channel to subscribe to here the way 'c-orders'
  // below has. Poll instead so a merchant-side edit/cancellation shows up
  // without the buyer having to manually refresh the page.
  // Same key as CustomerHomePage's identical edge-function call, so the two
  // pages share one cached fetch instead of each invoking the edge function
  // on its own — Orders keeps the polling since it's the page a buyer
  // actually watches for merchant-side changes.
  const { data: historyStatements = [], isLoading: isHistoryQueryLoading } = useQuery({
    // Own variant: this call also asks for the buyer's non-loan sales (?sales=1),
    // which the Home and Wallet pages must not receive from the shared cache.
    ...statementQueryOptions<HistoryStatement>('sales', userId),
  });
  // This edge-function-backed query resolves slower than the live 'c-orders'
  // query above, so without folding its own loading state in here, the page
  // briefly shows "No orders yet" as soon as 'c-orders' settles but before
  // this one has — even when the buyer has plenty of order history.
  const isHistoryLoading = isHistoryQueryLoading || !userId;

  type HistoryOrderRow = {
    /** A sale that is not a loan, shown in the same card layout as a loan, fully repaid. */
    sale?: boolean;
    key: string;
    date: number;
    currency: string;
    totalAmount: number;
    loaned: boolean;
    /** Exchange order number, the tie-break between orders placed in the same minute. */
    orderNumber?: string;
    /** Sold at the emergency price because the buyer needed the funds immediately. */
    emergency?: boolean;
    settled: boolean;
    loanCurrency: string | null;
    loanAmount: number | null;
    loanPaid: number | null;
    /** EGP selling price per USDT for this order's trade, when linked to one. */
    fiatPrice: number | null;
    /** Average QAR→EGP cross-rate for this order's trade, when linked to one. */
    qarToEgpRate: number | null;
  };

  const historyOrders = useMemo<HistoryOrderRow[]>(() => {
    const rows: HistoryOrderRow[] = [];
    const shownTradeIds = new Set<string>();
    for (const s of historyStatements) {
      for (const o of s.orders) if (o.tradeId) shownTradeIds.add(o.tradeId);
    }
    for (const s of historyStatements) {
      const loanByTradeId = new Map(s.orders.filter(o => o.tradeId).map(o => [o.tradeId as string, o]));
      const seenTradeIds = new Set<string>();
      for (const b of s.binanceOrders ?? []) {
        seenTradeIds.add(b.tradeId);
        const loan = loanByTradeId.get(b.tradeId);
        // A trade with no matching loan was already settled at the time of
        // the trade — nothing to track here, and showing it duplicated the
        // loan-linked row for the same order with an empty "fully paid"
        // card. Skip it; only loan-linked trades get a row.
        if (!loan) continue;
        // EGP per QAR cross-rate — the two fiat legs never trade directly,
        // so it's derived from each side's rate against the shared USDT leg.
        const qarToEgpRate = b.qarRate ? (b.fiatPrice || 0) / b.qarRate : null;
        rows.push({
          key: b.orderNumber || b.tradeId,
          orderNumber: b.orderNumber,
          date: typeof b.date === 'string' ? new Date(b.date).getTime() : (b.date ?? 0),
          currency: b.fiat,
          totalAmount: b.fiatAmount,
          loaned: true,
          emergency: loan.emergency === true,
          settled: loan.settled,
          loanCurrency: s.currency,
          loanAmount: loan.amount,
          loanPaid: loan.paid,
          fiatPrice: b.fiatPrice || null,
          qarToEgpRate,
        });
      }
      // Loans with no linked Binance trade (manually recorded) still need a
      // row — same currency as the statement.
      for (const o of s.orders) {
        if (o.tradeId && seenTradeIds.has(o.tradeId)) continue;
        rows.push({
          key: o.ref,
          date: o.date,
          currency: s.currency,
          totalAmount: o.amount,
          loaned: true,
          emergency: o.emergency === true,
          settled: o.settled,
          loanCurrency: s.currency,
          loanAmount: o.amount,
          fiatPrice: null,
          qarToEgpRate: null,
          loanPaid: o.paid,
        });
      }
    }
    // Sales that are not loans appear in the same layout, fully repaid. A
    // trade that already has a loan row is never repeated, and a trade
    // arriving through several statement links is added once.
    for (const s of historyStatements) {
      for (const sale of s.saleOrders ?? []) {
        if (shownTradeIds.has(sale.tradeId)) continue;
        shownTradeIds.add(sale.tradeId);
        rows.push({
          key: sale.orderNumber || sale.tradeId,
          orderNumber: sale.orderNumber,
          date: typeof sale.date === 'string' ? new Date(sale.date).getTime() : (sale.date ?? 0),
          currency: sale.fiat,
          totalAmount: sale.fiatAmount,
          loaned: false,
          sale: true,
          settled: true,
          loanCurrency: sale.fiat,
          loanAmount: sale.fiatAmount,
          loanPaid: sale.fiatAmount,
          fiatPrice: sale.fiatPrice || null,
          // EGP per QAR, same cross-rate as a loan row. A QAR-denominated sale
          // has no EGP leg, so it stays blank.
          qarToEgpRate: sale.fiat !== 'QAR' && sale.qarRate && sale.fiatPrice ? sale.fiatPrice / sale.qarRate : null,
        });
      }
    }
    return rows.sort((a, b) => comparePlacement({ ts: b.date, orderNumber: b.orderNumber, id: b.key }, { ts: a.date, orderNumber: a.orderNumber, id: a.key }));
  }, [historyStatements]);

  // Live updates: any change to this customer's orders rows triggers a refetch
  // so merchant edits / approvals show up without the customer having to reload.
  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(`customer-orders-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'customer_orders', filter: `customer_user_id=eq.${userId}` },
        () => {
          qc.invalidateQueries({ queryKey: ['c-orders', userId] });
          qc.invalidateQueries({ queryKey: statementKey('sales', userId) });
          qc.invalidateQueries({ queryKey: statementKey('plain', userId) });
          qc.invalidateQueries({ queryKey: ['c-order-summaries'] });
          qc.invalidateQueries({ queryKey: ['c-order-cash-links', userId] });
        },
      )
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [userId, qc]);

  // Fetch actual delivered EGP for approved orders from parent_order_summary.
  // This used to derive its id list from the `orders` query above via
  // useMemo and gate on it with `enabled` — a real waterfall, since React
  // Query couldn't start this fetch until 'c-orders' had fully resolved,
  // even though the two queries don't share any client-side state. It now
  // looks up its own (cheap, indexed, single-column) approved-id list keyed
  // by userId instead of the already-loaded orders array, so both queries
  // fire in parallel on mount.
  const { data: orderSummaries = [] } = useQuery({
    queryKey: ['c-order-summaries', userId],
    queryFn: async () => {
      if (!userId) return [];
      const { data: approved, error: approvedError } = await supabase
        .from('customer_orders')
        .select('id')
        .eq('customer_user_id', userId)
        .eq('workflow_status', 'approved');
      if (approvedError || !approved || approved.length === 0) return [];
      const approvedOrderIds = approved.map(o => o.id);
      const { data, error } = await supabase
        .from('parent_order_summary')
        .select('parent_order_id, total_egp_received')
        .in('parent_order_id', approvedOrderIds);
      if (error) return [];
      return data ?? [];
    },
    enabled: !!userId,
  });

  const deliveredEgpMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of orderSummaries) {
      if (s.parent_order_id && s.total_egp_received > 0) {
        map.set(s.parent_order_id, s.total_egp_received);
      }
    }
    return map;
  }, [orderSummaries]);

  const approveMutation = useMutation({
    mutationFn: async ({ order }: { order: WorkflowOrder }) => {
      if (BiometricsService.shouldRequireBiometrics(order.amount)) {
        const bioResult = await BiometricsService.authenticate(
          `Authorize Order Approval (#${order.id.substring(0, 8)}) for ${order.amount} ${order.send_currency}`
        );
        if (!bioResult.success) {
          throw new Error(bioResult.error || 'Biometric security check required for order approval');
        }
      }

      if (!offlineSyncQueue.isOnline()) {
        offlineSyncQueue.enqueue('respond_order', { orderId: order.id, decision: 'approve' });
        return { offlineQueued: true };
      }

      const result = await respondSharedOrder({
        orderId: order.id,
        actorRole: 'customer',
        action: 'approve',
      });
      return result;
    },
    onSuccess: (data: any) => {
      triggerHapticSuccess();
      if (data?.offlineQueued) {
        toast.warning(L('Order approval queued offline', 'تمت إضافة الموافقة إلى قائمة انتظار دون اتصال'));
      } else {
        toast.success(L('Order approved', 'تمت الموافقة على الطلب'));
        qc.invalidateQueries({ queryKey: ['c-orders', userId] });
        triggerVaultBackup('order approved');
      }
    },
    onError: (error: any) => {
      triggerHapticError();
      toast.error(error?.message ?? L('Failed to approve', 'فشل في الموافقة'));
    },
    onSettled: () => setActioningId(null),
  });

  const rejectMutation = useMutation({
    mutationFn: async ({ order, reason }: { order: WorkflowOrder; reason?: string }) => {
      if (!offlineSyncQueue.isOnline()) {
        offlineSyncQueue.enqueue('respond_order', { orderId: order.id, decision: 'reject', rejectionReason: reason });
        return { offlineQueued: true };
      }

      const result = await respondSharedOrder({
        orderId: order.id,
        actorRole: 'customer',
        action: 'reject',
        reason,
      });
      return result;
    },
    onSuccess: (data: any) => {
      triggerHapticSuccess();
      if (data?.offlineQueued) {
        toast.warning(L('Order rejection queued offline', 'تمت إضافة الرفض إلى قائمة انتظار دون اتصال'));
      } else {
        toast.success(L('Order rejected', 'تم رفض الطلب'));
        qc.invalidateQueries({ queryKey: ['c-orders', userId] });
        triggerVaultBackup('order rejected');
      }
    },
    onError: (error: any) => {
      triggerHapticError();
      toast.error(error?.message ?? L('Failed to reject', 'فشل في الرفض'));
    },
    onSettled: () => setActioningId(null),
  });

  const editMutation = useMutation({
    mutationFn: async ({ order }: { order: WorkflowOrder }) => {
      const editedAmount = editAmount.trim() ? parseFloat(editAmount) : undefined;
      const result = await editSharedOrder({
        orderId: order.id,
        actorRole: 'customer',
        amount: editedAmount,
      });
      return result;
    },
    onSuccess: () => {
      toast.success(L('Order updated and sent to merchant', 'تم تحديث الطلب وإرساله للتاجر'));
      setEditingId(null);
      setEditAmount('');
      qc.invalidateQueries({ queryKey: ['c-orders', userId] });
      triggerVaultBackup('order edited');
    },
    onError: (error: any) => {
      toast.error(error?.message ?? L('Failed to update', 'فشل في التحديث'));
    },
  });

  // Derive available months from both live orders and order history, so one
  // filter row (matching the merchant Orders page) covers everything on
  // this page — same as the merchant's "All Months / Sep 26 / Aug 26 …" row.
  const availableMonths = useMemo(() => {
    const seen = new Set<string>();
    const months: string[] = [];
    const keys = [
      ...orders.map(o => localMonthKey(o.created_at)),
      ...historyOrders.map(o => localMonthKey(o.date)),
    ].sort((a, b) => b.localeCompare(a));
    for (const key of keys) {
      if (!seen.has(key)) { seen.add(key); months.push(key); }
    }
    return months;
  }, [orders, historyOrders]);

  // Re-evaluates every time availableMonths changes rather than once on
  // mount: the history query (edge function) resolves slower than the live
  // orders query, so the first non-empty availableMonths list can still be
  // missing the current month. Locking the fallback in at that point (the
  // old behavior) meant a buyer's most recent month stayed hidden behind an
  // older one forever, even after the real data arrived on a later poll.
  // Skipped once the buyer has picked a month themselves.
  useEffect(() => {
    if (userPickedMonth.current || availableMonths.length === 0) return;
    const currentMonth = localMonthKey(Date.now());
    const next = availableMonths.includes(currentMonth) ? currentMonth : availableMonths[0];
    setSelectedMonth(prev => (prev === next ? prev : next));
  }, [availableMonths]);

  // Day + amount filter — separate from the month pills above (those narrow
  // to a whole month; this narrows further, to one specific day and/or an
  // amount bracket, for a buyer trying to find one order they half-remember
  // the size or date of).
  const [showOrderFilter, setShowOrderFilter] = useState(false);
  // The period's first day; with orderFilterTo empty the period is just this one day.
  const [orderFilterDay, setOrderFilterDay] = useState('');
  const [orderFilterTo, setOrderFilterTo] = useState('');
  const [orderFilterMinAmount, setOrderFilterMinAmount] = useState('');
  const [orderFilterMaxAmount, setOrderFilterMaxAmount] = useState('');
  // Whether the remembered day/amount criteria above are currently being
  // applied. Kept separate from the criteria themselves so a single tap on
  // the Filter chip can flip filtering on/off without losing what was
  // configured — the buyer re-enables the same filter with one tap instead
  // of re-entering it.
  const [orderFilterOn, setOrderFilterOn] = useState(false);
  const hasOrderFilterCriteria = !!(orderFilterDay || orderFilterMinAmount || orderFilterMaxAmount);
  const activeOrderFilterCount = orderFilterOn && hasOrderFilterCriteria ? 1 : 0;
  const dayActive = orderFilterOn && !!orderFilterDay;
  const orderPeriodEnd = orderFilterTo || orderFilterDay;
  const inOrderPeriod = (dayKey: string) => dayKey >= orderFilterDay && dayKey <= orderPeriodEnd;
  // A single picked day is a historical snapshot: everything through that day,
  // not only that day's rows. A real from-to period keeps its period semantics.
  const isHistoricalDate = dayActive && !orderFilterTo;
  // The date picker in the toolbar, for a day or a period. It also moves the month chips: to the
  // month the period sits in, or to all months when it crosses a month boundary, so what was
  // picked never lands outside the selected month and shows an empty list.
  const setOrderPeriod = (from: string, to: string) => {
    setOrderFilterDay(from);
    setOrderFilterTo(to);
    setOrderFilterOn(!!from || !!orderFilterMinAmount || !!orderFilterMaxAmount);
    if (from) {
      userPickedMonth.current = true;
      setSelectedMonth(to && to.slice(0, 7) !== from.slice(0, 7) ? null : from.slice(0, 7));
    }
  };

  const filteredOrders = useMemo(() => {
    const minAmount = orderFilterMinAmount.trim() ? parseFloat(orderFilterMinAmount) : null;
    const maxAmount = orderFilterMaxAmount.trim() ? parseFloat(orderFilterMaxAmount) : null;
    return orders.filter(o => {
      const dayKey = localDayKey(o.created_at);
      if (selectedMonth && !isHistoricalDate && localMonthKey(o.created_at) !== selectedMonth) return false;
      if (orderFilterOn) {
        if (orderFilterDay && (isHistoricalDate ? dayKey > orderPeriodEnd : !inOrderPeriod(dayKey))) return false;
        if (minAmount != null && Number.isFinite(minAmount) && o.amount < minAmount) return false;
        if (maxAmount != null && Number.isFinite(maxAmount) && o.amount > maxAmount) return false;
      }
      return true;
    });
  }, [orders, selectedMonth, isHistoricalDate, orderFilterOn, orderFilterDay, orderPeriodEnd, orderFilterMinAmount, orderFilterMaxAmount]);

  const filteredHistoryOrders = useMemo(() => {
    const minAmount = orderFilterMinAmount.trim() ? parseFloat(orderFilterMinAmount) : null;
    const maxAmount = orderFilterMaxAmount.trim() ? parseFloat(orderFilterMaxAmount) : null;
    return historyOrders.filter(o => {
      const dayKey = localDayKey(o.date);
      if (selectedMonth && !isHistoricalDate && localMonthKey(o.date) !== selectedMonth) return false;
      if (orderFilterOn) {
        if (orderFilterDay && (isHistoricalDate ? dayKey > orderPeriodEnd : !inOrderPeriod(dayKey))) return false;
        if (minAmount != null && Number.isFinite(minAmount) && o.totalAmount < minAmount) return false;
        if (maxAmount != null && Number.isFinite(maxAmount) && o.totalAmount > maxAmount) return false;
      }
      return true;
    });
  }, [historyOrders, selectedMonth, isHistoricalDate, orderFilterOn, orderFilterDay, orderPeriodEnd, orderFilterMinAmount, orderFilterMaxAmount]);

  // KPI bar over the currently filtered history — same idea as the merchant
  // Orders page's own COUNT/VOLUME row, EGP + QAR only (no USDT, no margin).
  const historyKpi = useMemo(() => {
    let volumeEgp = 0;
    let totalQar = 0;
    for (const o of filteredHistoryOrders) {
      if (o.currency === 'EGP') volumeEgp += o.totalAmount;
      if (o.loanAmount != null && o.loanCurrency === 'QAR') totalQar += o.loanAmount;
      else if (o.sale && o.currency === 'EGP' && o.qarToEgpRate && o.qarToEgpRate > 0) totalQar += o.totalAmount / o.qarToEgpRate;
    }
    // Effective EGP received per QAR across every order in view — the rate
    // that actually matters to the customer, not the merchant's own
    // USDT-leg sell price (which used to sit on every mobile card and told
    // the customer nothing they could act on).
    const avgRate = totalQar > 0 ? volumeEgp / totalQar : null;
    // Shown rate: the same average with September's display uplift, weighted
    // by each order's QAR share. The calculation above is left alone.
    let upliftQar = 0;
    for (const o of filteredHistoryOrders) {
      const qar = o.loanAmount != null && o.loanCurrency === 'QAR' ? o.loanAmount
        : o.sale && o.currency === 'EGP' && o.qarToEgpRate && o.qarToEgpRate > 0 ? o.totalAmount / o.qarToEgpRate : 0;
      if (qar > 0) upliftQar += qar * (displayQarEgpRate(0, o.date));
    }
    const shownAvgRate = avgRate != null && totalQar > 0 ? avgRate + upliftQar / totalQar : null;
    return { count: filteredHistoryOrders.length, volumeEgp, totalQar, avgRate, shownAvgRate };
  }, [filteredHistoryOrders]);

  const loanStatements = useMemo(() => historyStatements.filter(st => !st.saleOnly), [historyStatements]);

  // Debt/payment totals. Normally all-time; when a date filter is active they
  // become the balance that existed at the end of that date, so the tile
  // answers "what did I owe on 25 Nov", not "what do I owe today".
  const debtKpi = useMemo(() => {
    const asOfCutoff = dayActive ? endOfLocalDay(orderPeriodEnd) : null;
    if (asOfCutoff != null) {
      const balance = balanceAsOf(loanStatements, asOfCutoff);
      const currency = loanStatements[0]?.currency ?? 'QAR';
      return { ...balance, currency, asOf: orderPeriodEnd };
    }
    let totalDebt = 0;
    let totalPaid = 0;
    let outstanding = 0;
    for (const s of loanStatements) {
      totalDebt += s.totalLoaned;
      totalPaid += s.totalRepaid;
      outstanding += s.outstanding;
    }
    const currency = loanStatements[0]?.currency ?? 'QAR';
    return { totalDebt, totalPaid, outstanding, currency, asOf: null };
  }, [loanStatements, dayActive, orderPeriodEnd]);

  // Loan-only UI (debt tiles, repayment bars, settled counts, per-order
  // repayment) is hidden for a buyer with no loaned order at all.
  const hasLoans = useMemo(() => historyOrders.some(o => o.loaned), [historyOrders]);

  // The account as a bank statement: every order and payment with the unpaid amount before and after it.
  const [accountHistoryOpen, setAccountHistoryOpen] = useState(false);
  const [balanceShareOpen, setBalanceShareOpen] = useState(false);

  const balanceData = useMemo(() => ({
    customerName: resolveCustomerDisplayName(customerProfile, lang === 'ar' ? 'ar' : 'en') ?? '—',
    asOf: dayActive ? endOfLocalDay(orderPeriodEnd) : Date.now(),
    accounts: balanceAccountsFromStatements(loanStatements, dayActive ? endOfLocalDay(orderPeriodEnd) : null),
  }), [customerProfile, lang, dayActive, orderPeriodEnd, loanStatements]);
  const balanceHtml = useMemo(() => buildBalanceCardHtml(balanceData, lang === 'ar' ? 'ar' : 'en'), [balanceData, lang]);

  // Stand-in KPIs for a buyer with no loans: what the orders in view cost
  // and how good the rates were, all derived from the same filtered rows.
  const salesKpi = useMemo(() => {
    const egpRows = filteredHistoryOrders.filter(o => o.currency === 'EGP');
    const rates = filteredHistoryOrders
      .filter(o => o.qarToEgpRate != null && o.qarToEgpRate > 0)
      .map(o => displayQarEgpRate(o.qarToEgpRate as number, o.date));
    const volume = egpRows.reduce((sum, o) => sum + o.totalAmount, 0);
    return {
      avgOrderEgp: egpRows.length > 0 ? volume / egpRows.length : null,
      largestOrderEgp: egpRows.length > 0 ? Math.max(...egpRows.map(o => o.totalAmount)) : null,
      bestRate: rates.length > 0 ? Math.max(...rates) : null,
      lowestRate: rates.length > 0 ? Math.min(...rates) : null,
      lastOrderDate: filteredHistoryOrders.length > 0 ? Math.max(...filteredHistoryOrders.map(o => o.date)) : null,
    };
  }, [filteredHistoryOrders]);

  // Repayment progress — month-scoped (from the currently filtered orders)
  // and all-time (from debtKpi's running totals), plus a couple of
  // secondary stats a buyer can act on: how many of their orders are fully
  // settled, and what a typical order costs them.
  const repaymentProgress = useMemo(() => {
    let monthLoaned = 0;
    let monthPaid = 0;
    let monthLoanedCount = 0;
    let monthSettledCount = 0;
    for (const o of filteredHistoryOrders) {
      if (!o.loaned || o.loanAmount == null) continue;
      monthLoaned += o.loanAmount;
      monthPaid += o.loanPaid ?? 0;
      monthLoanedCount += 1;
      if (o.settled) monthSettledCount += 1;
    }
    const monthPct = monthLoaned > 0 ? Math.min(100, Math.round((monthPaid / monthLoaned) * 100)) : null;
    const allPct = debtKpi.totalDebt > 0 ? Math.min(100, Math.round((debtKpi.totalPaid / debtKpi.totalDebt) * 100)) : null;

    let allLoanedCount = 0;
    let allSettledCount = 0;
    for (const o of historyOrders) {
      if (!o.loaned) continue;
      allLoanedCount += 1;
      if (o.settled) allSettledCount += 1;
    }
    const avgOrderSize = monthLoanedCount > 0 ? monthLoaned / monthLoanedCount : null;

    return { monthPct, allPct, monthLoanedCount, monthSettledCount, allLoanedCount, allSettledCount, avgOrderSize };
  }, [filteredHistoryOrders, historyOrders, debtKpi]);

  // Same branded monthly statement export the Cash page offers — saves a
  // real PDF or XLSX file directly, no print dialog.
  const { exportingFormat, exportStatement } = useMonthlyStatementExport(debtKpi.currency, L);

  const grouped = groupByDay(filteredOrders, lang);

  // A stable "Order #N" the buyer can reference in chat/calls, numbered
  // oldest-first *within each calendar month* (live workflow orders plus
  // pre-portal history combined into one timeline first) — restarting at
  // #1 every month, matching the "#" sequence convention already used on
  // statement exports (monthlyStatementExport.ts), which are themselves
  // always one month's worth of orders.
  const orderSequence = useMemo(() => {
    const combined: { key: string; ts: number; orderNumber?: string; id?: string }[] = [
      ...orders.map(o => ({ key: `live:${o.id}`, ts: new Date(o.created_at).getTime() })),
      ...historyOrders.map(o => ({ key: `hist:${o.key}`, ts: o.date, orderNumber: o.orderNumber, id: `hist:${o.key}` })),
    ];
    combined.sort((a, b) => comparePlacement(a, b));
    const map = new Map<string, number>();
    const countByMonth = new Map<string, number>();
    for (const o of combined) {
      const monthKey = localMonthKey(o.ts);
      const next = (countByMonth.get(monthKey) ?? 0) + 1;
      countByMonth.set(monthKey, next);
      map.set(o.key, next);
    }
    return map;
  }, [orders, historyOrders]);

  // Calculate average QAR→EGP exchange rate per month
  const monthlyFxRates = useMemo(() => {
    const rates = new Map<string, { sum: number; count: number; avg: number }>();

    // From current orders (they have fx_rate)
    for (const o of orders) {
      if (!o.fx_rate || o.fx_rate <= 0) continue;
      const monthKey = localMonthKey(o.created_at);
      const entry = rates.get(monthKey) ?? { sum: 0, count: 0, avg: 0 };
      entry.sum += o.fx_rate;
      entry.count += 1;
      entry.avg = entry.sum / entry.count;
      rates.set(monthKey, entry);
    }

    // From history orders (they have qarToEgpRate calculated)
    for (const o of historyOrders) {
      if (!o.qarToEgpRate || o.qarToEgpRate <= 0) continue;
      const monthKey = localMonthKey(o.date);
      const entry = rates.get(monthKey) ?? { sum: 0, count: 0, avg: 0 };
      entry.sum += o.qarToEgpRate;
      entry.count += 1;
      entry.avg = entry.sum / entry.count;
      rates.set(monthKey, entry);
    }

    return rates;
  }, [orders, historyOrders]);

  const monthLong = (m: string) => {
    const [y, mo] = m.split('-');
    return new Date(parseInt(y), parseInt(mo) - 1).toLocaleDateString(lang === 'ar' ? 'ar-u-nu-latn' : 'en-US', { month: 'long', year: 'numeric' });
  };
  const monthShort = (m: string) => {
    const [y, mo] = m.split('-');
    return new Date(parseInt(y), parseInt(mo) - 1).toLocaleDateString(lang === 'ar' ? 'ar-u-nu-latn' : 'en-US', { month: 'short', year: '2-digit' });
  };
  const periodLabel = selectedMonth ? monthLong(selectedMonth) : L('All months', 'كل الأشهر');
  const displayName = resolveCustomerDisplayName(customerProfile, lang === 'ar' ? 'ar' : 'en') ?? '—';
  // This month against last month, for the summary tiles. Only meaningful for a single month.
  const cur = selectedMonth ? monthFigures(historyOrders, selectedMonth) : null;
  const prev = selectedMonth ? monthFigures(historyOrders, previousMonth(selectedMonth)) : null;
  const gCount = cur && prev ? growth(cur.count, prev.count) : null;
  const gVolume = cur && prev ? growth(cur.volumeEgp, prev.volumeEgp) : null;
  const gTotal = cur && prev ? growth(cur.totalQar, prev.totalQar) : null;
  const gDebt = cur && prev ? growth(cur.debtThrough, prev.debtThrough) : null;
  const trendDown = !!gTotal && !gTotal.up;
  const GrowthLine = ({ g, percent }: { g: { pct: number | null; delta: number; up: boolean }; percent?: boolean }) => (
    <>
      <div className={cn('co-t-g', g.up ? 'up' : 'down')}>
        {g.up ? <ArrowUpRight /> : <ArrowDownRight />}
        {percent ? (g.pct != null ? `${g.up ? '+' : ''}${g.pct}%` : '—') : `${g.delta >= 0 ? '+' : ''}${g.delta}`}
      </div>
      <div className="co-t-c">{L('vs last month', 'مقارنة بالشهر الماضي')}</div>
    </>
  );
  const shownCount = filteredOrders.length + filteredHistoryOrders.length;
  const asOfDayLabel = dayActive ? formatDayLong(orderPeriodEnd, lang === 'ar' ? 'ar' : 'en') : null;
  const repaidPeriodLabel = debtKpi.asOf
    ? `${L('Repaid through', 'المسدد حتى')} ${asOfDayLabel}`
    : L('Repaid this month', 'المسدد هذا الشهر');
  const repaidAccountLabel = debtKpi.asOf
    ? `${L('Account repaid through', 'الحساب المسدد حتى')} ${asOfDayLabel}`
    : L('Repaid all time', 'المسدد إجمالي');

  // What was ordered on the picked day: the same figures the tiles show, plus any order still
  // waiting for approval, which the statement does not know about yet.
  const dayTotals = (() => {
    let egp = historyKpi.volumeEgp;
    let qar = historyKpi.totalQar;
    for (const o of filteredOrders) {
      if (o.send_currency === 'EGP') egp += o.amount;
      else if (o.send_currency === 'QAR') qar += o.amount;
    }
    return { egp, qar };
  })();
  const daySummary = dayActive ? (
    <div className="co-dsum" role="status">
      <CalendarDays className="co-dsum-ic" />
      <div className="co-dsum-t">
        <b>{isHistoricalDate
          ? `${L('Through', 'حتى')} ${asOfDayLabel}`
          : orderPeriodEnd === orderFilterDay
          ? new Date(`${orderFilterDay}T00:00`).toLocaleDateString(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })
          : `${new Date(`${orderFilterDay}T00:00`).toLocaleDateString(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short' })} – ${new Date(`${orderPeriodEnd}T00:00`).toLocaleDateString(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`}</b>
        <span>
          {shownCount === 0
            ? (isHistoricalDate
              ? L('No orders through this date', 'لا توجد طلبات حتى هذا التاريخ')
              : orderPeriodEnd === orderFilterDay ? L('No orders on this day', 'لا توجد طلبات في هذا اليوم') : L('No orders in this period', 'لا توجد طلبات في هذه الفترة'))
            : [
              `${shownCount} ${shownCount === 1 ? L('order', 'طلب') : L('orders', 'طلبات')}`,
              ...(dayTotals.egp > 0 ? [`${Math.round(dayTotals.egp).toLocaleString('en-US')} ${L('EGP', 'جنيه')}`] : []),
              ...(dayTotals.qar > 0 ? [`${Math.round(dayTotals.qar).toLocaleString('en-US')} ${L('QAR', 'ريال')}`] : []),
            ].join(' · ')}
        </span>
        {dayActive && hasLoans && (
          <span>
            {L('Outstanding on', 'المستحق في')} {asOfDayLabel}: <b>{Math.round(Math.max(0, debtKpi.outstanding)).toLocaleString('en-US')} {debtKpi.currency}</b>
          </span>
        )}
      </div>
      <button type="button" className="co-dsum-x" onClick={() => setOrderPeriod('', '')}><X />{L('Clear', 'مسح')}</button>
    </div>
  ) : null;

  return (
    <div className={cn(isMobile ? 'ch-root co-root' : 'space-y-6 pb-16')} dir={isMobile ? (lang === 'ar' ? 'rtl' : 'ltr') : undefined}>
      {/* Mobile install banner — rendered once at page level (Req 9.1) */}
      <MobileInstallBanner />

      {!isMobile && <BankMisrRateKpi lang={lang === 'ar' ? 'ar' : 'en'} />}

      {isMobile ? (
        <>
          <section className="co-hero2">
            <div className="co-hero2-bg" aria-hidden="true" />
            <div className="co-top">
              <ZoomControls variant="hero" label={L('Zoom', 'تكبير')} />
              <div className="co-ctl">
                <button type="button" className="ch-bell" onClick={() => navigate('/c/notifications')} aria-label={L('Notifications', 'التنبيهات')}>
                  <Bell strokeWidth={2} />
                  {unreadCount > 0 && <span className="ch-badge">{unreadCount > 9 ? '9+' : unreadCount}</span>}
                </button>
                <div className="ch-pill" role="group" aria-label={L('Language', 'اللغة')}>
                  <button type="button" className={lang === 'ar' ? 'on' : ''} onClick={() => update({ language: 'ar' })}>AR</button>
                  <button type="button" className={lang === 'en' ? 'on' : ''} onClick={() => update({ language: 'en' })}>EN</button>
                </div>
              </div>
            </div>
            <div className="co-idrow">
              <div className="co-who">
                <div className="ch-avatar"><User fill="#fff" stroke="#fff" /></div>
                <div>
                  <div className="ch-name">{displayName}</div>
                  <div className="ch-greet">{L('Welcome to your dashboard', 'مرحباً بك في لوحة التحكم')}</div>
                </div>
              </div>
            </div>
            <div className="co-head">
              <div className="co-ttl">
                <div className="co-ttl-row">
                  <ClipboardList className="co-ttl-ic" strokeWidth={1.7} />
                  <h1>{L('Orders', 'الطلبات')}</h1>
                </div>
                <p>{L('Follow all your orders and stats with ease', 'تابع جميع طلباتك وإحصائياتك بسهولة')}</p>
              </div>
              <div className="co-grow">
                <svg className="co-grow-ic" viewBox="0 0 16 18" aria-hidden="true">
                  <defs><linearGradient id="co-gbars" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#22c58b" /><stop offset="1" stopColor="#3b82f6" /></linearGradient></defs>
                  <rect x="0" y="11" width="3" height="7" rx="1" fill="url(#co-gbars)" />
                  <rect x="4.3" y="7" width="3" height="11" rx="1" fill="url(#co-gbars)" />
                  <rect x="8.6" y="4" width="3" height="14" rx="1" fill="url(#co-gbars)" />
                  <rect x="12.9" y="0" width="3" height="18" rx="1" fill="url(#co-gbars)" />
                </svg>
                <div>
                  <b>{trendDown ? L('Slower this month', 'تراجع هذا الشهر') : L('Steady growth', 'نمو مستمر')}</b>
                  <span>{trendDown ? L('Your performance is down', 'أداؤك في انخفاض') : L('Your performance is rising', 'أداؤك في ارتفاع')}</span>
                </div>
                {trendDown ? <ArrowDownRight className="co-grow-arrow down" strokeWidth={2.4} /> : <ArrowUpRight className="co-grow-arrow" strokeWidth={2.4} />}
              </div>
            </div>
          </section>

          <div className="px-3 pt-3">
            <BankMisrRateKpi lang={lang === 'ar' ? 'ar' : 'en'} />
          </div>

          <div className="co-mainwrap">
            <div className="ch-card co-main">
              {/* The button shares the label's row, not the chips' row, so the month chips get the
                  card's full width and none of them ends up tucked beside or under the button. */}
              <div className="co-mtop">
                {availableMonths.length > 0 ? <div className="co-mlabel">{L('Month', 'الشهر')}</div> : <span />}
                <button type="button" className="co-new" onClick={() => setShowNewOrder(true)} disabled={connections.length === 0}>
                  <CalendarPlus strokeWidth={1.9} />
                  {L('New Order', 'طلب جديد')}
                </button>
              </div>
              {availableMonths.length > 0 && (
                <div className="co-months">
                  <button type="button" onClick={() => { userPickedMonth.current = true; setSelectedMonth(null); }} className={`co-chip ${selectedMonth === null ? 'on' : ''}`}>
                    {L('All Months', 'كل الأشهر')}
                  </button>
                  {availableMonths.map(m => (
                    <button key={m} type="button" onClick={() => { userPickedMonth.current = true; setSelectedMonth(m); }} className={`co-chip ${selectedMonth === m ? 'on' : ''}`}>
                      {monthShort(m)}
                    </button>
                  ))}
                </div>
              )}

              {availableMonths.length > 0 && (
                <div className="co-tools">
                  <button
                    type="button"
                    onClick={() => {
                      if (!hasOrderFilterCriteria) { setShowOrderFilter(true); return; }
                      setOrderFilterOn(on => !on);
                    }}
                    className={`co-tool ${activeOrderFilterCount > 0 ? 'active' : ''}`}
                  >
                    <Filter />
                    {L('Filter', 'تصفية')}
                    <ChevronDown className="co-chev" />
                  </button>
                  {hasOrderFilterCriteria && (
                    <button type="button" onClick={() => setShowOrderFilter(true)} title={L('Edit filter', 'تعديل التصفية')} className="co-tool icon"><Pencil /></button>
                  )}
                  <PeriodPicker
                    from={orderFilterOn ? orderFilterDay : ''}
                    to={orderFilterOn ? orderFilterTo : ''}
                    onChange={setOrderPeriod}
                    lang={lang === 'ar' ? 'ar' : 'en'}
                    title={L('Filter by day or period', 'تصفية حسب اليوم أو الفترة')}
                    triggerClassName="co-tool"
                    triggerActiveClassName="active"
                    emptyLabel={L('By date', 'حسب التاريخ')}
                  />
                  <button type="button" onClick={() => exportStatement(selectedMonth, availableMonths, 'pdf')} disabled={exportingFormat !== null} className="co-tool pdf">
                    {exportingFormat === 'pdf' ? <Loader2 className="animate-spin" /> : <FileText />}
                    PDF
                  </button>
                  <button type="button" onClick={() => exportStatement(selectedMonth, availableMonths, 'xlsx')} disabled={exportingFormat !== null} className="co-tool xlsx">
                    {exportingFormat === 'xlsx' ? <Loader2 className="animate-spin" /> : <FileSpreadsheet />}
                    XLSX
                  </button>
                </div>
              )}

              {daySummary}

              {filteredHistoryOrders.length > 0 && (
                <>
                  <div className={cn('co-tiles', !hasLoans && 'three')}>
                    {hasLoans && (
                      <div className="co-t t1">
                        <div className="co-t-top"><span className="co-t-l">{L('Total amounts', 'إجمالي المبالغ')} ({debtKpi.currency === 'QAR' ? L('QAR', 'ريال') : debtKpi.currency}){debtKpi.asOf ? ` · ${L('through', 'حتى')} ${asOfDayLabel}` : ''}</span><span className="co-t-ic"><Wallet /></span></div>
                        <div className="co-t-v">{Math.round(debtKpi.totalDebt).toLocaleString('en-US')}</div>
                        {!dayActive && gDebt && <GrowthLine g={gDebt} percent />}
                      </div>
                    )}
                    <div className="co-t t2">
                      <div className="co-t-top"><span className="co-t-l">{L('Orders', 'الطلبات')}</span><span className="co-t-ic"><Package /></span></div>
                      <div className="co-t-v">{historyKpi.count}</div>
                      {!dayActive && gCount && <GrowthLine g={gCount} />}
                    </div>
                    <div className="co-t t3">
                      <div className="co-t-top"><span className="co-t-l">{L('Total sales', 'إجمالي المبيع')} ({L('EGP', 'جنيه')})</span><span className="co-t-ic"><FileText /></span></div>
                      <div className="co-t-v">{Math.round(historyKpi.volumeEgp).toLocaleString('en-US')}</div>
                      {!dayActive && gVolume && <GrowthLine g={gVolume} percent />}
                    </div>
                    <div className="co-t t4">
                      <div className="co-t-top"><span className="co-t-l">{L('Total executed', 'إجمالي المنفذ')} ({L('QAR', 'ريال')})</span><span className="co-t-ic"><Check strokeWidth={3} /></span></div>
                      <div className="co-t-v">{Math.round(historyKpi.totalQar).toLocaleString('en-US')}</div>
                      {!dayActive && gTotal && <GrowthLine g={gTotal} percent />}
                    </div>
                    {hasLoans && (
                      <div
                        className={cn('co-t co-t-out', debtKpi.outstanding > 0.5 ? 'owed' : 'clear')}
                        role="button" tabIndex={0} style={{ cursor: 'pointer' }}
                        aria-label={L('Open the account statement', 'فتح كشف الحساب')}
                        onClick={() => setAccountHistoryOpen(true)}
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setAccountHistoryOpen(true); } }}
                      >
                        <span className="co-t-ic"><Banknote /></span>
                        <div className="co-t-out-txt">
                          <span className="co-t-l">{L('Outstanding balance', 'الرصيد المستحق')} ({debtKpi.currency === 'QAR' ? L('QAR', 'ريال') : debtKpi.currency})</span>
                          <span className="co-t-c">{debtKpi.asOf ? `${L('As of', 'بتاريخ')} ${asOfDayLabel} · ` : ''}{L('Paid', 'المدفوع')} {Math.round(debtKpi.totalPaid).toLocaleString('en-US')} {L('of', 'من')} {Math.round(debtKpi.totalDebt).toLocaleString('en-US')}</span>
                        </div>
                        <div className="co-t-v">{Math.round(Math.max(0, debtKpi.outstanding)).toLocaleString('en-US')}</div>
                      </div>
                    )}
                  </div>

                  {hasLoans && (
                    <div className="co-statement-actions">
                      <button type="button" className="co-btn" onClick={() => setAccountHistoryOpen(true)} style={{ minHeight: 44 }}>
                        <FileText aria-hidden="true" />{L('Account statement', 'كشف الحساب')}
                      </button>
                      {balanceData.accounts.length > 0 && (
                        <button type="button" className="co-btn co-share" onClick={() => setBalanceShareOpen(true)} style={{ minHeight: 44 }}>
                          <Share2 aria-hidden="true" />{L('Share balance', 'مشاركة الرصيد')}
                        </button>
                      )}
                    </div>
                  )}

                  {!hasLoans && (
                    <div className="co-kpis">
                      {[
                        { label: L('Avg QAR → EGP', 'متوسط ريال → جنيه'), value: historyKpi.shownAvgRate != null ? historyKpi.shownAvgRate.toFixed(2) : '—' },
                        { label: L('Best rate', 'أفضل سعر'), value: salesKpi.bestRate != null ? salesKpi.bestRate.toFixed(2) : '—' },
                        { label: L('Lowest rate', 'أقل سعر'), value: salesKpi.lowestRate != null ? salesKpi.lowestRate.toFixed(2) : '—' },
                        { label: `${L('Avg order', 'متوسط الطلب')} (EGP)`, value: salesKpi.avgOrderEgp != null ? Math.round(salesKpi.avgOrderEgp).toLocaleString('en-US') : '—' },
                        { label: `${L('Largest order', 'أكبر طلب')} (EGP)`, value: salesKpi.largestOrderEgp != null ? Math.round(salesKpi.largestOrderEgp).toLocaleString('en-US') : '—' },
                        {
                          label: L('Last order', 'آخر طلب'),
                          value: salesKpi.lastOrderDate != null
                            ? new Date(salesKpi.lastOrderDate).toLocaleDateString(lang === 'ar' ? 'ar-u-nu-latn' : 'en-US', { month: 'short', day: 'numeric' })
                            : '—',
                        },
                      ].map(k => (
                        <div key={k.label} className="co-kpi blue plain"><div className="tx"><div className="l">{k.label}</div><div className="v">{k.value}</div></div></div>
                      ))}
                    </div>
                  )}

                  {hasLoans && (
                    <>
                      <div className="co-prs">
                        {[
                          { key: 'month', label: repaidPeriodLabel, pct: repaymentProgress.monthPct, icon: <FileText /> },
                          { key: 'all', label: repaidAccountLabel, pct: repaymentProgress.allPct, icon: <ChartNoAxesColumn strokeWidth={3} /> },
                        ].map(row => {
                          const tone = row.key === 'all' || (row.pct != null && row.pct >= 100) ? 'g' : 'a';
                          return (
                            <div key={row.key} className="co-pr">
                              <div className="co-pr-top">
                                <span className={cn('co-pr-ic', row.key === 'all' ? 'g' : 'b')}>{row.icon}</span>
                                <span className="co-pr-l">{row.label}</span>
                                <b className={cn('co-pr-v', tone)}>{row.pct != null ? `${row.pct}%` : '—'}</b>
                              </div>
                              <div className="co-track"><i className={tone} style={{ width: `${row.pct ?? 0}%` }} /></div>
                            </div>
                          );
                        })}
                      </div>
                      <div className="co-cnts">
                        <div className="co-cnt c1">
                          <div><div className="co-cnt-l">{L('Settled orders (month)', 'الطلبات المسددة (الشهر)')}</div><div className="co-cnt-v"><bdi dir="ltr">{repaymentProgress.monthSettledCount} / {repaymentProgress.monthLoanedCount}</bdi></div></div>
                          <span className="co-cnt-ic"><Clock /></span>
                        </div>
                        <div className="co-cnt c2">
                          <div><div className="co-cnt-l">{L('Settled orders (total)', 'الطلبات المسددة (الإجمالي)')}</div><div className="co-cnt-v"><bdi dir="ltr">{repaymentProgress.allSettledCount} / {repaymentProgress.allLoanedCount}</bdi></div></div>
                          <span className="co-cnt-ic"><CalendarDays /></span>
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      ) : (
        <>
      {/* Header */}
      <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm border-b border-border/40 px-4 py-4 -mx-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">{L('My Orders', 'طلباتي')}</h1>
          <button
            onClick={() => setShowNewOrder(true)}
            disabled={connections.length === 0}
            className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {L('New Order', 'طلب جديد')}
          </button>
        </div>

        {/* Month filter pills — same .month-filter-row/.month-pill classes
            (src/styles/tracker.css) the merchant Orders page uses. */}
        {availableMonths.length > 0 && (
          <div className="mt-3 space-y-2">
            <div className="month-filter-row">
              <button
                onClick={() => { userPickedMonth.current = true; setSelectedMonth(null); }}
                className={`month-pill ${selectedMonth === null ? 'active' : ''}`}
              >
                {L('All Months', 'كل الأشهر')}
              </button>
              {availableMonths.map(m => {
                const [y, mo] = m.split('-');
                const label = new Date(parseInt(y), parseInt(mo) - 1).toLocaleDateString(
                  lang === 'ar' ? 'ar-EG' : 'en-US',
                  { month: 'short', year: '2-digit' },
                );
                return (
                  <button
                    key={m}
                    onClick={() => { userPickedMonth.current = true; setSelectedMonth(m); }}
                    className={`month-pill ${selectedMonth === m ? 'active' : ''}`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <div className="month-filter-row !mb-0 items-center gap-1.5">
              <span className="text-[10px] font-semibold text-muted-foreground shrink-0">{L('Export', 'تصدير')}</span>
              <button
                onClick={() => {
                  if (!hasOrderFilterCriteria) { setShowOrderFilter(true); return; }
                  setOrderFilterOn(on => !on);
                }}
                className={`h-8 shrink-0 flex items-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold transition-colors ${
                  activeOrderFilterCount > 0
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-border/50 bg-background text-muted-foreground hover:text-primary hover:border-primary/40'
                }`}
              >
                <Filter className="h-3.5 w-3.5" />
                {L('Filter', 'تصفية')}
                {activeOrderFilterCount > 0 && (
                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[9px] font-bold text-primary-foreground">
                    {activeOrderFilterCount}
                  </span>
                )}
              </button>
              {/* Edit the remembered criteria without toggling the filter
                  on/off — the chip itself is now the on/off switch. */}
              {hasOrderFilterCriteria && (
                <button
                  onClick={() => setShowOrderFilter(true)}
                  title={L('Edit filter', 'تعديل التصفية')}
                  className="h-8 w-8 shrink-0 flex items-center justify-center rounded-full border border-border/50 bg-background text-muted-foreground hover:text-primary hover:border-primary/40"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              )}
              <PeriodPicker
                from={orderFilterOn ? orderFilterDay : ''}
                to={orderFilterOn ? orderFilterTo : ''}
                onChange={setOrderPeriod}
                lang={lang === 'ar' ? 'ar' : 'en'}
                title={L('Filter by day or period', 'تصفية حسب اليوم أو الفترة')}
                emptyLabel={L('By date', 'حسب التاريخ')}
              />
              <button
                onClick={() => exportStatement(selectedMonth, availableMonths, 'pdf')}
                disabled={exportingFormat !== null}
                title={L('Export PDF', 'تصدير PDF')}
                className="h-8 shrink-0 flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/5 px-3 text-[11px] font-semibold text-primary hover:bg-primary/10 transition-colors disabled:opacity-60"
              >
                {exportingFormat === 'pdf' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
                PDF
              </button>
              <button
                onClick={() => exportStatement(selectedMonth, availableMonths, 'xlsx')}
                disabled={exportingFormat !== null}
                title={L('Export XLSX', 'تصدير XLSX')}
                className="h-8 shrink-0 flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/5 px-3 text-[11px] font-semibold text-emerald-600 hover:bg-emerald-500/10 transition-colors disabled:opacity-60"
              >
                {exportingFormat === 'xlsx' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
                XLSX
              </button>
            </div>
            {daySummary}
          </div>
        )}
      </div>
        </>
      )}

      {showNewOrder && connections.length > 0 && (
        <NewOrderForm
          connections={connections}
          userId={userId!}
          lang={lang}
          onClose={() => setShowNewOrder(false)}
          onCreated={() => setShowNewOrder(false)}
        />
      )}

      {/* Monthly Average FX Rate Display — Hidden by default, admin can enable */}
      {false && monthlyFxRates.size > 0 && !isLoading && !isHistoryLoading && (
        <div className="px-4">
          <div className="rounded-xl border border-border/40 bg-card/50 p-4 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">{L('Lowest Avg Rate', 'أقل متوسط سعر')}</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {Array.from(monthlyFxRates.entries())
                .sort((a, b) => b[0].localeCompare(a[0]))
                .map(([monthKey, data]) => {
                  const [y, mo] = monthKey.split('-');
                  const monthLabel = new Date(parseInt(y), parseInt(mo) - 1).toLocaleDateString(
                    lang === 'ar' ? 'ar-EG' : 'en-US',
                    { month: 'short', year: '2-digit' },
                  );
                  return (
                    <div
                      key={monthKey}
                      className={cn(
                        'rounded-lg border border-border/40 p-3 text-center space-y-1 transition-colors',
                        selectedMonth === monthKey ? 'bg-primary/10 border-primary/40' : 'bg-background/50 hover:bg-background'
                      )}
                    >
                      <p className="text-xs font-medium text-muted-foreground">{monthLabel}</p>
                      <p className="text-lg font-bold text-primary">{data.avg.toFixed(4)}</p>
                      <p className="text-[10px] text-muted-foreground">{data.count} {L('orders', 'طلبات')}</p>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {isLoading || isHistoryLoading ? (
        <div className="flex h-32 items-center justify-center px-4">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : filteredOrders.length === 0 && filteredHistoryOrders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/60 bg-card/30 px-6 py-12 text-center">
          <p className="text-muted-foreground">{orders.length === 0 && historyOrders.length === 0 ? L('No orders yet', 'لا توجد طلبات بعد') : L('No orders this month', 'لا توجد طلبات هذا الشهر')}</p>
        </div>
      ) : filteredOrders.length === 0 ? null : (
        <div className={cn('px-4', isMobile ? 'space-y-2' : 'space-y-6')}>
          {grouped.map(({ label, orders: dayOrders }) => (
            <div key={label} className={cn(isMobile ? 'space-y-2' : 'space-y-3')}>
              <h3 className={cn(isMobile ? 'co-day' : 'text-xs font-semibold uppercase tracking-wide text-muted-foreground')}>{label}</h3>
              {dayOrders.map((order) => {
                const isActioning = actioningId === order.id;
                const isEditing = editingId === order.id;
                const canApprove = canApproveOrder(order, 'customer');
                const canReject = canRejectOrder(order, 'customer');
                const canEdit = canEditOrder(order, 'customer');

                const statusCfg = {
                  pending_customer_approval: { color: 'bg-amber-500/10 text-amber-600', icon: '⏳' },
                  pending_merchant_approval: { color: 'bg-blue-500/10 text-blue-600', icon: '👤' },
                  approved: { color: 'bg-emerald-500/10 text-emerald-600', icon: '✓' },
                  rejected: { color: 'bg-red-500/10 text-red-600', icon: '✗' },
                  cancelled: { color: 'bg-muted text-muted-foreground', icon: '—' },
                }[order.workflow_status || 'cancelled'] || { color: 'bg-muted', icon: '?' };

                const deliveredAmount = order.fx_rate ? order.amount * order.fx_rate : null;
                const currencyLabel = (cur: string) => {
                  const labels: Record<string, { en: string; ar: string }> = {
                    QAR: { en: 'QAR', ar: 'ريال' },
                    EGP: { en: 'EGP', ar: 'جنية' },
                  };
                  return labels[cur] ? (lang === 'ar' ? labels[cur].ar : labels[cur].en) : cur;
                };

                if (isMobile) {
                  // ── PHASED ORDER: render single integrated card ──
                  const isPhasedOrder = order.fulfillment_mode === 'phased';
                  if (isPhasedOrder) {
                    const phasedActions = (canApprove || canReject || canEdit) ? (
                      isEditing ? (
                        <div className="space-y-2">
                          <label className="block text-[10px] font-medium tracking-wide text-slate-400">
                            {L('New amount', 'المبلغ الجديد')}
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="number"
                              value={editAmount}
                              onChange={e => setEditAmount(e.target.value)}
                              placeholder={String(order.amount)}
                              className="h-9 flex-1 rounded-xl border border-white/10 bg-[#0b1224] px-3 text-xs outline-none focus:ring-2 focus:ring-blue-500/30"
                            />
                            <button
                              onClick={() => editMutation.mutate({ order })}
                              disabled={editMutation.isPending}
                              className="flex h-9 items-center justify-center rounded-xl bg-sky-500/15 px-3 text-xs font-semibold text-sky-300 disabled:opacity-50"
                            >
                              {editMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : L('Update', 'تحديث')}
                            </button>
                            <button
                              onClick={() => { setEditingId(null); setEditAmount(''); }}
                              className="flex h-9 items-center justify-center rounded-xl border border-white/10 bg-white/0 px-3 text-xs font-semibold text-slate-300"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {canApprove && (
                            <button
                              onClick={() => setAcceptingOrder(order)}
                              disabled={isActioning}
                              className="flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 disabled:opacity-50"
                            >
                              {isActioning ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                              {L('Approve', 'موافقة')}
                            </button>
                          )}
                          {canReject && (
                            <button
                              onClick={() => { setActioningId(order.id); rejectMutation.mutate({ order }); }}
                              disabled={isActioning}
                              className="flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 disabled:opacity-50"
                            >
                              {isActioning ? <Loader2 className="h-3 w-3 animate-spin" /> : <XCircle className="h-3 w-3" />}
                              {L('Reject', 'رفض')}
                            </button>
                          )}
                          {canEdit && (
                            <button
                              onClick={() => { setEditingId(order.id); setEditAmount(String(order.amount)); }}
                              className="rounded-full border border-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300"
                            >
                              {L('Edit', 'تعديل')}
                            </button>
                          )}
                        </div>
                      )
                    ) : order.workflow_status === 'approved' ? (
                      orderCashLinkMap.has(order.id) ? (
                        <button
                          onClick={() => setLinkingOrder(order)}
                          className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
                        >
                          ✓ {cashAccountNameMap.get(orderCashLinkMap.get(order.id)!.accountId) || L('Linked', 'مرتبط')}
                        </button>
                      ) : (
                        <button
                          onClick={() => setLinkingOrder(order)}
                          className="flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/20"
                        >
                          💰 {L('Link to Cash Account', 'ربط بحساب نقدي')}
                        </button>
                      )
                    ) : undefined;

                    return (
                      <PhasedClientOrderCard
                        key={order.id}
                        orderId={order.id}
                        parentQarAmount={order.amount}
                        sendCurrency={order.send_currency || 'QAR'}
                        receiveCurrency={order.receive_currency || 'EGP'}
                        workflowStatus={order.workflow_status}
                        lang={lang}
                        createdAt={order.created_at}
                        note={order.note}
                        sequenceNumber={orderSequence.get(`live:${order.id}`)}
                        actions={phasedActions}
                      />
                    );
                  }

                  // ── NON-PHASED ORDER: default mobile card ──
                  const statusTone = {
                    pending_customer_approval: {
                      card: 'border-amber-500/18 bg-[#0d1730] shadow-[0_0_0_1px_rgba(245,158,11,0.08)]',
                      badge: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
                      amount: 'text-amber-300',
                    },
                    pending_merchant_approval: {
                      card: 'border-sky-500/18 bg-[#0d1730] shadow-[0_0_0_1px_rgba(59,130,246,0.08)]',
                      badge: 'border-sky-500/30 bg-sky-500/10 text-sky-400',
                      amount: 'text-sky-300',
                    },
                    approved: {
                      card: 'border-emerald-500/18 bg-[#0d1730] shadow-[0_0_0_1px_rgba(16,185,129,0.08)]',
                      badge: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
                      amount: 'text-emerald-400',
                    },
                    rejected: {
                      card: 'border-rose-500/18 bg-[#0d1730] shadow-[0_0_0_1px_rgba(244,63,94,0.08)]',
                      badge: 'border-rose-500/30 bg-rose-500/10 text-rose-400',
                      amount: 'text-rose-400',
                    },
                    cancelled: {
                      card: 'border-slate-500/18 bg-[#0d1730] shadow-[0_0_0_1px_rgba(148,163,184,0.08)]',
                      badge: 'border-slate-500/25 bg-slate-500/10 text-slate-300',
                      amount: 'text-slate-300',
                    },
                  }[order.workflow_status || 'cancelled'] || {
                    card: 'border-slate-500/18 bg-[#0d1730] shadow-[0_0_0_1px_rgba(148,163,184,0.08)]',
                    badge: 'border-slate-500/25 bg-slate-500/10 text-slate-300',
                    amount: 'text-slate-300',
                  };
                  const statusLabel = getLocalizedWorkflowStatusLabel(order.workflow_status, lang);
                  const fxRateLabel = order.fx_rate != null ? formatCustomerNumber(displayQarEgpRate(order.fx_rate, order.created_at), lang, 2) : '—';
                  const sendAmountLabel = formatCustomerNumber(order.amount, lang, 0);
                  const receiveAmountLabel = deliveredAmount != null
                    ? formatCustomerNumber(deliveredAmount, lang, 0)
                    : '—';
                  const sendCurrencyLabel = currencyLabel(order.send_currency);
                  const receiveCurrencyLabel = currencyLabel(order.receive_currency);
                  const dateLabel = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', {
                    year: 'numeric',
                    month: 'long',
                    day: 'numeric',
                  }).format(new Date(order.created_at));
                  const approvalBadge =
                    order.workflow_status === 'approved'
                      ? <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/15 text-[11px] leading-none text-emerald-400">✓</span>
                      : null;

                  const cardKind = {
                    pending_customer_approval: 'warn',
                    pending_merchant_approval: 'pend',
                    approved: 'paid',
                    rejected: 'rej',
                    cancelled: 'canc',
                  }[order.workflow_status || 'cancelled'] || 'canc';
                  const tagTone = {
                    pending_customer_approval: 'warn',
                    pending_merchant_approval: 'blue',
                    approved: 'ok',
                    rejected: 'bad',
                    cancelled: 'grey',
                  }[order.workflow_status || 'cancelled'] || 'grey';
                  const seq = orderSequence.get(`live:${order.id}`);
                  const openHistory = async () => {
                    try {
                      const history = await getOrderHistory(order.id);
                      setOrderHistory(history);
                      setSelectedOrderForHistory(order);
                      setShowOrderHistory(true);
                    } catch (e) {
                      toast.error(L('Failed to load history', 'فشل في تحميل السجل'));
                    }
                  };

                  return (
                    <div key={order.id} className="space-y-2">
                    <div className={cn('co-card', cardKind)}>
                      <div className="co-card-top">
                        {seq != null && <span className="co-no">#{seq}</span>}
                        <span className="co-date">{dateLabel}</span>
                        <span className={cn('co-tag', tagTone)}>{approvalBadge ? '✓ ' : ''}{statusLabel}</span>
                      </div>

                      <div className="co-card-mid">
                        <div className="co-amt-col">
                          <div className="k">{L('Received', 'المستلم')}</div>
                          <div className="co-amt"><small>{sendCurrencyLabel}</small><b>{sendAmountLabel}</b></div>
                        </div>
                        <div className="co-amt-col end">
                          <div className="k">{L('Sent', 'المرسل')}</div>
                          <div className="co-amt"><small>{receiveCurrencyLabel}</small><b>{receiveAmountLabel}</b></div>
                        </div>
                      </div>
                      <div className="co-rate-row">
                        <span className="co-rate">1 {sendCurrencyLabel} = <b>{fxRateLabel}</b> {receiveCurrencyLabel}</span>
                      </div>

                      {(canApprove || canReject || canEdit) && (
                        <div className="co-acts">
                          {isEditing ? (
                            <>
                              <label className="co-lbl">{L('New amount', 'المبلغ الجديد')}</label>
                              <div className="co-edit">
                                <input type="number" value={editAmount} onChange={e => setEditAmount(e.target.value)} placeholder={String(order.amount)} />
                                <button type="button" className="co-btn link" onClick={() => editMutation.mutate({ order })} disabled={editMutation.isPending}>
                                  {editMutation.isPending ? <Loader2 className="animate-spin" /> : L('Update', 'تحديث')}
                                </button>
                                <button type="button" className="co-btn" onClick={() => { setEditingId(null); setEditAmount(''); }} aria-label={L('Cancel', 'إلغاء')}><X /></button>
                              </div>
                            </>
                          ) : (
                            <>
                              {canApprove && (
                                <button type="button" className="co-btn ok" onClick={() => setAcceptingOrder(order)} disabled={isActioning}>
                                  {isActioning ? <Loader2 className="animate-spin" /> : <Check />}
                                  {L('Approve', 'موافقة')}
                                </button>
                              )}
                              {canReject && (
                                <button type="button" className="co-btn bad" onClick={() => { setActioningId(order.id); rejectMutation.mutate({ order }); }} disabled={isActioning}>
                                  {isActioning ? <Loader2 className="animate-spin" /> : <XCircle />}
                                  {L('Reject', 'رفض')}
                                </button>
                              )}
                              {canEdit && (
                                <button type="button" className="co-btn" onClick={() => { setEditingId(order.id); setEditAmount(String(order.amount)); }}>
                                  {L('Edit', 'تعديل')}
                                </button>
                              )}
                              {order.revision_no > 1 && (
                                <button type="button" className="co-btn" onClick={openHistory}>{L('History', 'السجل')}</button>
                              )}
                            </>
                          )}
                        </div>
                      )}

                      {order.workflow_status === 'approved' && (
                        <div className="co-acts">
                          <button type="button" className="co-btn link wide" onClick={e => { e.stopPropagation(); setVerifyingOrder(order); }}>
                            ✓ {L('Verify Receipt & Amount', 'تحقق من الاستلام والمبلغ')}
                          </button>
                          {orderCashLinkMap.has(order.id) ? (
                            <button type="button" className="co-btn ok wide" onClick={e => { e.stopPropagation(); setLinkingOrder(order); }}>
                              ✓ {cashAccountNameMap.get(orderCashLinkMap.get(order.id)!.accountId) || L('Linked', 'مرتبط')}
                            </button>
                          ) : (
                            <button type="button" className="co-btn link wide" onClick={e => { e.stopPropagation(); setLinkingOrder(order); }}>
                              💰 {L('Link to Cash Account', 'ربط بحساب نقدي')}
                            </button>
                          )}
                          <OrderRetractControls order={order} role="customer" variant="co" onDone={() => qc.invalidateQueries({ queryKey: ['c-orders', userId] })} />
                        </div>
                      )}
                    </div>
                    {/* Parent order fulfillment card — realtime subscription handled inside hook (Req 6.1, 6.6, 6.7) */}
                    <ParentOrderCard parentOrderId={order.id} parentQarAmount={order.amount} fulfillmentMode={order.fulfillment_mode} />
                    </div>
                  );
                }

                return (
                  <div key={order.id} className="space-y-2">
                  {order.fulfillment_mode === 'phased' ? (
                    <PhasedClientOrderCard
                      orderId={order.id}
                      parentQarAmount={order.amount}
                      sendCurrency={order.send_currency || 'QAR'}
                      receiveCurrency={order.receive_currency || 'EGP'}
                      workflowStatus={order.workflow_status}
                      lang={lang}
                      createdAt={order.created_at}
                      note={order.note}
                      sequenceNumber={orderSequence.get(`live:${order.id}`)}
                      actions={(canApprove || canReject || canEdit) ? (
                        isEditing ? (
                          <div className="space-y-2">
                            <label className="block text-xs font-medium text-muted-foreground">{L('New amount', 'المبلغ الجديد')}</label>
                            <div className="flex gap-2">
                              <input
                                type="number"
                                value={editAmount}
                                onChange={e => setEditAmount(e.target.value)}
                                placeholder={String(order.amount)}
                                className="h-9 flex-1 rounded-lg border border-border/50 bg-card px-3 text-sm outline-none focus:ring-2 focus:ring-primary/30"
                              />
                              <button
                                onClick={() => editMutation.mutate({ order })}
                                disabled={editMutation.isPending}
                                className="rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                              >
                                {editMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : L('Update', 'تحديث')}
                              </button>
                              <button
                                onClick={() => { setEditingId(null); setEditAmount(''); }}
                                className="rounded-lg border border-border/50 px-4 text-sm font-semibold hover:bg-muted"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            {canApprove && (
                              <button
                                onClick={() => setAcceptingOrder(order)}
                                disabled={isActioning}
                                className="flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-600 hover:bg-emerald-500/25 disabled:opacity-50"
                              >
                                {isActioning ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                                {L('Approve', 'موافقة')}
                              </button>
                            )}
                            {canReject && (
                              <button
                                onClick={() => { setActioningId(order.id); rejectMutation.mutate({ order }); }}
                                disabled={isActioning}
                                className="flex items-center gap-1.5 rounded-lg bg-red-500/15 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-500/25 disabled:opacity-50"
                              >
                                {isActioning ? <Loader2 className="h-3 w-3 animate-spin" /> : <XCircle className="h-3 w-3" />}
                                {L('Reject', 'رفض')}
                              </button>
                            )}
                            {canEdit && (
                              <button
                                onClick={() => { setEditingId(order.id); setEditAmount(String(order.amount)); }}
                                className="rounded-lg border border-border/50 px-3 py-2 text-xs font-semibold hover:bg-muted"
                              >
                                {L('Edit', 'تعديل')}
                              </button>
                            )}
                            {order.revision_no > 1 && (
                              <button
                                onClick={async () => {
                                  try {
                                    const history = await getOrderHistory(order.id);
                                    setOrderHistory(history);
                                    setSelectedOrderForHistory(order);
                                    setShowOrderHistory(true);
                                  } catch (e) {
                                    toast.error(L('Failed to load history', 'فشل في تحميل السجل'));
                                  }
                                }}
                                className="rounded-lg border border-border/50 px-3 py-2 text-xs font-semibold hover:bg-muted"
                              >
                                {L('History', 'السجل')}
                              </button>
                            )}
                          </div>
                        )
                      ) : order.workflow_status === 'approved' ? (
                        orderCashLinkMap.has(order.id) ? (
                          <button
                            onClick={() => setLinkingOrder(order)}
                            className="flex items-center gap-1.5 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-600 hover:bg-emerald-500/20"
                          >
                            ✓ {cashAccountNameMap.get(orderCashLinkMap.get(order.id)!.accountId) || L('Linked', 'مرتبط')}
                          </button>
                        ) : (
                          <button
                            onClick={() => setLinkingOrder(order)}
                            className="flex items-center gap-1.5 rounded-lg bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-600 hover:bg-sky-500/20"
                          >
                            💰 {L('Link to Cash Account', 'ربط بحساب نقدي')}
                          </button>
                        )
                      ) : undefined}
                    />
                  ) : (
                  <div className="overflow-hidden rounded-2xl border border-border/60 bg-card">
                    <div className="p-3 sm:p-4">
                      {/* Status Badge */}
                      <div className="mb-3 flex items-center gap-2">
                        <span className={cn('inline-block rounded-lg px-2.5 py-1 text-xs font-semibold', statusCfg.color)}>
                          {getLocalizedWorkflowStatusLabel(order.workflow_status, lang)}
                        </span>
                        {orderSequence.get(`live:${order.id}`) != null && (
                          <span className="inline-block rounded-lg border border-border/50 px-2.5 py-1 text-xs font-semibold text-muted-foreground">
                            #{orderSequence.get(`live:${order.id}`)}
                          </span>
                        )}
                      </div>

                      {/* Order Details - Clean Layout */}
                      <div className="space-y-3">
                        {/* Received & Delivered Row */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
                          <div className="space-y-1">
                            <div className="text-[10px] sm:text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                              {L('Received', 'المستلم')}
                            </div>
                            <div className="flex items-baseline gap-1.5">
                              <span className="text-xl sm:text-2xl font-bold">{formatCustomerNumber(order.amount, lang, 0)}</span>
                              <span className="text-xs font-semibold text-muted-foreground">{currencyLabel(order.send_currency)}</span>
                            </div>
                          </div>
                          <div className="space-y-1">
                            <div className="text-[10px] sm:text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                              {L('Delivered', 'المسلّم')}
                            </div>
                            <div className="flex items-baseline gap-1.5">
                              <span className="text-xl sm:text-2xl font-bold">
                                {deliveredAmount ? formatCustomerNumber(deliveredAmount, lang, 0) : '—'}
                              </span>
                              <span className="text-xs font-semibold text-muted-foreground">{currencyLabel(order.receive_currency)}</span>
                            </div>
                          </div>
                        </div>

                        {/* FX Rate & Date Row */}
                        {order.fx_rate && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3 rounded-lg bg-muted/30 px-2.5 sm:px-3 py-2">
                            <div className="space-y-0.5">
                              <div className="text-[9px] sm:text-[10px] font-medium uppercase text-muted-foreground">{L('FX Rate', 'سعر الصرف')}</div>
                              <div className="text-xs sm:text-sm font-semibold">1 {currencyLabel(order.send_currency)} = {formatCustomerNumber(displayQarEgpRate(order.fx_rate, order.created_at), lang, 2)} {currencyLabel(order.receive_currency)}</div>
                            </div>
                            <div className="space-y-0.5 sm:text-right">
                              <div className="text-[9px] sm:text-[10px] font-medium uppercase text-muted-foreground">{L('Date', 'التاريخ')}</div>
                              <div className="text-xs sm:text-sm font-semibold">{new Date(order.created_at).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US')}</div>
                            </div>
                          </div>
                        )}

                        {/* Note & Revision */}
                        {(order.note || order.revision_no > 1) && (
                          <div className="space-y-1">
                            {order.note && <div className="text-xs text-muted-foreground italic">💬 {order.note}</div>}
                            {order.revision_no > 1 && (
                              <div className="text-xs text-amber-600">🔄 {L('Revision', 'الإصدار')} {order.revision_no}</div>
                            )}
                          </div>
                        )}
                      </div>

                      {(canApprove || canReject || canEdit) && (
                        <div className="mt-4 pt-4 border-t border-border/30">
                          {isEditing ? (
                            <div className="space-y-2">
                              <label className="block text-xs font-medium text-muted-foreground">{L('New amount', 'المبلغ الجديد')}</label>
                              <div className="flex gap-2">
                                <input
                                  type="number"
                                  value={editAmount}
                                  onChange={e => setEditAmount(e.target.value)}
                                  placeholder={String(order.amount)}
                                  className="h-9 flex-1 rounded-lg border border-border/50 bg-card px-3 text-sm outline-none focus:ring-2 focus:ring-primary/30"
                                />
                                <button
                                  onClick={() => editMutation.mutate({ order })}
                                  disabled={editMutation.isPending}
                                  className="rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                                >
                                  {editMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : L('Update', 'تحديث')}
                                </button>
                                <button
                                  onClick={() => { setEditingId(null); setEditAmount(''); }}
                                  className="rounded-lg border border-border/50 px-4 text-sm font-semibold hover:bg-muted"
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-2">
                              {canApprove && (
                                <button
                                  onClick={() => setAcceptingOrder(order)}
                                  disabled={isActioning}
                                  className="flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-600 hover:bg-emerald-500/25 disabled:opacity-50"
                                >
                                  {isActioning ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                                  {L('Approve', 'موافقة')}
                                </button>
                              )}
                              {canReject && (
                                <button
                                  onClick={() => { setActioningId(order.id); rejectMutation.mutate({ order }); }}
                                  disabled={isActioning}
                                  className="flex items-center gap-1.5 rounded-lg bg-red-500/15 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-500/25 disabled:opacity-50"
                                >
                                  {isActioning ? <Loader2 className="h-3 w-3 animate-spin" /> : <XCircle className="h-3 w-3" />}
                                  {L('Reject', 'رفض')}
                                </button>
                              )}
                              {canEdit && (
                                <button
                                  onClick={() => { setEditingId(order.id); setEditAmount(String(order.amount)); }}
                                  className="rounded-lg border border-border/50 px-3 py-2 text-xs font-semibold hover:bg-muted"
                                >
                                  {L('Edit', 'تعديل')}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                      {/* Link to Cash — shown on approved orders */}
                      {order.workflow_status === 'approved' && order.fx_rate && (
                        <div className="mt-3 pt-3 border-t border-border/30">
                          {orderCashLinkMap.has(order.id) ? (
                            <button
                              onClick={() => setLinkingOrder(order)}
                              className="flex items-center gap-1.5 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-600 hover:bg-emerald-500/20"
                            >
                              ✓ {cashAccountNameMap.get(orderCashLinkMap.get(order.id)!.accountId) || L('Linked', 'مرتبط')}
                            </button>
                          ) : (
                            <button
                              onClick={() => setLinkingOrder(order)}
                              className="flex items-center gap-1.5 rounded-lg bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-600 hover:bg-sky-500/20"
                            >
                              💰 {L('Link to Cash Account', 'ربط بحساب نقدي')}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* Historical EGP-side order records the merchant kept before the
          portal order workflow — same USDT-free data /c/loan used to show,
          now folded into "My Orders". Title is date + EGP amount; the QAR
          total sits underneath, plus a repayment progress bar for loaned
          orders — no counterparty, no exchange badge. */}
      {filteredHistoryOrders.length > 0 && (
        <div className="px-4 space-y-2">
          {isMobile ? (
            <div className="co-rec-h"><Clock /><h3>{L('Recent orders', 'الطلبات الأخيرة')}</h3><span className="co-rec-line" /></div>
          ) : (
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {L('Order History', 'سجل الطلبات')}
            </h3>
          )}

          {!isMobile && (
            <>
          {/* KPI bar — same tile styling as the merchant Orders page's own
              COUNT/VOLUME/NET P&L row. Top row is scoped to the selected
              month; bottom row is running debt/payment totals across all
              statements, so it isn't reset by the month filter. A CSS grid
              (not flex+nowrap) so long localized values wrap instead of
              overflowing the tile. */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(92px, 1fr))', gap: 6, marginBottom: 4 }}>
            {[
              { label: L('Count', 'العدد'), value: String(historyKpi.count) },
              { label: L('Volume (EGP)', 'الحجم (جنيه)'), value: Math.round(historyKpi.volumeEgp).toLocaleString() },
              { label: L('Total (QAR)', 'الإجمالي (ريال)'), value: Math.round(historyKpi.totalQar).toLocaleString() },
            ].map(k => (
              <div key={k.label} style={{
                minWidth: 0, boxSizing: 'border-box',
                padding: '6px 8px',
                background: 'color-mix(in srgb, var(--brand) 5%, transparent)',
                border: '1px solid color-mix(in srgb, var(--brand) 14%, transparent)',
                borderRadius: 8,
              }}>
                <div style={{ fontSize: 8, color: 'var(--muted)', fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k.label}</div>
                <div className="mono" style={{ fontSize: 12, fontWeight: 800, overflowWrap: 'anywhere' }}>{k.value}</div>
              </div>
            ))}
          </div>
          {!hasLoans && filteredHistoryOrders.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(92px, 1fr))', gap: 6, marginBottom: 4 }}>
              {[
                { label: L('Avg QAR → EGP', 'متوسط ريال → جنيه'), value: historyKpi.shownAvgRate != null ? historyKpi.shownAvgRate.toFixed(2) : '—', color: 'var(--brand)' },
                { label: L('Best rate', 'أفضل سعر'), value: salesKpi.bestRate != null ? salesKpi.bestRate.toFixed(2) : '—', color: 'var(--good)' },
                { label: L('Lowest rate', 'أقل سعر'), value: salesKpi.lowestRate != null ? salesKpi.lowestRate.toFixed(2) : '—' },
                { label: `${L('Avg order', 'متوسط الطلب')} (EGP)`, value: salesKpi.avgOrderEgp != null ? Math.round(salesKpi.avgOrderEgp).toLocaleString() : '—' },
                { label: `${L('Largest order', 'أكبر طلب')} (EGP)`, value: salesKpi.largestOrderEgp != null ? Math.round(salesKpi.largestOrderEgp).toLocaleString() : '—' },
                {
                  label: L('Last order', 'آخر طلب'),
                  value: salesKpi.lastOrderDate != null
                    ? new Date(salesKpi.lastOrderDate).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US', { month: 'short', day: 'numeric' })
                    : '—',
                },
              ].map(k => (
                <div key={k.label} style={{
                  minWidth: 0, boxSizing: 'border-box',
                  padding: '6px 8px',
                  background: 'color-mix(in srgb, var(--good) 5%, transparent)',
                  border: '1px solid color-mix(in srgb, var(--good) 14%, transparent)',
                  borderRadius: 8,
                }}>
                  <div style={{ fontSize: 8, color: 'var(--muted)', fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k.label}</div>
                  <div className="mono" style={{ fontSize: 12, fontWeight: 800, overflowWrap: 'anywhere', color: k.color || 'var(--fg)' }}>{k.value}</div>
                </div>
              ))}
            </div>
          )}

          {hasLoans && (
            <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(92px, 1fr))', gap: 6, marginBottom: 4 }}>
            {[
              { label: `${L('Total Debt', 'إجمالي المديونية')} (${debtKpi.currency})${debtKpi.asOf ? ` · ${asOfDayLabel}` : ''}`, value: Math.round(debtKpi.totalDebt).toLocaleString() },
              { label: `${L('Paid', 'المدفوع')} (${debtKpi.currency})`, value: Math.round(debtKpi.totalPaid).toLocaleString(), color: 'var(--good)' },
              { label: `${L('Outstanding', 'المتبقي')} (${debtKpi.currency})${debtKpi.asOf ? ` · ${asOfDayLabel}` : ''}`, value: Math.round(debtKpi.outstanding).toLocaleString(), color: debtKpi.outstanding > 0 ? 'var(--warn)' : 'var(--good)' },
            ].map(k => (
              <div key={k.label} style={{
                minWidth: 0, boxSizing: 'border-box',
                padding: '6px 8px',
                background: 'color-mix(in srgb, var(--warn) 5%, transparent)',
                border: '1px solid color-mix(in srgb, var(--warn) 14%, transparent)',
                borderRadius: 8,
              }}>
                <div style={{ fontSize: 8, color: 'var(--muted)', fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k.label}</div>
                <div className="mono" style={{ fontSize: 12, fontWeight: 800, overflowWrap: 'anywhere', color: k.color || 'var(--fg)' }}>{k.value}</div>
              </div>
            ))}
          </div>

          {balanceData.accounts.length > 0 && (
            <button
              type="button"
              onClick={() => setBalanceShareOpen(true)}
              className="inline-flex w-fit items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-xs font-semibold text-emerald-600 transition-colors hover:bg-emerald-500/10"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
              {L('Share balance', 'مشاركة الرصيد')}
            </button>
          )}

          {/* Repayment progress — a bar reads faster than another number,
              and pairing "this month" with "all time" shows whether the
              buyer is catching up or falling behind on the running total. */}
          <div style={{ display: 'grid', gap: 8, marginBottom: 4 }}>
            {[
              { label: repaidPeriodLabel, pct: repaymentProgress.monthPct },
              { label: repaidAccountLabel, pct: repaymentProgress.allPct },
            ].map(row => (
              <div key={row.label} style={{
                padding: '8px 10px', borderRadius: 8,
                background: 'color-mix(in srgb, var(--brand) 4%, transparent)',
                border: '1px solid color-mix(in srgb, var(--brand) 12%, transparent)',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 5 }}>
                  <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--muted)' }}>{row.label}</span>
                  <span className="mono" style={{ fontSize: 12, fontWeight: 800, color: row.pct == null ? 'var(--muted)' : row.pct >= 100 ? 'var(--good)' : 'var(--warn)' }}>
                    {row.pct != null ? `${row.pct}%` : '—'}
                  </span>
                </div>
                <div className="prog" style={{ height: 7, maxWidth: 'none' }}>
                  <span style={{ width: `${row.pct ?? 0}%`, background: row.pct != null && row.pct >= 100 ? 'var(--good)' : 'var(--warn)' }} />
                </div>
              </div>
            ))}
          </div>

          {/* Two quick-read tiles alongside the bars: how many orders are
              fully closed out (this month), and the typical order size —
              context the raw totals above don't give at a glance. */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 6, marginBottom: 4 }}>
            <div style={{
              minWidth: 0, boxSizing: 'border-box', padding: '6px 8px',
              background: 'color-mix(in srgb, var(--good) 5%, transparent)',
              border: '1px solid color-mix(in srgb, var(--good) 14%, transparent)',
              borderRadius: 8,
            }}>
              <div style={{ fontSize: 8, color: 'var(--muted)', fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 2 }}>
                {L('Orders Settled (Month)', 'الطلبات المسددة (الشهر)')}
              </div>
              <div className="mono" style={{ fontSize: 12, fontWeight: 800 }}>
                {repaymentProgress.monthSettledCount} / {repaymentProgress.monthLoanedCount}
              </div>
            </div>
            <div style={{
              minWidth: 0, boxSizing: 'border-box', padding: '6px 8px',
              background: 'color-mix(in srgb, var(--good) 5%, transparent)',
              border: '1px solid color-mix(in srgb, var(--good) 14%, transparent)',
              borderRadius: 8,
            }}>
              <div style={{ fontSize: 8, color: 'var(--muted)', fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 2 }}>
                {L('Orders Settled (All Time)', 'الطلبات المسددة (إجمالي)')}
              </div>
              <div className="mono" style={{ fontSize: 12, fontWeight: 800 }}>
                {repaymentProgress.allSettledCount} / {repaymentProgress.allLoanedCount}
              </div>
            </div>
          </div>
            </>
          )}
            </>
          )}

          {isMobile ? (
            <div>
              {filteredHistoryOrders.map((o, i) => {
                const settledPct = o.loanAmount ? Math.min(100, Math.round(((o.loanPaid ?? 0) / o.loanAmount) * 100)) : null;
                const histKind = o.emergency ? 'emerg' : o.loaned ? (o.settled ? 'paid' : 'warn') : 'paid';
                const histSeq = orderSequence.get(`hist:${o.key}`);
                const histRate = o.qarToEgpRate != null && o.qarToEgpRate > 0 ? displayQarEgpRate(o.qarToEgpRate, o.date) : null;
                const qarTotal = o.loanAmount != null && o.loanCurrency === 'QAR' ? o.loanAmount
                  : o.sale && o.currency === 'EGP' && o.qarToEgpRate && o.qarToEgpRate > 0 ? o.totalAmount / o.qarToEgpRate : null;
                const statusKind: 'done' | 'part' | 'open' = !o.loaned || o.settled ? 'done' : (o.loanPaid ?? 0) > 0 ? 'part' : 'open';
                const rowKey = `${o.key}-${i}`;
                const isOpen = openRows.has(rowKey);
                const when = new Date(o.date);
                const dateText = when.toLocaleDateString(lang === 'ar' ? 'ar-u-nu-latn' : 'en-US', { year: 'numeric', month: 'long', day: 'numeric' });
                const timeText = when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
                const remaining = o.loanAmount != null ? Math.max(0, o.loanAmount - (o.loanPaid ?? 0)) : null;
                return (
                  <div key={rowKey} className={cn('co-row', histKind)}>
                    <div className="co-row-main">
                      <div className="co-r-id">
                        <span className="co-r-ic"><FileText strokeWidth={1.9} /></span>
                        <div>
                          {histSeq != null && <span className="co-r-no">#{histSeq}</span>}
                        </div>
                      </div>
                      <div className="co-r-dt">
                        <span><CalendarDays />{dateText}</span>
                        <span><Clock />{timeText}</span>
                        {histRate != null && <span className="co-r-rate"><Coins />{L('QAR', 'ريال')} {lang === 'ar' ? '←' : '→'} {L('EGP', 'جنيه')} <b>{histRate.toFixed(2)}</b></span>}
                      </div>
                      <div className="co-r-amt">
                        <div><small>{o.currency}</small><b>{Math.round(o.totalAmount).toLocaleString('en-US')}</b></div>
                        <span>{qarTotal != null ? <>{L('QAR', 'ريال')} <b>{Math.round(qarTotal).toLocaleString('en-US')}</b></> : L('Amount', 'المبلغ')}</span>
                      </div>
                      <div className="co-r-st">
                        {statusKind === 'done' && <span className="co-pill"><CheckCircle2 />{L('Completed', 'مكتمل')}</span>}
                        {statusKind === 'part' && <span className="co-pill warn"><Clock />{L('Partially paid', 'مسدد جزئياً')}</span>}
                        {statusKind === 'open' && <span className="co-pill warn"><Clock />{L('Unpaid', 'غير مسدد')}</span>}
                        {o.emergency && <span className="co-pill bad">🚨 {L('Emergency', 'طوارئ')}</span>}
                        <button type="button" className={cn('co-r-chev', isOpen && 'open')} onClick={() => toggleRow(rowKey)} aria-expanded={isOpen} aria-label={L('Details', 'التفاصيل')}><ChevronLeft /></button>
                      </div>
                    </div>
                    {o.loaned && o.loanAmount != null && (
                      <div className="co-r-bar">
                        <span className="co-r-lbl"><i className={o.settled ? 'g' : 'a'} />{L('Repaid', 'المسدد')}</span>
                        <div className="co-track"><i className={o.settled ? 'g' : 'a'} style={{ width: `${settledPct ?? 0}%` }} /></div>
                        <span className="co-r-pct">{settledPct ?? 0}%</span>
                      </div>
                    )}
                    {isOpen && (
                      <div className="co-r-more">
                        {o.loanAmount != null && <div><span>{L('Order total', 'إجمالي الطلب')} ({o.loanCurrency})</span><b>{Math.round(o.loanAmount).toLocaleString('en-US')}</b></div>}
                        {o.loanPaid != null && <div><span>{L('Paid', 'المدفوع')}</span><b>{Math.round(o.loanPaid).toLocaleString('en-US')}</b></div>}
                        {remaining != null && <div><span>{L('Remaining', 'المتبقي')}</span><b>{Math.round(remaining).toLocaleString('en-US')}</b></div>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="tableWrap">
              <table>
                <thead>
                  <tr>
                    <th className="r">#</th>
                    <th>{L('Date', 'التاريخ')}</th>
                    <th className="r">{L('Total (EGP)', 'الإجمالي (جنيه)')}</th>
                    <th className="r">{L('QAR → EGP', 'ريال → جنيه')}</th>
                    {hasLoans && <th>{L('Repayment', 'السداد')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {filteredHistoryOrders.map((o, i) => {
                    const settledPct = o.loanAmount ? Math.min(100, Math.round(((o.loanPaid ?? 0) / o.loanAmount) * 100)) : null;
                    return (
                      <tr key={`${o.key}-${i}`}>
                        <td className="mono r" style={{ whiteSpace: 'nowrap', color: 'var(--muted)' }}>
                          {orderSequence.get(`hist:${o.key}`) ?? '—'}
                        </td>
                        <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                          {new Date(o.date).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
                        </td>
                        <td className="mono r" style={{ whiteSpace: 'nowrap' }}>
                          {Math.round(o.totalAmount).toLocaleString()} {o.currency}
                        </td>
                        <td className="mono r" style={{ whiteSpace: 'nowrap' }}>
                          {o.qarToEgpRate != null && o.qarToEgpRate > 0 ? displayQarEgpRate(o.qarToEgpRate, o.date).toFixed(2) : '—'}
                        </td>
                        {hasLoans && (
                          <td>
                            {o.loaned && o.loanAmount != null && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 170 }}>
                                <div style={{ flex: 1 }}>
                                  <div className="prog" style={{ height: 7, maxWidth: 'none' }}>
                                    <span style={{ width: `${settledPct ?? 0}%`, background: o.settled ? 'var(--good)' : 'var(--warn)' }} />
                                  </div>
                                </div>
                                <span
                                  className="mono"
                                  style={{
                                    flexShrink: 0, fontSize: 11, fontWeight: 800, padding: '3px 8px', borderRadius: 999,
                                    color: o.settled ? 'var(--good)' : 'var(--warn)',
                                    background: o.settled ? 'color-mix(in srgb, var(--good) 12%, transparent)' : 'color-mix(in srgb, var(--warn) 12%, transparent)',
                                  }}
                                >
                                  {settledPct ?? 0}%
                                </span>
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* AcceptOrderModal — forces cash account selection/creation before approval */}
      {acceptingOrder && (
        <AcceptOrderModal
          orderId={acceptingOrder.id}
          receiveCurrency={acceptingOrder.receive_currency ?? 'EGP'}
          egpAmount={acceptingOrder.fx_rate ? acceptingOrder.amount * acceptingOrder.fx_rate : null}
          lang={lang}
          onClose={() => setAcceptingOrder(null)}
          onSuccess={() => {
            setAcceptingOrder(null);
            qc.invalidateQueries({ queryKey: ['c-orders', userId] });
          qc.invalidateQueries({ queryKey: statementKey('sales', userId) });
          qc.invalidateQueries({ queryKey: statementKey('plain', userId) });
          }}
        />
      )}

      {/* LinkCashModal — assign received EGP to a cash account on approved orders */}
      {linkingOrder && (
        <LinkCashModal
          orderId={linkingOrder.id}
          egpAmount={deliveredEgpMap.get(linkingOrder.id) ?? (linkingOrder.fx_rate ? Math.round(linkingOrder.amount * linkingOrder.fx_rate) : 0)}
          receiveCurrency={linkingOrder.receive_currency ?? 'EGP'}
          lang={lang}
          onClose={() => setLinkingOrder(null)}
        />
      )}

      {showOrderFilter && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm" onClick={() => setShowOrderFilter(false)}>
          <div className="w-full max-w-md rounded-t-2xl bg-background p-5 pb-8 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <p className="font-bold text-sm">🔎 {L('Filter Orders', 'تصفية الطلبات')}</p>
              <button onClick={() => setShowOrderFilter(false)} className="rounded-full p-1.5 hover:bg-muted"><X className="h-4 w-4" /></button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">{L('Day', 'اليوم')}</label>
              <div className="flex gap-1.5">
                {([
                  { label: L('Today', 'اليوم'), days: 0 },
                  { label: L('Yesterday', 'أمس'), days: 1 },
                ] as const).map(preset => {
                  const key = localDayKey(Date.now() - preset.days * 86400000);
                  return (
                    <button
                      key={preset.label}
                      onClick={() => { setOrderFilterDay(key); setOrderFilterTo(''); setOrderFilterOn(true); setShowOrderFilter(false); }}
                      className={`flex-1 h-9 rounded-xl border text-xs font-semibold transition-colors ${
                        orderFilterDay === key ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border/50 bg-card hover:border-primary/40'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <Popover>
                <PopoverTrigger asChild>
                  <button className="h-11 w-full rounded-xl border border-border/50 bg-card px-3 text-sm font-medium flex items-center justify-between hover:border-primary/40 transition-colors">
                    <span className="text-muted-foreground">{orderFilterDay ? new Date(orderFilterDay + 'T00:00').toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : L('Pick a date', 'اختر تاريخاً')}</span>
                    <CalendarIcon className="h-4 w-4 text-muted-foreground" />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0 bg-card border-border/50" align="start">
                  <Calendar
                    mode="single"
                    selected={orderFilterDay ? new Date(orderFilterDay + 'T00:00') : undefined}
                    onSelect={(date) => {
                      if (date) {
                        const year = date.getFullYear();
                        const month = String(date.getMonth() + 1).padStart(2, '0');
                        const day = String(date.getDate()).padStart(2, '0');
                        setOrderFilterDay(`${year}-${month}-${day}`);
                        setOrderFilterTo('');
                      }
                    }}
                    disabled={(date) => date > new Date()}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">{L('Amount range', 'نطاق المبلغ')}</label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  inputMode="decimal"
                  value={orderFilterMinAmount}
                  onChange={e => setOrderFilterMinAmount(e.target.value)}
                  placeholder={L('Min', 'الأدنى')}
                  className="h-11 w-full rounded-xl border border-border/50 bg-card px-3 text-sm outline-none focus:ring-2 focus:ring-primary/30"
                />
                <input
                  inputMode="decimal"
                  value={orderFilterMaxAmount}
                  onChange={e => setOrderFilterMaxAmount(e.target.value)}
                  placeholder={L('Max', 'الأعلى')}
                  className="h-11 w-full rounded-xl border border-border/50 bg-card px-3 text-sm outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => { setOrderFilterDay(''); setOrderFilterTo(''); setOrderFilterMinAmount(''); setOrderFilterMaxAmount(''); setOrderFilterOn(false); }}
                className="flex-1 h-11 rounded-xl border border-border/50 text-sm font-semibold hover:bg-muted"
              >
                {L('Clear', 'مسح')}
              </button>
              <button
                onClick={() => { if (hasOrderFilterCriteria) { setOrderFilterOn(true); setShowOrderFilter(false); } }}
                disabled={!hasOrderFilterCriteria}
                className="flex-1 h-11 rounded-xl bg-primary text-sm font-bold text-primary-foreground disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {L('Yes', 'نعم')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Order History Modal */}
      {showOrderHistory && orderHistory.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm" onClick={() => setShowOrderHistory(false)}>
          <div className="w-full max-w-md max-h-[90dvh] rounded-t-2xl bg-background flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-border/30 p-4">
              <p className="font-bold text-sm">🔄 {L('Order History', 'سجل الطلب')}</p>
              <button onClick={() => setShowOrderHistory(false)} className="rounded-full p-1.5 hover:bg-muted"><X className="h-4 w-4" /></button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-3 p-4">
              {orderHistory.map((order, idx) => (
                <div key={order.id} className="rounded-xl border border-border/50 bg-card p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-muted-foreground">
                      {idx === orderHistory.length - 1 ? L('Original', 'الأصلي') : `${L('Revision', 'الإصدار')} ${order.revision_no}`}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {new Date(order.created_at).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US', { month: 'short', day: 'numeric', year: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <div>
                      <div className="text-[10px] text-muted-foreground">{L('Amount', 'المبلغ')}</div>
                      <div className="font-bold">{formatCustomerNumber(order.amount, lang, 0)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">{L('Rate', 'السعر')}</div>
                      <div className="font-bold">{order.fx_rate ? formatCustomerNumber(displayQarEgpRate(order.fx_rate, order.created_at), lang, 2) : '—'}</div>
                    </div>
                  </div>
                  {order.note && <div className="text-xs text-muted-foreground italic">💬 {order.note}</div>}
                  {idx < orderHistory.length - 1 && <div className="text-center text-[10px] text-muted-foreground pt-1 border-t border-border/30">↓</div>}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Order Verification Modal */}
      {verifyingOrder && (
        <OrderVerificationModal
          order={verifyingOrder}
          lang={lang}
          onClose={() => setVerifyingOrder(null)}
        />
      )}

      <LoanStatementSheet open={accountHistoryOpen} onOpenChange={setAccountHistoryOpen} lang={lang === 'ar' ? 'ar' : 'en'} statements={loanStatements} asOf={debtKpi.asOf} />
      <CustomerShareSheet
        open={balanceShareOpen}
        onOpenChange={setBalanceShareOpen}
        lang={lang === 'ar' ? 'ar' : 'en'}
        title={L('Balance card', 'بطاقة الرصيد')}
        filename="raseed-balance.png"
        html={balanceHtml}
        shareText={balanceShareText(balanceData, lang === 'ar' ? 'ar' : 'en')}
      />
    </div>
  );
}
