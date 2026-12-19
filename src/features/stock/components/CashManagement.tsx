import { resolveCustodyAccountRecipient } from '@/features/cash/custody-account-link';
import { editCashAccount } from '@/features/cash/edit-account';
import { CashOverview, type CashAccountAction } from '@/features/cash/CashOverview';
import { DefaultCashAccountsCard } from '@/features/cash/DefaultCashAccountsCard';
import { withDefaultCashAccount, type DefaultCashAccountKind } from '@/features/cash/default-accounts';
import { PeriodPicker } from '@/components/shared/PeriodPicker';
import { useState, useMemo, useEffect, useCallback, useRef, Fragment, type MutableRefObject, type ReactNode } from 'react';
import { ModernSelect } from '@/components/shared/ModernSelect';
import { CashFlowPanel } from './CashFlowPanel';
import { SharedCashCard } from '@/features/cash/SharedCashCard';
import { UsdtSettlementDialog } from '@/features/cash/UsdtSettlementDialog';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  uid, fmtTotal, fmtDate, fmtP, fmtU, num, computeFIFO,
  type TrackerState,
  type CashAccount, type CashAccountType, type CashCurrency,
  type CashLedgerEntry, type LedgerEntryType,
  type CustomerLoan, type LoanRepayment, type RepaymentMethod, type Customer, type Trade,
  getAccountBalance, getAllAccountBalances, deriveCashQAR, canSpendFromAccount, negativeAccountTag,
  getLoanRepaid, getLoanRemaining, customerNameVariants, resolveCustomerName,
} from '@/lib/tracker-helpers';
import { useT, type TranslationKey } from '@/lib/i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/features/auth/auth-context';
import { NetPositionView } from '@/features/net-position/components/NetPositionView';
import { useLoanPaymentClaims, type LoanPaymentClaim } from '@/hooks/useLoanPaymentClaims';
import { deleteCashAccountLedgerFromCloud, deleteCashAccountFromCloud } from '@/lib/cash-sync';
import { useCashCustodyRequests } from '@/hooks/useCashCustodyRequests';
import { planCustodyMirror } from '@/features/cash/custody-mirror';
import { useCustodyMirrorStatus } from '@/features/cash/useCustodyMirrorStatus';
import { normalizeCounterparties, type NormalizedCounterparty } from '@/lib/custody-relationships';
import { groupClosedLoansByMonth, isLoanClosed, loanMatchesQuery, monthKey } from '@/features/stock/utils/loanGrouping';
import {
  buildBuyerStatements, statementMatchesQuery, totalsByCurrency, groupPaymentsByDay, groupPayments,
  type StatementEntry, type BuyerStatement, type PaymentGroup,
} from '@/features/stock/utils/loanStatement';
import {
  buildReceivablesCsv, downloadTextFile, formatMoney,
} from '@/features/stock/utils/loanStatementExport';
import { statementLabels } from '@/features/stock/utils/statementLabels';
import { extractFunctionErrorMessage } from '@/lib/edge-function-error';
import { deleteRepayment, editRepayment, withDerivedStatus } from '@/features/stock/utils/loanRepayments';
import { LoanStatementModal } from '@/features/stock/components/LoanStatementModal';
import { eventsFromEntries, findUnappliedClaims, type HistoryClaim } from '@/features/stock/utils/accountHistory';
import { acceptClaimAtomically, removeBatchRepayments } from '@/features/stock/utils/claimAcceptance';
import { findMatchingClaimBatch, findPaymentBatch, findPaymentRowsByRef } from '@/features/stock/utils/paymentBatches';
import { PublicStatementReport, type PublicStatement } from '@/features/stock/components/PublicStatementReport';
import { canonicalizeName } from '@/lib/text-normalize';
import { MOBILE_MODAL_PADDING, MOBILE_SHEET_MAX_HEIGHT, MOBILE_SHEET_PADDING, mobileSheetMaxHeight, safeAreaInset } from '@/lib/safe-area';
import { useMobileViewport } from '@/hooks/use-mobile-viewport';
import { EXPENSE_CATEGORIES } from '@/lib/trading/expense-categories';
import { ArrowLeftRight, Banknote, CheckCircle2, FileText, HandCoins, Landmark, ListChecks, Scale, Wallet } from 'lucide-react';
import { OrdersV2Card, OrdersV2Kpis, OrdersV2Months, OrdersV2SearchBar, OrdersV2Tabs, type V2Kpi, type V2MenuItem } from '@/features/orders/v2/OrdersV2';
import { avatarTone, initialOf } from '@/features/orders/v2/orders-v2-model';
import { useCashDesign, usesNewLayout } from '@/features/orders/v2/design';
import '@/styles/orders-v2.css';
import { BankSmsBalancesPanel, type SmsLinkTarget } from '@/features/bank-sms/BankSmsBalancesPanel';
import { isSmsReconcileEntry, officialBankName, planSmsReconciliation, smsLinkKey, SMS_LINK_RULE } from '@/features/bank-sms/links';
import { isSmsBalanceSupported } from '@/features/bank-sms/native';
import type { ParsedBalance } from '@/features/bank-sms/parser';
import { txTitle, type BankTransaction } from '@/features/bank-sms/transactions';

interface PublicStatementLink {
  id: string;
  customer_id: string;
  token: string;
  currency: string;
  created_at: string;
  revoked_at: string | null;
  customer_user_id: string | null;
}

interface ConnectedCustomer {
  customer_user_id: string;
  display_name: string;
}

// ── Icons (inline SVG helpers) ─────────────────────────────────────
// Two sizes only: 12px for identity icons (account type), 10px for action
// icons sitting inside buttons. Keeps the page's iconography compact.
const IconHand = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M18 11V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v0"/>
    <path d="M14 10V4a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v2"/>
    <path d="M10 10.5V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v8"/>
    <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>
  </svg>
);
const IconBank = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <line x1="3" y1="22" x2="21" y2="22"/><line x1="6" y1="18" x2="6" y2="11"/>
    <line x1="10" y1="18" x2="10" y2="11"/><line x1="14" y1="18" x2="14" y2="11"/>
    <line x1="18" y1="18" x2="18" y2="11"/>
    <polygon points="12 2 20 7 4 7"/>
  </svg>
);
const IconVault = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="12" cy="12" r="4"/>
    <path d="M12 8v4M12 16h.01"/>
  </svg>
);
const IconMerchant = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
    <polyline points="9 22 9 12 15 12 15 22"/>
  </svg>
);
const IconTransfer = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/>
    <path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>
  </svg>
);
const IconPlus = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
    <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
  </svg>
);
const IconMinus = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
    <line x1="5" y1="12" x2="19" y2="12"/>
  </svg>
);
const IconSpinner = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
    style={{ animation: 'cash-spin 0.8s linear infinite', color: 'var(--muted)' }}>
    <style>{'@keyframes cash-spin { to { transform: rotate(360deg); } }'}</style>
    <circle cx="12" cy="12" r="9" opacity="0.25" />
    <path d="M21 12a9 9 0 0 0-9-9" />
  </svg>
);

const ACCOUNT_TYPE_ICON: Record<CashAccountType, React.FC> = {
  hand: IconHand, 
  bank: IconBank, 
  vault: IconVault,
  merchant_custody: IconMerchant,
};
const CURRENCY_SYMBOLS: Record<CashCurrency, string> = { QAR: 'QAR', USDT: 'USDT', USD: 'USD', EGP: 'EGP' };

// ── Helpers ────────────────────────────────────────────────────────
function fmtAmt(n: number, currency: CashCurrency = 'QAR'): string {
  return fmtTotal(Math.abs(n)) + ' ' + CURRENCY_SYMBOLS[currency];
}

function fmtTs(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function get24hMovement(accountId: string, ledger: CashLedgerEntry[]): number {
  const since = Date.now() - 86400000;
  return (ledger || [])
    .filter(e => e.accountId === accountId && e.ts >= since)
    .reduce((sum, e) => sum + (e.direction === 'in' ? e.amount : -e.amount), 0);
}

/** Net banknote counts currently on hand for an account, denomination -> count, derived from every ledger entry that recorded a breakdown. */
function getAccountNoteTotals(accountId: string, ledger: CashLedgerEntry[]): Record<number, number> {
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

// ── Sub-components ─────────────────────────────────────────────────

interface KpiBoxProps {
  icon: string;
  label: string;
  value: string;
  /** Currency/unit rendered smaller next to the value. */
  unit?: string;
  /** Small caption under the value — counts, breakdowns, share of total. */
  sub?: React.ReactNode;
  tone?: 'neutral' | 'brand' | 'good' | 'bad' | 'warn';
  /** 0–100. Renders a thin bar at the bottom of the box when set. */
  progress?: number;
  /** Makes the box a button — used to jump to the matching tab. */
  onClick?: () => void;
}
function KpiBox({ icon, label, value, unit, sub, tone = 'neutral', progress, onClick }: KpiBoxProps) {
  const body = (
    <>
      <div className="cash-kpi-label"><span className="cash-kpi-icon">{icon}</span>{label}</div>
      <div className="cash-kpi-value mono">
        {value}{unit && <span className="cash-kpi-unit">{unit}</span>}
      </div>
      <div className="cash-kpi-sub">{sub || ' '}</div>
      {typeof progress === 'number' && (
        <div className="cash-kpi-bar"><span style={{ width: `${Math.max(0, Math.min(100, progress)).toFixed(1)}%` }} /></div>
      )}
    </>
  );
  const cls = `cash-kpi tone-${tone}${onClick ? ' clickable' : ''}`;
  if (onClick) return <button type="button" className={cls} onClick={onClick}>{body}</button>;
  return <div className={cls}>{body}</div>;
}

interface AddAccountModalProps {
  existingAccount?: CashAccount;
  existingAccounts?: CashAccount[];
  currentBalance?: number;
  onSave: (account: CashAccount, balance?: number) => Promise<void> | void;
  onClose: () => void;
  isMobile?: boolean;
}
function AddAccountModal({ existingAccount, existingAccounts = [], currentBalance = 0, onSave, onClose, isMobile = false }: AddAccountModalProps) {
  const t = useT();
  const [balance, setBalance] = useState(String(currentBalance));
  const [name, setName] = useState(existingAccount?.name || '');
  const [type, setType] = useState<CashAccountType>(existingAccount?.type || 'hand');
  const [currency, setCurrency] = useState<CashCurrency>(existingAccount?.currency || 'QAR');
  const [bankName, setBankName] = useState(existingAccount?.bankName || '');
  const [branch, setBranch] = useState(existingAccount?.branch || '');
  const [merchantId, setMerchantId] = useState(existingAccount?.merchantId || '');
  const [relationshipId, setRelationshipId] = useState(existingAccount?.relationshipId || '');
  const [notes, setNotes] = useState(existingAccount?.notes || '');
  const [allowNegative, setAllowNegative] = useState(!!existingAccount?.allowNegative);
  const [err, setErr] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const { height: viewportHeight, keyboardInset } = useMobileViewport(isMobile);

  const handleSave = async () => {
    if (submitting) return; // guard against double-click / rapid re-fire creating duplicates
    const trimmedName = name.trim();
    if (!trimmedName) { setErr(t('accountNameRequired')); return; }
    const isDuplicate = existingAccounts.some(a =>
      a.id !== existingAccount?.id &&
      a.status === 'active' &&
      a.currency === currency &&
      a.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (isDuplicate) { setErr(t('accountNameDuplicate')); return; }
    if (existingAccount && (!balance.trim() || !Number.isFinite(Number(balance)))) {
      setErr(t.lang === 'ar' ? 'أدخل رصيدًا صحيحًا' : 'Enter a valid balance.'); return;
    }
    setErr('');
    setSubmitting(true);
    const account: CashAccount = {
      ...existingAccount,
      id: existingAccount?.id || uid(),
      name: trimmedName,
      type,
      currency,
      status: existingAccount?.status || 'active',
      bankName: bankName.trim() || undefined,
      branch: branch.trim() || undefined,
      merchantId: type === 'merchant_custody' ? merchantId : undefined,
      relationshipId: type === 'merchant_custody' ? relationshipId : undefined,
      isMerchantAccount: type === 'merchant_custody',
      purpose: type === 'merchant_custody' ? 'custody' : undefined,
      notes: notes.trim() || undefined,
      allowNegative: allowNegative || undefined,
      lastReconciled: existingAccount?.lastReconciled,
      createdAt: existingAccount?.createdAt || Date.now(),
    };
    try {
      await onSave(account, existingAccount ? Number(balance) : undefined);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Could not save the account.');
    } finally { setSubmitting(false); }
  };

  const selectStyle: React.CSSProperties = {
    width: '100%',
    minHeight: 42,
    padding: '8px 10px',
    fontSize: 12,
    borderRadius: 6,
    border: '1px solid var(--line)',
    /* Hardcoded: CSS vars don't resolve in native OS dropdown popup */
    background: '#1a1d38',
    color: '#e8eaff',
    cursor: 'pointer',
    outline: 'none',
    colorScheme: 'dark',
  };

  const optionStyle: React.CSSProperties = {
    /* Hardcoded: CSS vars don't resolve in native OS dropdown popup */
    backgroundColor: '#1a1d38',
    color: '#e8eaff',
  };

  return (
    <div className="tracker-root" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: keyboardInset, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={onClose}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          background: 'var(--panel2)',
          border: '1px solid var(--line)',
          borderRadius: isMobile ? 14 : 12,
          padding: isMobile ? MOBILE_SHEET_PADDING : '22px 24px',
          width: '100%',
          maxWidth: 460,
          boxShadow: '0 20px 60px rgba(0,0,0,.5)',
          maxHeight: isMobile ? mobileSheetMaxHeight(viewportHeight) : '88vh',
          overflowY: 'auto',
        }}
        onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text)' }}>
            {existingAccount ? t('editAccountTitle') : t('addCashAccount')}
          </div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 20, lineHeight: 1, minHeight: 36, minWidth: 36 }}>✕</button>
        </div>

        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('accountName')}</div>
          <div className="inputBox"><input value={name} onChange={e => setName(e.target.value)} placeholder={t('accountNamePh')} /></div>
        </div>

        <div className="g2tight" style={{ marginBottom: 10 }}>
          <div className="field2">
            <div className="lbl">{t('accountTypeLbl')}</div>
            <ModernSelect value={type} onChange={e => setType(e.target.value as CashAccountType)} style={selectStyle}>
              <option value="hand" style={optionStyle}>💵 {t('accTypeHand')}</option>
              <option value="bank" style={optionStyle}>🏦 {t('accTypeBank')}</option>
              <option value="vault" style={optionStyle}>🔒 {t('accTypeVault')}</option>
              <option value="merchant_custody" style={optionStyle}>🤝 {t('accTypeMerchant') || 'Merchant Custody'}</option>
            </ModernSelect>
          </div>
          <div className="field2">
            <div className="lbl">{t('accountCurrencyLbl')}</div>
            <ModernSelect value={currency} onChange={e => setCurrency(e.target.value as CashCurrency)} style={selectStyle}>
              <option value="QAR" style={optionStyle}>🇶🇦 QAR</option>
              <option value="EGP" style={optionStyle}>🇪🇬 EGP</option>
              <option value="USDT" style={optionStyle}>💲 USDT</option>
              <option value="USD" style={optionStyle}>🇺🇸 USD</option>
            </ModernSelect>
          </div>
        </div>

        {type === 'bank' && (
          <div className="g2tight" style={{ marginBottom: 10 }}>
            <div className="field2">
              <div className="lbl">{t('bankNameLbl')}</div>
              <div className="inputBox"><input value={bankName} onChange={e => setBankName(e.target.value)} placeholder={t('bankNamePh')} /></div>
            </div>
            <div className="field2">
              <div className="lbl">{t('branchLbl')}</div>
              <div className="inputBox"><input value={branch} onChange={e => setBranch(e.target.value)} placeholder={t('branchPh')} /></div>
            </div>
          </div>
        )}

        {type === 'merchant_custody' && (
          <div className="field2" style={{ marginBottom: 10 }}>
            <div className="lbl">{t('linkToMerchant')}</div>
            <ModernSelect value={relationshipId} onChange={e => setRelationshipId(e.target.value)} style={selectStyle}>
              <option value="" style={optionStyle}>{t('selectRelationship')}</option>
            </ModernSelect>
            <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 4 }}>{t('noApprovedRelationships')}</div>
          </div>
        )}

        {existingAccount && <div className="field2" style={{ marginBottom: 12 }}>
          <label className="lbl" htmlFor="account-edit-balance">{t.lang === 'ar' ? 'الرصيد' : 'Balance'} ({currency})</label>
          <div className="inputBox"><input id="account-edit-balance" type="number" step="any" value={balance} onChange={e => setBalance(e.target.value)} /></div>
          <p className="muted" style={{ fontSize: 11, marginTop: 4 }}>{t.lang === 'ar' ? 'تصحيح مباشر للرصيد، وليس إيداعًا أو سحبًا.' : 'Direct balance correction, without a deposit or withdrawal.'}</p>
        </div>}

        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 12, cursor: 'pointer' }}>
          <input type="checkbox" checked={allowNegative} onChange={e => setAllowNegative(e.target.checked)} style={{ marginTop: 2 }} />
          <span>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text)' }}>{t('allowNegativeLbl')}</span>
            <span style={{ display: 'block', fontSize: 10, color: 'var(--muted)', marginTop: 2 }}>{t('allowNegativeHint')}</span>
          </span>
        </label>

        <div className="field2" style={{ marginBottom: 16 }}>
          <div className="lbl">{t('notesOptionalAcc')}</div>
          <div className="inputBox"><input value={notes} onChange={e => setNotes(e.target.value)} placeholder={t('notesAccPh')} /></div>
        </div>

        {err && <div style={{ color: 'var(--bad)', fontSize: 11, marginBottom: 10 }}>⚠ {err}</div>}
        <div className="formActions" style={{ position: isMobile ? 'sticky' : 'static', bottom: isMobile ? 0 : undefined, background: isMobile ? 'linear-gradient(to top, var(--panel2) 70%, transparent)' : undefined, paddingTop: isMobile ? 8 : 0 }}>
          <button className="btn secondary" style={{ minHeight: isMobile ? 42 : undefined }} onClick={onClose} disabled={submitting}>{t('cancel')}</button>
          <button className="btn" onClick={handleSave} disabled={submitting} style={submitting ? { opacity: 0.6, cursor: 'default' } : undefined}>
            {existingAccount ? t('saveChanges') : t('createAccountBtn')}
          </button>
        </div>
      </div>
    </div>
  );
}

interface DepositWithdrawModalProps {
  account: CashAccount;
  currentBalance: number;
  mode: 'deposit' | 'withdrawal' | 'funding' | 'proceeds' | 'settlement' | 'watch_purchase';
  onSave: (entry: CashLedgerEntry) => void;
  onClose: () => void;
  isMobile?: boolean;
}
const EXPENSE_CATEGORY_LABEL: Record<string, TranslationKey> = {
  rent: 'expCatRent', salaries: 'expCatSalaries', fees: 'expCatFees', transport: 'expCatTransport',
  communication: 'expCatCommunication', loss: 'expCatLoss', business_other: 'expCatBusinessOther',
  owner_draw: 'expCatOwnerDraw', personal_spending: 'expCatPersonalSpending',
};
const BANKNOTE_DENOMS: Record<string, number[]> = {
  QAR: [500, 200, 100, 50, 10, 5, 1],
  EGP: [200, 100, 50, 20, 10, 5],
  USD: [100, 50, 20, 10, 5, 1],
  USDT: [100, 50, 20, 10, 5, 1],
};

function DepositWithdrawModal({ account, currentBalance, mode, onSave, onClose, isMobile = false }: DepositWithdrawModalProps) {
  const t = useT();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [expenseCategory, setExpenseCategory] = useState('');
  const [err, setErr] = useState('');
  const [confirmChecked, setConfirmChecked] = useState(false);
  const { height: viewportHeight, keyboardInset } = useMobileViewport(isMobile);
  const [showBanknotes, setShowBanknotes] = useState(false);
  const [banknoteCounts, setBanknoteCounts] = useState<Record<number, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const amtNum = num(amount, 0);
  const denoms = BANKNOTE_DENOMS[account.currency] || BANKNOTE_DENOMS.QAR;
  const banknoteTotal = denoms.reduce((sum, d) => sum + d * num(banknoteCounts[d], 0), 0);
  const hasBanknoteCounts = denoms.some(d => num(banknoteCounts[d], 0) > 0);

  useEffect(() => {
    if (!hasBanknoteCounts) return;
    setAmount(banknoteTotal > 0 ? String(banknoteTotal) : '');
  }, [banknoteTotal, hasBanknoteCounts]);

  const setBanknoteCount = (denom: number, value: string) => {
    setBanknoteCounts(prev => ({ ...prev, [denom]: value }));
  };

  const clearBanknoteCounts = () => {
    setBanknoteCounts({});
    setAmount('');
  };

  const MODE_LABELS: Record<string, string> = {
    deposit: t('depositTitle'),
    withdrawal: t('withdrawTitle'),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    funding: t('fundMerchant' as any) || 'Fund Merchant',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    proceeds: t('recordProceeds' as any) || 'Record Proceeds',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    settlement: t('settleBack' as any) || 'Settle Back',
    watch_purchase: 'Deduct for watch purchase',
  };

  const LEDGER_TYPES: Record<string, LedgerEntryType> = {
    deposit: 'deposit',
    withdrawal: 'withdrawal',
    funding: 'merchant_funding_out',
    proceeds: 'merchant_sale_proceeds',
    settlement: 'merchant_settlement_out',
    watch_purchase: 'withdrawal',
  };

  const DIRECTIONS: Record<string, 'in' | 'out'> = {
    deposit: 'in', withdrawal: 'out', funding: 'in', proceeds: 'in', settlement: 'out'
  };

  const handle = () => {
    if (submitting) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((isMobile || mode === 'watch_purchase') && !confirmChecked) {
      setErr(mode === 'watch_purchase' ? 'Confirm the watch purchase deduction first.' : t('confirmBeforeSubmit' as any));
      return;
    }
    if (!(amtNum > 0)) { setErr(t('enterValidAmount')); return; }
    if (!canSpendFromAccount(account, currentBalance, amtNum) && (mode === 'withdrawal' || mode === 'settlement' || mode === 'watch_purchase')) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setErr(`${t('insufficientBalMsg' as any)} ${fmtTotal(currentBalance)} ${account.currency}`);
      return;
    }
    const banknoteBreakdown: Record<number, number> = {};
    if (hasBanknoteCounts) {
      for (const d of denoms) {
        const c = num(banknoteCounts[d], 0);
        if (c > 0) banknoteBreakdown[d] = c;
      }
    }
    const entry: CashLedgerEntry = {
      id: uid(), ts: Date.now(),
      type: LEDGER_TYPES[mode],
      accountId: account.id,
      direction: DIRECTIONS[mode],
      amount: amtNum,
      currency: account.currency,
      note: note.trim() || (mode === 'watch_purchase' ? 'Luxury watch purchase deduction' : undefined),
      ...(mode === 'withdrawal' && expenseCategory ? { expenseCategory } : {}),
      merchantId: account.merchantId,
      relationshipId: account.relationshipId,
      ...(hasBanknoteCounts ? { banknoteBreakdown } : {}),
    };
    setSubmitting(true);
    Promise.resolve(onSave(entry)).finally(() => setSubmitting(false));
  };

  return (
    <div className="tracker-root" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: keyboardInset, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={onClose}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
      <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '22px 24px', width: '100%', maxWidth: 400, boxShadow: '0 20px 60px rgba(0,0,0,.5)', maxHeight: isMobile ? mobileSheetMaxHeight(viewportHeight) : '88vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text)' }}>
            {DIRECTIONS[mode] === 'in' ? '➕' : '➖'} {MODE_LABELS[mode]} — {account.name}
          </div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>✕</button>
        </div>
        <div style={{ background: 'color-mix(in srgb, var(--brand) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--brand) 20%, transparent)', borderRadius: 8, padding: '10px 14px', marginBottom: 14, fontSize: 11 }}>
          <span style={{ color: 'var(--muted)' }}>{t('currentBalanceLbl')}: </span>
          <span className="mono" style={{ fontWeight: 800, color: 'var(--brand)', fontSize: 13 }}>{fmtTotal(currentBalance)} {account.currency}</span>
        </div>
        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('amount')} ({account.currency})</div>
          <div className="inputBox">
            <input
              inputMode="decimal"
              value={amount}
              onChange={e => setAmount(e.target.value)}
              placeholder="0.00"
              autoFocus={!hasBanknoteCounts}
              readOnly={hasBanknoteCounts}
              style={hasBanknoteCounts ? { color: 'var(--muted)' } : undefined}
            />
          </div>
          {hasBanknoteCounts && (
            <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 4 }}>{t('amountFromNotesHint')}</div>
          )}
        </div>
        {amtNum > 0 && (
          <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 10 }}>
            {t('balanceAfterLbl')}: <strong style={{ color: DIRECTIONS[mode] === 'in' ? 'var(--good)' : 'var(--warn)' }}>
              {fmtTotal(currentBalance + (DIRECTIONS[mode] === 'in' ? amtNum : -amtNum))} {account.currency}
            </strong>
          </div>
        )}
        {(
          <div style={{ marginBottom: 14 }}>
            <button
              type="button"
              onClick={() => setShowBanknotes(s => !s)}
              style={{ background: 'transparent', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 10px', fontSize: 11, color: 'var(--muted)', cursor: 'pointer', width: '100%', textAlign: 'left', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
            >
              <span>💵 {t('banknoteBreakdownTitle')}</span>
              <span>{showBanknotes ? '▲' : '▼'}</span>
            </button>
            {showBanknotes && (
              <div style={{ marginTop: 8, padding: 10, border: '1px solid var(--line)', borderRadius: 8, background: 'var(--panel)' }}>
                <div style={{ fontSize: 10, color: 'var(--muted)', marginBottom: 10 }}>{t('banknoteBreakdownHint')}</div>
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : '1fr 1fr 1fr', gap: 8 }}>
                  {denoms.map(d => (
                    <div key={d} className="field2">
                      <div className="lbl">{d} {account.currency}</div>
                      <div className="inputBox">
                        <input
                          inputMode="numeric"
                          value={banknoteCounts[d] || ''}
                          onChange={e => setBanknoteCount(d, e.target.value)}
                          placeholder="0"
                        />
                      </div>
                    </div>
                  ))}
                </div>
                {hasBanknoteCounts && (
                  <div style={{ marginTop: 10, fontSize: 11, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div>
                      <span style={{ color: 'var(--muted)' }}>{t('banknoteCountedTotal')}: </span>
                      <span className="mono" style={{ fontWeight: 800, color: 'var(--text)' }}>{fmtTotal(banknoteTotal)} {account.currency}</span>
                    </div>
                    <button type="button" onClick={clearBanknoteCounts} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 10, textDecoration: 'underline' }}>
                      {t('clearAll')}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {mode === 'withdrawal' && (
          <div className="field2" style={{ marginBottom: 10 }}>
            <div className="lbl">{t('expenseCategoryLabel')}</div>
            <div className="inputBox">
              <ModernSelect value={expenseCategory} onChange={e => setExpenseCategory(e.target.value)} style={{ width: '100%' }}>
                <option value="">{t('npPick')}</option>
                <optgroup label={t('expGroupBusiness')}>
                  {EXPENSE_CATEGORIES.filter(c => c.group === 'business').map(c => <option key={c.key} value={c.key}>{t(EXPENSE_CATEGORY_LABEL[c.key])}</option>)}
                </optgroup>
                <optgroup label={t('expGroupPersonal')}>
                  {EXPENSE_CATEGORIES.filter(c => c.group === 'personal').map(c => <option key={c.key} value={c.key}>{t(EXPENSE_CATEGORY_LABEL[c.key])}</option>)}
                </optgroup>
              </ModernSelect>
            </div>
          </div>
        )}
        <div className="field2" style={{ marginBottom: 14 }}>
          <div className="lbl">{t('noteOptional')}</div>
          <div className="inputBox"><input value={note} onChange={e => setNote(e.target.value)} placeholder={t('sourceReasonPh')} /></div>
        </div>
        {(isMobile || mode === 'watch_purchase') && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, fontSize: 11, color: 'var(--muted)' }}>
            <input type="checkbox" checked={confirmChecked} onChange={e => setConfirmChecked(e.target.checked)} />
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {mode === 'watch_purchase' ? 'I confirm this amount will be deducted for the watch purchase.' : mode === 'deposit' ? t('confirmDeposit' as any) : t('confirmWithdrawal' as any)}
          </label>
        )}
        {err && <div style={{ color: 'var(--bad)', fontSize: 11, marginBottom: 10 }}>⚠ {err}</div>}
        <div className="formActions" style={{ position: isMobile ? 'sticky' : 'static', bottom: isMobile ? 0 : undefined, background: isMobile ? 'linear-gradient(to top, var(--panel2) 70%, transparent)' : undefined, paddingTop: isMobile ? 8 : 0 }}>
          <button className="btn secondary" onClick={onClose} disabled={submitting}>{t('cancel')}</button>
          <button className="btn" disabled={submitting} style={{ minHeight: isMobile ? 42 : undefined, background: DIRECTIONS[mode] === 'in' ? 'var(--good)' : 'var(--warn)', color: '#000', opacity: submitting ? 0.6 : 1 }} onClick={handle}>
            {MODE_LABELS[mode]}
          </button>
        </div>
      </div>
    </div>
  );
}

interface TransferModalProps {
  accounts: CashAccount[];
  balances: Map<string, number>;
  defaultFromId?: string;
  onSave: (entries: [CashLedgerEntry, CashLedgerEntry]) => void;
  onClose: () => void;
  isMobile?: boolean;
}
function TransferModal({ accounts, balances, defaultFromId, onSave, onClose, isMobile = false }: TransferModalProps) {
  const t = useT();
  const active = accounts.filter(a => a.status === 'active');
  const [fromId, setFromId] = useState(defaultFromId || (active[0]?.id || ''));
  const [toId, setToId] = useState(active.find(a => a.id !== fromId)?.id || '');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [confirmChecked, setConfirmChecked] = useState(false);
  const { height: viewportHeight, keyboardInset } = useMobileViewport(isMobile);

  const fromAcc = active.find(a => a.id === fromId);
  const toAcc = active.find(a => a.id === toId);
  const fromBal = balances.get(fromId) || 0;
  const amtNum = num(amount, 0);

  const handle = () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (isMobile && !confirmChecked) { setErr(t('confirmBeforeTransfer' as any)); return; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (!fromId || !toId) { setErr(t('selectBothAccounts' as any)); return; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (fromId === toId) { setErr(t('cannotSameAccount' as any)); return; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (!(amtNum > 0)) { setErr(t('enterValidAmount' as any)); return; }
    if (!canSpendFromAccount(fromAcc, fromBal, amtNum)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setErr((t('insufficientFundsMsg' as any)) + ` ${fmtTotal(fromBal)} ${fromAcc?.currency}`);
      return;
    }
    const ts = Date.now();
    const outEntry: CashLedgerEntry = {
      id: uid(), ts, type: 'transfer_out', accountId: fromId, contraAccountId: toId,
      direction: 'out', amount: amtNum, currency: fromAcc!.currency,
      note: note.trim() || `Transfer to ${toAcc?.name}`,
    };
    const inEntry: CashLedgerEntry = {
      id: uid(), ts, type: 'transfer_in', accountId: toId, contraAccountId: fromId,
      direction: 'in', amount: amtNum, currency: toAcc!.currency,
      note: note.trim() || `Transfer from ${fromAcc?.name}`,
    };
    onSave([outEntry, inEntry]);
  };

  const selectStyle: React.CSSProperties = {
    width: '100%',
    padding: '8px 10px',
    fontSize: 12,
    borderRadius: 6,
    border: '1px solid var(--line)',
    background: 'var(--panel)',
    color: 'var(--text)',
    cursor: 'pointer',
    outline: 'none'
  };

  const optionStyle: React.CSSProperties = {
    background: 'var(--panel)',
    color: 'var(--text)'
  };

  return (
    <div className="tracker-root" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: keyboardInset, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={onClose}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
      <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '22px 24px', width: '100%', maxWidth: 420, boxShadow: '0 20px 60px rgba(0,0,0,.5)', maxHeight: isMobile ? mobileSheetMaxHeight(viewportHeight) : '88vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text)' }}>{t('quickTransfer' as any)}</div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>✕</button>
        </div>
        <div className="g2tight" style={{ marginBottom: 10, alignItems: 'end', ...(isMobile ? { gridTemplateColumns: '1fr' } : {}) }}>
          <div className="field2">
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <div className="lbl">{t('transferFromLbl' as any)}</div>
            <ModernSelect value={fromId} onChange={e => setFromId(e.target.value)} style={selectStyle}>
              {active.map(a => <option key={a.id} value={a.id} style={optionStyle}>{a.name} ({fmtTotal(balances.get(a.id) || 0)} {a.currency}){negativeAccountTag(balances.get(a.id) || 0, t('owedTag'))}</option>)}
            </ModernSelect>
          </div>
          <div className="field2">
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <div className="lbl">{t('transferToLbl' as any)}</div>
            <ModernSelect value={toId} onChange={e => setToId(e.target.value)} style={selectStyle}>
              {active.filter(a => a.id !== fromId).map(a => <option key={a.id} value={a.id} style={optionStyle}>{a.name}</option>)}
            </ModernSelect>
          </div>
        </div>
        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('amount')}</div>
          <div className="inputBox"><input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" autoFocus /></div>
        </div>
        {amtNum > 0 && fromAcc && (
          <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 10 }}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {fromAcc.name} {(t('balanceAfterLbl' as any)).toLowerCase()}: <strong style={{ color: 'var(--warn)' }}>{fmtTotal(fromBal - amtNum)} {fromAcc.currency}</strong>
          </div>
        )}
        <div className="field2" style={{ marginBottom: 14 }}>
          <div className="lbl">{t('noteOptional')}</div>
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <div className="inputBox"><input value={note} onChange={e => setNote(e.target.value)} placeholder={t('reasonTransferPh' as any)} /></div>
        </div>
        {isMobile && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, fontSize: 11, color: 'var(--muted)' }}>
            <input type="checkbox" checked={confirmChecked} onChange={e => setConfirmChecked(e.target.checked)} />
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {t('confirmTransferReview' as any)}
          </label>
        )}
        {err && <div style={{ color: 'var(--bad)', fontSize: 11, marginBottom: 10 }}>⚠ {err}</div>}
        <div className="formActions" style={{ position: isMobile ? 'sticky' : 'static', bottom: isMobile ? 0 : undefined, background: isMobile ? 'linear-gradient(to top, var(--panel2) 70%, transparent)' : undefined, paddingTop: isMobile ? 8 : 0 }}>
          <button className="btn secondary" onClick={onClose}>{t('cancel')}</button>
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <button className="btn" style={{ minHeight: isMobile ? 42 : undefined }} onClick={handle}>{t('transferFundsBtn' as any)}</button>
        </div>
      </div>
    </div>
  );
}

interface NotesDetailsModalProps {
  account: CashAccount;
  ledger: CashLedgerEntry[];
  onClose: () => void;
  isMobile?: boolean;
}
function NotesDetailsModal({ account, ledger, onClose, isMobile = false }: NotesDetailsModalProps) {
  const t = useT();
  const denoms = BANKNOTE_DENOMS[account.currency] || BANKNOTE_DENOMS.QAR;
  const totals = useMemo(() => getAccountNoteTotals(account.id, ledger), [account.id, ledger]);
  const rows = denoms
    .map(d => ({ denom: d, count: totals[d] || 0 }))
    .filter(r => r.count !== 0);
  const grandTotal = rows.reduce((sum, r) => sum + r.denom * r.count, 0);

  return (
    <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={onClose}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
      <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '22px 24px', width: '100%', maxWidth: 420, boxShadow: '0 20px 60px rgba(0,0,0,.5)', maxHeight: isMobile ? MOBILE_SHEET_MAX_HEIGHT : '86vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text)' }}>💵 {t('notesDetailsTitle')} — {account.name}</div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>✕</button>
        </div>
        {rows.length === 0 ? (
          <div className="empty" style={{ padding: '24px 0' }}>
            <div className="empty-t">{t('noNotesRecorded')}</div>
            <div className="empty-s">{t('banknoteBreakdownHint')}</div>
          </div>
        ) : (
          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th>{t('denominationLbl')}</th>
                  <th className="r">{t('noteCountLbl')}</th>
                  <th className="r">{t('subtotalLbl')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.denom}>
                    <td>{r.denom} {account.currency}</td>
                    <td className="mono r">{r.count}</td>
                    <td className="mono r">{fmtTotal(r.denom * r.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div style={{ marginTop: 14, background: 'color-mix(in srgb, var(--brand) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--brand) 20%, transparent)', borderRadius: 8, padding: '10px 14px', fontSize: 11 }}>
          <span style={{ color: 'var(--muted)' }}>{t('banknoteCountedTotal')}: </span>
          <span className="mono" style={{ fontWeight: 800, color: 'var(--brand)', fontSize: 13 }}>{fmtTotal(grandTotal)} {account.currency}</span>
        </div>
      </div>
    </div>
  );
}

interface ReconcileEntryModalProps {
  account: CashAccount;
  currentBalance: number;
  onSave: (entry: CashLedgerEntry) => void;
  onClose: () => void;
  isMobile?: boolean;
}
function ReconcileEntryModal({ account, currentBalance, onSave, onClose, isMobile = false }: ReconcileEntryModalProps) {
  const t = useT();
  const [actualBal, setActualBal] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  
  const handle = () => {
    const val = num(actualBal, -1);
    if (val < 0) { setErr(t('enterValidAmount')); return; }
    
    const diff = val - currentBalance;
    if (Math.abs(diff) < 0.0001) {
      // Just mark as reconciled
      onSave({
        id: uid(), ts: Date.now(), type: 'reconcile', accountId: account.id,
        direction: 'in', amount: 0, currency: account.currency,
        note: `Reconciled. Balance: ${fmtTotal(val)}`,
      });
      return;
    }

    const type: LedgerEntryType = account.type === 'merchant_custody' ? 'merchant_adjustment' : 'reconcile';
    onSave({
      id: uid(), ts: Date.now(), type, accountId: account.id,
      direction: diff > 0 ? 'in' : 'out',
      amount: Math.abs(diff),
      currency: account.currency,
      note: reason.trim() || `Market adjustment / Reconciliation. Diff: ${fmtTotal(diff)}`,
    });
  };

  return (
    <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: MOBILE_MODAL_PADDING }} onClick={onClose}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(3px)' }} />
      <div style={{ position: 'relative', background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: 12, padding: 24, width: '100%', maxWidth: 360 }} onClick={e => e.stopPropagation()}>
        <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 12 }}>🔄 {t('reconcileBtn')} — {account.name}</div>
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
        <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 16 }}>{t('reconcileDesc' as any) || 'Enter the actual physical balance to create an adjustment entry.'}</div>
        <div className="field2" style={{ marginBottom: 10 }}>
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <div className="lbl">{t('physicalBalanceLbl' as any) || 'Physical Balance'}</div>
          <div className="inputBox"><input inputMode="decimal" value={actualBal} onChange={e => setActualBal(e.target.value)} placeholder="0.00" autoFocus /></div>
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 4 }}>{t('systemBalance' as any) || 'System'}: {fmtTotal(currentBalance)} {account.currency}</div>
        </div>

        <div className="field2" style={{ marginBottom: 16 }}>
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <div className="lbl">{t('adjustmentReason' as any) || 'Reason'}</div>
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <div className="inputBox"><input value={reason} onChange={e => setReason(e.target.value)} placeholder={t('adjustmentReasonPh' as any) || 'e.g. Rounding, unknown loss...'} /></div>
        </div>

        {err && <div style={{ color: 'var(--bad)', fontSize: 11, marginBottom: 10 }}>⚠ {err}</div>}
        
        <div className="formActions">
          <button className="btn secondary" onClick={onClose}>{t('cancel')}</button>
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <button className="btn" onClick={handle}>{t('confirmReconcile' as any) || 'Confirm Reconciliation'}</button>
        </div>
      </div>
    </div>
  );
}

// ── MerchantCustodyModal ──────────────────────────────────────────
interface MerchantCustodyModalProps {
  initialAccount?: CashAccount;
  counterparties: NormalizedCounterparty[];
  myMerchantId: string;
  myUserId: string;
  onSubmit: (input: {
    custodianMerchantId: string;
    custodianUserId: string;
    requesterMerchantId: string;
    amount: number;
    currency: string;
    note?: string;
    relationshipId?: string;
  }) => void;
  onClose: () => void;
  isMobile?: boolean;
}
export function MerchantCustodyModal({ counterparties, myMerchantId, myUserId, onSubmit, onClose, initialAccount, isMobile = false }: MerchantCustodyModalProps) {
  const t = useT();
  const [selectedIdx, setSelectedIdx] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<CashCurrency>(initialAccount?.currency || 'QAR');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const selected = initialAccount
    ? resolveCustodyAccountRecipient(initialAccount, counterparties)
    : selectedIdx !== '' ? counterparties[Number(selectedIdx)] : null;

  useEffect(() => {
    if (selected?.counterpartyUserId) setErr('');
  }, [selected?.counterpartyUserId]);

  const handle = () => {
    if (!selected) { setErr(t('invalidRelationship')); return; }
    if (!(num(amount, 0) > 0)) { setErr(t('enterValidAmount')); return; }
    if (!selected.counterpartyUserId) { setErr(t('missingMerchantUserMapping')); return; }
    if (selected.counterpartyMerchantId === myMerchantId) { setErr(t('cannotSendToYourself')); return; }
    if (selected.counterpartyUserId === myUserId) { setErr(t('cannotSendToYourself')); return; }
    onSubmit({
      custodianMerchantId: selected.counterpartyMerchantId,
      custodianUserId: selected.counterpartyUserId,
      requesterMerchantId: myMerchantId,
      amount: num(amount, 0),
      currency: initialAccount?.currency || currency,
      note: note.trim() || undefined,
      relationshipId: selected.relationshipId,
    });
    onClose();
  };

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={onClose}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
      <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '22px 24px', width: '100%', maxWidth: 440, boxShadow: '0 20px 60px rgba(0,0,0,.5)' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text)' }}>🤝 {initialAccount ? t('cmAddCash') : t('merchantCashCustody')}</div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 20, lineHeight: 1 }}>✕</button>
        </div>
        <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 14, lineHeight: 1.5 }}>
          {t('custodyRequestDesc')}
        </div>

        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('selectMerchantCustodian')}</div>
          {initialAccount ? <output aria-label={t('selectMerchantCustodian')} style={{ display: 'block', padding: '10px 0', fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>{selected?.counterpartyLabel || initialAccount.name}</output> : <ModernSelect title={t('selectMerchantCustodian')} value={selectedIdx} onChange={e => setSelectedIdx(e.target.value)}
            style={{ width: '100%', minHeight: 42, padding: '8px 10px', fontSize: 12, borderRadius: 6, border: '1px solid var(--line)', background: '#1a1d38', color: '#e8eaff', cursor: 'pointer', outline: 'none', colorScheme: 'dark' }}>
            <option value="">{t('selectRelationship')}</option>
            {counterparties.map((cp, i) => (
              <option key={cp.relationshipId} value={String(i)}>{cp.counterpartyLabel}</option>
            ))}
          </ModernSelect>}
          {initialAccount && !selected && <div role="status" style={{ fontSize: 11, color: 'var(--warn)', marginTop: 4 }}>{t('missingMerchantUserMapping')}</div>}
          {!initialAccount && counterparties.length === 0 && (
            <div style={{ fontSize: 10, color: 'var(--warn)', marginTop: 4 }}>{t('noApprovedRelationships')}</div>
          )}
        </div>

        <div className="g2tight" style={{ marginBottom: 10 }}>
          <div className="field2">
            <div className="lbl">{t('amount')}</div>
            <div className="inputBox"><input aria-label={t('amount')} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" autoFocus /></div>
          </div>
          <div className="field2">
            <div className="lbl">{t('currency')}</div>
            {initialAccount ? <output aria-label={t('currency')} style={{ display: 'block', padding: '10px 0', fontSize: 12, color: 'var(--text)' }}>{initialAccount.currency}</output> : <ModernSelect title={t('currency')} value={currency} onChange={e => setCurrency(e.target.value as CashCurrency)}
              style={{ width: '100%', minHeight: 42, padding: '8px 10px', fontSize: 12, borderRadius: 6, border: '1px solid var(--line)', background: '#1a1d38', color: '#e8eaff', cursor: 'pointer', outline: 'none', colorScheme: 'dark' }}>
              <option value="QAR">🇶🇦 QAR</option>
              <option value="EGP">🇪🇬 EGP</option>
              <option value="USDT">💲 USDT</option>
              <option value="USD">🇺🇸 USD</option>
            </ModernSelect>}
          </div>
        </div>

        <div className="field2" style={{ marginBottom: 16 }}>
          <div className="lbl">{t('custodyNoteOptional')}</div>
          <div className="inputBox"><input value={note} onChange={e => setNote(e.target.value)} placeholder="..." /></div>
        </div>

        {err && <div style={{ color: 'var(--bad)', fontSize: 11, marginBottom: 10 }}>⚠ {err}</div>}
        <div className="formActions">
          <button className="btn secondary" onClick={onClose}>{t('cancel')}</button>
          <button className="btn" onClick={handle}>{t('sendCustodyRequest')}</button>
        </div>
      </div>
    </div>
  );
}

interface NewLoanModalProps {
  customers: Customer[];
  trades: Trade[];
  accounts: CashAccount[];
  balances: Map<string, number>;
  /** Trade ids that already have a loan (open or closed) against them — offered but flagged, not hidden, so a legitimate second partial loan on the same order is still possible. */
  loanedTradeIds: Set<string>;
  onSave: (input: { customerId: string; tradeId?: string; principal: number; currency: CashCurrency; fundingAccountId?: string; note?: string }) => void;
  onClose: () => void;
  isMobile?: boolean;
}
function NewLoanModal({ customers, trades, accounts, balances, loanedTradeIds, onSave, onClose, isMobile = false }: NewLoanModalProps) {
  const t = useT();
  const [customerId, setCustomerId] = useState(customers[0]?.id || '');
  const [tradeId, setTradeId] = useState('');
  const [principal, setPrincipal] = useState('');
  const [principalTouched, setPrincipalTouched] = useState(false);
  const [currency, setCurrency] = useState<CashCurrency>('QAR');
  const [fundingAccountId, setFundingAccountId] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);

  const principalNum = num(principal, 0);
  const fundingAcc = accounts.find(a => a.id === fundingAccountId);
  const custTrades = trades.filter(tr => tr.customerId === customerId && !tr.voided);

  const selectStyle: React.CSSProperties = {
    width: '100%', padding: '8px 10px', fontSize: 12, borderRadius: 6,
    border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)', cursor: 'pointer', outline: 'none',
  };
  const optionStyle: React.CSSProperties = { background: 'var(--panel)', color: 'var(--text)' };

  const isDuplicateOrder = !!tradeId && loanedTradeIds.has(tradeId);

  const handle = () => {
    if (!customerId) { setErr(t('loanSelectCustomer')); return; }
    if (!(principalNum > 0)) { setErr(t('enterValidAmount')); return; }
    if (fundingAccountId) {
      const bal = balances.get(fundingAccountId) || 0;
      if (!canSpendFromAccount(fundingAcc, bal, principalNum)) { setErr(`${t('insufficientInAcc')} "${fundingAcc?.name}"`); return; }
    }
    if (isDuplicateOrder && !confirmDuplicate) { setErr(t('loanDuplicateOrderWarning')); return; }
    onSave({ customerId, tradeId: tradeId || undefined, principal: principalNum, currency, fundingAccountId: fundingAccountId || undefined, note: note.trim() || undefined });
  };

  return (
    <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={onClose}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
      <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '22px 24px', width: '100%', maxWidth: 420, maxHeight: isMobile ? MOBILE_SHEET_MAX_HEIGHT : '88vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div style={{ fontSize: 14, fontWeight: 800 }}>{t('newLoan')}</div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>✕</button>
        </div>

        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('loanCustomer')}</div>
          <ModernSelect value={customerId} onChange={e => { setCustomerId(e.target.value); setTradeId(''); setPrincipal(''); setPrincipalTouched(false); }} style={selectStyle}>
            <option value="" style={optionStyle}>{t('loanSelectCustomer')}</option>
            {customers.map(c => <option key={c.id} value={c.id} style={optionStyle}>{c.name}</option>)}
          </ModernSelect>
        </div>

        {custTrades.length > 0 && (
          <div className="field2" style={{ marginBottom: 10 }}>
            <div className="lbl">{t('loanLinkedOrder')}</div>
            <ModernSelect
              value={tradeId}
              onChange={e => {
                const newTradeId = e.target.value;
                setTradeId(newTradeId);
                setConfirmDuplicate(false);
                const tr = custTrades.find(x => x.id === newTradeId);
                if (tr && !principalTouched) {
                  const orderTotal = tr.amountUSDT * tr.sellPriceQAR - (tr.feeQAR || 0);
                  setPrincipal(String(Math.max(0, Math.round(orderTotal * 100) / 100)));
                  setCurrency('QAR');
                }
              }}
              style={selectStyle}
            >
              <option value="" style={optionStyle}>—</option>
              {custTrades.map(tr => (
                <option key={tr.id} value={tr.id} style={optionStyle}>
                  {fmtDate(tr.ts)} · {tr.amountUSDT} USDT{loanedTradeIds.has(tr.id) ? ` — ${t('loanAlreadyLinked')}` : ''}
                </option>
              ))}
            </ModernSelect>
            {isDuplicateOrder && (
              <div style={{ marginTop: 6 }}>
                <div style={{ fontSize: 10, color: 'var(--warn)', marginBottom: 4 }}>⚠ {t('loanDuplicateOrderWarning')}</div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10, color: 'var(--muted)', cursor: 'pointer' }}>
                  <input type="checkbox" checked={confirmDuplicate} onChange={e => setConfirmDuplicate(e.target.checked)} />
                  {t('loanDuplicateOrderConfirm')}
                </label>
              </div>
            )}
          </div>
        )}

        <div className="g2tight" style={{ marginBottom: 10, ...(isMobile ? { gridTemplateColumns: '1fr' } : {}) }}>
          <div className="field2">
            <div className="lbl">{t('loanPrincipal')}</div>
            <div className="inputBox">
              <input
                inputMode="decimal"
                value={principal}
                onChange={e => { setPrincipal(e.target.value); setPrincipalTouched(true); }}
                placeholder="0.00"
                autoFocus
              />
            </div>
            {tradeId && <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 4 }}>{t('loanPrincipalAdjustHint')}</div>}
          </div>
          <div className="field2">
            <div className="lbl">{t('currencyMode')}</div>
            <ModernSelect value={currency} onChange={e => setCurrency(e.target.value as CashCurrency)} style={selectStyle}>
              {(['QAR', 'USDT', 'EGP', 'USD'] as CashCurrency[]).map(c => <option key={c} value={c} style={optionStyle}>{c}</option>)}
            </ModernSelect>
          </div>
        </div>

        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('loanFundingSource')}</div>
          <ModernSelect value={fundingAccountId} onChange={e => setFundingAccountId(e.target.value)} style={selectStyle}>
            <option value="" style={optionStyle}>—</option>
            {accounts.map(a => <option key={a.id} value={a.id} style={optionStyle}>{a.name} ({fmtTotal(balances.get(a.id) || 0)} {a.currency}){negativeAccountTag(balances.get(a.id) || 0, t('owedTag'))}</option>)}
          </ModernSelect>
          <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 4 }}>{t('loanFundingSourceHint')}</div>
        </div>

        <div className="field2" style={{ marginBottom: 14 }}>
          <div className="lbl">{t('loanNoteLabel')}</div>
          <div className="inputBox"><input value={note} onChange={e => setNote(e.target.value)} placeholder="..." /></div>
        </div>

        {err && <div style={{ color: 'var(--bad)', fontSize: 11, marginBottom: 10 }}>⚠ {err}</div>}
        <div className="formActions">
          <button className="btn secondary" onClick={onClose}>{t('cancel')}</button>
          <button className="btn" onClick={handle}>{t('newLoan')}</button>
        </div>
      </div>
    </div>
  );
}

/** `datetime-local` wants local wall-clock time, not the UTC ISO string. */
/** Money rounding used across the loan tables, kept out of render so the
    running totals and the per-row figures never drift apart. */
const round2Loan = (n: number): number => Math.round(n * 100) / 100;

function toLocalInput(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Cash handed over, or money that came in by bank transfer — shown to the buyer on their activity. */
function PaymentMethodField({ value, onChange }: { value: RepaymentMethod; onChange: (m: RepaymentMethod) => void }) {
  const t = useT();
  const options: Array<{ key: RepaymentMethod; label: string }> = [
    { key: 'cash', label: t('paymentMethodCash') },
    { key: 'bank', label: t('paymentMethodBank') },
  ];
  return (
    <div className="field2" style={{ marginBottom: 10 }}>
      <div className="lbl">{t('paymentMethod')}</div>
      <div style={{ display: 'flex', gap: 6 }}>
        {options.map(o => (
          <button
            key={o.key}
            type="button"
            onClick={() => onChange(o.key)}
            aria-pressed={value === o.key}
            style={{
              flex: 1, padding: '8px 10px', fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: 'pointer',
              border: `1px solid ${value === o.key ? 'var(--brand, var(--good))' : 'var(--line)'}`,
              background: value === o.key ? 'color-mix(in srgb, var(--brand, var(--good)) 16%, transparent)' : 'var(--panel)',
              color: 'var(--text)',
            }}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A bank account suggests a transfer; anything else is cash in hand. The merchant can still flip it. */
function defaultMethod(accounts: CashAccount[], accountId: string): RepaymentMethod {
  return accounts.find(a => a.id === accountId)?.type === 'bank' ? 'bank' : 'cash';
}

interface RepayLoanModalProps {
  loan: CustomerLoan;
  /** How much this payment may cover — the loan's balance with `existing` taken back out. */
  remaining: number;
  accounts: CashAccount[];
  /** The payment being corrected. Absent when recording a new one. */
  existing?: LoanRepayment;
  /**
   * Returns (or throws) so the modal can show a spinner while it's in flight
   * and surface a failure inline instead of leaving the click looking like
   * it did nothing — the caller's own commit() already toasts on failure,
   * but a synchronous error thrown before that point had nowhere to land.
   */
  onSave: (accountId: string | null, amount: number, ts: number, note?: string, method?: RepaymentMethod) => void | Promise<void>;
  onClose: () => void;
  isMobile?: boolean;
}
function RepayLoanModal({ loan, remaining, accounts, existing, onSave, onClose, isMobile = false }: RepayLoanModalProps) {
  const t = useT();
  const editing = !!existing;
  // A repayment doesn't have to be credited to a cash account -- the money
  // may already be accounted for elsewhere, or this is a write-off. Default
  // to on (the common case, and what every payment used to do
  // unconditionally) but let the merchant skip it.
  const [addToCash, setAddToCash] = useState(editing ? !!existing?.accountId : true);
  const [accountId, setAccountId] = useState(
    existing?.accountId || accounts.find(a => a.currency === loan.currency)?.id || accounts[0]?.id || ''
  );
  const [amount, setAmount] = useState(String(existing?.amount ?? (remaining || '')));
  const [date, setDate] = useState(() => toLocalInput(existing?.ts ?? Date.now()));
  const [note, setNote] = useState(existing?.note || '');
  const [method, setMethod] = useState<RepaymentMethod>(existing?.method ?? defaultMethod(accounts, accountId));
  const [methodTouched, setMethodTouched] = useState(!!existing?.method);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const amtNum = num(amount, 0);

  useEffect(() => {
    if (!methodTouched && addToCash) setMethod(defaultMethod(accounts, accountId));
  }, [accountId, addToCash, accounts, methodTouched]);

  const selectStyle: React.CSSProperties = {
    width: '100%', padding: '8px 10px', fontSize: 12, borderRadius: 6,
    border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)', cursor: 'pointer', outline: 'none',
  };
  const optionStyle: React.CSSProperties = { background: 'var(--panel)', color: 'var(--text)' };

  const handle = async () => {
    if (saving) return;
    setErr('');
    if (addToCash && !accountId) { setErr(t('loanRepaymentAccount')); return; }
    const ts = new Date(date).getTime();
    if (!Number.isFinite(ts)) { setErr(t('date')); return; }
    setSaving(true);
    try {
      await onSave(addToCash ? accountId : null, amtNum, ts, note.trim() || undefined, method);
    } catch (error) {
      // A failure here is unexpected -- commit() itself already toasts on a
      // save failure and returns without throwing, so reaching this catch
      // means something threw before that point. Surface it instead of
      // leaving the click looking like it silently did nothing.
      setErr(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={onClose}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
      <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '22px 24px', width: '100%', maxWidth: 380, maxHeight: isMobile ? MOBILE_SHEET_MAX_HEIGHT : '88vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div style={{ fontSize: 14, fontWeight: 800 }}>{editing ? t('loanEditPayment') : t('loanAddRepayment')}</div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>✕</button>
        </div>

        <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 10 }}>
          {editing ? t('loanPaymentCap') : t('loanRemaining')}: <strong className="mono" style={{ color: 'var(--text)' }}>{fmtTotal(remaining)} {loan.currency}</strong>
        </div>

        <div className="field2" style={{ marginBottom: 10 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>
            <input type="checkbox" checked={addToCash} onChange={e => setAddToCash(e.target.checked)} />
            {t('loanAddCash')}
          </label>
          <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 3 }}>{t('loanAddCashHint')}</div>
        </div>

        {addToCash && (
          <div className="field2" style={{ marginBottom: 10 }}>
            <div className="lbl">{t('loanRepaymentAccount')}</div>
            <ModernSelect value={accountId} onChange={e => setAccountId(e.target.value)} style={selectStyle}>
              {accounts.map(a => <option key={a.id} value={a.id} style={optionStyle}>{a.name} ({a.currency})</option>)}
            </ModernSelect>
          </div>
        )}

        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('loanRepaymentAmount')}</div>
          <div className="inputBox"><input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" autoFocus /></div>
        </div>

        <PaymentMethodField value={method} onChange={m => { setMethod(m); setMethodTouched(true); }} />

        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('loanRepaymentDate')}</div>
          <div className="inputBox"><input type="datetime-local" value={date} onChange={e => setDate(e.target.value)} /></div>
        </div>

        <div className="field2" style={{ marginBottom: 14 }}>
          <div className="lbl">{t('loanNoteLabel')}</div>
          <div className="inputBox"><input value={note} onChange={e => setNote(e.target.value)} placeholder={t('loanRepaymentNotePh')} /></div>
        </div>

        {err && <div style={{ color: 'var(--bad)', fontSize: 11, marginBottom: 10 }}>⚠ {err}</div>}
        <div className="formActions">
          <button className="btn secondary" onClick={onClose} disabled={saving}>{t('cancel')}</button>
          <button className="btn" onClick={handle} disabled={saving}>
            {saving ? `${t('saving') || 'Saving…'}` : (editing ? t('saveChanges') : t('loanAddRepayment'))}
          </button>
        </div>
      </div>
    </div>
  );
}

interface EditPaymentGroupModalProps {
  group: PaymentGroup;
  accounts: CashAccount[];
  onSave: (patch: { ts: number; note?: string; accountId: string | null; method?: RepaymentMethod }) => Promise<boolean | void> | void;
  onClose: () => void;
  isMobile?: boolean;
}
/**
 * Edits a whole day's grouped payment at once -- date, note, and whether it's
 * cash-linked -- instead of opening each underlying order's repayment one by
 * one. Amounts are untouched: each still belongs to a specific loan's
 * balance, so there's no single day total to redistribute across orders.
 */
function EditPaymentGroupModal({ group, accounts, onSave, onClose, isMobile = false }: EditPaymentGroupModalProps) {
  const t = useT();
  const [addToCash, setAddToCash] = useState(!!group.accountName);
  const [accountId, setAccountId] = useState(accounts[0]?.id || '');
  const [date, setDate] = useState(() => toLocalInput(group.ts));
  const [note, setNote] = useState(group.description || '');
  const [method, setMethod] = useState<RepaymentMethod>(group.method ?? defaultMethod(accounts, accounts[0]?.id || ''));
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const selectStyle: React.CSSProperties = {
    width: '100%', padding: '8px 10px', fontSize: 12, borderRadius: 6,
    border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)', cursor: 'pointer', outline: 'none',
  };
  const optionStyle: React.CSSProperties = { background: 'var(--panel)', color: 'var(--text)' };

  const handle = async () => {
    if (saving) return;
    setErr('');
    if (addToCash && !accountId) { setErr(t('loanRepaymentAccount')); return; }
    const ts = new Date(date).getTime();
    if (!Number.isFinite(ts)) { setErr(t('date')); return; }
    setSaving(true);
    try {
      await onSave({ ts, note: note.trim() || undefined, accountId: addToCash ? accountId : null, method });
    } catch (error) {
      setErr(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={onClose}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
      <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '22px 24px', width: '100%', maxWidth: 380, maxHeight: isMobile ? MOBILE_SHEET_MAX_HEIGHT : '88vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div style={{ fontSize: 14, fontWeight: 800 }}>{t('loanEditDayPayments')}</div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>✕</button>
        </div>

        <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 14 }}>
          {t('loanEditDayPaymentsHint').replace('{n}', String(group.members.length))}
        </div>

        <div className="field2" style={{ marginBottom: 10 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>
            <input type="checkbox" checked={addToCash} onChange={e => setAddToCash(e.target.checked)} />
            {t('loanAddCash')}
          </label>
          <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 3 }}>{t('loanAddCashHint')}</div>
        </div>

        {addToCash && (
          <div className="field2" style={{ marginBottom: 10 }}>
            <div className="lbl">{t('loanRepaymentAccount')}</div>
            <ModernSelect value={accountId} onChange={e => setAccountId(e.target.value)} style={selectStyle}>
              {accounts.map(a => <option key={a.id} value={a.id} style={optionStyle}>{a.name} ({a.currency})</option>)}
            </ModernSelect>
          </div>
        )}

        <PaymentMethodField value={method} onChange={setMethod} />

        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('loanRepaymentDate')}</div>
          <div className="inputBox"><input type="datetime-local" value={date} onChange={e => setDate(e.target.value)} /></div>
        </div>

        <div className="field2" style={{ marginBottom: 14 }}>
          <div className="lbl">{t('loanNoteLabel')}</div>
          <div className="inputBox"><input value={note} onChange={e => setNote(e.target.value)} placeholder={t('loanRepaymentNotePh')} /></div>
        </div>

        {err && <div style={{ color: 'var(--bad)', fontSize: 11, marginBottom: 10 }}>⚠ {err}</div>}
        <div className="formActions">
          <button className="btn secondary" onClick={onClose} disabled={saving}>{t('cancel')}</button>
          <button className="btn" onClick={handle} disabled={saving}>
            {saving ? `${t('saving') || 'Saving…'}` : t('saveChanges')}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── CashCounterModal ─────────────────────────────────────────────
// Physical banknote tally → total → what to do with it: add it onto a
// cash account, apply it against one open customer loan, or split it
// across several loans at once (mirrors SplitRepaymentModal's per-order
// split, just driven by a note count instead of a buyer statement).
// The merchant only ever handles 500/200/100/50 notes, so that's the
// fixed denomination set — no per-currency variation.
const NOTE_DENOMINATIONS = [500, 200, 100, 50];

// Accepts shorthand like "50k" (50,000) or "1.2m" (1,200,000) alongside a
// plain number, so a merchant can skip the note-by-note tally when they
// already know the total.
function parseShorthandAmount(input: string): number {
  const trimmed = input.trim().toLowerCase();
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*(k|m)?$/);
  if (!match) return 0;
  const value = parseFloat(match[1]);
  if (!Number.isFinite(value)) return 0;
  if (match[2] === 'k') return value * 1_000;
  if (match[2] === 'm') return value * 1_000_000;
  return value;
}

function todayDateStr(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

const COUNTER_STEPS = ['count', 'action', 'confirm'] as const;
type CounterStep = typeof COUNTER_STEPS[number];
type CounterMode = 'notes' | 'amount';

interface CashCounterModalProps {
  accounts: CashAccount[];
  balances: Map<string, number>;
  loans: CustomerLoan[];
  customers: Customer[];
  getLoanRemaining: (loan: CustomerLoan) => number;
  onAddToCash: (entry: CashLedgerEntry) => void;
  onRepayLoan: (loan: CustomerLoan, accountId: string | null, amount: number, ts: number, note?: string, banknoteBreakdown?: Record<number, number>) => void | Promise<void>;
  onSplitRepay: (allocations: Array<{ loan: CustomerLoan; amount: number }>, accountId: string | null, ts: number, note?: string, banknoteBreakdown?: Record<number, number>) => Promise<boolean> | void;
  onClose: () => void;
  isMobile?: boolean;
}
function CashCounterModal({
  accounts, balances, loans, customers, getLoanRemaining, onAddToCash, onRepayLoan, onSplitRepay, onClose, isMobile = false,
}: CashCounterModalProps) {
  const t = useT();
  const countableAccounts = useMemo(
    () => accounts.filter(a => a.status === 'active' && a.currency !== 'USDT'),
    [accounts]
  );
  const [accountId, setAccountId] = useState(countableAccounts[0]?.id || '');
  const account = countableAccounts.find(a => a.id === accountId) || countableAccounts[0];

  const [counts, setCounts] = useState<Record<number, string>>({});
  const [countMode, setCountMode] = useState<CounterMode>('notes');
  const [quickAmount, setQuickAmount] = useState('');
  const [step, setStep] = useState<CounterStep>('count');
  // Actions are not mutually exclusive: a merchant can put part of the same
  // counted cash onto the account balance and use the rest to repay one or
  // more open loans, all in a single pass.
  const [actions, setActions] = useState<Set<'add' | 'repay'>>(new Set());
  const [cashAmount, setCashAmount] = useState('');
  const [splitSelected, setSplitSelected] = useState<Set<string>>(new Set());
  const [splitAmounts, setSplitAmounts] = useState<Record<string, string>>({});
  // Whether the loan(s) being repaid here also credit the cash account -- on
  // by default (today's only behavior), turned off when the counted cash
  // isn't actually going into this account (already accounted for
  // elsewhere, handed over outside the tracker, etc.) and this pass should
  // only mark the loan(s) repaid.
  const [repayAddsCash, setRepayAddsCash] = useState(true);
  const [note, setNote] = useState('');
  const [dateStr, setDateStr] = useState(todayDateStr());
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const total = useMemo(
    () => countMode === 'amount'
      ? parseShorthandAmount(quickAmount)
      : NOTE_DENOMINATIONS.reduce((sum, d) => sum + d * num(counts[d], 0), 0),
    [countMode, quickAmount, counts]
  );
  const noteCountEntries = useMemo(
    () => NOTE_DENOMINATIONS.filter(d => num(counts[d], 0) > 0).map(d => ({ d, n: num(counts[d], 0) })),
    [counts]
  );
  const noteCountSummary = useMemo(
    () => countMode === 'amount'
      ? fmtTotal(parseShorthandAmount(quickAmount))
      : noteCountEntries.map(({ d, n }) => `${n}×${d}`).join(' + '),
    [countMode, quickAmount, noteCountEntries]
  );
  const selectedTs = useMemo(() => {
    const parsed = new Date(`${dateStr}T12:00:00`);
    return Number.isNaN(parsed.getTime()) ? Date.now() : parsed.getTime();
  }, [dateStr]);

  const relevantLoans = useMemo(
    () => account ? loans.filter(l => l.currency === account.currency && getLoanRemaining(l) > 0) : [],
    [loans, account, getLoanRemaining]
  );
  const customerName = (id: string) => { const c = customers.find(x => x.id === id); return c ? resolveCustomerName(c, t.lang) : id; };

  const cashAllocated = actions.has('add') ? num(cashAmount, 0) : 0;
  const splitAllocated = useMemo(
    () => Array.from(splitSelected).reduce((sum, id) => sum + num(splitAmounts[id], 0), 0),
    [splitSelected, splitAmounts]
  );
  const totalAllocated = cashAllocated + (actions.has('repay') ? splitAllocated : 0);
  const splitLeftover = total - totalAllocated;

  // Cash is the "remainder" bucket: whenever loans are also being repaid,
  // keep the cash amount in sync with whatever the checked loans don't
  // absorb, the same way an unchecked-but-implied leftover works in the
  // pure loan-split flow. Loans are auto-filled first (see toggleSplitLoan)
  // and cash simply mops up what's left.
  useEffect(() => {
    if (!actions.has('add')) return;
    const leftover = actions.has('repay') ? Math.max(0, total - splitAllocated) : total;
    setCashAmount(String(leftover));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions.has('add'), actions.has('repay'), splitAllocated, total]);

  const setCount = (denom: number, value: string) => {
    if (!/^\d*$/.test(value)) return;
    setCounts(prev => ({ ...prev, [denom]: value }));
  };
  const bumpCount = (denom: number, delta: number) => setCount(denom, String(Math.max(0, num(counts[denom], 0) + delta)));

  const selectStyle: React.CSSProperties = {
    width: '100%', padding: '9px 10px', fontSize: 12, borderRadius: 8,
    border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)', cursor: 'pointer', outline: 'none',
  };
  const optionStyle: React.CSSProperties = { background: 'var(--panel)', color: 'var(--text)' };

  const resetForClose = () => {
    setCounts({}); setCountMode('notes'); setQuickAmount(''); setStep('count'); setActions(new Set()); setCashAmount('');
    setSplitSelected(new Set()); setSplitAmounts({}); setRepayAddsCash(true); setNote(''); setDateStr(todayDateStr()); setErr('');
  };
  const closeAndReset = () => { resetForClose(); onClose(); };

  const defaultNote = () => note.trim() || `${t('noteCountLbl') || 'Note count'}: ${noteCountSummary}`;

  const toggleAction = (a: 'add' | 'repay') => {
    setActions(prev => {
      const next = new Set(prev);
      if (next.has(a)) next.delete(a); else next.add(a);
      return next;
    });
  };

  const toggleSplitLoan = (loan: CustomerLoan) => {
    setSplitSelected(prev => {
      const next = new Set(prev);
      if (next.has(loan.id)) {
        next.delete(loan.id);
      } else {
        next.add(loan.id);
        // Loans take priority over cash: fill this loan from what the other
        // checked loans haven't claimed. Cash (if also selected) absorbs
        // whatever loans leave over, via the effect above.
        const already = Array.from(next).reduce((sum, id) => sum + (id === loan.id ? 0 : num(splitAmounts[id], 0)), 0);
        const room = Math.max(0, total - already);
        setSplitAmounts(a => ({ ...a, [loan.id]: String(Math.min(getLoanRemaining(loan), room)) }));
      }
      return next;
    });
  };
  const setSplitAmount = (loanId: string, value: string) => {
    if (!/^\d*\.?\d*$/.test(value)) return;
    setSplitAmounts(prev => ({ ...prev, [loanId]: value }));
  };

  /**
   * Selects and fills loans automatically instead of checking each one by
   * hand — oldest debt first, until the counted cash runs out (or every
   * relevant loan is settled). Replaces whatever was manually selected.
   */
  const autoAllocateLoans = () => {
    const sorted = [...relevantLoans].sort((a, b) => a.ts - b.ts);
    let budget = total;
    const nextSelected = new Set<string>();
    const nextAmounts: Record<string, string> = {};
    for (const loan of sorted) {
      if (budget <= 0) break;
      const remaining = getLoanRemaining(loan);
      const amt = Math.min(remaining, budget);
      if (!(amt > 0)) continue;
      nextSelected.add(loan.id);
      nextAmounts[loan.id] = String(amt);
      budget -= amt;
    }
    setSplitSelected(nextSelected);
    setSplitAmounts(nextAmounts);
  };

  const handleConfirm = async () => {
    if (saving || !account) return;
    setErr('');
    const wantsAdd = actions.has('add');
    const wantsRepay = actions.has('repay');
    if (!wantsAdd && !wantsRepay) { setErr(t('enterValidAmount') || 'Choose at least one action.'); return; }

    const addAmt = wantsAdd ? num(cashAmount, 0) : 0;
    // When loans are also being repaid, the add-to-cash amount is the
    // auto-computed leftover (read-only in the UI) and can legitimately be
    // zero — the whole count went to loans. Only require a positive amount
    // for a standalone "add cash" action.
    if (wantsAdd && !wantsRepay && !(addAmt > 0)) { setErr(t('enterValidAmount')); return; }

    const allocations = wantsRepay
      ? Array.from(splitSelected)
          .map(id => ({ loan: relevantLoans.find(l => l.id === id)!, amount: num(splitAmounts[id], 0) }))
          .filter(a => a.loan && a.amount > 0)
      : [];
    if (wantsRepay && allocations.length === 0) { setErr(t('loanRepaymentAccount') || 'Select at least one loan.'); return; }
    for (const a of allocations) {
      if (a.amount > getLoanRemaining(a.loan) + 0.005) { setErr(`${customerName(a.loan.customerId)}: ${t('loanPaymentCap') || 'amount exceeds what is owed'}`); return; }
    }
    if (addAmt + allocations.reduce((s, a) => s + a.amount, 0) > total + 0.005) {
      setErr(t('cashCounterSplitOverAllocated') || 'Allocated amount exceeds what you counted.');
      return;
    }

    setSaving(true);
    try {
      // The physical count describes everything that was counted, not just
      // whatever share ends up on the cash account — some of it may have
      // been carved off to a loan repayment. Attach the full breakdown to
      // whichever entry represents this counting pass: the cash entry when
      // one exists, otherwise the loan repayment itself.
      const banknoteBreakdown = countMode === 'notes' && noteCountEntries.length > 0
        ? Object.fromEntries(noteCountEntries.map(({ d, n }) => [d, n]))
        : undefined;
      if (addAmt > 0) {
        const entry: CashLedgerEntry = {
          id: uid(), ts: selectedTs, type: 'deposit', accountId: account.id,
          direction: 'in', amount: addAmt, currency: account.currency,
          note: defaultNote(),
          ...(banknoteBreakdown ? { banknoteBreakdown } : {}),
        };
        onAddToCash(entry);
      }
      const repayAccountId = repayAddsCash ? account.id : null;
      const repayBreakdown = wantsAdd ? undefined : banknoteBreakdown;
      if (allocations.length === 1) {
        await onRepayLoan(allocations[0].loan, repayAccountId, allocations[0].amount, selectedTs, defaultNote(), repayBreakdown);
      } else if (allocations.length > 1) {
        const ok = await onSplitRepay(allocations, repayAccountId, selectedTs, defaultNote(), repayBreakdown);
        if (ok === false) { setErr(t('saveFailed') || 'Save failed'); setSaving(false); return; }
      }
      closeAndReset();
    } catch (error) {
      setErr(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const stepIndex = COUNTER_STEPS.indexOf(step);
  const stepLabel: Record<CounterStep, string> = {
    count: t('cashCounterStepCount') || 'Count',
    action: t('cashCounterStepChoose') || 'Choose',
    confirm: t('cashCounterStepConfirm') || 'Confirm',
  };

  if (!account) {
    return (
      <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: MOBILE_MODAL_PADDING }} onClick={onClose}>
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
        <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: 12, padding: 24, width: '100%', maxWidth: 360 }} onClick={e => e.stopPropagation()}>
          <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 10 }}>🧮 {t('countCashBtn') || 'Count Cash'}</div>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 16 }}>{t('noCashAccountsTitle')}</div>
          <div className="formActions"><button className="btn secondary" onClick={onClose}>{t('cancel')}</button></div>
        </div>
      </div>
    );
  }

  return (
    <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={onClose}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
      <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '22px 24px', width: '100%', maxWidth: 440, boxShadow: '0 20px 60px rgba(0,0,0,.5)', maxHeight: isMobile ? MOBILE_SHEET_MAX_HEIGHT : '88vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text)' }}>🧮 {t('countCashBtn') || 'Count Cash'}</div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>✕</button>
        </div>

        {/* Step indicator */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 16 }}>
          {COUNTER_STEPS.map((s, i) => (
            <Fragment key={s}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <div style={{
                  width: 18, height: 18, borderRadius: 999, fontSize: 9, fontWeight: 800,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: i <= stepIndex ? 'var(--brand)' : 'var(--panel)',
                  color: i <= stepIndex ? '#fff' : 'var(--muted)',
                  border: i <= stepIndex ? 'none' : '1px solid var(--line)',
                }}>{i + 1}</div>
                <span style={{ fontSize: 10, fontWeight: 700, color: i <= stepIndex ? 'var(--text)' : 'var(--muted)' }}>{stepLabel[s]}</span>
              </div>
              {i < COUNTER_STEPS.length - 1 && <div style={{ flex: 1, height: 1, background: i < stepIndex ? 'var(--brand)' : 'var(--line)' }} />}
            </Fragment>
          ))}
        </div>

        {step === 'count' && (
          <>
            <div className="field2" style={{ marginBottom: 14 }}>
              <div className="lbl">{t('cashAccountsTab')}</div>
              <ModernSelect value={accountId || account.id} onChange={e => { setAccountId(e.target.value); setCounts({}); }} style={selectStyle}>
                {countableAccounts.map(a => (
                  <option key={a.id} value={a.id} style={optionStyle}>{a.name} — {fmtTotal(balances.get(a.id) || 0)} {a.currency}{negativeAccountTag(balances.get(a.id) || 0, t('owedTag'))}</option>
                ))}
              </ModernSelect>
            </div>

            <div className="modeToggle" style={{ marginBottom: 12 }}>
              <button className={countMode === 'notes' ? 'active' : ''} onClick={() => setCountMode('notes')}>
                {t('cashCounterModeNotes') || 'Count notes'}
              </button>
              <button className={countMode === 'amount' ? 'active' : ''} onClick={() => setCountMode('amount')}>
                {t('cashCounterModeAmount') || 'Enter total'}
              </button>
            </div>

            {countMode === 'notes' ? (
              <div style={{ display: 'grid', gap: 10, marginBottom: 14 }}>
                {NOTE_DENOMINATIONS.map(d => {
                  const n = num(counts[d], 0);
                  return (
                    <div key={d} style={{
                      display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 10,
                      border: '1px solid ' + (n > 0 ? 'color-mix(in srgb, var(--brand) 35%, transparent)' : 'var(--line)'),
                      background: n > 0 ? 'color-mix(in srgb, var(--brand) 6%, transparent)' : 'var(--panel)',
                    }}>
                      <div style={{
                        width: 46, height: 30, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 12, fontWeight: 900, flexShrink: 0, background: 'color-mix(in srgb, var(--brand) 14%, transparent)', color: 'var(--brand)',
                      }} className="mono">{d}</div>
                      <button
                        className="rowBtn" style={{ width: 32, height: 32, padding: 0, fontSize: 16, fontWeight: 800, flexShrink: 0 }}
                        onClick={() => bumpCount(d, -1)}
                        disabled={n === 0}
                      >−</button>
                      <input
                        inputMode="numeric" value={counts[d] ?? ''} onChange={e => setCount(d, e.target.value)}
                        placeholder="0" style={{ width: 48, textAlign: 'center', padding: '6px 4px', fontSize: 14, fontWeight: 700, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--panel2)', color: 'var(--text)' }}
                      />
                      <button
                        className="rowBtn" style={{ width: 32, height: 32, padding: 0, fontSize: 16, fontWeight: 800, flexShrink: 0 }}
                        onClick={() => bumpCount(d, 1)}
                      >+</button>
                      <div style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 700, color: n > 0 ? 'var(--text)' : 'var(--muted)' }} className="mono">
                        {n > 0 ? fmtAmt(d * n, account.currency) : '—'}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="field2" style={{ marginBottom: 14 }}>
                <div className="lbl">{t('cashCounterQuickAmountLbl') || 'Total amount'}</div>
                <div className="inputBox">
                  <input
                    inputMode="decimal" value={quickAmount} onChange={e => setQuickAmount(e.target.value)}
                    placeholder="e.g. 50k" style={{ fontSize: isMobile ? 16 : undefined }}
                  />
                </div>
                <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 2 }}>
                  {t('cashCounterQuickAmountHint') || 'You can type shorthand like 50k or 1.2m'}
                </div>
              </div>
            )}

            <div style={{
              background: total > 0 ? 'color-mix(in srgb, var(--good) 10%, transparent)' : 'color-mix(in srgb, var(--brand) 8%, transparent)',
              border: '1px solid ' + (total > 0 ? 'color-mix(in srgb, var(--good) 30%, transparent)' : 'color-mix(in srgb, var(--brand) 20%, transparent)'),
              borderRadius: 10, padding: '12px 14px', marginBottom: 14,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 11, color: 'var(--muted)' }}>{t('cashCounterTotalLbl') || 'Total counted'}</span>
                <span className="mono" style={{ fontWeight: 900, fontSize: 20, color: total > 0 ? 'var(--good)' : 'var(--brand)' }}>{fmtTotal(total)} {account.currency}</span>
              </div>
              {noteCountEntries.length > 0 && (
                <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 4 }}>{noteCountSummary}</div>
              )}
            </div>

            <div className="formActions">
              <button className="btn secondary" onClick={onClose}>{t('cancel')}</button>
              <button className="btn" disabled={!(total > 0)} onClick={() => setStep('action')}>
                {t('continueBtn') || 'Continue'}
              </button>
            </div>
          </>
        )}

        {step === 'action' && (
          <>
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16,
              background: 'color-mix(in srgb, var(--good) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--good) 25%, transparent)', borderRadius: 10, padding: '10px 14px',
            }}>
              <div>
                <div style={{ fontSize: 10, color: 'var(--muted)' }}>{t('cashCounterCountedLbl') || 'You counted'}</div>
                <div className="mono" style={{ fontSize: 18, fontWeight: 900 }}>{fmtTotal(total)} {account.currency}</div>
              </div>
              <button className="rowBtn" style={{ fontSize: 10 }} onClick={() => setStep('count')}>{t('cashCounterRecount') || '✏️ Recount'}</button>
            </div>

            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 10 }}>{t('cashCounterActionPrompt') || 'What do you want to do with this cash? (pick one or both)'}</div>
            <div style={{ display: 'grid', gap: 8, marginBottom: 14 }}>
              <button
                className="rowBtn" style={{
                  padding: '14px', display: 'flex', alignItems: 'center', gap: 12, justifyContent: 'flex-start', fontSize: 12, fontWeight: 700, textAlign: 'left',
                  border: '1px solid ' + (actions.has('add') ? 'color-mix(in srgb, var(--brand) 45%, transparent)' : 'var(--line)'),
                  background: actions.has('add') ? 'color-mix(in srgb, var(--brand) 8%, transparent)' : undefined,
                }}
                onClick={() => toggleAction('add')}
              >
                <input type="checkbox" checked={actions.has('add')} readOnly style={{ width: 16, height: 16, flexShrink: 0 }} />
                <span style={{ fontSize: 18 }}>➕</span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span>{t('cashCounterAddToCash') || 'Add to cash balance'}</span>
                  <span style={{ fontSize: 10, fontWeight: 400, color: 'var(--muted)' }}>{t('cashCounterAddToCashDesc') || `Deposit into ${account.name}`}</span>
                </span>
              </button>
              <button
                className="rowBtn" style={{
                  padding: '14px', display: 'flex', alignItems: 'center', gap: 12, justifyContent: 'flex-start', fontSize: 12, fontWeight: 700, textAlign: 'left',
                  border: '1px solid ' + (actions.has('repay') ? 'color-mix(in srgb, var(--brand) 45%, transparent)' : 'var(--line)'),
                  background: actions.has('repay') ? 'color-mix(in srgb, var(--brand) 8%, transparent)' : undefined,
                }}
                disabled={relevantLoans.length === 0}
                onClick={() => {
                  toggleAction('repay');
                  if (!actions.has('repay')) {
                    const first = relevantLoans[0];
                    if (first) toggleSplitLoan(first);
                  } else {
                    setSplitSelected(new Set()); setSplitAmounts({});
                  }
                }}
              >
                <input type="checkbox" checked={actions.has('repay')} readOnly style={{ width: 16, height: 16, flexShrink: 0 }} />
                <span style={{ fontSize: 18 }}>💳</span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}>
                  <span>{t('cashCounterRepayLoan') || 'Repay loan(s)'}</span>
                  <span style={{ fontSize: 10, fontWeight: 400, color: 'var(--muted)' }}>
                    {relevantLoans.length === 0 ? t('kpiNoLoans') : (t('cashCounterRepayLoanDesc') || 'Apply part or all of this cash to one or more customers')}
                  </span>
                </span>
              </button>
            </div>

            <div className="formActions">
              <button className="btn secondary" onClick={() => setStep('count')}>{t('back') || 'Back'}</button>
              <button className="btn" disabled={actions.size === 0} onClick={() => setStep('confirm')}>
                {t('continueBtn') || 'Continue'}
              </button>
            </div>
          </>
        )}

        {step === 'confirm' && (
          <>
            {actions.has('add') && (
              <div className="field2" style={{ marginBottom: 14 }}>
                <div className="lbl">{t('cashCounterAddToCash') || 'Add to cash balance'} → {account.name}</div>
                {actions.has('repay') ? (
                  <>
                    <div className="inputBox">
                      <input inputMode="decimal" value={cashAmount} readOnly style={{ opacity: 0.75, cursor: 'not-allowed' }} />
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 4 }}>
                      {t('cashCounterAddToCashAutoHint') || 'Auto-calculated — the counted amount minus the loan repayments below.'}
                    </div>
                  </>
                ) : (
                  <div className="inputBox"><input inputMode="decimal" value={cashAmount} onChange={e => setCashAmount(e.target.value)} placeholder="0.00" /></div>
                )}
              </div>
            )}

            {actions.has('repay') && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                  <div style={{ fontSize: 11, color: 'var(--muted)', flex: 1, minWidth: 180 }}>
                    {t('cashCounterSplitHint') || 'Check off which customers this payment covers — the amount auto-fills up to what each owes.'}
                  </div>
                  {relevantLoans.length > 1 && (
                    <button className="rowBtn" style={{ fontSize: 10, padding: '4px 10px', whiteSpace: 'nowrap' }} onClick={autoAllocateLoans}>
                      🪄 {t('cashCounterAutoAllocate') || 'Auto repay oldest first'}
                    </button>
                  )}
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12, fontWeight: 700, marginBottom: 4 }}>
                  <input type="checkbox" checked={repayAddsCash} onChange={e => setRepayAddsCash(e.target.checked)} />
                  {t('loanAddCash')}
                </label>
                <div style={{ fontSize: 10, color: 'var(--muted)', marginBottom: 10 }}>{t('loanAddCashHint')}</div>
                <div style={{ display: 'grid', gap: 6, marginBottom: 12, maxHeight: 220, overflowY: 'auto' }}>
                  {relevantLoans.map(l => {
                    const checked = splitSelected.has(l.id);
                    const remaining = getLoanRemaining(l);
                    return (
                      <div key={l.id} style={{
                        display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 8,
                        border: '1px solid ' + (checked ? 'color-mix(in srgb, var(--brand) 35%, transparent)' : 'var(--line)'),
                        background: checked ? 'color-mix(in srgb, var(--brand) 6%, transparent)' : 'var(--panel)',
                      }}>
                        <input type="checkbox" checked={checked} onChange={() => toggleSplitLoan(l)} style={{ width: 16, height: 16, flexShrink: 0 }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 11, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{customerName(l.customerId)}</div>
                          <div style={{ fontSize: 9, color: 'var(--muted)' }}>{t('loanRemaining')}: {fmtTotal(remaining)} {l.currency}</div>
                        </div>
                        {checked && (
                          <input
                            inputMode="decimal" value={splitAmounts[l.id] ?? ''} onChange={e => setSplitAmount(l.id, e.target.value)}
                            style={{ width: 72, textAlign: 'right', padding: '5px 6px', fontSize: 12, fontWeight: 700, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--panel2)', color: 'var(--text)' }}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderRadius: 10, marginBottom: 14,
              background: Math.abs(splitLeftover) < 0.005 ? 'color-mix(in srgb, var(--good) 10%, transparent)' : 'color-mix(in srgb, var(--warn) 10%, transparent)',
              border: '1px solid ' + (Math.abs(splitLeftover) < 0.005 ? 'color-mix(in srgb, var(--good) 30%, transparent)' : 'color-mix(in srgb, var(--warn) 30%, transparent)'),
            }}>
              <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                {splitLeftover > 0.005 ? (t('cashCounterLeftToAllocate') || 'Left to allocate') : splitLeftover < -0.005 ? (t('cashCounterOverAllocated') || 'Over-allocated') : (t('cashCounterFullyAllocated') || 'Fully allocated')}
              </span>
              <span className="mono" style={{ fontWeight: 900, fontSize: 14, color: Math.abs(splitLeftover) < 0.005 ? 'var(--good)' : 'var(--warn)' }}>
                {fmtTotal(Math.abs(splitLeftover))} {account.currency}
              </span>
            </div>

            <div className="field2" style={{ marginBottom: 14 }}>
              <div className="lbl">{t('cashCounterDateLbl') || 'Date'}</div>
              <div className="inputBox">
                <input
                  type="date" value={dateStr} onChange={e => setDateStr(e.target.value || todayDateStr())}
                  style={{ fontSize: isMobile ? 16 : undefined, colorScheme: 'dark' }}
                />
              </div>
            </div>

            <div className="field2" style={{ marginBottom: 14 }}>
              <div className="lbl">{t('noteOptional')}</div>
              <div className="inputBox"><input value={note} onChange={e => setNote(e.target.value)} placeholder={noteCountSummary} /></div>
            </div>
            {err && <div style={{ color: 'var(--bad)', fontSize: 11, marginBottom: 10 }}>⚠ {err}</div>}
            <div className="formActions">
              <button className="btn secondary" onClick={() => setStep('action')} disabled={saving}>{t('back') || 'Back'}</button>
              <button className="btn" style={{ background: 'var(--good)', color: '#000' }} onClick={handleConfirm} disabled={saving}>
                {saving ? `${t('saving') || 'Saving…'}` : (t('cashCounterConfirmAdd') || 'Confirm')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── AccountLedgerModal ────────────────────────────────────────────
// Per-account drill-down: everything added to or withdrawn from one
// specific cash account, newest first, with a running balance. Opened
// by tapping an account card in the Accounts tab — this is the detail
// view that used to live behind the standalone Ledger tab.
interface AccountLedgerModalProps {
  account: CashAccount;
  entries: CashLedgerEntry[];
  accounts: CashAccount[];
  smsTransactions?: BankTransaction[];
  balance: number;
  typeLabels: Record<LedgerEntryType, string>;
  onClose: () => void;
  onEditNote?: (entryId: string, note: string) => void;
  isMobile?: boolean;
}
export function AccountLedgerModal({ account, entries, accounts, smsTransactions = [], balance, typeLabels, onClose, onEditNote, isMobile = false }: AccountLedgerModalProps) {
  const t = useT();
  const [typeFilter, setTypeFilter] = useState('');
  // A day or period (YYYY-MM-DD); with the second day empty the period is just the first.
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteValue, setEditingNoteValue] = useState('');

  const startEditNote = (entry: CashLedgerEntry) => {
    setEditingNoteId(entry.id);
    setEditingNoteValue(entry.note || '');
  };
  const cancelEditNote = () => { setEditingNoteId(null); setEditingNoteValue(''); };
  const saveEditNote = (entryId: string) => {
    onEditNote?.(entryId, editingNoteValue.trim());
    cancelEditNote();
  };

  const sorted = useMemo(() => [...entries].sort((a, b) => a.ts - b.ts), [entries]);
  const runningBalances = useMemo(() => {
    const map = new Map<string, number>();
    let running = 0;
    for (const e of sorted) {
      running += e.direction === 'in' ? e.amount : -e.amount;
      map.set(e.id, running);
    }
    return map;
  }, [sorted]);

  const rows = useMemo(() => {
    let list = [...sorted].reverse();
    if (typeFilter) list = list.filter(e => e.type === typeFilter);
    if (periodFrom) {
      const from = new Date(`${periodFrom}T00:00:00`).getTime();
      const to = new Date(`${periodTo || periodFrom}T23:59:59.999`).getTime();
      list = list.filter(e => e.ts >= from && e.ts <= to);
    }
    return list;
  }, [sorted, typeFilter, periodFrom, periodTo]);
  const periodIn = useMemo(() => rows.filter(e => e.direction === 'in').reduce((s, e) => s + e.amount, 0), [rows]);
  const periodOut = useMemo(() => rows.filter(e => e.direction === 'out').reduce((s, e) => s + e.amount, 0), [rows]);

  const totalsIn = useMemo(() => entries.filter(e => e.direction === 'in').reduce((s, e) => s + e.amount, 0), [entries]);
  const totalsOut = useMemo(() => entries.filter(e => e.direction === 'out').reduce((s, e) => s + e.amount, 0), [entries]);

  const usedTypes = useMemo(() => Array.from(new Set(entries.map(e => e.type))), [entries]);
  const bankTransactions = useMemo(() => {
    if (!account.smsLink) return [];
    const key = smsLinkKey(account.smsLink);
    return smsTransactions.filter(tx => tx.currency === account.currency && smsLinkKey(tx) === key);
  }, [account.currency, account.smsLink, smsTransactions]);

  const selectStyle: React.CSSProperties = {
    padding: '6px 10px', fontSize: 11, borderRadius: 6, border: '1px solid var(--line)',
    background: 'var(--panel)', color: 'var(--text)', cursor: 'pointer', outline: 'none',
  };
  const optionStyle: React.CSSProperties = { background: 'var(--panel)', color: 'var(--text)' };

  return (
    <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 12 }} onClick={onClose}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
      <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '20px 22px', width: '100%', maxWidth: 640, boxShadow: '0 20px 60px rgba(0,0,0,.5)', maxHeight: isMobile ? MOBILE_SHEET_MAX_HEIGHT : '86vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14, gap: 8 }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text)' }}>{account.name}</div>
            <div style={{ fontSize: 10, color: 'var(--muted)' }}>
              {account.bankName ? `${account.bankName}${account.branch ? ` · ${account.branch}` : ''} · ` : ''}{account.currency}
            </div>
          </div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>✕</button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(3, 1fr)' : 'repeat(3, minmax(0, 1fr))', gap: 8, marginBottom: 14 }}>
          <div style={{ background: 'color-mix(in srgb, var(--brand) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--brand) 20%, transparent)', borderRadius: 8, padding: '8px 10px' }}>
            <div style={{ fontSize: 9, color: 'var(--muted)' }}>{t('availableBalanceLbl')}</div>
            <div className="mono" style={{ fontSize: 14, fontWeight: 900, color: balance < 0 ? 'var(--bad)' : 'var(--text)' }}>{fmtTotal(balance)}</div>
            {balance < 0 && <div style={{ fontSize: 9, color: 'var(--bad)', marginTop: 2 }}>{t('youOweAccountOwner')}</div>}
          </div>
          <div style={{ background: 'color-mix(in srgb, var(--good) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--good) 20%, transparent)', borderRadius: 8, padding: '8px 10px' }}>
            <div style={{ fontSize: 9, color: 'var(--muted)' }}>{t('ledgerTransferIn')}</div>
            <div className="mono" style={{ fontSize: 14, fontWeight: 900, color: 'var(--good)' }}>+{fmtTotal(totalsIn)}</div>
          </div>
          <div style={{ background: 'color-mix(in srgb, var(--bad) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--bad) 20%, transparent)', borderRadius: 8, padding: '8px 10px' }}>
            <div style={{ fontSize: 9, color: 'var(--muted)' }}>{t('ledgerTransferOut')}</div>
            <div className="mono" style={{ fontSize: 14, fontWeight: 900, color: 'var(--bad)' }}>−{fmtTotal(totalsOut)}</div>
          </div>
        </div>

        {bankTransactions.length > 0 && (
          <section className="panel" style={{ padding: 10, marginBottom: 14 }} aria-label="Bank SMS transactions">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline', marginBottom: 8 }}>
              <strong style={{ fontSize: 12 }}>Bank SMS transactions</strong>
              <span className="muted" style={{ fontSize: 10 }}>{bankTransactions.length} individual movements</span>
            </div>
            <div style={{ display: 'grid', gap: 6 }}>
              {bankTransactions.map(tx => {
                const isIn = tx.direction === 'in';
                return (
                  <details key={tx.id} style={{ borderTop: '1px solid var(--line)', paddingTop: 6 }}>
                    <summary style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 11 }}>
                      <span style={{ minWidth: 0 }}>
                        <strong>{txTitle(tx)}</strong>
                        <span className="muted" style={{ display: 'block', fontSize: 9 }}>{fmtTs(tx.timestamp)}{tx.last4 ? ` · ****${tx.last4}` : ''}</span>
                      </span>
                      <strong className="mono" style={{ color: isIn ? 'var(--good)' : 'var(--bad)', whiteSpace: 'nowrap' }}>
                        {isIn ? '+' : tx.direction === 'out' ? '−' : ''}{fmtAmt(tx.amount, tx.currency as CashCurrency)}
                      </strong>
                    </summary>
                    <div style={{ marginTop: 6, display: 'grid', gap: 3, fontSize: 10, color: 'var(--muted)' }}>
                      <div>Bank: <strong>{officialBankName(tx.sender)}</strong> · Account: <strong>****{tx.last4 || '—'}</strong></div>
                      <div>Direction: <strong>{tx.direction}</strong> · Channel: <strong>{tx.channel}</strong>{tx.reference ? ` · Reference: ${tx.reference}` : ''}</div>
                      <pre style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-word', font: 'inherit', color: 'var(--text)' }}>{tx.body}</pre>
                    </div>
                  </details>
                );
              })}
            </div>
          </section>
        )}

        <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          {usedTypes.length > 1 && (
            <ModernSelect value={typeFilter} onChange={e => setTypeFilter(e.target.value)} style={selectStyle}>
              <option value="" style={optionStyle}>{t('allTypesOpt')}</option>
              {usedTypes.map(lType => (
                <option key={lType} value={lType} style={optionStyle}>{typeLabels[lType]}</option>
              ))}
            </ModernSelect>
          )}
          <PeriodPicker
            from={periodFrom}
            to={periodTo}
            onChange={(from, to) => { setPeriodFrom(from); setPeriodTo(to); }}
            lang={t.lang === 'ar' ? 'ar' : 'en'}
            title={t('filterByDate')}
            emptyLabel={t('filterByDate')}
          />
          {(typeFilter || periodFrom) && <button className="rowBtn" onClick={() => { setTypeFilter(''); setPeriodFrom(''); setPeriodTo(''); }}>✕ {t('clearAll')}</button>}
          <span className="muted" style={{ fontSize: 10 }}>{rows.length} {t('entriesCount')}</span>
          {periodFrom && (
            <span className="mono" style={{ fontSize: 10 }}>
              <strong style={{ color: 'var(--good)' }}>+{fmtTotal(periodIn)}</strong>{' · '}<strong style={{ color: 'var(--bad)' }}>−{fmtTotal(periodOut)}</strong>
            </span>
          )}
        </div>

        {rows.length === 0 ? (
          <div className="empty" style={{ padding: '24px 0' }}>
            <div className="empty-t">{t('noLedgerEntries')}</div>
            <div className="empty-s">{t('cashMovementsAppear')}</div>
          </div>
        ) : isMobile ? (
          <div style={{ display: 'grid', gap: 8 }}>
            {rows.map(entry => {
              const contraAcc = entry.contraAccountId ? accounts.find(a => a.id === entry.contraAccountId) : null;
              const runBal = runningBalances.get(entry.id);
              const isIn = entry.direction === 'in';
              const isStockType = entry.type === 'stock_purchase' || entry.type === 'stock_refund' || entry.type === 'stock_edit_adjust';
              return (
                <div key={entry.id} className="panel" style={{ padding: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                    <span className={`pill ${isStockType ? 'warn' : isIn ? 'good' : 'bad'}`} style={{ fontSize: 10 }}>{entry.type === 'reconcile' && account.smsLink && isSmsReconcileEntry(entry, account.id) ? 'Bank balance sync' : typeLabels[entry.type]}</span>
                    <div className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>{fmtDate(entry.ts)}</div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, fontSize: 11 }}>
                    <div><span className="muted">{t('ledgerColAmount')}:</span> <strong className="mono" style={{ color: isIn ? 'var(--good)' : 'var(--bad)' }}>{isIn ? '+' : '−'}{fmtAmt(entry.amount, entry.currency)}</strong></div>
                    <div><span className="muted">{t('ledgerColBalance')}:</span> <strong className="mono">{runBal !== undefined ? fmtTotal(runBal) : '—'}</strong></div>
                    {contraAcc && <div style={{ gridColumn: 'span 2' }}><span className="muted">{t('transferLbl')}:</span> <strong>↔ {contraAcc.name}</strong></div>}
                    {onEditNote && (
                      <div style={{ gridColumn: 'span 2' }}>
                        {editingNoteId === entry.id ? (
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <div className="inputBox" style={{ flex: 1 }}>
                              <input value={editingNoteValue} onChange={e => setEditingNoteValue(e.target.value)} placeholder={t('notesAccPh')} autoFocus />
                            </div>
                            <button className="rowBtn" style={{ fontSize: 10, minHeight: 34 }} onClick={() => saveEditNote(entry.id)}>{t('save')}</button>
                            <button className="rowBtn" style={{ fontSize: 10, minHeight: 34 }} onClick={cancelEditNote}>{t('cancel')}</button>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--muted)' }}>
                            <span>{entry.note || '—'}</span>
                            <button className="rowBtn" style={{ fontSize: 9, padding: '2px 6px', minHeight: 22 }} onClick={() => startEditNote(entry)}>✏️ {t('edit')}</button>
                          </div>
                        )}
                      </div>
                    )}
                    {!onEditNote && entry.note && <div style={{ gridColumn: 'span 2', color: 'var(--muted)' }}>{entry.note}</div>}
                    {entry.banknoteBreakdown && Object.keys(entry.banknoteBreakdown).length > 0 && (
                      <div style={{ gridColumn: 'span 2', color: 'var(--muted)', fontSize: 10 }}>
                        💵 {Object.entries(entry.banknoteBreakdown)
                          .sort((a, b) => Number(b[0]) - Number(a[0]))
                          .map(([denom, count]) => `${count}×${denom}`)
                          .join(', ')}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th>{t('ledgerColTime')}</th>
                  <th>{t('ledgerColType')}</th>
                  <th className="r">{t('ledgerColAmount')}</th>
                  <th className="r">{t('ledgerColBalance')}</th>
                  <th>{t('ledgerColLinked')}</th>
                  <th>{t('note')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(entry => {
                  const contraAcc = entry.contraAccountId ? accounts.find(a => a.id === entry.contraAccountId) : null;
                  const runBal = runningBalances.get(entry.id);
                  const isIn = entry.direction === 'in';
                  const isStockType = entry.type === 'stock_purchase' || entry.type === 'stock_refund' || entry.type === 'stock_edit_adjust';
                  return (
                    <tr key={entry.id}>
                      <td className="mono" style={{ fontSize: 10, whiteSpace: 'nowrap' }}>{fmtTs(entry.ts)}</td>
                      <td>
                        <span className={`pill ${isStockType ? 'warn' : isIn ? 'good' : 'bad'}`} style={{ fontSize: 9 }}>
                          {entry.type === 'reconcile' && account.smsLink && isSmsReconcileEntry(entry, account.id) ? 'Bank balance sync' : typeLabels[entry.type]}
                        </span>
                        {contraAcc && <span style={{ fontSize: 10, color: 'var(--muted)', marginLeft: 4 }}>↔ {contraAcc.name}</span>}
                      </td>
                      <td className="mono r" style={{ color: isIn ? 'var(--good)' : 'var(--bad)', fontWeight: 700 }}>
                        {isIn ? '+' : '−'}{fmtAmt(entry.amount, entry.currency)}
                      </td>
                      <td className="mono r" style={{ color: 'var(--muted)', fontSize: 11 }}>
                        {runBal !== undefined ? fmtTotal(runBal) : '—'}
                      </td>
                      <td style={{ fontSize: 10 }}>
                        {entry.linkedEntityType === 'batch' && (
                          <span className="pill" style={{ fontSize: 9 }}>📦 Batch</span>
                        )}
                      </td>
                      <td style={{ fontSize: 10, color: 'var(--muted)', maxWidth: 240 }}>
                        {editingNoteId === entry.id ? (
                          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                            <div className="inputBox" style={{ flex: 1, minWidth: 120 }}>
                              <input value={editingNoteValue} onChange={e => setEditingNoteValue(e.target.value)} placeholder={t('notesAccPh')} autoFocus />
                            </div>
                            <button className="rowBtn" style={{ fontSize: 9, padding: '2px 6px', minHeight: 22 }} onClick={() => saveEditNote(entry.id)}>{t('save')}</button>
                            <button className="rowBtn" style={{ fontSize: 9, padding: '2px 6px', minHeight: 22 }} onClick={cancelEditNote}>{t('cancel')}</button>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={entry.banknoteBreakdown ? Object.entries(entry.banknoteBreakdown).sort((a, b) => Number(b[0]) - Number(a[0])).map(([denom, count]) => `${count}×${denom}`).join(', ') : entry.note}>
                              {entry.note || '—'}
                              {entry.banknoteBreakdown && Object.keys(entry.banknoteBreakdown).length > 0 && ' 💵'}
                            </span>
                            {onEditNote && (
                              <button className="rowBtn" style={{ fontSize: 9, padding: '1px 5px', minHeight: 18, flexShrink: 0 }} onClick={() => startEditNote(entry)}>✏️</button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

interface SplitRepaymentModalProps {
  statement: BuyerStatement;
  /** Limits the pickable orders to these ids — used by the per-day payment
      button so one day's orders can be settled without scrolling the rest. */
  restrictToLoanIds?: string[];
  accounts: CashAccount[];
  onSave: (allocations: Array<{ loan: CustomerLoan; amount: number }>, accountId: string | null, ts: number, note?: string, method?: RepaymentMethod) => void;
  onClose: () => void;
  isMobile?: boolean;
}
/**
 * Records one physical payment that the buyer used to close several orders
 * at once. The merchant types the amount actually received, checks off
 * which open orders it covers, and the amount auto-fills into each order
 * as it's checked (capped at what that order still owes) — any leftover
 * is easy to see and nudge by hand before saving.
 */
function SplitRepaymentModal({ statement, restrictToLoanIds, accounts, onSave, onClose, isMobile = false }: SplitRepaymentModalProps) {
  const t = useT();
  const openLoans = useMemo(() => {
    const rows = statement.loans.filter(r => !r.settled);
    if (!restrictToLoanIds) return rows;
    const allowed = new Set(restrictToLoanIds);
    return rows.filter(r => allowed.has(r.loan.id));
  }, [statement, restrictToLoanIds]);
  const [accountId, setAccountId] = useState(
    accounts.find(a => a.currency === statement.currency)?.id || accounts[0]?.id || ''
  );
  const [amountReceived, setAmountReceived] = useState('');
  const [date, setDate] = useState(() => toLocalInput(Date.now()));
  const [note, setNote] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [addToCash, setAddToCash] = useState(true);
  const [method, setMethod] = useState<RepaymentMethod>(() => defaultMethod(accounts, accounts.find(a => a.currency === statement.currency)?.id || accounts[0]?.id || ''));
  const [methodTouched, setMethodTouched] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!methodTouched && addToCash) setMethod(defaultMethod(accounts, accountId));
  }, [accountId, addToCash, accounts, methodTouched]);

  const selectStyle: React.CSSProperties = {
    width: '100%', padding: '8px 10px', fontSize: 12, borderRadius: 6,
    border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)', cursor: 'pointer', outline: 'none',
  };
  const optionStyle: React.CSSProperties = { background: 'var(--panel)', color: 'var(--text)' };

  const receivedNum = num(amountReceived, 0) || 0;
  const allocatedTotal = useMemo(() => (
    Array.from(selected).reduce((sum, id) => sum + (num(amounts[id], 0) || 0), 0)
  ), [selected, amounts]);
  const unallocated = Math.round((receivedNum - allocatedTotal) * 100) / 100;

  const toggle = (loanId: string, remaining: number) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(loanId)) {
        next.delete(loanId);
      } else {
        next.add(loanId);
        // Auto-fill with whatever of the entered amount is still unallocated
        // (capped at what this order owes) — falls back to the full balance
        // when no amount has been typed in yet.
        const fill = receivedNum > 0
          ? Math.max(0, Math.min(remaining, Math.round((receivedNum - allocatedTotal) * 100) / 100))
          : remaining;
        setAmounts(a => (a[loanId] ? a : { ...a, [loanId]: String(fill || remaining) }));
      }
      return next;
    });
  };

  const handle = () => {
    if (addToCash && !accountId) { setErr(t('loanRepaymentAccount')); return; }
    if (!(receivedNum > 0)) { setErr(t('loanSplitPaymentEnterAmount')); return; }
    if (selected.size === 0) { setErr(t('loanSplitPaymentPickOne')); return; }
    if (Math.abs(unallocated) > 0.01) { setErr(t('loanSplitPaymentMustMatch')); return; }
    const ts = new Date(date).getTime();
    if (!Number.isFinite(ts)) { setErr(t('date')); return; }
    const allocations: Array<{ loan: CustomerLoan; amount: number }> = [];
    for (const row of openLoans) {
      if (!selected.has(row.loan.id)) continue;
      const amt = num(amounts[row.loan.id], 0) || 0;
      if (!(amt > 0)) { setErr(t('enterValidAmount')); return; }
      if (amt > row.remaining + 0.005) { setErr(t('loanPaymentCap')); return; }
      allocations.push({ loan: row.loan, amount: amt });
    }
    onSave(allocations, addToCash ? accountId : null, ts, note.trim() || undefined, method);
  };

  return (
    <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={onClose}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
      <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '22px 24px', width: '100%', maxWidth: 480, maxHeight: isMobile ? MOBILE_SHEET_MAX_HEIGHT : '88vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div style={{ fontSize: 14, fontWeight: 800 }}>{t('loanSplitPayment')}</div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>✕</button>
        </div>
        <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 14 }}>{t('loanSplitPaymentHint')}</div>

        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('loanSplitPaymentAmountReceived')}</div>
          <div className="inputBox">
            <input
              inputMode="decimal"
              value={amountReceived}
              onChange={e => setAmountReceived(e.target.value)}
              placeholder="50000"
              autoFocus
            />
          </div>
        </div>

        <div className="field2" style={{ marginBottom: 10 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>
            <input type="checkbox" checked={addToCash} onChange={e => setAddToCash(e.target.checked)} />
            {t('loanAddCash')}
          </label>
          <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 3 }}>{t('loanAddCashHint')}</div>
        </div>

        {addToCash && (
          <div className="field2" style={{ marginBottom: 10 }}>
            <div className="lbl">{t('loanRepaymentAccount')}</div>
            <ModernSelect value={accountId} onChange={e => setAccountId(e.target.value)} style={selectStyle}>
              {accounts.map(a => <option key={a.id} value={a.id} style={optionStyle}>{a.name} ({a.currency})</option>)}
            </ModernSelect>
          </div>
        )}

        <PaymentMethodField value={method} onChange={m => { setMethod(m); setMethodTouched(true); }} />

        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('loanRepaymentDate')}</div>
          <div className="inputBox"><input type="datetime-local" value={date} onChange={e => setDate(e.target.value)} /></div>
        </div>

        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('loanNoteLabel')}</div>
          <div className="inputBox"><input value={note} onChange={e => setNote(e.target.value)} placeholder={t('loanRepaymentNotePh')} /></div>
        </div>

        <div className="lbl" style={{ marginBottom: 6 }}>{t('loanSplitPaymentOrders')}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12, maxHeight: 240, overflowY: 'auto' }}>
          {openLoans.map(row => {
            const checked = selected.has(row.loan.id);
            return (
              <label
                key={row.loan.id}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 6,
                  border: '1px solid var(--line)', background: checked ? 'var(--panel)' : 'transparent', cursor: 'pointer',
                }}
              >
                <input type="checkbox" checked={checked} onChange={() => toggle(row.loan.id, row.remaining)} />
                <span className="mono" style={{ fontSize: 10, whiteSpace: 'nowrap' }}>{row.ref}</span>
                <span style={{ flex: 1, fontSize: 10, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {row.loan.note || '—'}
                </span>
                <span className="mono" style={{ fontSize: 9, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                  {t('loanRemaining')}: {fmtTotal(row.remaining)}
                </span>
                {checked && (
                  <input
                    inputMode="decimal"
                    value={amounts[row.loan.id] ?? ''}
                    onChange={e => setAmounts(a => ({ ...a, [row.loan.id]: e.target.value }))}
                    style={{ width: 80, padding: '4px 6px', fontSize: 11, borderRadius: 4, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' }}
                  />
                )}
              </label>
            );
          })}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, marginBottom: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--muted)' }}>{t('loanSplitPaymentAmountReceived')}</span>
            <strong className="mono">{fmtTotal(receivedNum)} {statement.currency}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--muted)' }}>{t('loanSplitPaymentAllocated')}</span>
            <strong className="mono">{fmtTotal(allocatedTotal)} {statement.currency}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--muted)' }}>{t('loanSplitPaymentUnallocated')}</span>
            <strong className="mono" style={{ color: Math.abs(unallocated) > 0.01 ? 'var(--bad)' : 'var(--good)' }}>
              {fmtTotal(unallocated)} {statement.currency}
            </strong>
          </div>
        </div>

        {err && <div style={{ color: 'var(--bad)', fontSize: 11, marginBottom: 10 }}>⚠ {err}</div>}
        <div className="formActions">
          <button className="btn secondary" onClick={onClose}>{t('cancel')}</button>
          <button className="btn" onClick={handle}>{t('loanSplitPaymentSave')}</button>
        </div>
      </div>
    </div>
  );
}

interface EditLoanModalProps {
  loan: CustomerLoan;
  customers: Customer[];
  onSave: (loanId: string, updates: { customerId: string; principal: number; note?: string }) => void;
  onClose: () => void;
  isMobile?: boolean;
}
function EditLoanModal({ loan, customers, onSave, onClose, isMobile = false }: EditLoanModalProps) {
  const t = useT();
  const [customerId, setCustomerId] = useState(loan.customerId);
  const [principal, setPrincipal] = useState(String(loan.principal));
  const [note, setNote] = useState(loan.note || '');
  const [err, setErr] = useState('');

  const principalNum = num(principal, 0);
  const alreadyRepaid = getLoanRepaid(loan);

  const selectStyle: React.CSSProperties = {
    width: '100%', padding: '8px 10px', fontSize: 12, borderRadius: 6,
    border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)', cursor: 'pointer', outline: 'none',
  };
  const optionStyle: React.CSSProperties = { background: 'var(--panel)', color: 'var(--text)' };

  const handle = () => {
    if (!customerId) { setErr(t('loanSelectCustomer')); return; }
    if (!(principalNum > 0)) { setErr(t('enterValidAmount')); return; }
    if (principalNum < alreadyRepaid) { setErr(`${t('loanPrincipal')} < ${t('loanReceived')} (${fmtTotal(alreadyRepaid)})`); return; }
    onSave(loan.id, { customerId, principal: principalNum, note: note.trim() || undefined });
  };

  return (
    <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={onClose}>
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
      <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '22px 24px', width: '100%', maxWidth: 380 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div style={{ fontSize: 14, fontWeight: 800 }}>{t('edit')} — {t('loans')}</div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>✕</button>
        </div>

        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('loanCustomer')}</div>
          <ModernSelect value={customerId} onChange={e => setCustomerId(e.target.value)} style={selectStyle}>
            {customers.map(c => <option key={c.id} value={c.id} style={optionStyle}>{c.name}</option>)}
          </ModernSelect>
        </div>

        <div className="field2" style={{ marginBottom: 10 }}>
          <div className="lbl">{t('loanPrincipal')} ({loan.currency})</div>
          <div className="inputBox"><input inputMode="decimal" value={principal} onChange={e => setPrincipal(e.target.value)} placeholder="0.00" autoFocus /></div>
        </div>

        <div className="field2" style={{ marginBottom: 14 }}>
          <div className="lbl">{t('loanNoteLabel')}</div>
          <div className="inputBox"><input value={note} onChange={e => setNote(e.target.value)} placeholder="..." /></div>
        </div>

        {err && <div style={{ color: 'var(--bad)', fontSize: 11, marginBottom: 10 }}>⚠ {err}</div>}
        <div className="formActions">
          <button className="btn secondary" onClick={onClose}>{t('cancel')}</button>
          <button className="btn" onClick={handle}>{t('save') || t('edit')}</button>
        </div>
      </div>
    </div>
  );
}

// ── Main CashManagement Component ─────────────────────────────────
interface CashManagementProps {
  redesigned?: boolean;
  state: TrackerState;
  applyState: (next: TrackerState) => void;
  /** DB-first commit variant — resolves only after the server acks. */
  applyStateAndCommit?: (next: TrackerState) => Promise<void>;
  /** Ref to the set of account IDs whose ledger was cleared — prevents sync from restoring them */
  clearedAccountIds?: MutableRefObject<Set<string>>;
  /**
   * False until the cloud tracker snapshot has been read (or cloud sync is
   * disabled). Before that, `state` is still the empty seed state, so an
   * "Accounts tab"/"Loans tab" empty-state render would otherwise flash
   * "no accounts yet" / "no loans yet" ahead of the real data on every
   * mount. Defaults to true so callers that don't pass it (tests, storybook)
   * keep the old behavior.
   */
  cloudLoaded?: boolean;
  /** Base fiat used by Orders and Stock when choosing their automatic account. */
  baseFiat?: 'QAR' | 'EGP';
}

export function CashManagement({ state, applyState, applyStateAndCommit, clearedAccountIds, cloudLoaded = true, redesigned = false, baseFiat = 'QAR' }: CashManagementProps) {
  const t = useT();
  const isMobile = useIsMobile();
  const { user, merchantProfile } = useAuth();
  const accounts = state.cashAccounts || [];
  const ledger = state.cashLedger || [];
  const saveDefaultAccount = (kind: DefaultCashAccountKind, accountId: string) => {
    const next = withDefaultCashAccount(state, kind, accountId);
    if (applyStateAndCommit) void applyStateAndCommit(next);
    else applyState(next);
    toast.success(t('defaultAccountSaved'));
  };
  const deletedLoanIds = state.deletedLoanIds || [];
  const loans = (state.customerLoans || []).filter(l => !deletedLoanIds.includes(l.id));

  const loanedTradeIds = useMemo(() => {
    const s = new Set<string>();
    for (const l of loans) { if (l.tradeId) s.add(l.tradeId); }
    return s;
  }, [loans]);

  // ── Loans view: open loans by customer, closed loans by settlement month ──
  // A settled loan leaves the active list entirely — it belongs to the archive,
  // not to the "who still owes me" view.
  const [loanSubTab, setLoanSubTab] = useState<'orders' | 'payments' | 'closed'>('orders');
  const [loanQuery, setLoanQuery] = useState('');
  const [selectedPaymentMonth, setSelectedPaymentMonth] = useState<string>('all');

  const customerList = useMemo(() => state.customers || [], [state.customers]);

  // Connected customer-portal accounts, so a loan recorded against a
  // customer_user_id that never got a local Customer row still resolves to
  // a real name instead of falling back to the raw uuid — see connectedCustomers
  // below, hoisted here so buyerStatements (right below) can use it.
  const [connectedCustomers, setConnectedCustomers] = useState<ConnectedCustomer[]>([]);
  const [connectedCustomersLoaded, setConnectedCustomersLoaded] = useState(false);

  // A buyer can end up with two ids for the same person: a local Customer.id
  // (from ensureCustomer / imports) and a connected customer's customer_user_id
  // (from materializeListedCustomer). When both exist for the same canonical
  // name, fold the connected id into the local one so loans/statements for
  // that buyer combine into a single row instead of splitting across ids —
  // and the local id wins so an edit/repayment still targets a real Customer.
  const customerIdAlias = useMemo(() => {
    const canonicalIdByName = new Map<string, string>();
    const alias = new Map<string, string>();
    // Two local Customer rows can share a name too -- e.g. a pre-existing
    // exchange-import duplicate from before ensureCustomer started matching
    // names canonically. Fold every later one onto the first id seen.
    for (const c of customerList) {
      const key = canonicalizeName(c.name);
      const canonicalId = canonicalIdByName.get(key);
      if (!canonicalId) {
        canonicalIdByName.set(key, c.id);
      } else if (canonicalId !== c.id) {
        alias.set(c.id, canonicalId);
      }
    }
    for (const cc of connectedCustomers) {
      const key = canonicalizeName(cc.display_name);
      const canonicalId = canonicalIdByName.get(key);
      if (canonicalId && canonicalId !== cc.customer_user_id) {
        alias.set(cc.customer_user_id, canonicalId);
      } else if (!canonicalIdByName.has(key)) {
        canonicalIdByName.set(key, cc.customer_user_id);
      }
    }
    return alias;
  }, [customerList, connectedCustomers]);

  // Fallback Customer rows for any connected customer_user_id that still has
  // no matching local Customer row after aliasing above — keeps buildBuyerStatements
  // from ever falling back to displaying a raw uuid as the buyer name.
  const customersForStatements = useMemo(() => {
    const known = new Set(customerList.map(c => c.id));
    const extra: Customer[] = [];
    for (const cc of connectedCustomers) {
      if (customerIdAlias.has(cc.customer_user_id)) continue;
      if (known.has(cc.customer_user_id)) continue;
      known.add(cc.customer_user_id);
      extra.push({ id: cc.customer_user_id, name: cc.display_name, phone: '', tier: 'C', dailyLimitUSDT: 0, notes: '', createdAt: 0 });
    }
    return extra.length ? [...customerList, ...extra] : customerList;
  }, [customerList, connectedCustomers, customerIdAlias]);

  const filteredLoans = useMemo(() => {
    if (!loanQuery.trim()) return loans;
    return loans.filter(l => loanMatchesQuery(l, customerList.find(c => c.id === l.customerId)?.name, loanQuery));
  }, [loans, loanQuery, customerList]);

  const closedLoanMonths = useMemo(() => groupClosedLoansByMonth(filteredLoans, customerList), [filteredLoans, customerList]);

  // Same FIFO engine OrdersPage runs — computed over ALL trades, not just
  // this buyer's, since FIFO consumption order depends on every trade
  // chronologically. A loaned order's Buy/Net must come from this, not a
  // blended average, to actually match what the Orders page shows for the
  // same order.
  const derivedFifo = useMemo(() => computeFIFO(state.batches, state.trades, state.usdtTransfers), [state.batches, state.trades, state.usdtTransfers]);

  // ── Buyer accounts ──────────────────────────────────────────────
  // One statement per buyer per currency, covering their whole history. The
  // receivables list shows only the buyers still carrying a balance; the
  // statement behind each row keeps the settled loans, so the document the
  // buyer receives is the full account and not just what is overdue today.
  const loansForStatements = useMemo(() => {
    if (customerIdAlias.size === 0) return loans;
    return loans.map(l => {
      const canonicalId = customerIdAlias.get(l.customerId);
      return canonicalId ? { ...l, customerId: canonicalId } : l;
    });
  }, [loans, customerIdAlias]);

  const buyerStatements = useMemo(
    () => buildBuyerStatements({
      loans: loansForStatements,
      customers: customersForStatements,
      trades: state.trades || [],
      accounts,
    }),
    [loansForStatements, customersForStatements, state.trades, accounts],
  );
  const receivableStatements = useMemo(() => (
    buyerStatements.filter(s => s.outstanding > 0 && statementMatchesQuery(s, loanQuery))
  ), [buyerStatements, loanQuery]);

  // ── Payments tab: every payment across every buyer, independent of the
  // Loaned Orders tab — a settled buyer's payment history still belongs
  // here even after they drop out of the receivables list above.
  const paymentBuyerStatements = useMemo(() => (
    buyerStatements
      .filter(s => statementMatchesQuery(s, loanQuery))
      .map(s => ({ stmt: s, payments: s.entries.filter(e => e.kind === 'payment') }))
      .filter(x => x.payments.length > 0)
  ), [buyerStatements, loanQuery]);

  const availablePaymentMonths = useMemo(() => {
    const keys = new Set<string>();
    for (const { payments } of paymentBuyerStatements) {
      for (const p of payments) keys.add(monthKey(p.ts));
    }
    return Array.from(keys).sort().reverse();
  }, [paymentBuyerStatements]);

  const visiblePaymentBuyers = useMemo(() => {
    if (selectedPaymentMonth === 'all') return paymentBuyerStatements;
    return paymentBuyerStatements
      .map(({ stmt, payments }) => ({ stmt, payments: payments.filter(p => monthKey(p.ts) === selectedPaymentMonth) }))
      .filter(x => x.payments.length > 0);
  }, [paymentBuyerStatements, selectedPaymentMonth]);

  const totalVisiblePayments = useMemo(
    () => visiblePaymentBuyers.reduce((sum, x) => sum + x.payments.reduce((s, p) => s + p.credit, 0), 0),
    [visiblePaymentBuyers],
  );

  // Active receivables month filter — same pill row pattern as Orders/Stock.
  // Scoped at the loan level, not the buyer level: a buyer can carry loans
  // from several months while still owing overall, so picking a month keeps
  // only that buyer's loans (and totals) from that month, dropping the buyer
  // entirely if none of their loans fall in it — rather than showing/hiding
  // whole buyers by their earliest-ever loan, which didn't actually filter
  // anything once a buyer had activity spanning more than one month.
  const [selectedLoanMonth, setSelectedLoanMonth] = useState<string>('all');
  const availableLoanMonths = useMemo(() => {
    const keys = new Set<string>();
    for (const s of receivableStatements) {
      for (const row of s.loans) keys.add(monthKey(row.loan.ts));
    }
    return Array.from(keys).sort().reverse();
  }, [receivableStatements]);
  const monthPillLabel = useCallback((m: string) => {
    const [y, mm] = m.split('-');
    return new Date(parseInt(y), parseInt(mm) - 1).toLocaleString(t.lang === 'ar' ? 'ar-EG' : 'en-US', { month: 'short', year: '2-digit' });
  }, [t.lang]);
  const visibleReceivableStatements = useMemo(() => {
    if (selectedLoanMonth === 'all') return receivableStatements;
    const scoped: BuyerStatement[] = [];
    for (const stmt of receivableStatements) {
      const monthLoans = stmt.loans.filter(row => monthKey(row.loan.ts) === selectedLoanMonth);
      if (monthLoans.length === 0) continue;
      const loanIds = new Set(monthLoans.map(row => row.loan.id));
      const entries = stmt.entries.filter(e => loanIds.has(e.loanId));
      const round2 = (n: number) => Math.round(n * 100) / 100;
      const totalLoaned = round2(monthLoans.reduce((s, r) => s + r.principal, 0));
      const totalRepaid = round2(monthLoans.reduce((s, r) => s + r.repaid, 0));
      const outstanding = round2(monthLoans.reduce((s, r) => s + r.remaining, 0));
      const openRows = monthLoans.filter(r => !r.settled);
      const lastPaymentTs = monthLoans.reduce<number | null>((max, r) => (
        r.lastPaymentTs != null && (max == null || r.lastPaymentTs > max) ? r.lastPaymentTs : max
      ), null);
      scoped.push({
        ...stmt,
        loans: monthLoans,
        entries,
        totalLoaned,
        totalRepaid,
        outstanding,
        openCount: openRows.length,
        settledCount: monthLoans.length - openRows.length,
        firstActivityTs: entries[0]?.ts ?? monthLoans[0].loan.ts,
        lastActivityTs: entries[entries.length - 1]?.ts ?? monthLoans[monthLoans.length - 1].loan.ts,
        lastPaymentTs,
        oldestOpenDays: openRows.reduce((max, r) => Math.max(max, r.ageDays), 0),
      });
    }
    return scoped;
  }, [receivableStatements, selectedLoanMonth]);

  // The per-currency book row above the list must total whatever the list
  // beneath it is actually showing — all-time when no month is picked,
  // that month's loaned/repaid/outstanding once one is. Before this, the
  // row kept summing every buyer's all-time totals regardless of the month
  // pill, so it never matched the (correctly) month-scoped list below it.
  const bookTotals = useMemo(() => totalsByCurrency(visibleReceivableStatements), [visibleReceivableStatements]);

  /** The live loan and repayment behind a statement payment row, for editing it. */
  const findRepayment = useCallback((entry: StatementEntry) => {
    if (!entry.repaymentId) return null;
    const loan = loans.find(l => l.id === entry.loanId);
    const repayment = (loan?.repayments || []).find(r => r.id === entry.repaymentId);
    return loan && repayment ? { loan, repayment } : null;
  }, [loans]);

  // Tab counts ignore the search box — they describe the book, not the query.
  const activeLoanCount = useMemo(() => loans.filter(l => !isLoanClosed(l)).length, [loans]);
  const closedLoanCount = useMemo(() => loans.filter(isLoanClosed).length, [loans]);
  const monthLabel = useCallback((year: number, month: number) => (
    new Date(year, month, 1).toLocaleDateString(t.lang === 'ar' ? 'ar' : 'en', { month: 'long', year: 'numeric' })
  ), [t]);

  // Expanded buyer rows, keyed by `${customerId}:${currency}` — a buyer with
  // both QAR and USDT credit has one row per currency.
  const [expandedBuyerKeys, setExpandedBuyerKeys] = useState<Set<string>>(new Set());
  const toggleBuyer = (key: string) => {
    setExpandedBuyerKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  /** Which buyer's statement is open, by statement key. */
  const [statementKey, setStatementKey] = useState<string | null>(null);
  const openStatement = useMemo(
    () => buyerStatements.find(s => s.key === statementKey) || null,
    [buyerStatements, statementKey],
  );

  // ── Public statement links ───────────────────────────────────────
  const [statementLinks, setStatementLinks] = useState<PublicStatementLink[]>([]);
  const [statementLinksLoaded, setStatementLinksLoaded] = useState(false);
  const [creatingLinkKey, setCreatingLinkKey] = useState<string | null>(null);
  const [revokingLinkId, setRevokingLinkId] = useState<string | null>(null);
  /** Buyer statement key currently expanded inline, and its fetched report (not a link — the report itself, rendered on this page). */
  const [viewingReportKey, setViewingReportKey] = useState<string | null>(null);
  const [reportByKey, setReportByKey] = useState<Record<string, PublicStatement | 'loading' | 'error'>>({});

  const loadStatementLinks = useCallback(async () => {
    if (!user?.id) return;
    const { data, error } = await supabase
      .from('buyer_statement_links')
      .select('id, customer_id, token, currency, created_at, revoked_at, customer_user_id')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });
    if (error) { toast.error(t('statementLinkLoadFailed')); return; }
    setStatementLinks((data || []) as PublicStatementLink[]);
    setStatementLinksLoaded(true);
  }, [user?.id, t]);

  // ── Customer portal accounts connected to this merchant, for attaching a
  // statement link so the buyer can view it in-app instead of via URL.
  // (connectedCustomers/connectedCustomersLoaded declared earlier, above
  // buyerStatements, so that memo can fold connected-only buyers into their
  // matching local Customer row.) ──
  const [attachingLinkId, setAttachingLinkId] = useState<string | null>(null);

  const loadConnectedCustomers = useCallback(async () => {
    const merchantId = merchantProfile?.merchant_id;
    if (!merchantId) return;
    const { data: connections, error } = await supabase
      .from('customer_merchant_connections')
      .select('customer_user_id, status, nickname')
      .eq('merchant_id', merchantId)
      // Merchant-created portal logins and accepted invitations are 'active';
      // 'accepted' only exists on older rows. Filtering on it alone hid
      // every merchant-created login from the portal-sync picker.
      .in('status', ['active', 'accepted']);
    if (error || !connections || connections.length === 0) { setConnectedCustomersLoaded(true); return; }
    const nicknameMap = new Map(connections.map(c => [c.customer_user_id, c.nickname]));
    const userIds = [...new Set(connections.map(c => c.customer_user_id))];
    const { data: profiles } = await supabase
      .from('customer_profiles')
      .select('user_id, display_name')
      .in('user_id', userIds);
    const profileMap = new Map((profiles || []).map(p => [p.user_id, p.display_name]));
    // nickname is the merchant's own label for this connection (seeded from the
    // customer's display_name, but can also be set independently) -- prefer it
    // over display_name, which can be empty even when the connection has a name.
    setConnectedCustomers(userIds.map(id => ({
      customer_user_id: id,
      display_name: nicknameMap.get(id) || profileMap.get(id) || id,
    })));
    setConnectedCustomersLoaded(true);
  }, [merchantProfile?.merchant_id]);

  const attachStatementLinkCustomer = async (link: PublicStatementLink, customerUserId: string | null) => {
    setAttachingLinkId(link.id);
    try {
      const { error } = await supabase
        .from('buyer_statement_links')
        .update({ customer_user_id: customerUserId })
        .eq('id', link.id);
      if (error) throw error;
      setStatementLinks(prev => prev.map(l => (l.id === link.id ? { ...l, customer_user_id: customerUserId } : l)));
      toast.success(t('statementLinkPortalAttachSaved'));
    } catch {
      toast.error(t('statementLinkPortalAttachFailed'));
    } finally {
      setAttachingLinkId(null);
    }
  };

  const activeLinkFor = useCallback(
    (customerId: string, currency: string) => statementLinks.find(
      l => l.customer_id === customerId && l.currency === currency && !l.revoked_at,
    ) || null,
    [statementLinks],
  );

  // The connected customer (by canonical name) whose loan/debt figures should
  // appear on their own wallet -- that page reads customer-loan-statement,
  // which only finds a buyer's loans through an attached buyer_statement_links
  // row for this stmt.customerId + currency. Without one, the buyer's wallet
  // shows nothing for a debt the merchant's own Loans tab clearly has.
  const portalSyncCandidateFor = useCallback((stmt: BuyerStatement) => {
    const key = canonicalizeName(stmt.customerName);
    const connected = connectedCustomers.find(c => canonicalizeName(c.display_name) === key);
    if (!connected) return null;
    const link = activeLinkFor(stmt.customerId, stmt.currency);
    if (link?.customer_user_id === connected.customer_user_id) return null;
    return connected;
  }, [connectedCustomers, activeLinkFor]);

  const [syncingStatementKey, setSyncingStatementKey] = useState<string | null>(null);

  const linkStatementToPortal = async (stmt: BuyerStatement) => {
    const candidate = portalSyncCandidateFor(stmt);
    if (!candidate) return;
    setSyncingStatementKey(stmt.key);
    try {
      const link = await ensureStatementLink(stmt);
      if (!link) throw new Error('no link');
      const { error } = await supabase
        .from('buyer_statement_links')
        .update({ customer_user_id: candidate.customer_user_id })
        .eq('id', link.id);
      if (error) throw error;
      setStatementLinks(prev => prev.map(l => (l.id === link.id ? { ...l, customer_user_id: candidate.customer_user_id } : l)));
      toast.success(`Synced ${stmt.currency} loan statement to ${candidate.display_name}'s wallet`);
    } catch {
      toast.error(t('statementLinkPortalAttachFailed'));
    } finally {
      setSyncingStatementKey(null);
    }
  };

  /** Creates the token record (needed for the edge function's service-role lookup) without surfacing a URL. */
  const ensureStatementLink = async (stmt: BuyerStatement): Promise<PublicStatementLink | null> => {
    const existing = activeLinkFor(stmt.customerId, stmt.currency);
    if (existing) return existing;
    if (!user?.id) return null;
    const token = `${crypto.randomUUID()}${crypto.randomUUID()}`.replace(/-/g, '');
    const { data, error } = await supabase
      .from('buyer_statement_links')
      .insert({ user_id: user.id, customer_id: stmt.customerId, token, currency: stmt.currency })
      .select('id, customer_id, token, currency, created_at, revoked_at, customer_user_id')
      .single();
    if (error || !data) return null;
    setStatementLinks(prev => [data as PublicStatementLink, ...prev]);
    return data as PublicStatementLink;
  };

  /** Fetches the report body itself (same shape the public page renders) so it can show inline, on this page — not just a link. */
  const viewStatementReport = async (stmt: BuyerStatement) => {
    if (viewingReportKey === stmt.key) { setViewingReportKey(null); return; }
    setViewingReportKey(stmt.key);
    if (reportByKey[stmt.key] && reportByKey[stmt.key] !== 'error') return;
    setReportByKey(prev => ({ ...prev, [stmt.key]: 'loading' }));
    setCreatingLinkKey(stmt.key);
    try {
      const link = await ensureStatementLink(stmt);
      if (!link) throw new Error('no link');
      // internal=1 keeps the USDT/rate columns in this merchant-facing preview —
      // the public /statements/:token page never sends that flag, so it never
      // gets those fields back from the edge function.
      const { data, error } = await supabase.functions.invoke(
        `public-buyer-statement?token=${encodeURIComponent(link.token)}&internal=1`,
        { method: 'GET' },
      );
      if (error || !data || (data as { error?: string }).error) {
        throw new Error(await extractFunctionErrorMessage(error, data, 'fetch failed'));
      }
      setReportByKey(prev => ({ ...prev, [stmt.key]: data as PublicStatement }));
    } catch (err) {
      setReportByKey(prev => ({ ...prev, [stmt.key]: 'error' }));
      toast.error(err instanceof Error && err.message ? err.message : t('statementLinkCreateFailed'));
    } finally {
      setCreatingLinkKey(null);
    }
  };

  const copyStatementLink = async (link: PublicStatementLink) => {
    const url = `${window.location.origin}/statements/${link.token}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('statementLinkCopied'));
    } catch {
      toast.error(t('statementLinkCopyFailed'));
    }
  };

  const revokeStatementLink = async (link: PublicStatementLink) => {
    setRevokingLinkId(link.id);
    try {
      const { error } = await supabase
        .from('buyer_statement_links')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', link.id);
      if (error) throw error;
      await loadStatementLinks();
      const stmt = buyerStatements.find(s => s.customerId === link.customer_id && s.currency === link.currency);
      if (stmt) {
        setReportByKey(prev => { const next = { ...prev }; delete next[stmt.key]; return next; });
        if (viewingReportKey === stmt.key) setViewingReportKey(null);
      }
      toast.success(t('statementLinkRevoked'));
    } catch {
      toast.error(t('statementLinkRevokeFailed'));
    } finally {
      setRevokingLinkId(null);
    }
  };

  // Closed months start collapsed except the most recent one — the archive is
  // for looking things up, not for scrolling past.
  const [collapsedClosedMonths, setCollapsedClosedMonths] = useState<Set<string>>(new Set());
  const isClosedMonthOpen = (key: string) => (
    closedLoanMonths[0]?.key === key ? !collapsedClosedMonths.has(key) : collapsedClosedMonths.has(key)
  );
  const toggleClosedMonth = (key: string) => {
    setCollapsedClosedMonths(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const [expandedClosedLoanIds, setExpandedClosedLoanIds] = useState<Set<string>>(new Set());
  const toggleClosedLoan = (loanId: string) => {
    setExpandedClosedLoanIds(prev => {
      const next = new Set(prev);
      if (next.has(loanId)) next.delete(loanId); else next.add(loanId);
      return next;
    });
  };

  // ── Localized label maps (recomputed when language changes) ────
  const ACCOUNT_TYPE_LABELS: Record<CashAccountType, string> = useMemo(() => ({
    hand: t('accTypeHand'), 
    bank: t('accTypeBank'), 
    vault: t('accTypeVault'),
    merchant_custody: t('accTypeMerchant') || 'Merchant Custody',
  }), [t]);

  const LEDGER_TYPE_LABELS: Record<LedgerEntryType, string> = useMemo(() => ({
    opening: t('ledgerOpening'),
    deposit: t('ledgerDeposit'),
    sale_deposit: 'Sale deposit',
    withdrawal: t('ledgerWithdrawal'),
    transfer_in: t('ledgerTransferIn'),
    transfer_out: t('ledgerTransferOut'),
    stock_purchase: t('ledgerStockPurchase'),
    stock_refund: t('ledgerStockRefund'),
    stock_edit_adjust: t('ledgerEditAdjust'),
    reconcile: t('ledgerReconcile'),
    merchant_funding_out: t('ledgerMerchantFundingOut') || 'Funding Merchant',
    merchant_funding_return: t('ledgerMerchantFundingReturn') || 'Funding Return',
    merchant_sale_proceeds: t('ledgerMerchantSaleProceeds') || 'Sale Proceeds',
    merchant_settlement_in: t('ledgerMerchantSettlementIn') || 'Settlement In',
    merchant_settlement_out: t('ledgerMerchantSettlementOut') || 'Settlement Out',
    merchant_fee: t('ledgerMerchantFee') || 'Merchant Fee',
    merchant_adjustment: t('ledgerMerchantAdjustment') || 'Merchant Adjustment',
    loan_disbursement: t('ledgerLoanDisbursement'),
    loan_repayment: t('ledgerLoanRepayment'),
  }), [t]);

  const [innerTab, setInnerTab] = useState<'accounts' | 'flow' | 'loans' | 'position' | 'statements'>('accounts');
  // ── Redesigned phone layout (classic stays one tap away, or ?cash=classic) ──
  const [design] = useCashDesign();
  const v2 = !redesigned && isMobile && usesNewLayout(design);
  useEffect(() => {
    if (innerTab === 'statements' && !statementLinksLoaded) loadStatementLinks();
    if (innerTab === 'statements' && !connectedCustomersLoaded) loadConnectedCustomers();
  }, [innerTab, statementLinksLoaded, loadStatementLinks, connectedCustomersLoaded, loadConnectedCustomers]);

  // A loan-payment-claim notification's Accept/Apply button lands here with
  // ?tab=loans&focusLoanPaymentClaimId=<id> (see notification-router.ts) --
  // switch to the Loans tab and highlight that exact claim so the merchant
  // doesn't have to go hunting for it among every other pending claim.
  const [searchParams] = useSearchParams();
  const focusClaimId = searchParams.get('focusLoanPaymentClaimId');
  const focusCustodyId = searchParams.get('focusCustodyId');
  useEffect(() => {
    if (searchParams.get('focusCustodyId') || searchParams.get('tab') === 'accounts') setInnerTab('accounts');
    if (searchParams.get('tab') === 'loans') setInnerTab('loans');
    if (searchParams.get('tab') === 'net-position') setInnerTab('position');
  }, [searchParams]);
  useEffect(() => {
    if (!focusClaimId) return;
    const timer = setTimeout(() => {
      document.getElementById(`loan-payment-claim-${focusClaimId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 300);
    return () => clearTimeout(timer);
  }, [focusClaimId]);
  /** Account whose own ledger is currently open in the drill-down panel. */
  const [accountDetailId, setAccountDetailId] = useState<string | null>(null);
  const [showNewLoan, setShowNewLoan] = useState(false);
  const [repayingLoan, setRepayingLoan] = useState<CustomerLoan | null>(null);
  /** Buyer statement whose open orders can be closed with one split payment. */
  /* A split payment is normally spread over everything a buyer still owes, but
     the day rows open the same dialog scoped to just that day's orders. */
  const [splitPaymentStatement, setSplitPaymentStatement] = useState<{ statement: BuyerStatement; loanIds?: string[] } | null>(null);
  /** Which grouped-payment rows are expanded to show their per-order breakdown. */
  const [expandedPaymentGroups, setExpandedPaymentGroups] = useState<Set<string>>(new Set());
  const togglePaymentGroup = (id: string) => {
    setExpandedPaymentGroups(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  /** Which grouped-loaned-order (per-day) rows are expanded to show their per-order breakdown. */
  const [expandedLoanDayGroups, setExpandedLoanDayGroups] = useState<Set<string>>(new Set());
  const toggleLoanDayGroup = (id: string) => {
    setExpandedLoanDayGroups(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  /** Buyer statement key currently picking payments to merge into one, and which rows are checked. */
  const [mergePaymentsKey, setMergePaymentsKey] = useState<string | null>(null);
  // Accept dialog for a customer-reported payment: the merchant chooses whether the money also lands in a cash account.
  const [claimAccept, setClaimAccept] = useState<{ claim: LoanPaymentClaim; addToCash: boolean; accountId: string } | null>(null);
  const [claimAccepting, setClaimAccepting] = useState(false);
  const [mergePaymentSelection, setMergePaymentSelection] = useState<Set<string>>(new Set());
  const toggleMergeSelection = (groupId: string) => {
    setMergePaymentSelection(prev => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId); else next.add(groupId);
      return next;
    });
  };
  /** The payment being corrected, with the loan it belongs to. */
  const [editingRepayment, setEditingRepayment] = useState<{ loan: CustomerLoan; repayment: LoanRepayment } | null>(null);
  const [deletingRepayment, setDeletingRepayment] = useState<{ loan: CustomerLoan; repayment: LoanRepayment } | null>(null);
  /** A whole day's worth of grouped payments pending bulk deletion. */
  const [deletingPaymentGroup, setDeletingPaymentGroup] = useState<PaymentGroup | null>(null);
  /** Every payment on a buyer's statement, pending bulk deletion. */
  const [deletingAllPayments, setDeletingAllPayments] = useState<BuyerStatement | null>(null);
  const [bulkDeletingPayments, setBulkDeletingPayments] = useState(false);
  /** A whole day's worth of grouped payments open for a bulk date/note/account edit. */
  const [editingPaymentGroup, setEditingPaymentGroup] = useState<PaymentGroup | null>(null);
  const [editingLoan, setEditingLoan] = useState<CustomerLoan | null>(null);
  const [deleteLoanConfirmId, setDeleteLoanConfirmId] = useState<string | null>(null);
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [editingAccount, setEditingAccount] = useState<CashAccount | undefined>();
  const [showTransfer, setShowTransfer] = useState(false);
  const [transferFromId, setTransferFromId] = useState<string | undefined>();
  const [showDeposit, setShowDeposit] = useState<{ account: CashAccount; mode: 'deposit' | 'withdrawal' | 'funding' | 'proceeds' | 'settlement' | 'watch_purchase' } | null>(null);
  const [usdtSettlementAccount, setUsdtSettlementAccount] = useState<CashAccount | null>(null);
  const [showNotesDetails, setShowNotesDetails] = useState<CashAccount | null>(null);
  const [clearLedgerPromptId, setClearLedgerPromptId] = useState<string | null>(null);
  const [showCashCounter, setShowCashCounter] = useState(false);
  const [deleteAccountPromptId, setDeleteAccountPromptId] = useState<string | null>(null);
  const [showMerchantCustody, setShowMerchantCustody] = useState(false);
  const autoSyncedCustodyRequests = useRef(new Set<string>());

  const [counterparties, setCounterparties] = useState<NormalizedCounterparty[]>([]);

  const {
    requests,
    pendingIncoming,
    pendingOutgoing,
    createRequest,
    respondRequest,
    cancelRequest,
  } = useCashCustodyRequests();
  useEffect(() => {
    if (!focusCustodyId || innerTab !== 'accounts') return;
    const timer = setTimeout(() => {
      document.getElementById(`cash-custody-${focusCustodyId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
    return () => clearTimeout(timer);
  }, [focusCustodyId, innerTab, pendingIncoming, pendingOutgoing]);


  const { claims: paymentClaims, pending: pendingPaymentClaims, changeRequests: paymentChangeRequests, reviewClaim, resolveChange } = useLoanPaymentClaims('merchant');

  const myMerchantId = merchantProfile?.merchant_id ?? '';
  const myUserId = user?.id ?? '';

  useEffect(() => {
    if (!myMerchantId || !myUserId) return;
    let cancelled = false;
    supabase
      .from('merchant_relationships')
      .select('id, merchant_a_id, merchant_b_id, status')
      .or(`merchant_a_id.eq.${myMerchantId},merchant_b_id.eq.${myMerchantId}`)
      .in('status', ['active', 'approved'])
      .then(async relRes => {
        const rels = relRes.data ?? [];
        const counterpartyIds = Array.from(new Set(
          rels.map(r => (r.merchant_a_id === myMerchantId ? r.merchant_b_id : r.merchant_a_id)),
        ));
        if (counterpartyIds.length === 0) {
          if (!cancelled) setCounterparties([]);
          return;
        }
        const profRes = await supabase
          .from('merchant_profiles')
          .select('merchant_id, user_id, display_name, nickname')
          .in('merchant_id', counterpartyIds);
        if (cancelled) return;
        const normalized = normalizeCounterparties(myMerchantId, myUserId, rels, profRes.data ?? []);
        setCounterparties(normalized);
      });
    return () => { cancelled = true; };
  }, [myMerchantId, myUserId]);

  // A custody account on the non-holding side mirrors the holder's balance, so cash the
  // holder adds directly shows up here too. Waits for the cloud load so it never writes
  // against a stale local ledger.
  const { data: custodyMirror } = useCustodyMirrorStatus();
  useEffect(() => {
    if (!cloudLoaded || !custodyMirror?.length) return;
    const planned = planCustodyMirror(accounts, ledger, custodyMirror, Date.now());
    if (planned.length === 0) return;
    const nextLedger = [...ledger, ...planned];
    applyState({ ...state, cashLedger: nextLedger, cashQAR: deriveCashQAR(accounts, nextLedger) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudLoaded, custodyMirror, accounts, ledger]);

  const balances = useMemo(() => getAllAccountBalances(accounts, ledger), [accounts, ledger]);

  // ── Bank SMS links: a linked bank account's balance follows its SMS ──
  const [smsBalances, setSmsBalances] = useState<ParsedBalance[]>([]);
  const [smsTransactions, setSmsTransactions] = useState<BankTransaction[]>([]);
  useEffect(() => {
    if (!cloudLoaded) return;
    // Accounts linked by the first version were named "<sender> <digits>";
    // give them the bank's own name once.
    const renamed = accounts.map(a => a.smsLink && a.name === `${a.smsLink.sender} ${a.smsLink.last4}`.trim() && a.smsLink.last4
      ? { ...a, name: officialBankName(a.smsLink.sender), bankName: officialBankName(a.smsLink.sender), smsLink: { ...a.smsLink, last4: '' } }
      : a);
    if (renamed.some((a, i) => a !== accounts[i])) {
      applyState({ ...state, cashAccounts: renamed });
      return;
    }
    // Links made before card messages were told apart may have followed a
    // card balance. Drop the adjustments SMS reconciliation wrote for them and
    // reconcile once more from the bank account's own newest balance.
    // Only a device that can read the SMS may do this; it rebuilds the balance right after.
    const stale = isSmsBalanceSupported() ? accounts.filter(a => a.smsLink && (a.smsLink.rule ?? 1) < SMS_LINK_RULE) : [];
    if (stale.length) {
      const ids = new Set(stale.map(a => a.id));
      const nextLedger = ledger.filter(e => !(ids.has(e.accountId) && isSmsReconcileEntry(e, e.accountId)));
      const nextAccounts = accounts.map(a => ids.has(a.id) ? { ...a, smsLink: { ...a.smsLink!, rule: SMS_LINK_RULE, appliedSmsAt: undefined } } : a);
      applyState({ ...state, cashAccounts: nextAccounts, cashLedger: nextLedger, cashQAR: deriveCashQAR(nextAccounts, nextLedger) });
      return;
    }
    if (!smsBalances.length) return;
    const plans = planSmsReconciliation(accounts, ledger, smsBalances, Date.now());
    if (!plans.length) return;
    const entries = plans
      .filter(p => p.entry)
      .map(p => ({ ...p.entry!, id: `sms-${p.accountId}-${p.appliedSmsAt}` }) as CashLedgerEntry)
      .filter(e => !ledger.some(x => x.id === e.id));
    const applied = new Map(plans.map(p => [p.accountId, p.appliedSmsAt]));
    const nextAccounts = accounts.map(a => applied.has(a.id) && a.smsLink ? { ...a, smsLink: { ...a.smsLink, appliedSmsAt: applied.get(a.id) } } : a);
    const nextLedger = [...ledger, ...entries];
    applyState({ ...state, cashAccounts: nextAccounts, cashLedger: nextLedger, cashQAR: deriveCashQAR(nextAccounts, nextLedger) });
  }, [smsBalances, cloudLoaded, accounts, ledger, state, applyState]);

  const linkSmsAccount = (sms: ParsedBalance, target: SmsLinkTarget) => {
    const link = { sender: sms.sender, last4: '', currency: sms.currency, rule: SMS_LINK_RULE };
    if (target.kind === 'new') {
      const name = officialBankName(sms.sender);
      const account: CashAccount = {
        id: uid(), name, type: 'bank',
        currency: sms.currency as CashCurrency, status: 'active', bankName: name, createdAt: Date.now(), smsLink: link,
      };
      applyState({ ...state, cashAccounts: [...accounts, account] });
    } else {
      applyState({ ...state, cashAccounts: accounts.map(a => a.id === target.accountId ? { ...a, smsLink: link } : a) });
    }
    toast.success(t('smsLinked'));
  };
  const unlinkSmsAccount = (accountId: string) => {
    applyState({ ...state, cashAccounts: accounts.map(a => (a.id === accountId ? { ...a, smsLink: undefined } : a)) });
    toast.success(t('smsUnlinked'));
  };
  const smsPanel = <BankSmsBalancesPanel accounts={accounts} balances={balances} onLink={linkSmsAccount} onUnlink={unlinkSmsAccount} onBalances={setSmsBalances} onTransactions={setSmsTransactions} />;

  const activeAccounts = accounts.filter(a => a.status === 'active');
  const totalQAR = useMemo(() => deriveCashQAR(accounts, ledger), [accounts, ledger]);
  const inHandQAR = useMemo(() => {
    return accounts.filter(a => a.type === 'hand' && a.status === 'active' && a.currency === 'QAR')
      .reduce((sum, a) => sum + (balances.get(a.id) || 0), 0);
  }, [accounts, balances]);
  const bankQAR = useMemo(() => {
    return accounts.filter(a => a.type === 'bank' && a.status === 'active' && a.currency === 'QAR')
      .reduce((sum, a) => sum + (balances.get(a.id) || 0), 0);
  }, [accounts, balances]);
  const vaultQAR = useMemo(() => {
    return accounts.filter(a => a.type === 'vault' && a.status === 'active' && a.currency === 'QAR')
      .reduce((sum, a) => sum + (balances.get(a.id) || 0), 0);
  }, [accounts, balances]);

  const custodyQAR = useMemo(() => {
    return accounts.filter(a => a.type === 'merchant_custody' && a.status === 'active' && a.currency === 'QAR')
      .reduce((sum, a) => sum + (balances.get(a.id) || 0), 0);
  }, [accounts, balances]);

  /** Active QAR account count per type — the "3 accounts" caption on each KPI box. */
  const accountCounts = useMemo(() => {
    const counts: Record<CashAccountType, number> = { hand: 0, bank: 0, vault: 0, merchant_custody: 0 };
    for (const a of accounts) {
      if (a.status === 'active' && a.currency === 'QAR') counts[a.type]++;
    }
    return counts;
  }, [accounts]);

  // Loans can be issued in several currencies, and the header must not sum
  // them into one meaningless number. Totals stay per-currency: the currency
  // with the most outstanding leads each KPI box, the rest ride along in the
  // caption underneath it.
  const loanKpi = useMemo(() => {
    const byCurrency = new Map<CashCurrency, { given: number; received: number; remaining: number }>();
    const debtors = new Set<string>();
    let openCount = 0;
    for (const l of loans) {
      const agg = byCurrency.get(l.currency) || { given: 0, received: 0, remaining: 0 };
      const remaining = getLoanRemaining(l);
      agg.given += l.principal;
      agg.received += getLoanRepaid(l);
      agg.remaining += remaining;
      byCurrency.set(l.currency, agg);
      if (l.status === 'open') openCount++;
      if (remaining > 0) debtors.add(l.customerId);
    }
    const rows = Array.from(byCurrency.entries())
      .map(([currency, v]) => ({ currency, ...v }))
      .sort((a, b) => (b.remaining - a.remaining) || (b.given - a.given));
    const lead = rows[0];
    return {
      rows,
      lead,
      others: rows.slice(1),
      openCount,
      debtorCount: debtors.size,
      hasLoans: loans.length > 0,
      repaidPct: lead && lead.given > 0 ? (lead.received / lead.given) * 100 : 0,
    };
  }, [loans]);

  // ── Mutation helpers ───────────────────────────────────────────
  /** The state this component last saved, so an undo works on what is really stored, not on a render that has gone stale. */
  const committedState = useRef<TrackerState | null>(null);
  /** Claim id to the batch of repayments saved for it when confirming the claim failed and the undo failed too. */
  const unfinishedClaimBatches = useRef(new Map<string, string>());
  const commit = async (next: TrackerState): Promise<boolean> => {
    if (applyStateAndCommit) {
      try {
        await applyStateAndCommit(next);
        committedState.current = next;
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        toast.error(`Save failed: ${msg}`);
        return false;
      }
    }
    applyState(next);
    committedState.current = next;
    return true;
  };

  /**
   * Incoming USDT custody is a balance synchronization, not a second approval
   * step. The request id is written into the ledger note so a refresh or a
   * realtime event cannot credit the same transfer twice.
   */
  useEffect(() => {
    if (!cloudLoaded || !myUserId) return;
    const incoming = requests.filter(req => (
      req.status === 'pending'
      && req.custodianUserId === myUserId
      && req.currency === 'USDT'
    ));

    for (const req of incoming) {
      if (autoSyncedCustodyRequests.current.has(req.id)) continue;
      autoSyncedCustodyRequests.current.add(req.id);
      void (async () => {
        const marker = `[custody-request:${req.id}]`;
        if (ledger.some(entry => entry.note?.includes(marker))) {
          try { await respondRequest.mutateAsync({ id: req.id, action: 'accept' }); } catch { /* retry on the next realtime refresh */ }
          return;
        }

        const existing = accounts.find(account => (
          account.type === 'merchant_custody'
          && account.status === 'active'
          && account.currency === 'USDT'
          && ((req.relationshipId && account.relationshipId === req.relationshipId)
            || account.merchantId === req.requesterMerchantId)
        ));
        const accountId = existing?.id ?? uid();
        const nextAccounts = existing ? accounts : [...accounts, {
          id: accountId,
          name: `Custody — ${req.requesterMerchantId}`,
          type: 'merchant_custody' as CashAccountType,
          currency: 'USDT' as CashCurrency,
          status: 'active' as const,
          merchantId: req.requesterMerchantId,
          relationshipId: req.relationshipId,
          isMerchantAccount: true,
          purpose: 'custody' as const,
          createdAt: Date.now(),
        }];
        const nextLedger = [...ledger, {
          id: uid(),
          ts: Date.now(),
          type: 'transfer_in' as LedgerEntryType,
          accountId,
          direction: 'in' as const,
          amount: req.amount,
          currency: 'USDT' as CashCurrency,
          note: `Automatic merchant USDT sync from ${req.requesterMerchantId} ${marker}`,
          merchantId: req.requesterMerchantId,
          relationshipId: req.relationshipId,
        }];

        const ok = await commit({
          ...state,
          cashAccounts: nextAccounts,
          cashLedger: nextLedger,
          cashQAR: deriveCashQAR(nextAccounts, nextLedger),
        });
        if (!ok) {
          autoSyncedCustodyRequests.current.delete(req.id);
          return;
        }
        try {
          await respondRequest.mutateAsync({ id: req.id, action: 'accept' });
        } catch (err) {
          console.warn('[CashManagement] USDT sync saved but request acknowledgement failed:', err);
        }
      })();
    }
  }, [accounts, cloudLoaded, commit, ledger, myUserId, requests, respondRequest, state]);

  const addAccount = async (account: CashAccount, openingBalance: number) => {
    // Guards against duplicate accounts from a slow commit being clicked twice, and from the
    // same account object being submitted again (e.g. a duplicate event fire on the same click).
    if (isCreatingAccountRef.current) return;
    const isDuplicate = accounts.some(a =>
      a.id !== account.id &&
      a.status === 'active' &&
      a.currency === account.currency &&
      a.name.trim().toLowerCase() === account.name.trim().toLowerCase()
    );
    if (isDuplicate || accounts.some(a => a.id === account.id)) {
      setPendingAccount(null);
      setNewOpeningBalance('');
      return;
    }
    isCreatingAccountRef.current = true;
    setIsCreatingAccountUi(true);
    try {
      const newLedger = [...ledger];
      if (openingBalance > 0) {
        newLedger.push({
          id: uid(), ts: Date.now(), type: 'opening', accountId: account.id,
          direction: 'in', amount: openingBalance, currency: account.currency,
          note: 'Opening balance',
        });
      }
      const newAccounts = [...accounts, account];
      const newCashQAR = deriveCashQAR(newAccounts, newLedger);
      const ok = await commit({ ...state, cashAccounts: newAccounts, cashLedger: newLedger, cashQAR: newCashQAR });
      if (ok) {
        setShowAddAccount(false);
        setPendingAccount(null);
        setNewOpeningBalance('');
      }
    } finally {
      isCreatingAccountRef.current = false;
      setIsCreatingAccountUi(false);
    }
  };

  const pendingAccountEdit = useRef<{ accountId: string; correctionId: string } | null>(null);
  const saveAccount = async (account: CashAccount, balance?: number) => {
    if (pendingAccountEdit.current?.accountId !== account.id) {
      pendingAccountEdit.current = { accountId: account.id, correctionId: uid() };
    }
    const ok = await commit(editCashAccount(state, account, balance, Date.now(), pendingAccountEdit.current.correctionId));
    if (ok) { pendingAccountEdit.current = null; setEditingAccount(undefined); }
  };

  const deactivateAccount = async (id: string) => {
    const newAccounts = accounts.map(a => a.id === id ? { ...a, status: 'inactive' as const } : a);
    await commit({ ...state, cashAccounts: newAccounts });
  };

  const addLedgerEntry = async (entry: CashLedgerEntry) => {
    const newLedger = [...ledger, entry];
    const newCashQAR = deriveCashQAR(accounts, newLedger);
    const acc = accounts.find(a => a.id === entry.accountId);
    const legacyEntry = {
      id: entry.id,
      ts: entry.ts,
      type: (entry.direction === 'in' ? 'deposit' : 'withdraw') as 'deposit' | 'withdraw' | 'batch_purchase' | 'sale_deposit',
      amount: entry.amount,
      balanceAfter: newCashQAR,
      owner: acc?.name ?? '',
      bankAccount: acc?.bankName ?? '',
      note: entry.note ?? '',
    };
    const newCashHistory = [...(state.cashHistory || []), legacyEntry];
    const ok = await commit({ ...state, cashLedger: newLedger, cashQAR: newCashQAR, cashHistory: newCashHistory });
    if (ok) setShowDeposit(null);
  };

  const editLedgerEntryNote = async (entryId: string, note: string) => {
    const trimmed = note.trim();
    const newLedger = ledger.map(e => e.id === entryId ? { ...e, note: trimmed || undefined } : e);
    // Mirror the correction into the legacy cashHistory record (same id) so older reports/exports
    // that still read cashHistory stay consistent with the ledger.
    const newCashHistory = (state.cashHistory || []).map(h => h.id === entryId ? { ...h, note: trimmed } : h);
    const ok = await commit({ ...state, cashLedger: newLedger, cashHistory: newCashHistory });
    if (ok) toast.success(t('noteUpdated'));
  };

  const addTransfer = async (entries: [CashLedgerEntry, CashLedgerEntry]) => {
    const newLedger = [...ledger, ...entries];
    const newCashQAR = deriveCashQAR(accounts, newLedger);
    const ok = await commit({ ...state, cashLedger: newLedger, cashQAR: newCashQAR });
    if (ok) setShowTransfer(false);
  };

  const addLoan = async (input: { customerId: string; tradeId?: string; principal: number; currency: CashCurrency; fundingAccountId?: string; note?: string }) => {
    const loanId = uid();
    let newLedger = ledger;
    let disbursementLedgerEntryId: string | undefined;
    if (input.fundingAccountId) {
      const entry: CashLedgerEntry = {
        id: uid(), ts: Date.now(), type: 'loan_disbursement', accountId: input.fundingAccountId,
        direction: 'out', amount: input.principal, currency: input.currency,
        note: input.note || t('loans'),
      };
      newLedger = [...ledger, entry];
      disbursementLedgerEntryId = entry.id;
    }
    const loan: CustomerLoan = {
      id: loanId, ts: Date.now(), customerId: input.customerId, tradeId: input.tradeId,
      principal: input.principal, currency: input.currency, fundingAccountId: input.fundingAccountId,
      disbursementLedgerEntryId, repayments: [], note: input.note, status: 'open', createdAt: Date.now(),
    };
    const newCashQAR = deriveCashQAR(accounts, newLedger);
    const ok = await commit({ ...state, cashLedger: newLedger, cashQAR: newCashQAR, customerLoans: [...loans, loan] });
    if (ok) setShowNewLoan(false);
  };

  /** Default note on the cash-side row when the payment itself carries none. */
  const repaymentLedgerNote = (loan: CustomerLoan, note?: string) => {
    const cust = (state.customers || []).find(c => c.id === loan.customerId);
    const customerName = cust ? resolveCustomerName(cust, t.lang) : '';
    return note || `${t('loanAddRepayment')}${customerName ? ` — ${customerName}` : ''}`;
  };

  /** The loan list with `loan` swapped in. */
  const replaceLoan = (loan: CustomerLoan) => loans.map(l => (l.id === loan.id ? loan : l));

  const addLoanRepayment = async (loan: CustomerLoan, accountId: string | null, amount: number, ts: number, note?: string, banknoteBreakdown?: Record<number, number>, batchId?: string, method?: RepaymentMethod) => {
    // Wrapped end-to-end: a throw anywhere in here used to reject silently
    // (this runs from the modal's fire-and-forget onSave), leaving the click
    // looking like it did nothing. Now the modal awaits this and shows
    // whatever the error was instead.
    try {
      // The repayment itself is recorded ON the loan — the cash_ledger row is
      // only the money side. Deriving repaid totals from the ledger loses them:
      // its schema rejects loan-linked rows and strips the link column.
      // accountId is null when the merchant skipped crediting cash for this
      // payment (money already accounted for elsewhere, a write-off, etc.) —
      // the loan balance still drops, there's just no cash_ledger row for it.
      const entry: CashLedgerEntry | null = accountId ? {
        id: uid(), ts, type: 'loan_repayment', accountId,
        direction: 'in', amount, currency: loan.currency,
        note: repaymentLedgerNote(loan, note),
        ...(batchId ? { batchId } : {}),
        ...(banknoteBreakdown ? { banknoteBreakdown } : {}),
      } : null;
      const repayment: LoanRepayment = {
        id: uid(), ts, amount, accountId: accountId ?? undefined, ledgerEntryId: entry?.id, note,
        ...(batchId ? { batchId } : {}),
        ...(method ? { method } : {}),
      };
      const newLedger = entry ? [...ledger, entry] : ledger;
      const updatedLoan = withDerivedStatus({ ...loan, repayments: [...(loan.repayments || []), repayment] });
      const newLoans = replaceLoan(updatedLoan);
      const newCashQAR = deriveCashQAR(accounts, newLedger);
      const ok = await commit({ ...state, cashLedger: newLedger, cashQAR: newCashQAR, customerLoans: newLoans });
      if (ok) {
        setRepayingLoan(null);
        toast.success(t('loanRepaymentAdded') || t('loanAddRepayment'));
      } else {
        // commit() already toasted the specific reason; still reject so the
        // modal's button stops showing "Saving…" instead of hanging on it.
        throw new Error('Save failed');
      }
    } catch (err) {
      console.error('[CashManagement] addLoanRepayment failed:', err);
      throw err;
    }
  };

  /**
   * Record one physical payment that the buyer used to close several
   * orders/loans at once. Each allocation still becomes its own ledger row
   * and repayment (a loan's balance can only be reduced by a repayment on
   * that loan), but every row shares one `batchId` so the statement can
   * show them as a single payment instead of one per order.
   */
  const addSplitLoanRepayment = async (
    allocations: Array<{ loan: CustomerLoan; amount: number }>,
    accountId: string | null,
    ts: number,
    note?: string,
    banknoteBreakdown?: Record<number, number>,
    forcedBatchId?: string,
    method?: RepaymentMethod,
  ) => {
    const batchId = forcedBatchId || uid();
    let newLedger = ledger;
    let newLoans = loans;
    // The counted notes describe the whole payment, not any one allocation —
    // attach them to only the first row so the account's Notes Details total
    // isn't multiplied by however many loans this payment got split across.
    let breakdownAttached = false;
    for (const { loan, amount } of allocations) {
      const entry: CashLedgerEntry | null = accountId ? {
        id: uid(), ts, type: 'loan_repayment', accountId,
        direction: 'in', amount, currency: loan.currency,
        note: repaymentLedgerNote(loan, note), batchId,
        ...(banknoteBreakdown && !breakdownAttached ? { banknoteBreakdown } : {}),
      } : null;
      if (entry?.banknoteBreakdown) breakdownAttached = true;
      const repayment: LoanRepayment = {
        id: uid(), ts, amount, accountId: accountId ?? undefined, ledgerEntryId: entry?.id, note, batchId,
        ...(method ? { method } : {}),
      };
      newLedger = entry ? [...newLedger, entry] : newLedger;
      const updatedLoan = withDerivedStatus({ ...loan, repayments: [...(loan.repayments || []), repayment] });
      newLoans = newLoans.map(l => (l.id === updatedLoan.id ? updatedLoan : l));
    }
    const newCashQAR = deriveCashQAR(accounts, newLedger);
    const ok = await commit({ ...state, cashLedger: newLedger, cashQAR: newCashQAR, customerLoans: newLoans });
    if (ok) setSplitPaymentStatement(null);
    return ok;
  };

  /**
   * Applies a customer-submitted payment claim (loan_payment_claims) as a
   * real repayment: auto-allocates the claimed amount across that buyer's
   * open loans in that currency, oldest first — same algorithm as the cash
   * counter's "auto-allocate" — then marks the claim accepted. The merchant
   * decides per claim whether the money is also added to a cash account:
   * accountId is null when it was already received and counted elsewhere.
   */
  /** Every Customer.id that is the same buyer as this claim's, by name identity. */
  const claimCustomerIdGroup = (customerId: string) => {
    const claimCustomer = (state.customers || []).find(c => c.id === customerId);
    const nameKeys = claimCustomer ? new Set(customerNameVariants(claimCustomer).map(canonicalizeName)) : new Set<string>();
    return new Set(
      (state.customers || [])
        .filter(c => c.id === customerId || customerNameVariants(c).some(v => nameKeys.has(canonicalizeName(v))))
        .map(c => c.id),
    );
  };

  /** Spread `amount` across that buyer's open loans in `currency`, oldest first. */
  const allocateAcrossOpenLoans = (
    loanPool: CustomerLoan[], customerId: string, currency: string, amount: number,
  ): Array<{ loan: CustomerLoan; amount: number }> => {
    const matchingIds = claimCustomerIdGroup(customerId);
    const openLoans = loanPool
      .filter(l => matchingIds.has(l.customerId) && l.currency === currency && getLoanRemaining(l) > 0)
      .sort((a, b) => a.ts - b.ts);

    let budget = amount;
    const allocations: Array<{ loan: CustomerLoan; amount: number }> = [];
    for (const loan of openLoans) {
      if (budget <= 0) break;
      const amt = Math.min(getLoanRemaining(loan), budget);
      if (!(amt > 0)) continue;
      allocations.push({ loan, amount: amt });
      budget -= amt;
    }
    return allocations;
  };

  const claimRepaymentNote = (note: string | null) => (
    note
      ? `${t('customerReportedPayment') || 'Customer-reported'}: ${note}`
      : (t('customerReportedPayment') || 'Customer-reported payment')
  );

  const openClaimAccept = (claim: LoanPaymentClaim) => {
    const candidates = accounts.filter(a => a.status === 'active' && a.currency === claim.currency && a.type !== 'merchant_custody');
    setClaimAccept({ claim, addToCash: candidates.length > 0, accountId: candidates[0]?.id ?? '' });
  };

  const acceptPaymentClaim = async (
    claim: { id: string; customerId: string; currency: string; amount: number; note: string | null; paidAt: string },
    accountId: string | null = null,
  ): Promise<boolean> => {
    const allocations = allocateAcrossOpenLoans(loans, claim.customerId, claim.currency, claim.amount);

    if (allocations.length === 0) {
      toast.error(t('loanPaymentClaimNoOpenLoans') || 'No open loan found for this customer in that currency — nothing to apply.');
      return false;
    }

    const note = claimRepaymentNote(claim.note);
    // The date the customer says they paid, not "now" -- so the repayment
    // lands on the tracker's timeline where it actually happened, matching
    // what the customer sees on their own submission.
    const ts = new Date(claim.paidAt).getTime() || Date.now();
    // Stamped on every repayment this claim produces and stored back on the
    // claim, so a later correction request from the customer can find
    // exactly these rows instead of guessing from amount and date.
    // A try that was left half done (repayments saved, claim not confirmed, and the undo failed too) is finished
    // under its own batch instead of applying the payment a second time.
    const unfinished = unfinishedClaimBatches.current.get(claim.id);
    const alreadySaved = !!unfinished && loans.some(l => (l.repayments || []).some(r => r.batchId === unfinished));
    const batchId = alreadySaved ? unfinished! : uid();

    // Both halves or neither: the repayments are saved first, the claim is accepted only if the database can see
    // them, and a claim that cannot be accepted takes the repayments back out.
    const result = await acceptClaimAtomically({
      apply: async () => alreadySaved || addSplitLoanRepayment(allocations, accountId, ts, note, undefined, batchId),
      confirm: () => reviewClaim.mutateAsync({ id: claim.id, action: 'accept', appliedBatchId: batchId }),
      rollback: async () => {
        const base = committedState.current ?? state;
        const undone = removeBatchRepayments(base.customerLoans || [], base.cashLedger || [], batchId);
        if (undone.removed === 0) return true;
        return commit({ ...base, customerLoans: undone.loans, cashLedger: undone.ledger, cashQAR: deriveCashQAR(base.cashAccounts || [], undone.ledger) });
      },
    });
    if (result.ok) {
      unfinishedClaimBatches.current.delete(claim.id);
      toast.success(t('loanRepaymentAdded') || t('loanAddRepayment'));
      return true;
    }
    console.error('[CashManagement] acceptPaymentClaim failed:', result.reason);
    if (result.rolledBack) {
      unfinishedClaimBatches.current.delete(claim.id);
      toast.error(`${t('loanPaymentClaimNotAccepted') || 'The payment was not accepted and nothing was changed.'} ${result.reason}`);
    } else {
      unfinishedClaimBatches.current.set(claim.id, batchId);
      toast.error(t('loanPaymentClaimHalfSaved') || 'The payment was saved but could not be confirmed. Press Accept again to finish it; it will not be counted twice.');
    }
    return false;
  };

  /**
   * The repayments a given accepted claim put on the books. Claims accepted
   * before applied_batch_id existed carry no batch, so fall back to the
   * buyer's customer-reported repayments on that same day whose amounts add
   * up to exactly what was claimed -- anything less certain returns nothing
   * and the merchant is told to adjust it by hand rather than having the
   * wrong payment rewritten underneath them.
   */
  /** The exact batch of the accepted claim that produced this payment, if one exists. */
  const claimLinkedBatch = (claim: LoanPaymentClaim) => {
    if (claim.appliedBatchId) return claim.appliedBatchId;
    const matchingIds = claimCustomerIdGroup(claim.customerId);
    return findMatchingClaimBatch(
      claim,
      paymentClaims.filter(c => matchingIds.has(c.customerId)),
    );
  };
  const findClaimRepayments = (claim: LoanPaymentClaim): Array<{ loan: CustomerLoan; repayment: LoanRepayment }> => {
    const matchingIds = claimCustomerIdGroup(claim.customerId);
    const linkedBatch = claimLinkedBatch(claim);
    if (linkedBatch) {
      // The batch id is the payment's identity; do not narrow it through a
      // customer alias, which can differ between the claim and its loans.
      const batched = findPaymentRowsByRef(
        loans.flatMap(loan => (loan.repayments || []).map(repayment => ({ loan, repayment }))),
        linkedBatch,
      );
      if (batched.length > 0) return batched;
    }

    const claimTs = new Date(claim.paidAt).getTime();
    const claimDay = new Date(claim.paidAt).toDateString();
    // A merchant_payment correction targets a repayment the merchant entered
    // themselves, so it never carries the "Customer-reported" note prefix a
    // customer_claim's does -- only customer_claim rows need that check to
    // avoid sweeping up an unrelated same-day merchant entry.
    const requireCustomerReportedNote = claim.source !== 'merchant_payment';
    const reportedPrefix = t('customerReportedPayment') || 'Customer-reported';
    const pool: Array<{ loan: CustomerLoan; repayment: LoanRepayment }> = [];
    for (const loan of loans) {
      if (!matchingIds.has(loan.customerId) || loan.currency !== claim.currency) continue;
      for (const r of loan.repayments || []) pool.push({ loan, repayment: r });
    }
    const exactTotal = (rows: typeof pool) => rows.length > 0 && Math.abs(rows.reduce((sum, x) => sum + x.repayment.amount, 0) - claim.amount) < 0.01;

    // Each step is stricter-to-looser about where and how the payment is
    // described, but always needs the amounts to add up to exactly what was
    // claimed, so a different payment is never rewritten by guesswork.
    const sameDay = pool.filter(x => new Date(x.repayment.ts).toDateString() === claimDay);
    const sameDayReported = requireCustomerReportedNote
      ? sameDay.filter(x => (x.repayment.note || '').startsWith(reportedPrefix))
      : sameDay;
    // One physical payment can be split across several loans, so its total
    // exists only across those rows -- no single repayment is 50K. Match the
    // whole batch by total and date before falling back to row-by-row sums.
    if (requireCustomerReportedNote) {
      const reportedBatch = findPaymentBatch(sameDayReported, claim.amount, claimTs);
      if (reportedBatch) return reportedBatch;
    }
    const exactBatch = findPaymentBatch(pool, claim.amount, claimTs);
    if (exactBatch) return exactBatch;
    if (exactTotal(sameDayReported)) return sameDayReported;
    // The note's wording follows the app language at the time it was saved, and a payment can sit a day off
    // (time zones, a date the merchant corrected), so look without the note and across a 36 hour window.
    if (exactTotal(sameDay)) return sameDay;
    const nearby = pool.filter(x => Math.abs(x.repayment.ts - claimTs) <= 36 * 3600_000);
    if (exactTotal(nearby)) return nearby;
    // One payment for exactly that amount within ten days, and no other with the same amount.
    const sameAmount = pool.filter(x => Math.abs(x.repayment.amount - claim.amount) < 0.01 && Math.abs(x.repayment.ts - claimTs) <= 10 * 86400_000);
    return sameAmount.length === 1 ? sameAmount : [];
  };

  /**
   * Apply a customer's request to correct or remove a payment the merchant
   * already accepted. Both directions are one commit: the old repayments
   * come off, and an edit re-allocates the corrected amount across that
   * buyer's open loans the same way accepting the claim did in the first
   * place -- re-allocating rather than patching amounts in place because
   * the corrected total may no longer split the way the original did.
   */
  const applyClaimChange = async (claim: LoanPaymentClaim) => {
    const targets = findClaimRepayments(claim);
    if (targets.length === 0) {
      // A legacy request can still be linked to an exact batch that is already
      // gone. For a delete there is nothing left to remove, so finish it.
      if (claim.changeRequest === 'delete' && claimLinkedBatch(claim)) {
        resolveChange.mutate({ id: claim.id, action: 'applied' });
        toast.success(t('loanPaymentClaimApplied') || 'Payment change applied.');
        return;
      }
      toast.error(t('loanPaymentClaimNotFound') || 'Could not find the payment this request refers to — adjust it manually, then decline the request.');
      return;
    }

    let workingLedger = ledger;
    let workingLoans = loans;
    const deletedIds: string[] = [];
    // An edit that replaces a payment which had credited a cash account credits the same account again.
    const creditAccountId = targets.map(x => x.repayment.accountId).find(Boolean) as string | undefined;
    for (const { loan, repayment } of targets) {
      const live = workingLoans.find(l => l.id === loan.id) || loan;
      const next = deleteRepayment(live, repayment.id, workingLedger);
      if (!next) continue;
      workingLedger = next.ledger;
      workingLoans = workingLoans.map(l => (l.id === live.id ? next.loan : l));
      deletedIds.push(repayment.id);
    }

    const batchId = claimLinkedBatch(claim) || uid();
    if (claim.changeRequest === 'edit') {
      const amount = claim.changeAmount ?? claim.amount;
      const ts = new Date(claim.changePaidAt ?? claim.paidAt).getTime() || Date.now();
      const note = claimRepaymentNote(claim.changeNote);
      // Allocated against the loans as they stand with the old payment
      // already removed, so the balance it used to cover is available again.
      const allocations = allocateAcrossOpenLoans(workingLoans, claim.customerId, claim.currency, amount);
      if (allocations.length === 0) {
        toast.error(t('loanPaymentClaimNoOpenLoans') || 'No open loan found for this customer in that currency — nothing to apply.');
        return;
      }
      for (const { loan, amount: amt } of allocations) {
        const live = workingLoans.find(l => l.id === loan.id) || loan;
        const entry: CashLedgerEntry | null = creditAccountId ? {
          id: uid(), ts, type: 'loan_repayment', accountId: creditAccountId,
          direction: 'in', amount: amt, currency: live.currency,
          note: repaymentLedgerNote(live, note), batchId,
        } : null;
        if (entry) workingLedger = [...workingLedger, entry];
        const repayment: LoanRepayment = { id: uid(), ts, amount: amt, accountId: creditAccountId, ledgerEntryId: entry?.id, note, batchId };
        const updated = withDerivedStatus({ ...live, repayments: [...(live.repayments || []), repayment] });
        workingLoans = workingLoans.map(l => (l.id === live.id ? updated : l));
      }
    }

    // Tombstoned so a stale device doesn't resurrect the replaced rows on
    // its next save -- see TrackerState.deletedRepaymentIds.
    const newDeletedRepaymentIds = Array.from(new Set([...(state.deletedRepaymentIds || []), ...deletedIds])).slice(-500);
    const ok = await commit({
      ...state,
      cashLedger: workingLedger,
      cashQAR: deriveCashQAR(accounts, workingLedger),
      customerLoans: workingLoans,
      deletedRepaymentIds: newDeletedRepaymentIds,
    });
    if (ok) {
      resolveChange.mutate({ id: claim.id, action: 'applied' });
      toast.success(claim.changeRequest === 'delete' ? t('loanPaymentDeleted') : t('loanPaymentUpdated'));
    }
  };

  /**
   * Retroactively link payments that were already recorded as separate rows
   * — because one physical payment was applied to several orders one at a
   * time, before there was a way to record that in one step — into a single
   * grouped payment. Only the `batchId` on each repayment changes; amounts,
   * accounts and dates are left exactly as recorded.
   */
  const mergeExistingPayments = async (targets: Array<{ loan: CustomerLoan; repayment: LoanRepayment }>) => {
    if (targets.length < 2) return false;
    const batchId = uid();
    let newLoans = loans;
    for (const { loan, repayment } of targets) {
      const live = newLoans.find(l => l.id === loan.id) || loan;
      const updatedRepayments = (live.repayments || []).map(r => (r.id === repayment.id ? { ...r, batchId } : r));
      newLoans = newLoans.map(l => (l.id === live.id ? { ...live, repayments: updatedRepayments } : l));
    }
    const ok = await commit({ ...state, customerLoans: newLoans });
    if (ok) { setMergePaymentsKey(null); setMergePaymentSelection(new Set()); }
    return ok;
  };

  /**
   * Correct a payment that was already recorded — amount, date, account or note.
   *
   * The companion cash row moves with it so account balances keep matching the
   * payments. A row that is no longer there (its account was cleared, or a sync
   * dropped it) is not recreated: only the recorded payment changes.
   */
  const updateLoanRepayment = async (
    loan: CustomerLoan, repaymentId: string, accountId: string | null, amount: number, ts: number, note?: string, method?: RepaymentMethod,
  ) => {
    // The dialog holds a snapshot; a sync may have landed another payment on
    // this loan since it opened, so edit the loan as it stands now.
    const live = loans.find(l => l.id === loan.id) || loan;
    const next = editRepayment(
      live, repaymentId, { accountId, amount, ts, note, method, newLedgerEntryId: uid() }, ledger, repaymentLedgerNote(live, note),
    );
    if (!next) { setEditingRepayment(null); return; }

    const ok = await commit({
      ...state,
      cashLedger: next.ledger,
      cashQAR: deriveCashQAR(accounts, next.ledger),
      customerLoans: replaceLoan(next.loan),
    });
    if (ok) { setEditingRepayment(null); toast.success(t('loanPaymentUpdated')); }
  };

  /** Drop a payment and the cash it credited — the loan reopens if this settled it. */
  const deleteLoanRepayment = async (loan: CustomerLoan, repaymentId: string) => {
    const next = deleteRepayment(loans.find(l => l.id === loan.id) || loan, repaymentId, ledger);
    if (!next) { setDeletingRepayment(null); return; }

    // Tombstoned so a stale device that still has this repayment in its
    // in-memory copy of the loan doesn't resurrect it on its next save --
    // see TrackerState.deletedRepaymentIds.
    const newDeletedRepaymentIds = Array.from(new Set([...(state.deletedRepaymentIds || []), repaymentId])).slice(-500);
    const ok = await commit({
      ...state,
      cashLedger: next.ledger,
      cashQAR: deriveCashQAR(accounts, next.ledger),
      customerLoans: replaceLoan(next.loan),
      deletedRepaymentIds: newDeletedRepaymentIds,
    });
    if (ok) { setDeletingRepayment(null); toast.success(t('loanPaymentDeleted')); }
  };

  /**
   * Drop several recorded payments (and the cash each credited) in one
   * commit — a day's worth of independently recorded repayments, or every
   * payment on a buyer's statement, rather than one confirm-and-save per
   * order.
   */
  const deleteLoanRepayments = async (targets: Array<{ loan: CustomerLoan; repaymentId: string }>) => {
    let workingLedger = ledger;
    let newLoans = loans;
    const deletedIds: string[] = [];
    for (const { loan, repaymentId } of targets) {
      const live = newLoans.find(l => l.id === loan.id) || loan;
      const next = deleteRepayment(live, repaymentId, workingLedger);
      if (!next) continue;
      workingLedger = next.ledger;
      newLoans = newLoans.map(l => (l.id === live.id ? next.loan : l));
      deletedIds.push(repaymentId);
    }
    // Tombstoned so a stale device doesn't resurrect any of these on its
    // next save -- see TrackerState.deletedRepaymentIds.
    const newDeletedRepaymentIds = Array.from(new Set([...(state.deletedRepaymentIds || []), ...deletedIds])).slice(-500);
    const ok = await commit({
      ...state,
      cashLedger: workingLedger,
      cashQAR: deriveCashQAR(accounts, workingLedger),
      customerLoans: newLoans,
      deletedRepaymentIds: newDeletedRepaymentIds,
    });
    return ok;
  };

  /**
   * Applies the same date/note/cash-account change to every repayment in a
   * day's payment group at once -- editing the day as a unit rather than
   * clicking into each order individually. Amounts are left as recorded:
   * each still belongs to a specific loan's balance, so there's no single
   * "day total" to redistribute.
   */
  const updateLoanRepayments = async (
    targets: Array<{ loan: CustomerLoan; repaymentId: string }>,
    patch: { ts: number; note?: string; accountId: string | null; method?: RepaymentMethod },
  ) => {
    let workingLedger = ledger;
    let newLoans = loans;
    for (const { loan, repaymentId } of targets) {
      const live = newLoans.find(l => l.id === loan.id) || loan;
      const existingAmount = (live.repayments || []).find(r => r.id === repaymentId)?.amount;
      if (existingAmount == null) continue;
      const next = editRepayment(
        live, repaymentId, { ...patch, amount: existingAmount, newLedgerEntryId: uid() }, workingLedger, repaymentLedgerNote(live, patch.note),
      );
      if (!next) continue;
      workingLedger = next.ledger;
      newLoans = newLoans.map(l => (l.id === live.id ? next.loan : l));
    }
    const ok = await commit({
      ...state,
      cashLedger: workingLedger,
      cashQAR: deriveCashQAR(accounts, workingLedger),
      customerLoans: newLoans,
    });
    return ok;
  };

  const confirmDeletePaymentGroup = async () => {
    if (!deletingPaymentGroup) return;
    const targets = deletingPaymentGroup.members
      .map(findRepayment)
      .filter((x): x is { loan: CustomerLoan; repayment: LoanRepayment } => !!x)
      .map(({ loan, repayment }) => ({ loan, repaymentId: repayment.id }));
    setBulkDeletingPayments(true);
    const ok = await deleteLoanRepayments(targets);
    setBulkDeletingPayments(false);
    if (ok) { setDeletingPaymentGroup(null); toast.success(t('loanPaymentDeleted')); }
  };

  const confirmEditPaymentGroup = async (patch: { ts: number; note?: string; accountId: string | null; method?: RepaymentMethod }) => {
    if (!editingPaymentGroup) return;
    const targets = editingPaymentGroup.members
      .map(findRepayment)
      .filter((x): x is { loan: CustomerLoan; repayment: LoanRepayment } => !!x)
      .map(({ loan, repayment }) => ({ loan, repaymentId: repayment.id }));
    const ok = await updateLoanRepayments(targets, patch);
    if (ok) { setEditingPaymentGroup(null); toast.success(t('loanPaymentUpdated')); }
  };

  const confirmDeleteAllPayments = async () => {
    if (!deletingAllPayments) return;
    const targets = deletingAllPayments.loans.flatMap(row => (
      (row.loan.repayments || []).map(r => ({ loan: row.loan, repaymentId: r.id }))
    ));
    setBulkDeletingPayments(true);
    const ok = await deleteLoanRepayments(targets);
    setBulkDeletingPayments(false);
    if (ok) { setDeletingAllPayments(null); toast.success(t('loanPaymentDeleted')); }
  };

  const updateLoan = async (loanId: string, updates: { customerId: string; principal: number; note?: string }) => {
    const newLoans = loans.map(l => (l.id === loanId
      ? withDerivedStatus({ ...l, customerId: updates.customerId, principal: updates.principal, note: updates.note })
      : l));
    const ok = await commit({ ...state, customerLoans: newLoans });
    if (ok) setEditingLoan(null);
  };

  const deleteLoan = async (loanId: string) => {
    const loan = loans.find(l => l.id === loanId);
    if (!loan) { setDeleteLoanConfirmId(null); return; }
    // Reverse every cash-side effect this loan produced (disbursement +
    // repayments) so account balances stay correct after it's gone.
    const linkedLedgerIds = new Set([
      loan.disbursementLedgerEntryId,
      ...(loan.repayments || []).map(r => r.ledgerEntryId),
    ].filter(Boolean));
    const newLedger = ledger.filter(e => !linkedLedgerIds.has(e.id));
    const newLoans = loans.filter(l => l.id !== loanId);
    // Tombstone the id — see TrackerState.deletedLoanIds doc for why a plain
    // removal isn't enough to make a delete stick across tabs/devices.
    const newDeletedLoanIds = Array.from(new Set([...(state.deletedLoanIds || []), loanId])).slice(-500);
    const newCashQAR = deriveCashQAR(accounts, newLedger);
    const ok = await commit({ ...state, cashLedger: newLedger, cashQAR: newCashQAR, customerLoans: newLoans, deletedLoanIds: newDeletedLoanIds });
    if (ok) setDeleteLoanConfirmId(null);
  };

  // Printed as the issuer on every exported statement.
  const businessName = merchantProfile?.display_name || merchantProfile?.nickname || '';
  const stmtLabels = useMemo(() => statementLabels(t), [t]);

  /** The receivables book as a spreadsheet — every buyer, every loaned order. */
  const exportReceivablesBook = () => {
    const rows = receivableStatements.length > 0 ? receivableStatements : buyerStatements;
    if (rows.length === 0) return;
    const csv = buildReceivablesCsv(rows, stmtLabels, { businessName, lang: t.lang });
    downloadTextFile(`receivables-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    toast.success(t('loanExported'));
  };

  const clearLedgerEntries = async (id: string) => {
    // 1. Register this account as "cleared" so refreshFromCloud won't re-merge
    //    local-only entries for it during the sync window.
    clearedAccountIds?.current.add(id);

    // 2. Delete from cloud FIRST — so when the realtime postgres_changes event
    //    fires and refreshFromCloud() runs, the cloud is already empty and
    //    won't restore the cleared entries back into local state.
    try {
      await deleteCashAccountLedgerFromCloud(id);
    } catch (err) {
      console.error('[CashManagement] deleteCashAccountLedgerFromCloud failed:', err);
    }
    // 3. Commit the cleared state to cloud immediately (not debounced) so
    //    refreshFromCloud sees the cleared ledger and doesn't re-merge old entries.
    const newLedger = ledger.filter(e => e.accountId !== id && e.contraAccountId !== id);
    const newCashQAR = deriveCashQAR(accounts, newLedger);
    const nextState = { ...state, cashLedger: newLedger, cashQAR: newCashQAR };
    if (applyStateAndCommit) {
      try {
        await applyStateAndCommit(nextState);
      } catch (err) {
        console.error('[CashManagement] applyStateAndCommit after clear failed:', err);
        applyState(nextState);
      }
    } else {
      applyState(nextState);
    }

    // 4. Keep the account suppressed for 5s to cover any delayed realtime events,
    //    then remove it so future legitimate entries can sync normally.
    setTimeout(() => { clearedAccountIds?.current.delete(id); }, 5000);
  };

  const deleteAccount = async (id: string) => {
    // 1. Register this account as "cleared" so refreshFromCloud won't re-merge
    //    the account or its local-only ledger entries during the sync window.
    clearedAccountIds?.current.add(id);

    // 2. Delete from cloud FIRST — ledger rows before the account row (no FK
    //    ordering requirement, but this mirrors clearLedgerEntries) — so the
    //    realtime postgres_changes event finds the cloud already empty and
    //    doesn't restore anything into local state.
    try {
      await deleteCashAccountLedgerFromCloud(id);
      await deleteCashAccountFromCloud(id);
    } catch (err) {
      console.error('[CashManagement] deleteAccount cloud delete failed:', err);
    }

    // 3. Commit the account and its ledger entries removed from local state,
    //    with reconcile so this device's cloud copy matches (not debounced,
    //    so refreshFromCloud sees the deletion and doesn't re-merge it back).
    const newAccounts = accounts.filter(a => a.id !== id);
    const newLedger = ledger.filter(e => e.accountId !== id && e.contraAccountId !== id);
    const newCashQAR = deriveCashQAR(newAccounts, newLedger);
    const nextState = { ...state, cashAccounts: newAccounts, cashLedger: newLedger, cashQAR: newCashQAR };
    if (applyStateAndCommit) {
      try {
        await applyStateAndCommit(nextState);
      } catch (err) {
        console.error('[CashManagement] applyStateAndCommit after delete failed:', err);
        applyState(nextState);
      }
    } else {
      applyState(nextState);
    }

    // 4. Keep the account suppressed for 5s to cover any delayed realtime events.
    setTimeout(() => { clearedAccountIds?.current.delete(id); }, 5000);
  };

  const batchFundingSources = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of state.batches || []) {
      if (b.fundingAccountId) {
        counts.set(b.fundingAccountId, (counts.get(b.fundingAccountId) || 0) + 1);
      }
    }
    return counts;
  }, [state.batches]);

  const concentrationWarning = useMemo(() => {
    if (totalQAR <= 0) return null;
    for (const acc of activeAccounts) {
      const bal = balances.get(acc.id) || 0;
      const pct = (bal / totalQAR) * 100;
      if (pct > 80 && totalQAR > 10000) return { account: acc, pct: Math.round(pct) };
    }
    return null;
  }, [activeAccounts, balances, totalQAR]);

  const tabBtn = (tab: typeof innerTab, label: string) => (
    <button
      onClick={() => setInnerTab(tab)}
      style={{
        padding: isMobile ? '9px 14px' : '6px 14px', fontSize: 11, fontWeight: 700, border: 'none', cursor: 'pointer',
        borderRadius: 6, background: innerTab === tab ? 'var(--brand)' : 'transparent',
        color: innerTab === tab ? '#fff' : 'var(--muted)',
        minHeight: isMobile ? 38 : undefined, whiteSpace: 'nowrap',
      }}>
      {label}
    </button>
  );

  // Add account modal with opening balance
  const [newOpeningBalance, setNewOpeningBalance] = useState('');
  const [pendingAccount, setPendingAccount] = useState<CashAccount | null>(null);
  const isCreatingAccountRef = useRef(false);
  const [isCreatingAccountUi, setIsCreatingAccountUi] = useState(false);

  const handleAccountSaved = async (account: CashAccount, balance?: number) => {
    if (editingAccount) { await saveAccount(account, balance); return; }
    setPendingAccount(account);
  };

  // ── Redesigned phone layout: the same figures and accounts, drawn like the Orders page ──
  const v2Money = (v: number, unit = 'QAR') => ({ value: fmtTotal(v), unit });
  const v2Kpis: V2Kpi[] = !v2 ? [] : [
    { key: 'total', label: t('totalCashLbl'), Icon: Wallet, tone: 'brand', ...v2Money(totalQAR), valueTone: totalQAR < 0 ? 'bad' : undefined },
    { key: 'hand', label: t('inHandLbl'), Icon: HandCoins, tone: 'good', ...v2Money(inHandQAR) },
    { key: 'bank', label: t('banksLbl'), Icon: Landmark, tone: 'brand2', ...v2Money(bankQAR) },
    {
      key: 'loans', label: t('kpiLoansOut'), Icon: ArrowLeftRight, tone: loanKpi.lead && loanKpi.lead.remaining > 0 ? 'bad' : 'good',
      ...v2Money(loanKpi.lead ? loanKpi.lead.remaining : 0, loanKpi.lead ? loanKpi.lead.currency : 'QAR'),
    },
  ];
  const v2Extras = !v2 ? [] : [
    ...((vaultQAR !== 0 || accountCounts.vault > 0) ? [{ key: 'vault', label: t('vaultLbl'), value: `${fmtTotal(vaultQAR)} QAR` }] : []),
    ...((custodyQAR !== 0 || accountCounts.merchant_custody > 0) ? [{ key: 'custody', label: t('kpiCustody'), value: `${fmtTotal(custodyQAR)} QAR` }] : []),
    ...(loanKpi.lead ? [
      { key: 'given', label: t('kpiLoansGiven'), value: `${fmtTotal(loanKpi.lead.given)} ${loanKpi.lead.currency}` },
      { key: 'repaid', label: t('kpiLoansRepaid'), value: `${fmtTotal(loanKpi.lead.received)} ${loanKpi.lead.currency} · ${Math.round(loanKpi.repaidPct)}%` },
    ] : []),
    ...loanKpi.others.map(o => ({ key: `out-${o.currency}`, label: `${t('kpiLoansOut')} ${o.currency}`, value: fmtTotal(o.remaining) })),
  ];
  const v2TabLabel = (label: string) => label.replace(/^[^\p{L}\p{N}]+\s*/u, '');
  const V2_ACCOUNT_TONE: Record<CashAccountType, number> = { bank: 0, hand: 1, vault: 2, merchant_custody: 3 };

  const renderAccountV2Card = (acc: CashAccount) => {
    const bal = balances.get(acc.id) || 0;
    const mov24h = get24hMovement(acc.id, ledger);
    const batchCount = batchFundingSources.get(acc.id) || 0;
    const lastEntry = ledger.reduce<CashLedgerEntry | null>((last, e) => (e.accountId === acc.id && (!last || e.ts > last.ts) ? e : last), null);
    const isInactive = acc.status === 'inactive';
    const locale = t.lang === 'ar' ? 'ar-u-nu-latn' : 'en-US';
    const share = totalQAR > 0 && acc.currency === 'QAR' ? Math.round((bal / totalQAR) * 100) : null;
    const menu: V2MenuItem[] = isInactive ? [{ key: 'edit', label: t('edit'), onClick: () => setEditingAccount(acc) }] : [
      ...(acc.type === 'merchant_custody' ? [
        { key: 'fund', label: t('fundMerchant'), onClick: () => setShowDeposit({ account: acc, mode: 'funding' }) },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { key: 'proceeds', label: t('recordProceeds' as any) || 'Proceeds', onClick: () => setShowDeposit({ account: acc, mode: 'proceeds' }) },
        { key: 'settle', label: t('settleBack'), onClick: () => setShowDeposit({ account: acc, mode: 'settlement' }) },
      ] : [
        { key: 'deposit', label: t('depositTitle'), tone: 'brand' as const, onClick: () => setShowDeposit({ account: acc, mode: 'deposit' }) },
        { key: 'withdraw', label: t('withdrawTitle'), onClick: () => setShowDeposit({ account: acc, mode: 'withdrawal' }) },
      ]),
      { key: 'transfer', label: t('transferLbl'), onClick: () => { setTransferFromId(acc.id); setShowTransfer(true); } },
      { key: 'notes', label: t('notesDetailsBtn'), onClick: () => setShowNotesDetails(acc) },
      { key: 'edit', label: t('edit'), onClick: () => setEditingAccount(acc) },
      { key: 'clear', label: t('clearLedger'), tone: 'bad' as const, onClick: () => setClearLedgerPromptId(acc.id) },
      { key: 'delete', label: t('deleteAccountBtn'), tone: 'bad' as const, onClick: () => setDeleteAccountPromptId(acc.id) },
    ];
    return (
      <OrdersV2Card
        key={`v2-acc-${acc.id}`}
        id={acc.id}
        name={acc.name}
        initial={initialOf(acc.name)}
        tone={V2_ACCOUNT_TONE[acc.type] ?? 0}
        marks={<span style={{ fontSize: 'max(var(--ov2-min-font), calc(7.5 * var(--cpx)))', fontWeight: 700, color: 'var(--muted)', border: '1px solid var(--line)', borderRadius: 'calc(6 * var(--cpx))', padding: '0 calc(5 * var(--cpx))' }}>{acc.currency}</span>}
        subtitle={[ACCOUNT_TYPE_LABELS[acc.type], acc.bankName, acc.branch].filter(Boolean).join(' · ')}
        statusLabel={isInactive ? t('cv2Inactive') : t('cv2Active')}
        statusKind={isInactive ? 'bad' : 'good'}
        dateText={lastEntry ? new Date(lastEntry.ts).toLocaleDateString(locale) : '—'}
        timeText={lastEntry ? new Date(lastEntry.ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false }) : undefined}
        qty={`${fmtTotal(bal)} ${acc.currency}`}
        rate={mov24h !== 0 ? `${mov24h > 0 ? '+' : '−'}${fmtTotal(Math.abs(mov24h))}` : '—'}
        rateTone={mov24h > 0 ? 'good' : mov24h < 0 ? 'bad' : 'muted'}
        volume={String(batchCount)}
        volumeTone="plain"
        net={share != null ? `${share}%` : '—'}
        netTone="muted"
        labels={{ qty: t('cv2Balance'), rate: t('cv2Day'), volume: t('cv2Batches'), net: t('cv2Share') }}
        detailsLabel={t('ledger')}
        detailsOpen={false}
        onDetails={() => setAccountDetailId(acc.id)}
        menu={menu}
        menuLabel={t('ov2Menu')}
        chatLabel={t('ov2Chat')}
        copyLabel={t('ov2Copy')}
        copiedLabel={t('ov2Copied')}
      />
    );
  };

  const v2MonthItems = (months: string[]) => months.map(m => {
    const [y, mm] = m.split('-');
    return { key: m, label: monthPillLabel(m), long: new Date(parseInt(y), parseInt(mm) - 1).toLocaleString(t.lang === 'ar' ? 'ar-EG' : 'en-US', { month: 'long', year: 'numeric' }) };
  });
  const v2Cur = (currency: string) => <span className="cv2-cur">{currency}</span>;

  const renderReceivableV2Card = (stmt: BuyerStatement, pct: number, overdue: boolean, expanded: boolean, detail: ReactNode) => (
    <OrdersV2Card
      key={`v2-recv-${stmt.key}`}
      id={stmt.key}
      name={stmt.customerName}
      initial={initialOf(stmt.customerName)}
      tone={avatarTone(stmt.customerName, 5)}
      marks={v2Cur(stmt.currency)}
      subtitle={`${pct}% ${t('loanRepaidPctLabel')}${stmt.phone ? ` · ${stmt.phone}` : ''}`}
      statusLabel={`${stmt.oldestOpenDays}${t('loanDaysShort')}${overdue ? ` · ${t('loanOverdueTag')}` : ''}`}
      statusKind={overdue ? 'bad' : 'warn'}
      dateText={stmt.lastPaymentTs != null ? fmtDate(stmt.lastPaymentTs) : t('loanNoPaymentsYet')}
      qty={`${stmt.openCount}/${stmt.loans.length}`}
      rate={fmtTotal(stmt.totalLoaned)}
      volume={fmtTotal(stmt.totalRepaid)}
      volumeTone="good"
      net={fmtTotal(stmt.outstanding)}
      netTone="bad"
      labels={{ qty: t('loanColOrders'), rate: t('loanColLoaned'), volume: t('loanColRepaid'), net: t('cv2Owed') }}
      detailsLabel={expanded ? t('ov2Hide') : t('ov2Details')}
      detailsOpen={expanded}
      onDetails={() => toggleBuyer(stmt.key)}
      menu={[
        { key: 'statement', label: `📄 ${t('loanStatementOpen')}`, tone: 'brand', onClick: () => setStatementKey(stmt.key) },
        ...(stmt.openCount > 0 ? [{ key: 'split', label: `🔗 ${t('loanSplitPayment')}`, onClick: () => setSplitPaymentStatement({ statement: stmt }) }] : []),
        { key: 'details', label: expanded ? t('ov2Hide') : t('ov2Details'), onClick: () => toggleBuyer(stmt.key) },
      ]}
      menuLabel={t('ov2Menu')}
      chatLabel={t('ov2Chat')}
      copyLabel={t('ov2Copy')}
      copiedLabel={t('ov2Copied')}
    >
      {detail}
    </OrdersV2Card>
  );

  const renderStatementV2Card = (stmt: BuyerStatement) => {
    const link = activeLinkFor(stmt.customerId, stmt.currency);
    const isOpen = viewingReportKey === stmt.key;
    const report = reportByKey[stmt.key];
    const menu: V2MenuItem[] = [
      { key: 'view', label: isOpen ? t('statementReportHide') : t('statementReportView'), tone: 'brand', onClick: () => viewStatementReport(stmt) },
      ...(link ? [
        { key: 'copy', label: t('statementLinkCopy'), onClick: () => copyStatementLink(link) },
        { key: 'revoke', label: t('statementLinkRevoke'), tone: 'bad' as const, onClick: () => revokeStatementLink(link) },
      ] : []),
    ];
    return (
      <OrdersV2Card
        key={`v2-stmt-${stmt.key}`}
        id={stmt.key}
        name={stmt.customerName}
        initial={initialOf(stmt.customerName)}
        tone={avatarTone(stmt.customerName, 5)}
        marks={v2Cur(stmt.currency)}
        subtitle={link?.customer_user_id ? (connectedCustomers.find(c => c.customer_user_id === link.customer_user_id)?.display_name || t('cv2PortalLinked')) : undefined}
        statusLabel={link ? t('cv2LinkActive') : t('cv2NoLink')}
        statusKind={link ? 'good' : 'warn'}
        dateText={stmt.lastPaymentTs != null ? fmtDate(stmt.lastPaymentTs) : '—'}
        qty={String(stmt.loans.length)}
        rate={fmtTotal(stmt.totalLoaned)}
        volume={fmtTotal(stmt.totalRepaid)}
        volumeTone="good"
        net={fmtTotal(stmt.outstanding)}
        netTone={stmt.outstanding > 0 ? 'bad' : 'good'}
        labels={{ qty: t('loanColOrders'), rate: t('loanColLoaned'), volume: t('loanColRepaid'), net: t('cv2Owed') }}
        detailsLabel={creatingLinkKey === stmt.key ? '…' : isOpen ? t('statementReportHide') : t('statementReportView')}
        detailsOpen={isOpen}
        onDetails={() => { if (creatingLinkKey !== stmt.key) void viewStatementReport(stmt); }}
        menu={menu}
        menuLabel={t('ov2Menu')}
        chatLabel={t('ov2Chat')}
        copyLabel={t('ov2Copy')}
        copiedLabel={t('ov2Copied')}
      >
        {link && connectedCustomers.length > 0 && (
          <label className="cv2-attach">
            <span>{t('statementLinkPortalAttachHint')}</span>
            <ModernSelect
              value={link.customer_user_id || ''}
              disabled={attachingLinkId === link.id}
              onChange={e => attachStatementLinkCustomer(link, e.target.value || null)}
            >
              <option value="">{t('statementLinkPortalAttachNone')}</option>
              {connectedCustomers.map(c => (
                <option key={c.customer_user_id} value={c.customer_user_id}>{c.display_name}</option>
              ))}
            </ModernSelect>
          </label>
        )}
        {report === 'loading' || !report ? (
          <div style={{ fontSize: 12, color: 'var(--muted)', textAlign: 'center', padding: 20 }}>…</div>
        ) : report === 'error' ? (
          <div style={{ fontSize: 12, color: 'var(--bad)', textAlign: 'center', padding: 20 }}>{t('statementLinkCreateFailed')}</div>
        ) : (
          <PublicStatementReport data={report} />
        )}
      </OrdersV2Card>
    );
  };

  return (
    <div className={`tracker-root${redesigned ? ' cash-reference-root' : v2 ? ' ov2 cv2' : ''}`} dir={v2 ? (t.isRTL ? 'rtl' : 'ltr') : undefined} style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: isMobile ? `max(12px, ${safeAreaInset('bottom')})` : undefined }}>

      {redesigned && <CashOverview
        smsPanel={smsPanel}
        sharePanel={<SharedCashCard accounts={accounts} ledger={ledger} loaded={cloudLoaded} />}
        defaultsPanel={<DefaultCashAccountsCard state={state} baseFiat={baseFiat} onChange={saveDefaultAccount} />}
        state={state}
        section={innerTab}
        onSection={setInnerTab}
        loaded={cloudLoaded}
        onAddAccount={() => setShowAddAccount(true)}
        onAddCash={() => setShowCashCounter(true)}
        onTransfer={() => { setTransferFromId(undefined); setShowTransfer(true); }}
        onCustody={() => setShowMerchantCustody(true)}
        onNewLoan={() => setShowNewLoan(true)}
        onAccountAction={(account, action: CashAccountAction) => {
          if (action === 'ledger') setAccountDetailId(account.id);
          else if (action === 'transfer') { setTransferFromId(account.id); setShowTransfer(true); }
          else if (action === 'notes') setShowNotesDetails(account);
          else if (action === 'edit') setEditingAccount(account);
          else if (action === 'clear') setClearLedgerPromptId(account.id);
          else if (action === 'delete') setDeleteAccountPromptId(account.id);
          else if (action === 'usdt_settlement') setUsdtSettlementAccount(account);
          else setShowDeposit({ account, mode: action });
        }}
      />}
      {/* On the redesigned Accounts tab the SMS card sits inside the overview; elsewhere it stays here so linked balances keep updating. */}
      {(!redesigned || innerTab !== 'accounts') && smsPanel}

      {!redesigned && <>

      {v2 && (
        <>
          <OrdersV2Kpis compact cards={v2Kpis} extras={v2Extras} />
          <OrdersV2Tabs
            scroll
            active={innerTab}
            onSelect={id => setInnerTab(id as typeof innerTab)}
            tabs={[
              { id: 'accounts', label: v2TabLabel(t('cashAccountsTab')), Icon: Landmark },
              { id: 'flow', label: v2TabLabel(t('cashFlowTab')), Icon: ArrowLeftRight },
              { id: 'loans', label: v2TabLabel(t('cashLoansTab')), Icon: HandCoins },
              { id: 'position', label: v2TabLabel(t('cashPositionTab')), Icon: Scale },
              { id: 'statements', label: v2TabLabel(t('cashStatementsTab')), Icon: FileText },
            ]}
          />
          {innerTab === 'accounts' && (
            <div className="orders-filter-row" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" className="rowBtn cv2-add" onClick={() => setShowAddAccount(true)}>＋ {t('addAccountBtn')}</button>
              <button type="button" className="rowBtn" onClick={() => setShowCashCounter(true)}>{t('countCashBtn')}</button>
              {activeAccounts.length > 1 && (
                <button type="button" className="rowBtn" onClick={() => { setTransferFromId(undefined); setShowTransfer(true); }}>⇄ {t('transferLbl')}</button>
              )}
              <button type="button" className="rowBtn" onClick={() => setShowMerchantCustody(true)}>🤝 {t('kpiCustody')}</button>
            </div>
          )}
        </>
      )}

      {/* ── KPI boxes ── */}
      <div className="cash-kpi-grid" style={v2 ? { display: 'none' } : undefined}>
        <KpiBox
          icon="✋"
          label={t('inHandLbl')}
          value={fmtTotal(inHandQAR)}
          unit="QAR"
          tone="brand"
          onClick={() => setInnerTab('accounts')}
          sub={accountCounts.hand > 0
            ? `${accountCounts.hand} ${accountCounts.hand === 1 ? t('kpiAccountUnit') : t('kpiAccountsUnit')}${totalQAR > 0 ? ` · ${Math.round((inHandQAR / totalQAR) * 100)}% ${t('kpiOfPortfolio')}` : ''}`
            : t('kpiNoneYet')}
        />
        <KpiBox
          icon="🏦"
          label={t('banksLbl')}
          value={fmtTotal(bankQAR)}
          unit="QAR"
          tone="brand"
          onClick={() => setInnerTab('accounts')}
          sub={accountCounts.bank > 0
            ? `${accountCounts.bank} ${accountCounts.bank === 1 ? t('kpiAccountUnit') : t('kpiAccountsUnit')}${totalQAR > 0 ? ` · ${Math.round((bankQAR / totalQAR) * 100)}% ${t('kpiOfPortfolio')}` : ''}`
            : t('kpiNoneYet')}
        />
        {(vaultQAR !== 0 || accountCounts.vault > 0) && (
          <KpiBox
            icon="🔒"
            label={t('vaultLbl')}
            value={fmtTotal(vaultQAR)}
            unit="QAR"
            tone="brand"
            onClick={() => setInnerTab('accounts')}
            sub={`${accountCounts.vault} ${accountCounts.vault === 1 ? t('kpiAccountUnit') : t('kpiAccountsUnit')}`}
          />
        )}
        {(custodyQAR !== 0 || accountCounts.merchant_custody > 0) && (
          <KpiBox
            icon="🤝"
            label={t('kpiCustody')}
            value={fmtTotal(custodyQAR)}
            unit="QAR"
            tone="warn"
            onClick={() => setShowMerchantCustody(true)}
            sub={`${accountCounts.merchant_custody} ${accountCounts.merchant_custody === 1 ? t('kpiAccountUnit') : t('kpiAccountsUnit')}`}
          />
        )}
        <KpiBox
          icon="📤"
          label={t('kpiLoansOut')}
          value={loanKpi.lead ? fmtTotal(loanKpi.lead.remaining) : fmtTotal(0)}
          unit={loanKpi.lead ? loanKpi.lead.currency : 'QAR'}
          tone={loanKpi.lead && loanKpi.lead.remaining > 0 ? 'bad' : 'good'}
          progress={loanKpi.hasLoans ? loanKpi.repaidPct : undefined}
          onClick={() => setInnerTab('loans')}
          sub={!loanKpi.hasLoans ? t('kpiNoLoans') : (
            <>
              {loanKpi.openCount > 0
                ? `${loanKpi.openCount} ${t('loanCustomerOpenCount')} · ${loanKpi.debtorCount} ${loanKpi.debtorCount === 1 ? t('kpiCustomerUnit') : t('kpiCustomersUnit')}`
                : t('loanCustomerAllClosed')}
              {loanKpi.others.length > 0 && (
                <span className="cash-kpi-more">
                  {' + '}{loanKpi.others.map(o => `${fmtTotal(o.remaining)} ${o.currency}`).join(' · ')}
                </span>
              )}
            </>
          )}
        />
        <KpiBox
          icon="🤲"
          label={t('kpiLoansGiven')}
          value={loanKpi.lead ? fmtTotal(loanKpi.lead.given) : fmtTotal(0)}
          unit={loanKpi.lead ? loanKpi.lead.currency : 'QAR'}
          tone="neutral"
          onClick={() => setInnerTab('loans')}
          sub={loanKpi.others.length > 0
            ? loanKpi.others.map(o => `${fmtTotal(o.given)} ${o.currency}`).join(' · ')
            : loanKpi.hasLoans
              ? `${loans.length} ${t('loanCustomerCount')} · ${loanKpi.debtorCount} ${loanKpi.debtorCount === 1 ? t('kpiCustomerUnit') : t('kpiCustomersUnit')}`
              : t('kpiNoLoans')}
        />
        <KpiBox
          icon="📥"
          label={t('kpiLoansRepaid')}
          value={loanKpi.lead ? fmtTotal(loanKpi.lead.received) : fmtTotal(0)}
          unit={loanKpi.lead ? loanKpi.lead.currency : 'QAR'}
          tone="good"
          onClick={() => setInnerTab('loans')}
          sub={loanKpi.hasLoans && loanKpi.lead && loanKpi.lead.given > 0
            ? `${Math.round(loanKpi.repaidPct)}% ${t('kpiRepaidPct')}`
            : t('kpiNoLoans')}
        />
      </div>

      {/* ── Inner Tabs ── */}
      <div className="cash-inner-tabs" style={{ display: v2 ? 'none' : 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {tabBtn('accounts', t('cashAccountsTab'))}
          {tabBtn('flow', t('cashFlowTab'))}
          {tabBtn('loans', t('cashLoansTab'))}
          {tabBtn('position', t('cashPositionTab'))}
          {tabBtn('statements', t('cashStatementsTab'))}
        </div>
        <button
          className="btn"
          style={{ padding: '6px 14px', fontSize: 11, display: 'flex', gap: 6, alignItems: 'center', minHeight: isMobile ? 38 : undefined }}
          onClick={() => setShowCashCounter(true)}
        >
          <span className="cash-emoji">🧮</span> {t('countCashBtn') || 'Count Cash'}
        </button>
      </div>

      </>}

      {/* ── CASH FLOW TAB ── */}
      {innerTab === 'flow' && (
        <CashFlowPanel ledger={ledger} accounts={accounts} typeLabel={ty => LEDGER_TYPE_LABELS[ty as LedgerEntryType] || ty} t={t} isMobile={isMobile} onOpenAccount={setAccountDetailId} v2={v2} />
      )}

      {/* ── ACCOUNTS TAB ── */}
      {innerTab === 'accounts' && !redesigned && (
        <div>
          {/* Only block on the cloud round-trip when there's nothing to show
              yet — local-first: `accounts` already reflects localStorage's
              cached copy synchronously on mount, so a returning merchant
              with cached accounts sees them instantly instead of staring at
              a spinner every time. The spinner only covers the genuine gap
              (first-ever load on a device, or truly empty local storage). */}
          {!cloudLoaded && accounts.length === 0 ? (
            <div className="empty" style={{ padding: '32px 0' }}>
              <IconSpinner />
            </div>
          ) : accounts.length === 0 ? (
            <div className="empty" style={{ padding: '32px 0' }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ width: 36, height: 36 }}>
                <rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/>
                <line x1="9" y1="21" x2="9" y2="9"/>
              </svg>
              <div className="empty-t">{t('noCashAccountsTitle')}</div>
              <div className="empty-s">{t('noCashAccountsDesc')}</div>
              <button className="btn" style={{ marginTop: 12 }} onClick={() => setShowAddAccount(true)}>{t('addFirstAccountBtn')}</button>
            </div>
          ) : v2 ? (
            <div className="orders-cards-list">
              {accounts.map(renderAccountV2Card)}
            </div>
          ) : (
            <div className="cash-accounts-grid" style={isMobile ? { display: 'grid', gridTemplateColumns: '1fr', gap: 10 } : undefined}>
              {accounts.map(acc => {
                const bal = balances.get(acc.id) || 0;
                const mov24h = get24hMovement(acc.id, ledger);
                const batchCount = batchFundingSources.get(acc.id) || 0;
                const lastActivityEntry = [...ledger].filter(e => e.accountId === acc.id).sort((a, b) => b.ts - a.ts)[0];
                const isInactive = acc.status === 'inactive';
                const TypeIcon = ACCOUNT_TYPE_ICON[acc.type];

                return (
                  <div
                    key={acc.id} className="cash-account-card"
                    style={{ opacity: isInactive ? 0.5 : 1, padding: isMobile ? '10px 10px 12px' : undefined, cursor: 'pointer' }}
                    onClick={() => setAccountDetailId(acc.id)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <div style={{ width: 22, height: 22, borderRadius: 6, background: `color-mix(in srgb, var(--brand) 12%, transparent)`, border: '1px solid color-mix(in srgb, var(--brand) 25%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--brand)', flexShrink: 0 }}>
                          <TypeIcon />
                        </div>
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text)', lineHeight: 1.2 }}>{acc.name}</div>
                          {acc.bankName && <div style={{ fontSize: 10, color: 'var(--muted)' }}>{acc.bankName}{acc.branch ? ` · ${acc.branch}` : ''}</div>}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <span className={`pill ${isInactive ? '' : 'good'}`} style={{ fontSize: 9 }}>{ACCOUNT_TYPE_LABELS[acc.type]}</span>
                        <span className="pill" style={{ fontSize: 9 }}>{acc.currency}</span>
                        <span className={`pill ${isInactive ? '' : 'good'}`} style={{ fontSize: 9 }}>{isInactive ? t('accountInactiveLbl') : t('active')}</span>
                      </div>
                    </div>

                    {/* Balance */}
                    <div style={{ marginBottom: 10 }}>
                      <div style={{ fontSize: 10, color: 'var(--muted)', marginBottom: 2 }}>{t('availableBalanceLbl')}</div>
                      <div className="mono" style={{ fontSize: isMobile ? 'clamp(18px, 5vw, 24px)' : 18, fontWeight: 900, color: bal < 0 ? 'var(--bad)' : 'var(--text)', lineHeight: 1.05 }}>
                        {fmtTotal(bal)}<span style={{ fontSize: 10, fontWeight: 600, color: 'var(--muted)', marginLeft: 4 }}>{acc.currency}</span>
                      </div>
                      {bal < 0 && <div style={{ fontSize: 10, fontWeight: 700, marginTop: 2, color: 'var(--bad)' }}>{t('youOweAmount')} {fmtTotal(Math.abs(bal))} {acc.currency}</div>}
                      {mov24h !== 0 && (
                        <div style={{ fontSize: 10, marginTop: 2, color: mov24h > 0 ? 'var(--good)' : 'var(--bad)' }}>
                          {mov24h > 0 ? '▲' : '▼'} {fmtTotal(Math.abs(mov24h))} {t('in24h')}
                        </div>
                      )}
                    </div>

                    {/* Meta */}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10, fontSize: 10, color: 'var(--muted)' }}>
                      {lastActivityEntry && <span>{t('lastActivity')}: {fmtDate(lastActivityEntry.ts)}</span>}
                      {batchCount > 0 && <span>• {batchCount} {t('batchesFunded')}</span>}
                    </div>

                    {/* Actions */}
                    {!isInactive && (
                      <div style={{ display: 'grid', gap: 6, gridTemplateColumns: 'repeat(2, 1fr)' }} onClick={e => e.stopPropagation()}>
                        {acc.type === 'merchant_custody' ? (
                          <>
                            <button className="rowBtn" style={{ fontSize: 10, minHeight: isMobile ? 38 : undefined, display: 'flex', gap: 5, alignItems: 'center', justifyContent: 'center' }}
                              onClick={() => setShowDeposit({ account: acc, mode: 'funding' })}>
                              <IconPlus /> {t('fundMerchant') || 'Fund'}
                            </button>
                            <button className="rowBtn" style={{ fontSize: 10, minHeight: isMobile ? 38 : undefined, display: 'flex', gap: 5, alignItems: 'center', justifyContent: 'center' }}
                              onClick={() => setShowDeposit({ account: acc, mode: 'proceeds' })}>
                              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                              <span className="cash-emoji">📥</span> {t('recordProceeds' as any) || 'Proceeds'}
                            </button>
                            <button className="rowBtn" style={{ fontSize: 10, minHeight: isMobile ? 38 : undefined, display: 'flex', gap: 5, alignItems: 'center', justifyContent: 'center' }}
                              onClick={() => setShowDeposit({ account: acc, mode: 'settlement' })}>
                              <span className="cash-emoji">📤</span> {t('settleBack') || 'Settle'}
                            </button>
                            <button className="rowBtn" style={{ fontSize: 10, minHeight: isMobile ? 38 : undefined, display: 'flex', gap: 5, alignItems: 'center', justifyContent: 'center', color: 'var(--warn)' }}
                              onClick={() => setShowDeposit({ account: acc, mode: 'watch_purchase' })}>
                              <IconMinus /> Deduct for watch
                            </button>
                          </>
                        ) : (
                          <>
                            <button className="rowBtn" style={{ fontSize: 10, minHeight: isMobile ? 38 : undefined, display: 'flex', gap: 5, alignItems: 'center', justifyContent: 'center' }}
                              onClick={() => setShowDeposit({ account: acc, mode: 'deposit' })}>
                              <IconPlus /> {t('depositTitle')}
                            </button>
                            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                            <button className="rowBtn" style={{ fontSize: 10, minHeight: isMobile ? 38 : undefined, display: 'flex', gap: 5, alignItems: 'center', justifyContent: 'center' }}
                              onClick={() => setShowDeposit({ account: acc, mode: 'withdrawal' })}>
                              <IconMinus /> {t('withdrawTitle')}
                            </button>
                            <button className="rowBtn" style={{ fontSize: 10, minHeight: isMobile ? 38 : undefined, display: 'flex', gap: 5, alignItems: 'center', justifyContent: 'center', color: 'var(--warn)' }}
                              onClick={() => setShowDeposit({ account: acc, mode: 'watch_purchase' })}>
                              <IconMinus /> Deduct for watch
                            </button>
                          </>
                        )}
                        <button className="rowBtn" style={{ fontSize: 10, minHeight: isMobile ? 38 : undefined, display: 'flex', gap: 5, alignItems: 'center', justifyContent: 'center' }}
                          onClick={() => { setTransferFromId(acc.id); setShowTransfer(true); }}>
                          <IconTransfer /> {t('transferLbl')}
                        </button>
                        <button className="rowBtn" style={{ fontSize: 10, minHeight: isMobile ? 38 : undefined, display: 'flex', gap: 5, alignItems: 'center', justifyContent: 'center' }}
                          onClick={() => setShowNotesDetails(acc)}>
                          <span className="cash-emoji">💵</span> {t('notesDetailsBtn')}
                        </button>
                        <button className="rowBtn" style={{ fontSize: 10, minHeight: isMobile ? 38 : undefined }} onClick={() => setEditingAccount(acc)}><span className="cash-emoji">✏️</span> {t('edit')}</button>
                        <button className="rowBtn" style={{ fontSize: 10, minHeight: isMobile ? 38 : undefined, color: 'var(--bad)', borderColor: 'color-mix(in srgb, var(--bad) 30%, transparent)' }} onClick={() => setClearLedgerPromptId(acc.id)}><span className="cash-emoji">🗑️</span> {t('clearLedger')}</button>
                        <button className="rowBtn" style={{ fontSize: 10, minHeight: isMobile ? 38 : undefined, color: 'var(--bad)', borderColor: 'color-mix(in srgb, var(--bad) 30%, transparent)' }} onClick={() => setDeleteAccountPromptId(acc.id)}><span className="cash-emoji">❌</span> {t('deleteAccountBtn')}</button>
                      </div>
                    )}
                    {isInactive && (
                      <div style={{ fontSize: 10, color: 'var(--muted)', fontStyle: 'italic' }}>{t('accountInactiveLbl')}</div>
                    )}
                  </div>
                );
              })}

              {/* Add account card */}
              <div className="cash-account-card cash-add-account-card" onClick={() => setShowAddAccount(true)}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, color: 'var(--muted)' }}>
                  <div style={{ width: 26, height: 26, borderRadius: 50, border: '1.5px dashed var(--line)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <IconPlus />
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 700 }}>{t('addAccountBtn')}</div>
                  <div style={{ fontSize: 10, textAlign: 'center', lineHeight: 1.4 }}>{t('bankWalletHandDesc')}</div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── PENDING CUSTODY REQUESTS (accounts tab inline) ── */}
      {innerTab === 'accounts' && (pendingIncoming.length > 0 || pendingOutgoing.length > 0) && (
        <div className="panel" style={{ marginTop: 4 }}>
          <div className="panel-head"><h2><span className="cash-emoji">🤝</span> {t('pendingCustodyRequests')}</h2></div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {pendingIncoming.map(req => (
              <div key={req.id} id={`cash-custody-${req.id}`} tabIndex={focusCustodyId === req.id ? -1 : undefined} className={focusCustodyId === req.id ? 'cm-custody-focused' : undefined} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 10px', border: '1px solid color-mix(in srgb, var(--brand) 25%, transparent)', borderRadius: 8, background: 'color-mix(in srgb, var(--brand) 5%, transparent)' }}>
                <div style={{ flex: 1, minWidth: 180 }}>
                  <div style={{ fontSize: 11, fontWeight: 700 }}>{t('custodyIncoming')}: {req.requesterMerchantId}</div>
                  <div style={{ fontSize: 10, color: 'var(--muted)' }}>
                    {fmtTotal(req.amount)} {req.currency}{req.note ? ` — ${req.note}` : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn" style={{ fontSize: 10, padding: '5px 10px', background: 'var(--good)', color: '#000' }}
                    onClick={() => {
                      respondRequest.mutate({ id: req.id, action: 'accept' });
                      const existingCustodyAcc = accounts.find(a => a.type === 'merchant_custody' && ((req.relationshipId && a.relationshipId === req.relationshipId) || a.merchantId === req.requesterMerchantId));
                      const custodyAccId = existingCustodyAcc?.id ?? uid();
                      const newAccounts = existingCustodyAcc ? accounts.map(a => a.id === existingCustodyAcc.id ? { ...a, merchantId: req.requesterMerchantId, relationshipId: req.relationshipId ?? a.relationshipId, isMerchantAccount: true } : a) : [...accounts, {
                        id: custodyAccId,
                        name: `Custody — ${req.requesterMerchantId}`,
                        type: 'merchant_custody' as CashAccountType,
                        currency: req.currency as CashCurrency,
                        status: 'active' as const,
                        merchantId: req.requesterMerchantId,
                        relationshipId: req.relationshipId,
                        isMerchantAccount: true,
                        purpose: 'custody' as const,
                        createdAt: Date.now(),
                      }];
                      const inEntry: CashLedgerEntry = {
                        id: uid(), ts: Date.now(),
                        type: 'transfer_in',
                        accountId: custodyAccId,
                        direction: 'in',
                        amount: req.amount,
                        currency: req.currency as CashCurrency,
                        note: `${t('custodyAcceptedFrom')} ${req.requesterMerchantId}`,
                        merchantId: req.requesterMerchantId,
                        relationshipId: req.relationshipId,
                      };
                      const newLedger = [...ledger, inEntry];
                      applyState({ ...state, cashAccounts: newAccounts, cashLedger: newLedger, cashQAR: deriveCashQAR(newAccounts, newLedger) });
                    }}>
                    ✓ {t('custodyAccept')}
                  </button>
                  <button className="rowBtn" style={{ fontSize: 10 }}
                    onClick={() => respondRequest.mutate({ id: req.id, action: 'reject' })}>
                    ✕ {t('custodyReject')}
                  </button>
                </div>
              </div>
            ))}
            {pendingOutgoing.map(req => (
              <div key={req.id} id={`cash-custody-${req.id}`} tabIndex={focusCustodyId === req.id ? -1 : undefined} className={focusCustodyId === req.id ? 'cm-custody-focused' : undefined} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 10px', border: '1px solid color-mix(in srgb, var(--muted) 25%, transparent)', borderRadius: 8 }}>
                <div style={{ flex: 1, minWidth: 180 }}>
                  <div style={{ fontSize: 11, fontWeight: 700 }}>{t('custodyOutgoingTo')}: {req.custodianMerchantId}</div>
                  <div style={{ fontSize: 10, color: 'var(--muted)' }}>
                    {fmtTotal(req.amount)} {req.currency}{req.note ? ` — ${req.note}` : ''} · <span style={{ color: 'var(--warn)' }}>{t('custodyPending')}</span>
                  </div>
                </div>
                <button className="rowBtn" style={{ fontSize: 10, color: 'var(--bad)' }}
                  onClick={() => cancelRequest.mutate(req.id)}>
                  {t('custodyCancel')}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── LOANS TAB ── */}
      {innerTab === 'loans' && (
        <div>
          <div className={v2 ? 'cv2-sechead' : undefined} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 13, fontWeight: 800 }}>{t('loanReceivables')}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {buyerStatements.length > 0 && (
                <button className="rowBtn" onClick={exportReceivablesBook}>📊 {t('loanExportExcel')}</button>
              )}
              <button className={v2 ? 'ov2-new' : 'btn'} style={v2 ? undefined : { padding: '6px 14px', fontSize: 11 }} onClick={() => setShowNewLoan(true)}>{t('newLoan')}</button>
            </div>
          </div>

          {claimAccept && (() => {
            const { claim, addToCash, accountId } = claimAccept;
            const claimCustomer = (state.customers || []).find(c => c.id === claim.customerId);
            const candidates = accounts.filter(a => a.status === 'active' && a.currency === claim.currency && a.type !== 'merchant_custody');
            const close = () => { if (!claimAccepting) setClaimAccept(null); };
            return (
              <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: MOBILE_MODAL_PADDING }} onClick={close}>
                <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)' }} />
                <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: 12, padding: 18, width: '100%', maxWidth: 420 }} onClick={e => e.stopPropagation()}>
                  <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 6 }}>{t('claimAcceptTitle')}</div>
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 12 }}>
                    {(claimCustomer?.name || claim.customerId)} · <strong className="mono">{fmtTotal(claim.amount)} {claim.currency}</strong> · {new Date(claim.paidAt).toLocaleDateString()}
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                    <input type="checkbox" checked={addToCash} disabled={candidates.length === 0}
                      onChange={e => setClaimAccept({ ...claimAccept, addToCash: e.target.checked })} />
                    {t('loanAddCash')}
                  </label>
                  <div style={{ fontSize: 10, color: 'var(--muted)', margin: '3px 0 10px' }}>
                    {candidates.length === 0 ? t('claimAcceptNoAccount') : t('claimAcceptCashHint')}
                  </div>
                  {addToCash && candidates.length > 0 && (
                    <select className="inp" style={{ width: '100%', marginBottom: 12 }} value={accountId}
                      onChange={e => setClaimAccept({ ...claimAccept, accountId: e.target.value })}>
                      {candidates.map(a => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
                    </select>
                  )}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="btn" style={{ background: 'var(--good)', color: '#000' }}
                      disabled={claimAccepting || (addToCash && !accountId)}
                      onClick={async () => {
                        setClaimAccepting(true);
                        try {
                          const ok = await acceptPaymentClaim(claim, addToCash ? accountId : null);
                          if (ok) setClaimAccept(null);
                        } finally {
                          setClaimAccepting(false);
                        }
                      }}>
                      ✓ {t('custodyAccept') || 'Accept'}
                    </button>
                    <button className="btn secondary" disabled={claimAccepting} onClick={close}>{t('cancel')}</button>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* ── CUSTOMER-REPORTED PAYMENTS awaiting review — a customer
              logged a payment from their portal; nothing is applied to the
              loan until accepted here. ── */}
          {(pendingPaymentClaims.length > 0 || paymentChangeRequests.length > 0) && (
            <div className="panel" style={{ marginBottom: 10 }}>
              <div className="panel-head"><h2>💸 {t('loanPaymentClaimsTitle') || 'Customer-Reported Payments'}</h2></div>
              <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {/* A buyer asking to correct or drop a payment already on the
                    books -- applying rewrites the repayments it created. */}
                {paymentChangeRequests.map(claim => {
                  const claimCustomer = (state.customers || []).find(c => c.id === claim.customerId);
                  const isDelete = claim.changeRequest === 'delete';
                  return (
                    <div key={`change-${claim.id}`} id={`loan-payment-claim-${claim.id}`} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 8, background: 'color-mix(in srgb, var(--warn) 7%, transparent)', ...(focusClaimId === claim.id ? { border: '2px solid var(--warn)', boxShadow: '0 0 0 3px color-mix(in srgb, var(--warn) 25%, transparent)' } : { border: '1px solid color-mix(in srgb, var(--warn) 35%, transparent)' }) }}>
                      <div style={{ flex: 1, minWidth: 180 }}>
                        <div style={{ fontSize: 11, fontWeight: 700 }}>
                          {claimCustomer?.name || claim.customerId}
                          <span className="pill warn" style={{ fontSize: 9, marginInlineStart: 6 }}>
                            {isDelete ? (t('loanPaymentClaimRemovalRequested') || 'Removal requested') : (t('loanPaymentClaimChangeRequested') || 'Change requested')}
                          </span>
                        </div>
                        <div style={{ fontSize: 10, color: 'var(--muted)' }}>
                          {isDelete
                            ? `${fmtTotal(claim.amount)} ${claim.currency} · ${new Date(claim.paidAt).toLocaleDateString()}`
                            : `${fmtTotal(claim.amount)} → ${fmtTotal(claim.changeAmount ?? claim.amount)} ${claim.currency} · ${new Date(claim.changePaidAt ?? claim.paidAt).toLocaleDateString()}${claim.changeNote ? ` — ${claim.changeNote}` : ''}`}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="btn" style={{ fontSize: 10, padding: '5px 10px', background: 'var(--good)', color: '#000' }}
                          onClick={() => applyClaimChange(claim)}>
                          ✓ {t('loanPaymentClaimApply') || 'Apply'}
                        </button>
                        <button className="rowBtn" style={{ fontSize: 10 }}
                          onClick={() => resolveChange.mutate({ id: claim.id, action: 'declined' })}>
                          ✕ {t('custodyReject') || 'Decline'}
                        </button>
                      </div>
                    </div>
                  );
                })}
                {pendingPaymentClaims.map(claim => {
                  const claimCustomer = (state.customers || []).find(c => c.id === claim.customerId);
                  return (
                    <div key={claim.id} id={`loan-payment-claim-${claim.id}`} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 8, background: 'color-mix(in srgb, var(--brand) 5%, transparent)', ...(focusClaimId === claim.id ? { border: '2px solid var(--brand)', boxShadow: '0 0 0 3px color-mix(in srgb, var(--brand) 25%, transparent)' } : { border: '1px solid color-mix(in srgb, var(--brand) 25%, transparent)' }) }}>
                      <div style={{ flex: 1, minWidth: 180 }}>
                        <div style={{ fontSize: 11, fontWeight: 700 }}>{claimCustomer?.name || claim.customerId}</div>
                        <div style={{ fontSize: 10, color: 'var(--muted)' }}>
                          {fmtTotal(claim.amount)} {claim.currency}{claim.note ? ` — ${claim.note}` : ''} · {new Date(claim.paidAt).toLocaleDateString()}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="btn" style={{ fontSize: 10, padding: '5px 10px', background: 'var(--good)', color: '#000' }}
                          onClick={() => openClaimAccept(claim)}>
                          ✓ {t('custodyAccept') || 'Accept'}
                        </button>
                        <button className="rowBtn" style={{ fontSize: 10 }}
                          onClick={() => reviewClaim.mutate({ id: claim.id, action: 'reject' })}>
                          ✕ {t('custodyReject') || 'Reject'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* The book in one line per currency: loaned, repaid, still owed */}
          {v2 && bookTotals.map(row => (
            <OrdersV2Kpis
              compact
              key={`v2-book-${row.currency}`}
              cards={[
                { key: 'loaned', label: t('loanColLoaned'), Icon: HandCoins, tone: 'brand', value: formatMoney(row.loaned), unit: row.currency },
                { key: 'repaid', label: t('loanColRepaid'), Icon: CheckCircle2, tone: 'good', valueTone: 'good', value: formatMoney(row.repaid), unit: row.currency },
                { key: 'out', label: t('loanColOutstanding'), Icon: Banknote, tone: row.outstanding > 0 ? 'bad' : 'good', valueTone: row.outstanding > 0 ? 'bad' : 'good', value: formatMoney(row.outstanding), unit: row.currency },
              ]}
              extras={[{ key: 'owing', label: t('loanBuyersOwing'), value: String(row.buyersOwing) }]}
            />
          ))}
          {!v2 && bookTotals.length > 0 && (
            <div style={{ display: 'grid', gap: 6, marginBottom: 10 }}>
              {bookTotals.map(row => (
                <div key={row.currency} className="panel loan-totals">
                  <div className="loan-totals-cur">
                    <span className="pill" style={{ fontSize: 9 }}>{row.currency}</span>
                    <span style={{ fontSize: 9, color: 'var(--muted)' }}>
                      {row.buyersOwing} {t('loanBuyersOwing')}
                    </span>
                  </div>
                  <div>
                    <div className="loan-totals-lbl">{t('loanColLoaned')}</div>
                    <div className="loan-num">{formatMoney(row.loaned)}</div>
                  </div>
                  <div>
                    <div className="loan-totals-lbl">{t('loanColRepaid')}</div>
                    <div className="loan-num" style={{ color: 'var(--good)' }}>{formatMoney(row.repaid)}</div>
                  </div>
                  <div>
                    <div className="loan-totals-lbl">{t('loanColOutstanding')}</div>
                    <div className="loan-num" style={{ color: row.outstanding > 0 ? 'var(--bad)' : 'var(--good)', fontSize: 14 }}>
                      {formatMoney(row.outstanding)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Loaned Orders ↔ Payments ↔ Closed */}
          {v2 && (
            <OrdersV2Tabs
              active={loanSubTab}
              onSelect={id => setLoanSubTab(id as typeof loanSubTab)}
              tabs={[
                { id: 'orders', label: `${t('loanTabOrders')} ${activeLoanCount}`, Icon: ListChecks },
                { id: 'payments', label: `${v2TabLabel(t('cashLoansPaymentsTab'))} ${paymentBuyerStatements.reduce((sum, x) => sum + x.payments.length, 0)}`, Icon: Banknote },
                { id: 'closed', label: `${t('loanTabClosed')} ${closedLoanCount}`, Icon: CheckCircle2 },
              ]}
            />
          )}
          <div
            style={{
              display: 'flex', gap: 4, marginBottom: 12, padding: 4,
              borderRadius: 12, background: 'var(--panel2)', border: '1px solid var(--line)',
              ...(v2 ? { display: 'none' } : {}),
            }}
          >
            {([
              ['orders', t('loanTabOrders') || 'Loaned Orders', activeLoanCount, 'var(--brand)'],
              ['payments', t('cashLoansPaymentsTab') || 'Payments', paymentBuyerStatements.reduce((s, x) => s + x.payments.length, 0), 'var(--good)'],
              ['closed', t('loanTabClosed'), closedLoanCount, 'var(--warn)'],
            ] as const).map(([view, label, count, color]) => {
              const on = loanSubTab === view;
              return (
                <button
                  key={view}
                  onClick={() => setLoanSubTab(view)}
                  style={{
                    flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                    padding: isMobile ? '9px 6px' : '9px 10px',
                    borderRadius: 9,
                    cursor: 'pointer',
                    border: 'none',
                    background: on ? color : 'transparent',
                    color: on ? '#fff' : 'var(--muted)',
                    fontSize: isMobile ? 11.5 : 12.5, fontWeight: 700,
                    boxShadow: on ? `0 2px 8px color-mix(in srgb, ${color} 40%, transparent)` : 'none',
                    transition: 'background .15s, color .15s',
                  }}
                >
                  <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
                  <span
                    className="mono"
                    style={{
                      fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 999,
                      background: on ? 'rgba(255,255,255,0.25)' : 'color-mix(in srgb, var(--muted) 16%, transparent)',
                      color: on ? '#fff' : 'var(--muted)',
                    }}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {v2 && loans.length > 0 && (
            <OrdersV2SearchBar value={loanQuery} onChange={setLoanQuery} placeholder={t('loanSearchPlaceholder')} />
          )}
          {!v2 && loans.length > 0 && (
            <div className="inputBox" style={{ marginBottom: 10 }}>
              <input
                value={loanQuery}
                onChange={e => setLoanQuery(e.target.value)}
                placeholder={t('loanSearchPlaceholder')}
                style={isMobile ? { fontSize: 16, minHeight: 40 } : undefined}
              />
            </div>
          )}

          {/* Same local-first gate as the Accounts tab above — don't hide
              already-cached loans behind a spinner while the cloud
              round-trip is still in flight. */}
          {!cloudLoaded && loans.length === 0 ? (
            <div className="empty" style={{ padding: '24px 0' }}>
              <IconSpinner />
            </div>
          ) : loans.length === 0 ? (
            <div className="empty" style={{ padding: '24px 0' }}>
              <div className="empty-t">{t('noLoansYet')}</div>
            </div>
          ) : loanSubTab === 'orders' ? (
            <>
              {v2 && availableLoanMonths.length > 0 && (
                <OrdersV2Months months={v2MonthItems(availableLoanMonths)} selected={selectedLoanMonth} onSelect={setSelectedLoanMonth} allLabel={t('allMonths')} />
              )}
              {!v2 && availableLoanMonths.length > 0 && (
                <div className="month-filter-row">
                  <button
                    onClick={() => setSelectedLoanMonth('all')}
                    className={`month-pill ${selectedLoanMonth === 'all' ? 'active' : ''}`}
                  >
                    {t('allMonths')}
                  </button>
                  {availableLoanMonths.map(m => (
                    <button
                      key={m}
                      onClick={() => setSelectedLoanMonth(m)}
                      className={`month-pill ${selectedLoanMonth === m ? 'active' : ''}`}
                    >
                      {monthPillLabel(m)}
                    </button>
                  ))}
                </div>
              )}

              {visibleReceivableStatements.length === 0 ? (
                <div className="empty" style={{ padding: '24px 0' }}>
                  <div className="empty-t">{loanQuery.trim() ? t('loanNoSearchMatch') : t('loanNoOutstanding')}</div>
                </div>
              ) : (
              /* One row per buyer account — the receivables ledger */
              <div className={v2 ? 'orders-cards-list' : 'loan-book'}>
                {!v2 && <div className="loan-book-head loan-cols">
                  <span>{t('loanColBuyer')}</span>
                  <span className="r">{t('loanColOrders')}</span>
                  <span className="r">{t('loanColLoaned')}</span>
                  <span className="r">{t('loanColRepaid')}</span>
                  <span className="r">{t('loanColOutstanding')}</span>
                  <span className="r">{t('loanColLastPayment')}</span>
                  <span />
                </div>}

                          {visibleReceivableStatements.map(stmt => {
                  const expanded = expandedBuyerKeys.has(stmt.key);
                  const pct = stmt.totalLoaned > 0
                    ? Math.min(100, Math.round((stmt.totalRepaid / stmt.totalLoaned) * 100))
                    : 0;
                  const overdue = stmt.oldestOpenDays > 30;
                  const detail = expanded ? (
                        <div className="loan-detail">
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            <button
                              className="btn"
                              style={{ padding: '6px 14px', fontSize: 11 }}
                              onClick={() => setStatementKey(stmt.key)}
                            >
                              📄 {t('loanStatementOpen')}
                            </button>
                            {stmt.openCount > 0 && (
                              <button
                                className="rowBtn"
                                style={{ padding: '6px 14px', fontSize: 11 }}
                                onClick={() => setSplitPaymentStatement({ statement: stmt })}
                              >
                                🔗 {t('loanSplitPayment')}
                              </button>
                            )}
                            {portalSyncCandidateFor(stmt) && (
                              <button
                                className="rowBtn"
                                style={{ padding: '6px 14px', fontSize: 11 }}
                                disabled={syncingStatementKey === stmt.key}
                                onClick={() => linkStatementToPortal(stmt)}
                                title={`This buyer's own wallet doesn't show this ${stmt.currency} balance yet`}
                              >
                                📲 {syncingStatementKey === stmt.key ? '…' : 'Sync to buyer wallet'}
                              </button>
                            )}
                          </div>

                          {/* Only orders that still owe something. A settled order belongs to
                              the Closed Loans tab, not here -- carrying it in both places made
                              this list grow without bound and buried the orders still needing
                              a payment. The header keeps the full order count as its
                              denominator so the history is still visible at a glance. */}
                          {(() => {
                            const openLoanRows = stmt.loans.filter(r => !r.settled);
                            const visibleLoaned = round2Loan(openLoanRows.reduce((s, r) => s + r.principal, 0));
                            const visibleRepaid = round2Loan(openLoanRows.reduce((s, r) => s + r.repaid, 0));
                            const visibleRemaining = round2Loan(openLoanRows.reduce((s, r) => s + r.remaining, 0));
                            /*
                             * Realised profit on one loaned order: what the buyer was charged,
                             * less the cost of the FIFO layers the order drew from, less the
                             * order's fee. Null when the order has no linked trade or its FIFO
                             * calc didn't resolve, so an unknown never reads as a zero profit.
                             */
                            const netOfLoanRow = (row: typeof stmt.loans[number]): number | null => {
                              const linkedTrade = row.loan.tradeId ? state.trades.find(tr => tr.id === row.loan.tradeId) : undefined;
                              if (!linkedTrade) return null;
                              const calc = derivedFifo.tradeCalc.get(linkedTrade.id);
                              if (!calc?.ok) return null;
                              const buyCost = calc.slices.reduce((sum, sl) => sum + sl.cost, 0);
                              const revenue = linkedTrade.amountUSDT * linkedTrade.sellPriceQAR;
                              return revenue - buyCost - (linkedTrade.feeQAR || 0);
                            };
                            /*
                             * Total of the nets that could be computed. A day or a statement with
                             * no resolvable order stays null rather than collapsing to 0.00.
                             */
                            const sumNets = (rows: Array<typeof stmt.loans[number]>): number | null => {
                              let total = 0;
                              let any = false;
                              for (const row of rows) {
                                const n = netOfLoanRow(row);
                                if (n == null) continue;
                                total += n;
                                any = true;
                              }
                              return any ? round2Loan(total) : null;
                            };
                            const visibleNet = sumNets(openLoanRows);
                            // Several orders loaned to the same buyer on one day collapse into a
                            // single summary row -- rows/day, not one row per order -- expandable
                            // to the underlying orders, the same pattern payments use.
                            type LoanRow = typeof openLoanRows[number];
                            interface LoanDayGroup {
                              key: string; ts: number; rows: LoanRow[];
                              principal: number; repaid: number; remaining: number; usdt: number; egp: number; hasEgp: boolean;
                              net: number | null;
                            }
                            const loanDayGroups: LoanDayGroup[] = (() => {
                              const round2 = (n: number) => Math.round(n * 100) / 100;
                              const map = new Map<string, LoanDayGroup>();
                              const order: string[] = [];
                              for (const row of openLoanRows) {
                                const d = new Date(row.loan.ts);
                                const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                                let g = map.get(key);
                                if (!g) {
                                  g = { key, ts: row.loan.ts, rows: [], principal: 0, repaid: 0, remaining: 0, usdt: 0, egp: 0, hasEgp: false, net: null };
                                  map.set(key, g);
                                  order.push(key);
                                }
                                g.rows.push(row);
                                g.principal = round2(g.principal + row.principal);
                                g.repaid = round2(g.repaid + row.repaid);
                                g.remaining = round2(g.remaining + row.remaining);
                                g.ts = Math.min(g.ts, row.loan.ts);
                                const linkedTrade = row.loan.tradeId ? state.trades.find(tr => tr.id === row.loan.tradeId) : undefined;
                                if (linkedTrade) g.usdt += linkedTrade.amountUSDT;
                                if (linkedTrade?.originalFiat) { g.hasEgp = true; g.egp += linkedTrade.originalFiatAmount || 0; }
                              }
                              const groups = order.map(k => map.get(k)!);
                              // The collapsed day row stands in for its orders, so it has to
                              // carry their combined profit -- otherwise a day that collapsed
                              // showed a dash where the only Net figure for those orders was.
                              for (const g of groups) g.net = sumNets(g.rows);
                              return groups;
                            })();
                            const loanRow = (row: typeof stmt.loans[number]) => {
                              const linkedTrade = row.loan.tradeId ? state.trades.find(tr => tr.id === row.loan.tradeId) : undefined;
                              const isExchangeLoan = !!linkedTrade?.originalFiat;
                              const usdtToQarRate = linkedTrade?.sellPriceQAR ?? row.loan.qarRate;
                              // EGP/USDT ÷ QAR/USDT = EGP per QAR — the cross-rate between the two
                              // fiat legs, since the merchant never trades QAR for EGP directly.
                              const qarToEgpRate = isExchangeLoan && usdtToQarRate
                                ? (linkedTrade!.originalFiatPriceUSDT ?? 0) / usdtToQarRate
                                : null;
                              // Same FIFO calc OrdersPage's own trade detail uses — "Buy" is the
                              // Avg Buy price of the Active FIFO layer(s) this order drew from
                              // (per-unit rate, identical to OrdersPage's own "Avg Buy" figure),
                              // while Net still nets off the total cost of those slices.
                              const calc = linkedTrade ? derivedFifo.tradeCalc.get(linkedTrade.id) : undefined;
                              const buyCost = calc?.ok ? calc.slices.reduce((s, sl) => s + sl.cost, 0) : null;
                              const avgBuyRate = calc?.ok ? calc.avgBuyQAR : null;
                              // The Binance P2P USDT→EGP selling price at the time this order was placed.
                              const p2pPrice = isExchangeLoan ? linkedTrade!.originalFiatPriceUSDT ?? null : null;
                              const revenue = linkedTrade ? linkedTrade.amountUSDT * linkedTrade.sellPriceQAR : null;
                              const net = buyCost != null && revenue != null
                                ? revenue - buyCost - (linkedTrade!.feeQAR || 0)
                                : null;
                              return (
                              <tr key={row.loan.id}>
                                <td className="mono" style={{ whiteSpace: 'nowrap' }}>{fmtDate(row.loan.ts)}</td>
                                <td className="r loan-num">
                                  {isExchangeLoan ? fmtTotal(linkedTrade!.originalFiatAmount || 0) : '—'}
                                </td>
                                <td className="r loan-num">{formatMoney(row.principal)}</td>
                                <td className="r mono">{linkedTrade ? fmtU(linkedTrade.amountUSDT) : '—'}</td>
                                <td className="r mono">{qarToEgpRate != null ? fmtP(qarToEgpRate) : '—'}</td>
                                <td className="r mono">{usdtToQarRate ? fmtP(usdtToQarRate) : '—'}</td>
                                <td className="r loan-num" style={{ color: 'var(--good)' }}>{formatMoney(row.repaid)}</td>
                                <td className="r loan-num" style={{ color: row.remaining > 0 ? 'var(--bad)' : 'var(--good)' }}>
                                  {formatMoney(row.remaining)}
                                </td>
                                <td>
                                  <span className={`pill ${row.settled ? 'good' : 'warn'}`} style={{ fontSize: 9 }}>
                                    {row.settled ? t('loanStatusClosed') : `${row.ageDays}${t('loanDaysShort')}`}
                                  </span>
                                </td>
                                <td className="r mono">{p2pPrice != null ? fmtP(p2pPrice) : '—'}</td>
                                <td className="r mono">{avgBuyRate != null ? fmtP(avgBuyRate) : '—'}</td>
                                <td className="r loan-num" style={{ color: net == null ? undefined : net >= 0 ? 'var(--good)' : 'var(--bad)' }}>
                                  {net != null ? `${net >= 0 ? '+' : ''}${formatMoney(net)}` : '—'}
                                </td>
                                <td>
                                  <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                                    {!row.settled && (
                                      <button
                                        className="rowBtn"
                                        style={{ padding: '2px 8px', fontSize: 9, minHeight: 22, whiteSpace: 'nowrap' }}
                                        onClick={() => setRepayingLoan(row.loan)}
                                      >
                                        + {t('loanAddRepayment')}
                                      </button>
                                    )}
                                    <button
                                      className="rowBtn"
                                      style={{ padding: '2px 8px', fontSize: 9, minHeight: 22 }}
                                      onClick={() => setEditingLoan(row.loan)}
                                    >
                                      {t('edit')}
                                    </button>
                                    <button
                                      className="rowBtn"
                                      style={{ padding: '2px 8px', fontSize: 9, minHeight: 22, color: 'var(--bad)' }}
                                      onClick={() => setDeleteLoanConfirmId(row.loan.id)}
                                    >
                                      {t('delete')}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                              );
                            };
                            const loanCard = (row: typeof stmt.loans[number]) => {
                              const linkedTrade = row.loan.tradeId ? state.trades.find(tr => tr.id === row.loan.tradeId) : undefined;
                              const isExchangeLoan = !!linkedTrade?.originalFiat;
                              const usdtToQarRate = linkedTrade?.sellPriceQAR ?? row.loan.qarRate;
                              const qarToEgpRate = isExchangeLoan && usdtToQarRate
                                ? (linkedTrade!.originalFiatPriceUSDT ?? 0) / usdtToQarRate
                                : null;
                              const calc = linkedTrade ? derivedFifo.tradeCalc.get(linkedTrade.id) : undefined;
                              const buyCost = calc?.ok ? calc.slices.reduce((s, sl) => s + sl.cost, 0) : null;
                              const avgBuyRate = calc?.ok ? calc.avgBuyQAR : null;
                              const p2pPrice = isExchangeLoan ? linkedTrade!.originalFiatPriceUSDT ?? null : null;
                              const revenue = linkedTrade ? linkedTrade.amountUSDT * linkedTrade.sellPriceQAR : null;
                              const net = buyCost != null && revenue != null
                                ? revenue - buyCost - (linkedTrade!.feeQAR || 0)
                                : null;
                              return (
                                <div key={row.loan.id} className="panel loan-order-card">
                                  <div className="loan-order-card-top">
                                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--muted)' }}>{fmtDate(row.loan.ts)}</span>
                                    <span className={`pill ${row.settled ? 'good' : 'warn'}`} style={{ fontSize: 9 }}>
                                      {row.settled ? t('loanStatusClosed') : `${row.ageDays}${t('loanDaysShort')}`}
                                    </span>
                                  </div>
                                  <div className="loan-order-card-grid">
                                    <div>
                                      <div className="loan-cell-lbl">{t('loanColQarAmount')}</div>
                                      <span className="loan-num">{formatMoney(row.principal)}</span>
                                    </div>
                                    <div>
                                      <div className="loan-cell-lbl">{t('loanColPaid')}</div>
                                      <span className="loan-num" style={{ color: 'var(--good)' }}>{formatMoney(row.repaid)}</span>
                                    </div>
                                    <div>
                                      <div className="loan-cell-lbl">{t('loanColRemaining')}</div>
                                      <span className="loan-num" style={{ color: row.remaining > 0 ? 'var(--bad)' : 'var(--good)' }}>
                                        {formatMoney(row.remaining)}
                                      </span>
                                    </div>
                                    {isExchangeLoan && (
                                      <div>
                                        <div className="loan-cell-lbl">{t('loanColEgpAmount')}</div>
                                        <span className="loan-num">{fmtTotal(linkedTrade!.originalFiatAmount || 0)}</span>
                                      </div>
                                    )}
                                    {linkedTrade && (
                                      <div>
                                        <div className="loan-cell-lbl">{t('loanColUsdtAmount')}</div>
                                        <span className="mono">{fmtU(linkedTrade.amountUSDT)}</span>
                                      </div>
                                    )}
                                    {qarToEgpRate != null && (
                                      <div>
                                        <div className="loan-cell-lbl">{t('loanColRateQarEgp')}</div>
                                        <span className="mono">{fmtP(qarToEgpRate)}</span>
                                      </div>
                                    )}
                                    {usdtToQarRate && (
                                      <div>
                                        <div className="loan-cell-lbl">{t('loanColRateUsdtQar')}</div>
                                        <span className="mono">{fmtP(usdtToQarRate)}</span>
                                      </div>
                                    )}
                                    {p2pPrice != null && (
                                      <div>
                                        <div className="loan-cell-lbl">{t('loanColP2pPrice')}</div>
                                        <span className="mono">{fmtP(p2pPrice)}</span>
                                      </div>
                                    )}
                                    {avgBuyRate != null && (
                                      <div>
                                        <div className="loan-cell-lbl">{t('loanColBuy')}</div>
                                        <span className="mono">{fmtP(avgBuyRate)}</span>
                                      </div>
                                    )}
                                    {net != null && (
                                      <div>
                                        <div className="loan-cell-lbl">{t('loanColNet')}</div>
                                        <span className="loan-num" style={{ color: net >= 0 ? 'var(--good)' : 'var(--bad)' }}>
                                          {net >= 0 ? '+' : ''}{formatMoney(net)}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                  <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                                    {!row.settled && (
                                      <button
                                        className="rowBtn"
                                        style={{ padding: '6px 10px', fontSize: 10, minHeight: 34 }}
                                        onClick={() => setRepayingLoan(row.loan)}
                                      >
                                        + {t('loanAddRepayment')}
                                      </button>
                                    )}
                                    <button
                                      className="rowBtn"
                                      style={{ padding: '6px 10px', fontSize: 10, minHeight: 34 }}
                                      onClick={() => setEditingLoan(row.loan)}
                                    >
                                      {t('edit')}
                                    </button>
                                    <button
                                      className="rowBtn"
                                      style={{ padding: '6px 10px', fontSize: 10, minHeight: 34, color: 'var(--bad)' }}
                                      onClick={() => setDeleteLoanConfirmId(row.loan.id)}
                                    >
                                      {t('delete')}
                                    </button>
                                  </div>
                                </div>
                              );
                            };
                            const loanDayGroupCard = (group: LoanDayGroup) => {
                              const isBatch = group.rows.length > 1;
                              const isExpanded = expandedLoanDayGroups.has(group.key);
                              if (!isBatch) return loanCard(group.rows[0]);
                              return (
                                <div key={group.key} className="panel loan-order-card">
                                  <div className="loan-order-card-top">
                                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--muted)' }}>{fmtDate(group.ts)}</span>
                                    <button className="rowBtn" style={{ padding: '3px 8px', fontSize: 9.5 }} onClick={() => toggleLoanDayGroup(group.key)}>
                                      {isExpanded ? '▾' : '▸'} {t('loanSplitPaymentBadge').replace('{n}', String(group.rows.length))}
                                    </button>
                                  </div>
                                  <div className="loan-order-card-grid">
                                    {group.hasEgp && (
                                      <div>
                                        <div className="loan-cell-lbl">{t('loanColEgpAmount')}</div>
                                        <span className="loan-num">{fmtTotal(group.egp)}</span>
                                      </div>
                                    )}
                                    <div>
                                      <div className="loan-cell-lbl">{t('loanColQarAmount')}</div>
                                      <span className="loan-num">{formatMoney(group.principal)}</span>
                                    </div>
                                    {group.usdt > 0 && (
                                      <div>
                                        <div className="loan-cell-lbl">{t('loanColUsdtAmount')}</div>
                                        <span className="mono">{fmtU(group.usdt)}</span>
                                      </div>
                                    )}
                                    <div>
                                      <div className="loan-cell-lbl">{t('loanColPaid')}</div>
                                      <span className="loan-num" style={{ color: 'var(--good)' }}>{formatMoney(group.repaid)}</span>
                                    </div>
                                    <div>
                                      <div className="loan-cell-lbl">{t('loanColRemaining')}</div>
                                      <span className="loan-num" style={{ color: group.remaining > 0 ? 'var(--bad)' : 'var(--good)' }}>
                                        {formatMoney(group.remaining)}
                                      </span>
                                    </div>
                                    <div>
                                      <div className="loan-cell-lbl">{t('loanColNet')}</div>
                                      <span className="loan-num" style={{ color: group.net == null ? undefined : group.net >= 0 ? 'var(--good)' : 'var(--bad)' }}>
                                        {group.net != null ? `${group.net >= 0 ? '+' : ''}${formatMoney(group.net)}` : '—'}
                                      </span>
                                    </div>
                                  </div>
                                  {group.remaining > 0 && (
                                    <button
                                      className="rowBtn"
                                      style={{ padding: '6px 10px', fontSize: 10, minHeight: 34, marginTop: 8, width: '100%' }}
                                      onClick={() => setSplitPaymentStatement({ statement: stmt, loanIds: group.rows.map(r => r.loan.id) })}
                                    >
                                      + {t('loanAddDayPayment')}
                                    </button>
                                  )}
                                  {isExpanded && (
                                    <div style={{ display: 'grid', gap: 8, marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--line2)' }}>
                                      {group.rows.map(loanCard)}
                                    </div>
                                  )}
                                </div>
                              );
                            };
                            const loanDayGroupRow = (group: LoanDayGroup) => {
                              const isBatch = group.rows.length > 1;
                              const isExpanded = expandedLoanDayGroups.has(group.key);
                              if (!isBatch) return loanRow(group.rows[0]);
                              return (
                                <Fragment key={group.key}>
                                  <tr>
                                    <td className="mono" style={{ whiteSpace: 'nowrap' }}>{fmtDate(group.ts)}</td>
                                    <td className="r loan-num">{group.hasEgp ? fmtTotal(group.egp) : '—'}</td>
                                    <td className="r loan-num">{formatMoney(group.principal)}</td>
                                    <td className="r mono">{group.usdt > 0 ? fmtU(group.usdt) : '—'}</td>
                                    <td className="r mono">—</td>
                                    <td className="r mono">—</td>
                                    <td className="r loan-num" style={{ color: 'var(--good)' }}>{formatMoney(group.repaid)}</td>
                                    <td className="r loan-num" style={{ color: group.remaining > 0 ? 'var(--bad)' : 'var(--good)' }}>
                                      {formatMoney(group.remaining)}
                                    </td>
                                    <td>
                                      <button className="rowBtn" style={{ padding: '1px 6px', fontSize: 9, minHeight: 18 }} onClick={() => toggleLoanDayGroup(group.key)}>
                                        {isExpanded ? '▾' : '▸'} {t('loanSplitPaymentBadge').replace('{n}', String(group.rows.length))}
                                      </button>
                                    </td>
                                    <td className="r mono">—</td>
                                    <td className="r mono">—</td>
                                    <td className="r loan-num" style={{ color: group.net == null ? undefined : group.net >= 0 ? 'var(--good)' : 'var(--bad)' }}>
                                      {group.net != null ? `${group.net >= 0 ? '+' : ''}${formatMoney(group.net)}` : '—'}
                                    </td>
                                    <td>
                                      <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                                        {group.remaining > 0 && (
                                          <button
                                            className="rowBtn"
                                            style={{ padding: '2px 8px', fontSize: 9, minHeight: 22, whiteSpace: 'nowrap' }}
                                            onClick={() => setSplitPaymentStatement({ statement: stmt, loanIds: group.rows.map(r => r.loan.id) })}
                                          >
                                            + {t('loanAddDayPayment')}
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                  {isExpanded && group.rows.map(loanRow)}
                                </Fragment>
                              );
                            };
                            return (
                              <div>
                                <div className="acct-sec">
                                  {t('stmtLoanedOrders')} · {openLoanRows.length} {t('loanOfWordLbl') || 'of'} {stmt.loans.length} {t('loanOpenWordLbl') || 'open'}
                                </div>
                                {isMobile ? (
                                  openLoanRows.length === 0 ? (
                                    <div className="empty" style={{ padding: '14px 0' }}>
                                      <div className="empty-s">{t('loanNoOpenOrders')}</div>
                                    </div>
                                  ) : (
                                    <div style={{ display: 'grid', gap: 8 }}>
                                      {loanDayGroups.map(loanDayGroupCard)}
                                    </div>
                                  )
                                ) : (
                                <div className="tableWrap">
                                  <table className="acct-table">
                                    <thead>
                                      <tr>
                                        <th>{t('loanColDate')}</th>
                                        <th className="r">{t('loanColEgpAmount')}</th>
                                        <th className="r">{t('loanColQarAmount')}</th>
                                        <th className="r">{t('loanColUsdtAmount')}</th>
                                        <th className="r">{t('loanColRateQarEgp')}</th>
                                        <th className="r">{t('loanColRateUsdtQar')}</th>
                                        <th className="r">{t('loanColPaid')}</th>
                                        <th className="r">{t('loanColRemaining')}</th>
                                        <th>{t('loanColStatus')}</th>
                                        <th className="r">{t('loanColP2pPrice')}</th>
                                        <th className="r">{t('loanColBuy')}</th>
                                        <th className="r">{t('loanColNet')}</th>
                                        <th />
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {openLoanRows.length === 0 ? (
                                        <tr><td colSpan={13} style={{ textAlign: 'center', color: 'var(--muted)', padding: 14 }}>{t('loanNoOpenOrders')}</td></tr>
                                      ) : loanDayGroups.map(loanDayGroupRow)}
                                    </tbody>
                                    <tfoot>
                                      <tr>
                                        <td colSpan={2} style={{ fontWeight: 700 }}>{t('stmtSummary')}</td>
                                        <td className="r loan-num">{formatMoney(visibleLoaned)}</td>
                                        <td colSpan={3} />
                                        <td className="r loan-num" style={{ color: 'var(--good)' }}>{formatMoney(visibleRepaid)}</td>
                                        <td className="r loan-num" style={{ color: 'var(--bad)' }}>{formatMoney(visibleRemaining)}</td>
                                        <td colSpan={3} />
                                        <td className="r loan-num" style={{ color: visibleNet == null ? undefined : visibleNet >= 0 ? 'var(--good)' : 'var(--bad)' }}>
                                          {visibleNet != null ? `${visibleNet >= 0 ? '+' : ''}${formatMoney(visibleNet)}` : '—'}
                                        </td>
                                        <td />
                                      </tr>
                                    </tfoot>
                                  </table>
                                </div>
                                )}
                              </div>
                            );
                          })()}

                        </div>
                  ) : null;
                  if (v2) return renderReceivableV2Card(stmt, pct, overdue, expanded, detail);
                  return (
                    <div key={stmt.key} className="panel" style={{ padding: 0, overflow: 'hidden' }}>
                      <button className="loan-row loan-cols" onClick={() => toggleBuyer(stmt.key)}>
                        <div className="loan-cell-buyer">
                          <div style={{ fontSize: 12.5, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {stmt.customerName}
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 4 }}>
                            <span className="pill" style={{ fontSize: 9 }}>{stmt.currency}</span>
                            <span className={`pill ${overdue ? 'bad' : 'warn'}`} style={{ fontSize: 9 }}>
                              {stmt.oldestOpenDays}{t('loanDaysShort')}{overdue ? ` · ${t('loanOverdueTag')}` : ''}
                            </span>
                            {stmt.phone && <span className="mono" style={{ fontSize: 9, color: 'var(--muted)' }}>{stmt.phone}</span>}
                          </div>
                        </div>
                        <div className="r">
                          <div className="loan-cell-lbl">{t('loanColOrders')}</div>
                          <span className="mono" style={{ fontSize: 11 }}>{stmt.openCount}/{stmt.loans.length}</span>
                        </div>
                        <div className="r">
                          <div className="loan-cell-lbl">{t('loanColLoaned')}</div>
                          <span className="loan-num">{formatMoney(stmt.totalLoaned)}</span>
                        </div>
                        <div className="r">
                          <div className="loan-cell-lbl">{t('loanColRepaid')}</div>
                          <span className="loan-num" style={{ color: 'var(--good)' }}>{formatMoney(stmt.totalRepaid)}</span>
                        </div>
                        <div className="r">
                          <div className="loan-cell-lbl">{t('loanColOutstanding')}</div>
                          <span className="loan-num" style={{ color: 'var(--bad)', fontSize: 13 }}>{formatMoney(stmt.outstanding)}</span>
                          <div className="prog loan-prog" style={{ height: 4 }}>
                            <span style={{ width: `${pct}%`, background: pct >= 100 ? 'var(--good)' : 'var(--warn)' }} />
                          </div>
                          <div style={{ fontSize: 8.5, color: 'var(--muted)', marginTop: 2 }}>{pct}% {t('loanRepaidPctLabel')}</div>
                        </div>
                        <div className="r">
                          <div className="loan-cell-lbl">{t('loanColLastPayment')}</div>
                          <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                            {stmt.lastPaymentTs != null ? fmtDate(stmt.lastPaymentTs) : t('loanNoPaymentsYet')}
                          </span>
                        </div>
                        <span
                          className="loan-cell-chev mono"
                          style={{ fontSize: 11, color: 'var(--muted)', transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }}
                        >
                          ▾
                        </span>
                      </button>

                      {detail}
                    </div>
                  );
                })}
              </div>
              )}
            </>
          ) : loanSubTab === 'payments' ? (
            <>
              {v2 && availablePaymentMonths.length > 0 && (
                <OrdersV2Months months={v2MonthItems(availablePaymentMonths)} selected={selectedPaymentMonth} onSelect={setSelectedPaymentMonth} allLabel={t('allMonths')} />
              )}
              {!v2 && availablePaymentMonths.length > 0 && (
                <div className="month-filter-row">
                  <button
                    onClick={() => setSelectedPaymentMonth('all')}
                    className={`month-pill ${selectedPaymentMonth === 'all' ? 'active' : ''}`}
                  >
                    {t('allMonths')}
                  </button>
                  {availablePaymentMonths.map(m => (
                    <button
                      key={m}
                      onClick={() => setSelectedPaymentMonth(m)}
                      className={`month-pill ${selectedPaymentMonth === m ? 'active' : ''}`}
                    >
                      {monthPillLabel(m)}
                    </button>
                  ))}
                </div>
              )}

              {visiblePaymentBuyers.length === 0 ? (
                <div className="empty" style={{ padding: '24px 0' }}>
                  <div className="empty-t">{loanQuery.trim() ? t('loanNoSearchMatch') : t('loanNoPaymentsYet')}</div>
                </div>
              ) : (
                <>
                  <div className="panel loan-totals" style={{ marginBottom: 10 }}>
                    <div className="loan-totals-cur">
                      <span style={{ fontSize: 9, color: 'var(--muted)' }}>
                        {visiblePaymentBuyers.reduce((s, x) => s + x.payments.length, 0)} {t('cashLoansPaymentsTab') || 'Payments'}
                      </span>
                    </div>
                    <div>
                      <div className="loan-totals-lbl">{t('loanColRepaid')}</div>
                      <div className="loan-num" style={{ color: 'var(--good)' }}>{formatMoney(totalVisiblePayments)}</div>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gap: 8 }}>
                    {visiblePaymentBuyers.map(({ stmt, payments }) => {
                      const groups = [...groupPaymentsByDay(payments)].reverse();
                      const buyerTotal = payments.reduce((s, p) => s + p.credit, 0);
                      return (
                        <div key={stmt.key} className="panel" style={{ padding: 0, overflow: 'hidden' }}>
                          <div className="loan-row loan-cols" style={{ cursor: 'default' }}>
                            <div className="loan-cell-buyer">
                              <div style={{ fontSize: 12.5, fontWeight: 800 }}>{stmt.customerName}</div>
                              <span className="pill" style={{ fontSize: 9 }}>{stmt.currency}</span>
                            </div>
                            <div className="r" style={{ gridColumn: 'span 2' }}>
                              <div className="loan-cell-lbl">{t('cashLoansPaymentsTab') || 'Payments'}</div>
                              <span className="loan-num" style={{ color: 'var(--good)' }}>{formatMoney(buyerTotal)}</span>
                            </div>
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '0 10px 8px' }}>
                            <button
                              className="rowBtn"
                              style={{ padding: '4px 10px', fontSize: 10, color: 'var(--bad)' }}
                              onClick={() => setDeletingAllPayments(stmt)}
                            >
                              🗑 {t('loanDeleteAllPayments')}
                            </button>
                          </div>
                          {isMobile ? (
                            <div style={{ display: 'grid', gap: 8, padding: '0 10px 10px' }}>
                              {groups.map(group => {
                                const isBatch = group.members.length > 1;
                                const single = !isBatch ? group.members[0] : null;
                                const target = single ? findRepayment(single) : null;
                                return (
                                  <div key={group.id} className="panel loan-payment-card">
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                      <span className="mono" style={{ fontSize: 10.5, color: 'var(--muted)' }}>{fmtTs(group.ts)}</span>
                                      <span className="loan-num" style={{ color: 'var(--good)' }}>+{formatMoney(group.credit)}</span>
                                    </div>
                                    <div style={{ fontSize: 10.5, marginTop: 4 }}>
                                      {isBatch ? t('loanSplitPaymentBadge').replace('{n}', String(group.members.length)) : group.refs[0]}
                                    </div>
                                    <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 2 }}>
                                      {group.accountName || '—'}{group.description ? ` · ${group.description}` : ''}
                                    </div>
                                    {target && (
                                      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                                        <button className="rowBtn" style={{ padding: '6px 10px', fontSize: 10, minHeight: 34, flex: 1 }} onClick={() => setEditingRepayment(target)}>{t('edit')}</button>
                                        <button className="rowBtn" style={{ padding: '6px 10px', fontSize: 10, minHeight: 34, flex: 1, color: 'var(--bad)' }} onClick={() => setDeletingRepayment(target)}>{t('delete')}</button>
                                      </div>
                                    )}
                                    {!target && isBatch && (
                                      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                                        <button className="rowBtn" style={{ padding: '6px 10px', fontSize: 10, minHeight: 34, flex: 1 }} onClick={() => setEditingPaymentGroup(group)}>{t('loanEditDayPayments')}</button>
                                        <button className="rowBtn" style={{ padding: '6px 10px', fontSize: 10, minHeight: 34, flex: 1, color: 'var(--bad)' }} onClick={() => setDeletingPaymentGroup(group)}>🗑 {t('loanDeleteDayPayments')}</button>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                          <div className="tableWrap">
                            <table className="acct-table">
                              <thead>
                                <tr>
                                  <th>{t('loanColDate')}</th>
                                  <th>{t('loanColRef')}</th>
                                  <th className="r">{t('loanColAmount')}</th>
                                  <th>{t('loanColAccount')}</th>
                                  <th>{t('loanNoteLabel')}</th>
                                  <th />
                                </tr>
                              </thead>
                              <tbody>
                                {groups.map(group => {
                                  const isBatch = group.members.length > 1;
                                  const single = !isBatch ? group.members[0] : null;
                                  const target = single ? findRepayment(single) : null;
                                  return (
                                    <tr key={group.id}>
                                      <td className="mono" style={{ whiteSpace: 'nowrap' }}>{fmtTs(group.ts)}</td>
                                      <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                                        {isBatch ? t('loanSplitPaymentBadge').replace('{n}', String(group.members.length)) : group.refs[0]}
                                      </td>
                                      <td className="r loan-num" style={{ color: 'var(--good)' }}>+{formatMoney(group.credit)}</td>
                                      <td style={{ color: 'var(--muted)' }}>{group.accountName || '—'}</td>
                                      <td style={{ color: 'var(--muted)', minWidth: 140 }}>{group.description || '—'}</td>
                                      <td>
                                        {target && (
                                          <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                                            <button className="rowBtn" style={{ padding: '2px 8px', fontSize: 9, minHeight: 22 }} onClick={() => setEditingRepayment(target)}>{t('edit')}</button>
                                            <button className="rowBtn" style={{ padding: '2px 8px', fontSize: 9, minHeight: 22, color: 'var(--bad)' }} onClick={() => setDeletingRepayment(target)}>{t('delete')}</button>
                                          </div>
                                        )}
                                        {!target && isBatch && (
                                          <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                                            <button className="rowBtn" style={{ padding: '2px 8px', fontSize: 9, minHeight: 22 }} onClick={() => setEditingPaymentGroup(group)}>{t('loanEditDayPayments')}</button>
                                            <button className="rowBtn" style={{ padding: '2px 8px', fontSize: 9, minHeight: 22, color: 'var(--bad)' }} onClick={() => setDeletingPaymentGroup(group)}>🗑 {t('loanDeleteDayPayments')}</button>
                                          </div>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          ) : closedLoanMonths.length === 0 ? (
            <div className="empty" style={{ padding: '24px 0' }}>
              <div className="empty-t">{loanQuery.trim() ? t('loanNoSearchMatch') : t('loanNoClosedLoans')}</div>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {closedLoanMonths.map(month => {
                const open = isClosedMonthOpen(month.key);
                return (
                  <div key={month.key} className="panel" style={{ padding: 0, overflow: 'hidden' }}>
                    <button
                      onClick={() => toggleClosedMonth(month.key)}
                      style={{
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, width: '100%',
                        padding: '10px 12px', background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left',
                        minHeight: isMobile ? 44 : undefined,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--muted)', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }}>▾</span>
                        <span style={{ fontSize: 12, fontWeight: 800, textTransform: 'capitalize' }}>{monthLabel(month.year, month.month)}</span>
                        <span className="pill good" style={{ fontSize: 9 }}>{month.entries.length} {t('loanSettledInMonth')}</span>
                      </div>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--good)', fontWeight: 700, textAlign: 'right' }}>
                        {month.totalsByCurrency.map(([currency, totals]) => fmtAmt(totals.received, currency)).join(' · ')}
                      </span>
                    </button>

                    {open && (
                      <div style={{ display: 'grid', gap: 6, padding: '0 12px 12px' }}>
                        {month.entries.map(({ loan, customer, closedAt }) => {
                          const repayments = [...(loan.repayments || [])].sort((a, b) => b.ts - a.ts);
                          const showDetail = expandedClosedLoanIds.has(loan.id);
                          return (
                            <div key={loan.id} className="panel" style={{ padding: 10, background: 'var(--panel2)' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontSize: 11, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {customer?.name || loan.customerId}
                                  </div>
                                  <div style={{ fontSize: 9, color: 'var(--muted)' }}>
                                    <span className="mono">{t('loanClosedOn')} {fmtDate(closedAt)}</span>
                                    {repayments.length > 0 && <span> · {repayments.length} {t('loanPaymentCount')}</span>}
                                    {loan.tradeId && <span> · 🔗</span>}
                                  </div>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                                  <span className="mono" style={{ fontSize: 12, fontWeight: 800 }}>{fmtAmt(loan.principal, loan.currency)}</span>
                                  <button
                                    className="rowBtn"
                                    style={{ padding: '2px 6px', fontSize: 9, minHeight: 22 }}
                                    onClick={() => toggleClosedLoan(loan.id)}
                                  >
                                    {showDetail ? t('loanHideDetails') : t('loanViewDetails')}
                                  </button>
                                </div>
                              </div>

                              {showDetail && (
                                <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--line2)' }}>
                                  <div style={{ fontSize: 10, color: 'var(--muted)', marginBottom: 6 }}>
                                    <span className="mono">{t('loanIssuedOn')} {fmtDate(loan.ts)}</span>
                                    {loan.note ? ` · ${loan.note}` : ''}
                                  </div>
                                  {repayments.length > 0 && (
                                    <div style={{ display: 'grid', gap: 4, marginBottom: 8 }}>
                                      {repayments.map(r => {
                                        const acc = accounts.find(a => a.id === r.accountId);
                                        return (
                                          <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 10 }}>
                                            <span className="mono" style={{ color: 'var(--muted)' }}>{fmtTs(r.ts)}</span>
                                            <span className="mono" style={{ color: 'var(--good)', fontWeight: 700 }}>+{fmtTotal(r.amount)}</span>
                                            <span style={{ color: 'var(--muted)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                              {acc?.name || ''}{r.note ? ` · ${r.note}` : ''}
                                            </span>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                  <div style={{ display: 'flex', gap: 6 }}>
                                    {/* A settled account still gets a statement — it is the buyer's receipt. */}
                                    <button
                                      className="rowBtn"
                                      style={{ padding: '2px 8px', fontSize: 9, minHeight: 22 }}
                                      onClick={() => setStatementKey(`${loan.customerId}:${loan.currency}`)}
                                    >
                                      📄 {t('loanStatement')}
                                    </button>
                                    <button className="rowBtn" style={{ padding: '2px 8px', fontSize: 9, minHeight: 22 }} onClick={() => setEditingLoan(loan)}>{t('edit')}</button>
                                    <button className="rowBtn" style={{ padding: '2px 8px', fontSize: 9, minHeight: 22, color: 'var(--bad)' }} onClick={() => setDeleteLoanConfirmId(loan.id)}>{t('delete')}</button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── PUBLIC STATEMENTS TAB ── */}
      {innerTab === 'position' && <NetPositionView state={state} applyState={applyState} v2={v2} />}

      {innerTab === 'statements' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className={v2 ? 'cv2-note' : undefined} style={{ fontSize: 11, color: 'var(--muted)', background: 'color-mix(in srgb, var(--brand) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--brand) 25%, transparent)', borderRadius: 8, padding: '8px 12px' }}>
            💡 {t('statementsTabDesc')}
          </div>

          {buyerStatements.length === 0 ? (
            <div className="empty" style={{ padding: '32px 0' }}>
              <div className="empty-t">{t('noLoansYet')}</div>
            </div>
          ) : v2 ? (
            <div className="orders-cards-list">{buyerStatements.map(renderStatementV2Card)}</div>
          ) : (
            <div className="tableWrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('name')}</th>
                    <th>Currency</th>
                    <th className="r">{t('stmtTotalDue')}</th>
                    <th>{t('actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {buyerStatements.map(stmt => {
                    const link = activeLinkFor(stmt.customerId, stmt.currency);
                    const isOpen = viewingReportKey === stmt.key;
                    const report = reportByKey[stmt.key];
                    return (
                      <Fragment key={stmt.key}>
                        <tr>
                          <td style={{ fontWeight: 700 }}>{stmt.customerName}</td>
                          <td className="mono">{stmt.currency}</td>
                          <td className="mono r">{fmtTotal(stmt.outstanding)}</td>
                          <td>
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                              <button
                                className="rowBtn"
                                disabled={creatingLinkKey === stmt.key}
                                onClick={() => viewStatementReport(stmt)}
                              >
                                {creatingLinkKey === stmt.key ? '…' : isOpen ? t('statementReportHide') : t('statementReportView')}
                              </button>
                              {link && (
                                <>
                                  <button className="rowBtn" style={{ fontSize: 10, color: 'var(--muted)' }} onClick={() => copyStatementLink(link)}>
                                    {t('statementLinkCopy')}
                                  </button>
                                  <button
                                    className="rowBtn"
                                    style={{ fontSize: 10, color: 'var(--bad)' }}
                                    disabled={revokingLinkId === link.id}
                                    onClick={() => revokeStatementLink(link)}
                                  >
                                    {revokingLinkId === link.id ? '…' : t('statementLinkRevoke')}
                                  </button>
                                  {connectedCustomers.length > 0 && (
                                    <ModernSelect
                                      className="rowBtn"
                                      style={{ fontSize: 10, color: 'var(--muted)' }}
                                      disabled={attachingLinkId === link.id}
                                      value={link.customer_user_id || ''}
                                      onChange={e => attachStatementLinkCustomer(link, e.target.value || null)}
                                      title={t('statementLinkPortalAttachHint')}
                                    >
                                      <option value="">{t('statementLinkPortalAttachNone')}</option>
                                      {connectedCustomers.map(c => (
                                        <option key={c.customer_user_id} value={c.customer_user_id}>{c.display_name}</option>
                                      ))}
                                    </ModernSelect>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr>
                            <td colSpan={4} style={{ background: 'var(--panel2)', padding: 16 }}>
                              {report === 'loading' || !report ? (
                                <div style={{ fontSize: 12, color: 'var(--muted)', textAlign: 'center', padding: 20 }}>…</div>
                              ) : report === 'error' ? (
                                <div style={{ fontSize: 12, color: 'var(--bad)', textAlign: 'center', padding: 20 }}>{t('statementLinkCreateFailed')}</div>
                              ) : (
                                <PublicStatementReport data={report} />
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Modals ── */}
      {(showAddAccount || editingAccount) && (
        <AddAccountModal
          isMobile={isMobile}
          existingAccount={editingAccount}
          currentBalance={editingAccount ? getAccountBalance(editingAccount.id, ledger) : 0}
          existingAccounts={accounts}
          onSave={handleAccountSaved}
          onClose={() => { setShowAddAccount(false); setEditingAccount(undefined); }}
        />
      )}

      {/* Opening balance prompt for new accounts */}
      {pendingAccount && (
        <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: MOBILE_MODAL_PADDING }} onClick={() => setPendingAccount(null)}>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
          <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: 12, padding: '22px 24px', width: '100%', maxWidth: 380, boxShadow: '0 20px 60px rgba(0,0,0,.5)' }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 14 }}>{t('setOpeningBalance')}</div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 14 }}>
              {t('openingBalanceInQ')} <strong style={{ color: 'var(--text)' }}>{pendingAccount.name}</strong>{t('openingBalanceDesc')}
            </div>
            <div className="field2" style={{ marginBottom: 14 }}>
              <div className="lbl">{t('openingBalanceLbl')} ({pendingAccount.currency})</div>
              <div className="inputBox"><input inputMode="decimal" value={newOpeningBalance} onChange={e => setNewOpeningBalance(e.target.value)} placeholder="0.00" autoFocus /></div>
            </div>
            <div className="formActions">
              <button className="btn secondary" disabled={isCreatingAccountUi} onClick={() => addAccount(pendingAccount, 0)}>
                {t('skipZeroBalance')}
              </button>
              <button className="btn" disabled={isCreatingAccountUi} style={isCreatingAccountUi ? { opacity: 0.6, cursor: 'default' } : undefined} onClick={() => addAccount(pendingAccount, num(newOpeningBalance, 0))}>
                {t('createAccountBtn')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showTransfer && accounts.filter(a => a.status === 'active').length >= 2 && (
        <TransferModal
          accounts={accounts}
          balances={balances}
          defaultFromId={transferFromId}
          isMobile={isMobile}
          onSave={addTransfer}
          onClose={() => { setShowTransfer(false); setTransferFromId(undefined); }}
        />
      )}
      {showTransfer && accounts.filter(a => a.status === 'active').length < 2 && (
        <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: MOBILE_MODAL_PADDING }} onClick={() => setShowTransfer(false)}>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)' }} />
          <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: 12, padding: '22px 24px', maxWidth: 360 }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>{t('need2AccountsTitle')}</div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 14 }}>{t('need2AccountsDesc')}</div>
            <button className="btn" onClick={() => { setShowTransfer(false); setShowAddAccount(true); }}>{t('addAccountBtn')}</button>
          </div>
        </div>
      )}
      {showDeposit && showDeposit.mode !== 'funding' && (
        <DepositWithdrawModal
          account={showDeposit.account}
          currentBalance={balances.get(showDeposit.account.id) || 0}
          mode={showDeposit.mode}
          isMobile={isMobile}
          onSave={addLedgerEntry}
          onClose={() => setShowDeposit(null)}
        />
      )}
      {usdtSettlementAccount && (
        <UsdtSettlementDialog
          open
          account={usdtSettlementAccount}
          state={state}
          applyStateAndCommit={applyStateAndCommit}
          onClose={() => setUsdtSettlementAccount(null)}
        />
      )}
      {showNotesDetails && (
        <NotesDetailsModal
          account={showNotesDetails}
          ledger={ledger}
          isMobile={isMobile}
          onClose={() => setShowNotesDetails(null)}
        />
      )}
      {clearLedgerPromptId && (
        <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={() => setClearLedgerPromptId(null)}>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
          <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '20px 22px', width: '100%', maxWidth: 420 }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8, color: 'var(--bad)' }}>⚠️ {t('clearLedger')}</div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 14 }}>{t('confirmClearLedger')}</div>
            <div className="formActions">
              <button className="btn secondary" onClick={() => setClearLedgerPromptId(null)}>{t('cancel')}</button>
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              <button className="btn" style={{ minHeight: isMobile ? 42 : undefined, background: 'var(--bad)', color: '#fff' }} onClick={() => { clearLedgerEntries(clearLedgerPromptId); setClearLedgerPromptId(null); }}>{t('clearBtn' as any)}</button>
            </div>
          </div>
        </div>
      )}
      {deleteAccountPromptId && (
        <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={() => setDeleteAccountPromptId(null)}>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
          <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '20px 22px', width: '100%', maxWidth: 420 }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8, color: 'var(--bad)' }}>⚠️ {t('deleteAccountBtn')}</div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 14 }}>{t('confirmDeleteAccount')}</div>
            <div className="formActions">
              <button className="btn secondary" onClick={() => setDeleteAccountPromptId(null)}>{t('cancel')}</button>
              <button className="btn" style={{ minHeight: isMobile ? 42 : undefined, background: 'var(--bad)', color: '#fff' }} onClick={() => { deleteAccount(deleteAccountPromptId); setDeleteAccountPromptId(null); }}>{t('deleteBtn')}</button>
            </div>
          </div>
        </div>
      )}

      {(showMerchantCustody || showDeposit?.mode === 'funding') && (
        <MerchantCustodyModal
          key={showDeposit?.account.id || 'custody-request'}
          initialAccount={showDeposit?.mode === 'funding' ? showDeposit.account : undefined}
          counterparties={counterparties}
          myMerchantId={myMerchantId}
          myUserId={myUserId}
          isMobile={isMobile}
          onClose={() => { setShowMerchantCustody(false); if (showDeposit?.mode === 'funding') setShowDeposit(null); }}
          onSubmit={(input) => {
            createRequest.mutate(input, {
              onSuccess: () => {
                // Find counterparty label for the account name
                const cp = counterparties.find(c => c.counterpartyMerchantId === input.custodianMerchantId);
                const cpLabel = cp?.counterpartyLabel ?? input.custodianMerchantId;
                // Add local merchant_custody account + merchant_funding_out ledger entry
                const existingCustodyAcc = accounts.find(a => a.type === 'merchant_custody' && a.currency === input.currency && (a.id === showDeposit?.account.id || (input.relationshipId && a.relationshipId === input.relationshipId) || a.merchantId === input.custodianMerchantId));
                const custodyAccId = existingCustodyAcc?.id ?? uid();
                const newAccounts = existingCustodyAcc ? accounts.map(a => a.id === existingCustodyAcc.id ? { ...a, merchantId: input.custodianMerchantId, relationshipId: input.relationshipId, isMerchantAccount: true } : a) : [...accounts, {
                  id: custodyAccId,
                  name: `Custody — ${cpLabel}`,
                  type: 'merchant_custody' as CashAccountType,
                  currency: input.currency as CashCurrency,
                  status: 'active' as const,
                  merchantId: input.custodianMerchantId,
                  relationshipId: input.relationshipId,
                  isMerchantAccount: true,
                  purpose: 'custody' as const,
                  createdAt: Date.now(),
                }];
                const outEntry: CashLedgerEntry = {
                  id: uid(), ts: Date.now(),
                  type: 'merchant_funding_out',
                  accountId: custodyAccId,
                  direction: 'out',
                  amount: input.amount,
                  currency: input.currency as CashCurrency,
                  note: input.note ?? `${t('custodyCustodyRequest')} ${cpLabel}`,
                  merchantId: input.custodianMerchantId,
                  relationshipId: input.relationshipId,
                };
                const newLedger = [...ledger, outEntry];
                applyState({ ...state, cashAccounts: newAccounts, cashLedger: newLedger, cashQAR: deriveCashQAR(newAccounts, newLedger) });
              }
            });
          }}
        />
      )}

      {showNewLoan && (
        <NewLoanModal
          customers={state.customers || []}
          trades={state.trades || []}
          accounts={activeAccounts}
          balances={balances}
          loanedTradeIds={loanedTradeIds}
          isMobile={isMobile}
          onSave={addLoan}
          onClose={() => setShowNewLoan(false)}
        />
      )}

      {openStatement && (
        <LoanStatementModal
          statement={openStatement}
          businessName={businessName}
          isMobile={isMobile}
          onClose={() => setStatementKey(null)}
          onAddRepayment={loan => { setStatementKey(null); setRepayingLoan(loan); }}
          onEditRepayment={entry => {
            const target = findRepayment(entry);
            if (target) { setStatementKey(null); setEditingRepayment(target); }
          }}
          onDeleteRepayment={entry => {
            const target = findRepayment(entry);
            if (target) { setStatementKey(null); setDeletingRepayment(target); }
          }}
          history={(() => {
            // One buyer can be several customer records; the history covers all of them, with the balance recomputed across the lot.
            const ids = claimCustomerIdGroup(openStatement.customerId);
            const group = buyerStatements.filter(s => s.currency === openStatement.currency && ids.has(s.customerId));
            const entries = group.flatMap(s => s.entries);
            return {
              events: eventsFromEntries(entries),
              expectedBalance: group.reduce((sum, s) => sum + s.outstanding, 0),
              unapplied: findUnappliedClaims(paymentClaims as HistoryClaim[], entries, ids, openStatement.currency),
            };
          })()}
        />
      )}

      {accountDetailId && (() => {
        const acc = accounts.find(a => a.id === accountDetailId);
        if (!acc) return null;
        return (
          <AccountLedgerModal
            account={acc}
            entries={ledger.filter(e => e.accountId === acc.id)}
            accounts={accounts}
            smsTransactions={smsTransactions}
            balance={balances.get(acc.id) || 0}
            typeLabels={LEDGER_TYPE_LABELS}
            isMobile={isMobile}
            onClose={() => setAccountDetailId(null)}
            onEditNote={editLedgerEntryNote}
          />
        );
      })()}

      {showCashCounter && (
        <CashCounterModal
          accounts={activeAccounts}
          balances={balances}
          loans={loans}
          customers={state.customers || []}
          getLoanRemaining={getLoanRemaining}
          isMobile={isMobile}
          onAddToCash={addLedgerEntry}
          onRepayLoan={(loan, accountId, amount, ts, note, banknoteBreakdown) => addLoanRepayment(loan, accountId, amount, ts, note, banknoteBreakdown, undefined, 'cash')}
          onSplitRepay={(allocations, accountId, ts, note, banknoteBreakdown) => addSplitLoanRepayment(allocations, accountId, ts, note, banknoteBreakdown, undefined, 'cash')}
          onClose={() => setShowCashCounter(false)}
        />
      )}

      {repayingLoan && (
        <RepayLoanModal
          loan={repayingLoan}
          remaining={getLoanRemaining(repayingLoan)}
          accounts={activeAccounts}
          isMobile={isMobile}
          onSave={(accountId, amount, ts, note, method) => addLoanRepayment(repayingLoan, accountId, amount, ts, note, undefined, undefined, method)}
          onClose={() => setRepayingLoan(null)}
        />
      )}

      {splitPaymentStatement && (
        <SplitRepaymentModal
          statement={splitPaymentStatement.statement}
          restrictToLoanIds={splitPaymentStatement.loanIds}
          accounts={activeAccounts}
          isMobile={isMobile}
          onSave={(allocations, accountId, ts, note, method) => addSplitLoanRepayment(allocations, accountId, ts, note, undefined, undefined, method)}
          onClose={() => setSplitPaymentStatement(null)}
        />
      )}

      {editingRepayment && (
        <RepayLoanModal
          loan={editingRepayment.loan}
          // The cap is the balance with this payment taken back out — editing it
          // up to the full amount owed has to stay possible.
          remaining={getLoanRemaining(editingRepayment.loan) + editingRepayment.repayment.amount}
          accounts={activeAccounts}
          existing={editingRepayment.repayment}
          isMobile={isMobile}
          onSave={(accountId, amount, ts, note, method) => updateLoanRepayment(
            editingRepayment.loan, editingRepayment.repayment.id, accountId, amount, ts, note, method,
          )}
          onClose={() => setEditingRepayment(null)}
        />
      )}

      {deletingRepayment && (
        <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={() => setDeletingRepayment(null)}>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
          <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '20px 22px', width: '100%', maxWidth: 380 }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8, color: 'var(--bad)' }}>⚠️ {t('loanDeletePayment')}</div>
            <div className="mono" style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
              {fmtAmt(deletingRepayment.repayment.amount, deletingRepayment.loan.currency)}
              <span style={{ color: 'var(--muted)', fontWeight: 400 }}> · {fmtTs(deletingRepayment.repayment.ts)}</span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 14 }}>{t('loanDeletePaymentConfirm')}</div>
            <div className="formActions">
              <button className="btn secondary" onClick={() => setDeletingRepayment(null)}>{t('cancel')}</button>
              <button
                className="btn"
                style={{ minHeight: isMobile ? 42 : undefined, background: 'var(--bad)', color: '#fff' }}
                onClick={() => deleteLoanRepayment(deletingRepayment.loan, deletingRepayment.repayment.id)}
              >
                {t('delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingPaymentGroup && (
        <EditPaymentGroupModal
          group={editingPaymentGroup}
          accounts={activeAccounts}
          isMobile={isMobile}
          onSave={confirmEditPaymentGroup}
          onClose={() => setEditingPaymentGroup(null)}
        />
      )}

      {deletingPaymentGroup && (
        <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={() => { if (!bulkDeletingPayments) setDeletingPaymentGroup(null); }}>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
          <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '20px 22px', width: '100%', maxWidth: 380 }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8, color: 'var(--bad)' }}>⚠️ {t('loanDeleteDayPayments')}</div>
            <div className="mono" style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
              {formatMoney(deletingPaymentGroup.credit)}
              <span style={{ color: 'var(--muted)', fontWeight: 400 }}> · {fmtTs(deletingPaymentGroup.ts)}</span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 14 }}>
              {t('loanDeleteDayPaymentsConfirm').replace('{n}', String(deletingPaymentGroup.members.length))}
            </div>
            <div className="formActions">
              <button className="btn secondary" disabled={bulkDeletingPayments} onClick={() => setDeletingPaymentGroup(null)}>{t('cancel')}</button>
              <button
                className="btn"
                disabled={bulkDeletingPayments}
                style={{ minHeight: isMobile ? 42 : undefined, background: 'var(--bad)', color: '#fff' }}
                onClick={confirmDeletePaymentGroup}
              >
                {bulkDeletingPayments ? '…' : t('delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {deletingAllPayments && (
        <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={() => { if (!bulkDeletingPayments) setDeletingAllPayments(null); }}>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
          <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '20px 22px', width: '100%', maxWidth: 380 }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8, color: 'var(--bad)' }}>⚠️ {t('loanDeleteAllPayments')}</div>
            <div className="mono" style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
              {formatMoney(deletingAllPayments.totalRepaid)} {deletingAllPayments.currency}
              <span style={{ color: 'var(--muted)', fontWeight: 400 }}> · {deletingAllPayments.customerName}</span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 14 }}>
              {t('loanDeleteAllPaymentsConfirm')
                .replace('{name}', deletingAllPayments.customerName)
                .replace('{n}', String(deletingAllPayments.entries.filter(e => e.kind === 'payment').length))}
            </div>
            <div className="formActions">
              <button className="btn secondary" disabled={bulkDeletingPayments} onClick={() => setDeletingAllPayments(null)}>{t('cancel')}</button>
              <button
                className="btn"
                disabled={bulkDeletingPayments}
                style={{ minHeight: isMobile ? 42 : undefined, background: 'var(--bad)', color: '#fff' }}
                onClick={confirmDeleteAllPayments}
              >
                {bulkDeletingPayments ? '…' : t('delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingLoan && (
        <EditLoanModal
          loan={editingLoan}
          customers={state.customers || []}
          isMobile={isMobile}
          onSave={updateLoan}
          onClose={() => setEditingLoan(null)}
        />
      )}

      {deleteLoanConfirmId && (
        <div className="tracker-root" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? MOBILE_MODAL_PADDING : 0 }} onClick={() => setDeleteLoanConfirmId(null)}>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }} />
          <div style={{ position: 'relative', zIndex: 1, background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: isMobile ? 14 : 12, padding: isMobile ? MOBILE_SHEET_PADDING : '20px 22px', width: '100%', maxWidth: 380 }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8, color: 'var(--bad)' }}>⚠️ {t('delete')} — {t('loans')}</div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 14 }}>{t('deleteLoanConfirm')}</div>
            <div className="formActions">
              <button className="btn secondary" onClick={() => setDeleteLoanConfirmId(null)}>{t('cancel')}</button>
              <button className="btn" style={{ minHeight: isMobile ? 42 : undefined, background: 'var(--bad)', color: '#fff' }} onClick={() => deleteLoan(deleteLoanConfirmId)}>{t('delete')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
