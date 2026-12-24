import { isFullBuyerName, isMeaningfulBuyerName, normalizeBuyerName } from '@/lib/buyer-name';
import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from '@/features/auth/auth-context';
import { useIsMobile } from '@/hooks/use-mobile';
import { useT } from '@/lib/i18n';
import { useTheme } from '@/lib/theme-context';
import {
  fmtTotal, fmtDate, uid, shortRef, resolveCustomerName, customerNameVariants,
  type Customer, type TrackerState, type DerivedState,
} from '@/lib/tracker-helpers';
import { canonicalizeName } from '@/lib/text-normalize';
import { mapConnectedCustomers } from '@/features/merchants/lib/customer-listing';
import {
  customerHistoryCount, customerIdGroup, resolveCustomerPortalLinks, unlinkedPortalConnections,
} from '@/features/customers/customer-identity';
import { AUTO_MIRROR_TRADES_TO_PORTAL, ensureStatementLinks, portalSignature, syncTradesToPortal } from '@/features/customers/portal-order-sync';
import { extractFunctionErrorMessage } from '@/lib/edge-function-error';
import { supabase } from '@/integrations/supabase/client';
import { ModernSelect } from '@/components/shared/ModernSelect';
import { CustomerPerformanceSheet } from '@/features/customers/CustomerPerformanceSheet';
import { keepsOwnCustomerNames, seedCustomerNameFields } from '@/features/customers/customer-edit';

// ── Blank customer factory ────────────────────────────────────────────
const blankCustomer = (): Omit<Customer, 'id' | 'createdAt'> => ({
  name: '', nameEn: '', nameAr: '', phone: '', tier: 'C', dailyLimitUSDT: 0, notes: '', multiCurrency: false,
});

// ── Modal wrapper — defined OUTSIDE the panel so React never remounts it ──
function CustomerModal({
  title, onClose, onSave, error, children, isMobile,
}: {
  title: string;
  onClose: () => void;
  onSave: () => void;
  error?: string;
  children: React.ReactNode;
  isMobile?: boolean;
}) {
  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 1000,
        background: 'rgba(0,0,0,0.50)', backdropFilter: 'blur(4px)',
        display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center',
        padding: isMobile ? 0 : 16,
      }}
      onClick={onClose}
    >
      <div
        className="panel"
        style={{
          width: '100%', maxWidth: isMobile ? '100%' : 460,
          borderRadius: isMobile ? '16px 16px 0 0' : 12,
          overflow: 'hidden',
          maxHeight: isMobile ? '90dvh' : undefined,
          display: 'flex', flexDirection: 'column',
        }}
        onClick={e => e.stopPropagation()}
      >
        <div className="panel-head" style={{ padding: '10px 16px', flexShrink: 0 }}>
          <h2 style={{ fontSize: 13 }}>{title}</h2>
          <button className="rowBtn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto', paddingBottom: isMobile ? 'max(16px, env(safe-area-inset-bottom, 0px))' : 16 }}>
          {children}
          {error && (
            <div style={{ fontSize: 11, color: 'var(--bad)', paddingTop: 2 }}>⚠ {error}</div>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
            <button className="btn secondary" style={isMobile ? { flex: 1, minHeight: 44 } : undefined} onClick={onClose}>Cancel</button>
            <button className="btn" style={isMobile ? { flex: 1, minHeight: 44 } : undefined} onClick={onSave}>Save</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function FormField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <label style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--muted)' }}>
        {label}
      </label>
      {children}
    </div>
  );
}

/**
 * A row is either one of the merchant's own customer records (with its
 * linked portal account, if any) or a portal account connected to this
 * merchant that no record is linked to yet. The row id is always the
 * Customer.id for a local row -- the buyer's permanent identity.
 */
type CustomerRow = Customer & { source: 'local' | 'connected'; linkedPortalUserId?: string; portalUsername?: string };

/**
 * Customer/buyer management -- moved out of the old combined CRM page so it
 * lives with order-taking (Orders page) instead of a separate section, with
 * suppliers split out to their own panel on the Stock page. Reuses the host
 * page's own `state`/`applyState` rather than a second useTrackerState
 * subscription (see tracker-sync notes on why one merchant device shouldn't
 * hold two independent local-first copies of the same snapshot at once).
 */
export function CustomersPanel({ state, applyState, derived }: { state: TrackerState; applyState: (next: TrackerState) => void; derived: DerivedState }) {
  const t = useT();
  const isMobile = useIsMobile();
  const { merchantProfile, userId } = useAuth();
  const { settings } = useTheme();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  // Latest state for writes that land after an await -- the closure's
  // `state` is stale by then and would overwrite edits made meanwhile.
  const stateRef = useRef(state);
  stateRef.current = state;
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [performanceFor, setPerformanceFor] = useState<CustomerRow | null>(null);
  const commitState = (next: TrackerState) => {
    stateRef.current = next;
    applyState(next);
  };

  const watchLoginKey = ['watch-login',userId,merchantProfile?.merchant_id];
  const { data: watchLogin } = useQuery({
    queryKey: watchLoginKey, enabled: !!userId && !!merchantProfile?.merchant_id,
    gcTime: 0, retry: false,
    queryFn: async () => {
      const {data,error}=await supabase.rpc('my_watch_login' as never);
      if(error) throw error;
      return data as string|null;
    },
  });

  const invalidateConnections = () => {
    qc.invalidateQueries({queryKey:watchLoginKey});
    qc.invalidateQueries({ queryKey: ['crm-connected-customers', merchantProfile?.merchant_id] });
    qc.invalidateQueries({ queryKey: ['merchant-connected-customers', merchantProfile?.merchant_id] });
  };

  const revokeWatch = async () => {
    if (!watchLogin || !window.confirm(t.lang==='ar'
      ? 'إيقاف دخول الساعات والوصول إلى الأرصدة المشتركة؟ ستبقى العمليات السابقة محفوظة.'
      : 'Disconnect the watch login and block access to shared funds? Existing transactions will be retained.')) return;
    const {error}=await supabase.rpc('revoke_watch_login' as never,{linked_user:watchLogin} as never);
    if(error){toast.error(t('customerDisconnectFailed'));return;}
    invalidateConnections();
    toast.success(t.lang==='ar'?'تم إيقاف دخول الساعات':'Watch login disconnected');
  };
  const watchAccessBadge = (row:CustomerRow) => watchLogin && watchLogin===row.linkedPortalUserId ? (
    <button type="button" className="rowBtn" style={{color:'var(--brand)',whiteSpace:'normal'}} onClick={()=>void revokeWatch()}>
      {t.lang==='ar'?'الساعات الفاخرة · قطع الاتصال':'Luxury Watches · Disconnect'}
    </button>
  ) : null;

  const [showCustModal, setShowCustModal] = useState(false);
  const [editingCust, setEditingCust] = useState<Customer | null>(null);
  const [custForm, setCustForm] = useState(blankCustomer());
  const [custError, setCustError] = useState('');

  const [loginModalCust, setLoginModalCust] = useState<Customer | null>(null);
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginConfirm, setLoginConfirm] = useState('');
  const [portalType,setPortalType]=useState<'usdt'|'watches'>('usdt');
  const [loginError, setLoginError] = useState('');
  const [loginSaving, setLoginSaving] = useState(false);

  const openCreateLogin = (c: Customer) => {
    setLoginModalCust(c);
    setPortalType('usdt');
    setLoginUsername('');
    setLoginPassword('');
    setLoginConfirm('');
    setLoginError('');
  };

  const submitCreateLogin = async () => {
    if (!loginModalCust) return;
    const username = loginUsername.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
      setLoginError('Username must be 3-32 characters: lowercase letters, numbers, dots, dashes, or underscores');
      return;
    }
    if (loginPassword.length < 8) {
      setLoginError('Password must be at least 8 characters');
      return;
    }
    if (loginPassword !== loginConfirm) {
      setLoginError('Passwords do not match');
      return;
    }
    setLoginSaving(true);
    setLoginError('');
    try {
      const cust = loginModalCust;
      const { data, error } = await supabase.functions.invoke('admin-create-customer-login', {
        body: {
          username, password: loginPassword, portalType,
          displayName: cust.name, phone: cust.phone,
          customerId: cust.id,
        },
      });
      if (error || !data || (data as { error?: string }).error) {
        throw new Error(await extractFunctionErrorMessage(error, data, 'Could not create login'));
      }
      const portalUserId = (data as { userId?: string }).userId;
      toast.success(`Login created for ${resolveCustomerName(cust, t.lang)}: username "${username}"`);
      setLoginModalCust(null);
      if (portalUserId) {
        // Record the link on the customer record itself, then bring the
        // buyer's existing orders into their new portal.
        const latest = stateRef.current;
        commitState({
          ...latest,
          customers: (latest.customers ?? []).map(c => (c.id === cust.id ? { ...c, portalUserId } : c)),
        });
        if(portalType==='usdt') await syncCustomerToPortal(cust, portalUserId);
      }
      invalidateConnections();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Could not create login');
    } finally {
      setLoginSaving(false);
    }
  };

  const customers = useMemo(() => state.customers ?? [], [state.customers]);

  const { data: connectedCustomers = [] } = useQuery({
    queryKey: ['crm-connected-customers', merchantProfile?.merchant_id],
    queryFn: async () => {
      if (!merchantProfile?.merchant_id) return [];
      // select('*'): merchant_customer_id only exists once the 20261001120000
      // migration is applied, and naming it before then fails the query.
      const { data: connections, error } = await supabase
        .from('customer_merchant_connections')
        .select('*')
        .eq('merchant_id', merchantProfile.merchant_id)
        .neq('status', 'blocked')
        .order('created_at', { ascending: false });
      if (error || !connections || connections.length === 0) return [];

      const userIds = [...new Set(connections.map((row) => row.customer_user_id))];
      const { data: profiles } = await supabase
        .from('customer_profiles')
        .select('user_id, display_name, phone, region, country')
        .in('user_id', userIds);
      const profileMap = new Map((profiles ?? []).map((profile: { user_id: string }) => [profile.user_id, profile]));

      return mapConnectedCustomers(
        connections as Array<{ customer_user_id: string; nickname?: string | null; created_at?: string | null; status?: string | null; merchant_customer_id?: string | null }>,
        profileMap,
      );
    },
    enabled: !!merchantProfile?.merchant_id,
  });

  const portalLinks = useMemo(
    () => resolveCustomerPortalLinks(customers, connectedCustomers),
    [customers, connectedCustomers],
  );

  const mergedCustomers = useMemo<CustomerRow[]>(() => {
    const usernameByUserId = new Map(connectedCustomers.map(c => [c.customerUserId, c.portalUsername || '']));
    const local: CustomerRow[] = customers.map(c => {
      const linkedPortalUserId = portalLinks.get(c.id);
      return { ...c, source: 'local', linkedPortalUserId, portalUsername: linkedPortalUserId ? usernameByUserId.get(linkedPortalUserId) || undefined : undefined };
    });
    const portalOnly: CustomerRow[] = unlinkedPortalConnections(connectedCustomers, portalLinks).map(c => ({
      id: c.customerUserId, name: c.name, phone: c.phone, tier: c.tier,
      dailyLimitUSDT: c.dailyLimitUSDT, notes: c.notes, createdAt: c.createdAt,
      source: 'connected', linkedPortalUserId: c.customerUserId, portalUsername: c.portalUsername || undefined,
    }));
    return [...local, ...portalOnly];
  }, [connectedCustomers, customers, portalLinks]);

  const filteredCustomers = useMemo(() => {
    if (!search) return mergedCustomers;
    const q = search.toLowerCase();
    return mergedCustomers.filter(c =>
      c.name.toLowerCase().includes(q)
      || (c.nameEn || '').toLowerCase().includes(q)
      || (c.nameAr || '').toLowerCase().includes(q)
      || c.phone.includes(q)
      || (c.portalUsername || '').toLowerCase().includes(q),
    );
  }, [mergedCustomers, search]);

  // One real-world buyer can be spread across several Customer records (a
  // local row plus a connected-portal row, or a cosmetic near-duplicate) --
  // filtering a buyer's stats by a single id undercounts trades/volume/P&L
  // for exactly that buyer. Group every id sharing a canonical name so a
  // row's stats reflect everything the merchant actually did with them, the
  // same union OrdersPage's own buyer filter uses.
  const customerIdsByCanonicalName = useMemo(() => {
    const map = new Map<string, string[]>();
    const addAll = (rows: { id: string; name: string }[]) => {
      for (const row of rows) {
        const key = canonicalizeName(row.name);
        const bucket = map.get(key);
        if (bucket) { if (!bucket.includes(row.id)) bucket.push(row.id); } else map.set(key, [row.id]);
      }
    };
    addAll(customers);
    addAll(connectedCustomers);
    return map;
  }, [customers, connectedCustomers]);

  // Every record of the same buyer, including one saved under their other-language name.
  const buyerIds = (c: CustomerRow) => new Set([
    ...customerIdGroup(state.customers ?? [], c.id),
    ...(customerIdsByCanonicalName.get(canonicalizeName(c.name)) ?? []),
  ]);

  const customerStats = (c: CustomerRow) => {
    const groupIds = buyerIds(c);
    const trades = state.trades.filter(tr => !tr.voided && groupIds.has(tr.customerId));
    const totalUSDT = trades.reduce((s, tr) => s + tr.amountUSDT, 0);
    const totalRevenue = trades.reduce((s, tr) => s + tr.amountUSDT * tr.sellPriceQAR, 0);
    // Real FIFO-matched profit (same source as the Orders page's own Net
    // P&L column) rather than an average-cost estimate -- a trade FIFO
    // couldn't fully match against stock counts as 0 here, consistent with
    // how the rest of the app treats an unmatched trade.
    const pnl = trades.reduce((s, tr) => {
      const calc = derived.tradeCalc.get(tr.id);
      return s + (calc?.ok ? calc.netQAR : 0);
    }, 0);
    const lastTrade = trades.length > 0 ? Math.max(...trades.map(tr => tr.ts)) : 0;
    return { trades: trades.length, totalUSDT, totalQAR: totalRevenue, pnl, lastTrade };
  };

  const openAddCustomer = () => {
    setEditingCust(null);
    setCustForm(blankCustomer());
    setCustError('');
    setShowCustModal(true);
  };

  const openEditCustomer = (c: Customer) => {
    setEditingCust(c);
    setCustForm({
      name: c.name, ...seedCustomerNameFields(c),
      phone: c.phone, tier: c.tier, dailyLimitUSDT: c.dailyLimitUSDT, notes: c.notes,
      multiCurrency: !!c.multiCurrency,
    });
    setCustError('');
    setShowCustModal(true);
  };

  const saveCustomer = () => {
    const nameEn = normalizeBuyerName(custForm.nameEn);
    const nameAr = normalizeBuyerName(custForm.nameAr);
    if ((!nameEn && !nameAr) || [nameEn, nameAr].filter(Boolean).some(name => !isMeaningfulBuyerName(name))
      || (!editingCust && [nameEn, nameAr].filter(Boolean).some(name => !isFullBuyerName(name)))) {
      setCustError(t('buyerFullNameRequired')); return;
    }
    // `name` is this buyer's identity key -- trades and loans are matched
    // back to them by it -- so an edit must never repoint it. Only a
    // brand-new customer gets one assigned, and from English first so it
    // never depends on which language the merchant happened to be using.
    const name = editingCust ? editingCust.name : (nameEn || nameAr);
    const entered = [nameEn, nameAr].filter(Boolean).map(canonicalizeName);
    // Editing a record that already shares its name with a duplicate row
    // (the same buyer saved twice) must not be blocked for keeping that
    // name; only a name that is new to this record can collide.
    const existing = !keepsOwnCustomerNames(editingCust, entered) ? customers.find(
      c => c.id !== editingCust?.id
        && customerNameVariants(c).some(v => entered.includes(canonicalizeName(v))),
    ) : undefined;
    if (existing) { setCustError('A customer with this name already exists.'); return; }

    const patch = { ...custForm, nameEn, nameAr, name };
    // One real buyer can be spread across duplicate records (a local row and
    // a portal-linked row). The multi-currency flag belongs to the buyer, not
    // the row, so keep it the same on every record sharing this name —
    // otherwise picking the buyer through a different row loses the flag.
    const nameKeys = new Set([canonicalizeName(name), ...entered].filter(Boolean));
    const sameBuyer = (c: Customer) => customerNameVariants(c).some(v => nameKeys.has(canonicalizeName(v)));
    const next = editingCust
      ? customers.map(c => c.id === editingCust.id
        ? { ...c, ...patch }
        : sameBuyer(c) ? { ...c, multiCurrency: patch.multiCurrency } : c)
      : [...customers, { id: uid(), createdAt: Date.now(), ...patch } as Customer];

    applyState({ ...state, customers: next });
    setShowCustModal(false);
  };

  // Pushes every order of this buyer (all records of the same buyer) into
  // their portal. Idempotent per trade, so pressing it again is harmless.
  const syncCustomerToPortal = async (cust: Customer, portalUserId: string) => {
    if (!merchantProfile?.merchant_id) return;
    setSyncingId(cust.id);
    try {
      const latest = stateRef.current;
      const group = customerIdGroup(latest.customers ?? [], cust.id);
      const trades = AUTO_MIRROR_TRADES_TO_PORTAL ? latest.trades.filter(tr => !tr.voided && group.has(tr.customerId)) : [];
      const result = AUTO_MIRROR_TRADES_TO_PORTAL
        ? await syncTradesToPortal({
          trades, merchantId: merchantProfile.merchant_id, customerUserId: portalUserId,
          baseFiatCurrency: settings.baseFiatCurrency || 'QAR',
        })
        : { statuses: {}, mirrored: 0, failed: 0, connected: true };
      if (!result.connected) { toast.error(t('customerSyncNoConnection')); return; }
      if (Object.keys(result.statuses).length > 0) {
        const after = stateRef.current;
        commitState({
          ...after,
          trades: after.trades.map(tr => (result.statuses[tr.id] ? {
            ...tr,
            mirrorStatus: result.statuses[tr.id],
            mirrorSignature: portalSignature(tr, portalUserId),
            ...(result.statuses[tr.id] === 'mirrored' ? { buyerType: 'connected_customer' as const, connectedCustomerId: portalUserId } : {}),
          } : tr)),
        });
      }
      // Loans go to the buyer's wallet through statement links, one per currency.
      const loanCurrencies = (latest.customerLoans ?? []).filter(l => group.has(l.customerId)).map(l => l.currency);
      if (userId && loanCurrencies.length > 0) {
        await ensureStatementLinks({
          merchantUserId: userId, customerId: cust.id, customerIdGroup: group,
          customerUserId: portalUserId, currencies: loanCurrencies,
        }).catch(err => console.warn('Could not attach loan statement to customer portal', err));
      } else if (userId && latest.trades.some(tr => !tr.voided && group.has(tr.customerId))) {
        // Sales but no loans: the link is what carries the orders to the portal.
        await ensureStatementLinks({
          merchantUserId: userId, customerId: cust.id, customerIdGroup: group,
          customerUserId: portalUserId, currencies: [settings.baseFiatCurrency || 'QAR'],
          skipIfAnyLink: true,
        }).catch(err => console.warn('Could not link sales to customer portal', err));
      }
      if (result.failed > 0) toast.error(t('customerSyncFailed').replace('{n}', String(result.failed)));
      toast.success(AUTO_MIRROR_TRADES_TO_PORTAL
        ? t('customerSyncDone').replace('{n}', String(result.mirrored)).replace('{name}', resolveCustomerName(cust, t.lang))
        : t('customerStatementsSynced').replace('{name}', resolveCustomerName(cust, t.lang)));
    } finally {
      setSyncingId(null);
    }
  };

  const deleteCustomer = async (id: string) => {
    const latest = stateRef.current;
    const history = customerHistoryCount(latest, id);
    if (history.trades > 0 || history.loans > 0) {
      toast.error(t('customerHasHistory').replace('{trades}', String(history.trades)).replace('{loans}', String(history.loans)));
      return;
    }
    const portalUserId = portalLinks.get(id);
    // Another record of the same buyer still linked to this account keeps it connected.
    const sharedLink = portalUserId
      ? [...portalLinks.entries()].some(([otherId, p]) => otherId !== id && p === portalUserId)
      : false;
    const disconnect = !!portalUserId && !sharedLink;
    if (!window.confirm(t(disconnect ? 'customerDeleteLinkedConfirm' : 'customerDeleteConfirm'))) return;
    if (disconnect && merchantProfile?.merchant_id) {
      const { error } = await supabase
        .from('customer_merchant_connections')
        .update({ status: 'blocked' })
        .eq('merchant_id', merchantProfile.merchant_id)
        .eq('customer_user_id', portalUserId);
      if (error) { toast.error(t('customerDisconnectFailed')); return; }
      invalidateConnections();
    }
    const after = stateRef.current;
    commitState({
      ...after,
      customers: (after.customers ?? []).filter(c => c.id !== id),
      // Tombstoned so another device's older snapshot can't merge it back.
      deletedCustomerIds: Array.from(new Set([...(after.deletedCustomerIds || []), id])).slice(-500),
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: isMobile ? 'stretch' : 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', flexDirection: isMobile ? 'column' : 'row' }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 800 }}>{t('customers')}</div>
          <div style={{ fontSize: 10, color: 'var(--muted)' }}>{t('buyerManagement')}</div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexDirection: isMobile ? 'column' : 'row' }}>
          <div className="inputBox" style={{ width: isMobile ? '100%' : undefined, maxWidth: isMobile ? undefined : 260, padding: isMobile ? '10px 12px' : '6px 10px' }}>
            <input
              placeholder={t('searchCustomers')}
              value={search}
              onChange={e => setSearch(e.target.value)}
              style={isMobile ? { fontSize: 14 } : undefined}
            />
          </div>
          <button className="btn" style={isMobile ? { width: '100%', minHeight: 44 } : undefined} onClick={openAddCustomer}>{t('addCustomer')}</button>
        </div>
      </div>

      {filteredCustomers.length === 0 ? (
        <div className="empty">
          <div className="empty-t">{t('noCustomersFound')}</div>
          <div className="empty-s">{t('addFirstBuyer')}</div>
        </div>
      ) : isMobile ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: 10 }}>
          {filteredCustomers.map(c => {
            const s = customerStats(c);
            return (
              <div key={c.id} className="panel" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 700, fontSize: 13 }}>{resolveCustomerName(c, t.lang)}</span>
                      {c.linkedPortalUserId && (
                        <span className="pill good" style={{ fontSize: 9 }} title={t('customerPortalLinkedHint')}>Connected</span>
                      )}
                      {c.multiCurrency && (
                        <span className="pill warn" style={{ fontSize: 9 }} title="Multi-currency customer — sales can carry an EGP leg">EGP</span>
                      )}
                    </div>
                    <span className="mono" style={{ fontSize: 9, color: 'var(--muted)' }}>{shortRef('CUS', c.id)}</span>
                    {watchAccessBadge(c)}
                    {c.portalUsername && <span className="mono" style={{ fontSize: 10, color: 'var(--brand)' }}>@{c.portalUsername}</span>}
                  </div>
                  <span className={`pill ${c.tier === 'A' ? 'good' : c.tier === 'B' ? 'warn' : ''}`}
                    style={{
                      fontWeight: 700, fontSize: 10, minWidth: 28, textAlign: 'center', flexShrink: 0,
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 3,
                    }}>
                    {c.tier === 'A' ? '⭐' : c.tier === 'B' ? '＋' : '●'} {c.tier}
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                  <div style={{ textAlign: 'center', padding: '6px 4px', background: 'color-mix(in srgb, var(--fg) 5%, transparent)', borderRadius: 6 }}>
                    <div style={{ fontSize: 8, fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)' }}>{t('trades')}</div>
                    <div className="mono" style={{ fontSize: 13, fontWeight: 800 }}>{s.trades}</div>
                  </div>
                  <div style={{ textAlign: 'center', padding: '6px 4px', background: 'color-mix(in srgb, var(--fg) 5%, transparent)', borderRadius: 6 }}>
                    <div style={{ fontSize: 8, fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)' }}>USDT</div>
                    <div className="mono" style={{ fontSize: 13, fontWeight: 800 }}>{fmtTotal(s.totalUSDT)}</div>
                  </div>
                  <div style={{ textAlign: 'center', padding: '6px 4px', background: 'color-mix(in srgb, var(--fg) 5%, transparent)', borderRadius: 6 }}>
                    <div style={{ fontSize: 8, fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)' }}>P&L</div>
                    <div className="mono" style={{ fontSize: 13, fontWeight: 800, color: s.pnl >= 0 ? 'var(--good)' : 'var(--bad)' }}>
                      {s.pnl >= 0 ? '+' : ''}{fmtTotal(s.pnl)}
                    </div>
                  </div>
                </div>

                <div style={{ fontSize: 10, color: 'var(--muted)' }}>
                  Last trade: {s.lastTrade > 0 ? fmtDate(s.lastTrade) : '—'}
                </div>

                <button className="rowBtn" style={{ minHeight: 36, color: 'var(--brand)' }} onClick={() => setPerformanceFor(c)}>{t('customerPerformance')}</button>

                {c.source === 'local' ? (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button className="rowBtn" style={{ flex: 1, minHeight: 36 }} onClick={() => openEditCustomer(c)}>Edit</button>
                    {watchLogin && c.linkedPortalUserId===watchLogin ? null : c.linkedPortalUserId ? (
                      <button className="rowBtn" style={{ flex: 1, minHeight: 36, color: 'var(--brand)' }} disabled={syncingId === c.id} onClick={() => syncCustomerToPortal(c, c.linkedPortalUserId)}>
                        {syncingId === c.id ? '…' : t('customerSyncToPortal')}
                      </button>
                    ) : (
                      <button className="rowBtn" style={{ flex: 1, minHeight: 36, color: 'var(--brand)' }} onClick={() => openCreateLogin(c)}>Login</button>
                    )}
                    <button className="rowBtn" style={{ minHeight: 36, color: 'var(--bad)', fontWeight: 700, padding: '0 12px', border: '1px solid var(--bad)', borderRadius: 4 }} onClick={() => deleteCustomer(c.id)}>✕</button>
                  </div>
                ) : (
                  <span style={{ fontSize: 10, color: 'var(--muted)' }}>{t('customerPortalOnly')}</span>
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
                <th>ID</th>
                <th>{t('name')}</th>
                <th>Tier</th>
                <th className="r">{t('trades')}</th>
                <th className="r">USDT Vol</th>
                <th className="r">Net P&L</th>
                <th>Last Trade</th>
                <th>{t('actions')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredCustomers.map(c => {
                const s = customerStats(c);
                return (
                  <tr key={c.id}>
                    <td className="mono" style={{ fontSize: 10, color: 'var(--muted)', whiteSpace: 'nowrap' }} title={c.id}>
                      {shortRef('CUS', c.id)}
                    </td>
                    <td style={{ fontWeight: 700 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span>{resolveCustomerName(c, t.lang)}</span>
                        {watchAccessBadge(c)}
                    {c.portalUsername && <span className="mono" style={{ fontSize: 10, color: 'var(--brand)' }}>@{c.portalUsername}</span>}
                        {c.linkedPortalUserId && (
                          <span className="pill good" style={{ fontSize: 10 }} title={t('customerPortalLinkedHint')}>Connected</span>
                        )}
                        {c.multiCurrency && (
                          <span className="pill warn" style={{ fontSize: 10 }} title="Multi-currency customer — sales can carry an EGP leg">EGP</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <span className={`pill ${c.tier === 'A' ? 'good' : c.tier === 'B' ? 'warn' : ''}`}
                        style={{
                          fontWeight: 700, fontSize: 10, minWidth: 28, textAlign: 'center',
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 3,
                        }}>
                        {c.tier === 'A' ? '⭐' : c.tier === 'B' ? '＋' : '●'} {c.tier}
                      </span>
                    </td>
                    <td className="mono r">{s.trades}</td>
                    <td className="mono r">{fmtTotal(s.totalUSDT)}</td>
                    <td className="mono r" style={{ color: s.pnl >= 0 ? 'var(--good)' : 'var(--bad)', fontWeight: 700 }}>
                      {s.pnl >= 0 ? '+' : ''}{fmtTotal(s.pnl)}
                    </td>
                    <td className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                      {s.lastTrade > 0 ? fmtDate(s.lastTrade) : '—'}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button className="rowBtn" onClick={() => setPerformanceFor(c)}>{t('customerPerformance')}</button>
                        {c.source === 'local' ? (
                          <>
                            <button className="rowBtn" onClick={() => openEditCustomer(c)}>Edit</button>
                            {watchLogin && c.linkedPortalUserId===watchLogin ? null : c.linkedPortalUserId ? (
                              <button className="rowBtn" style={{ color: 'var(--brand)' }} disabled={syncingId === c.id} onClick={() => syncCustomerToPortal(c, c.linkedPortalUserId)}>
                                {syncingId === c.id ? '…' : t('customerSyncToPortal')}
                              </button>
                            ) : (
                              <button className="rowBtn" style={{ color: 'var(--brand)' }} onClick={() => openCreateLogin(c)}>{t('customerCreateLogin')}</button>
                            )}
                            <button className="rowBtn" style={{ color: 'var(--bad)', fontWeight: 700, fontSize: 14, lineHeight: 1, padding: '2px 6px', border: '1px solid var(--bad)', borderRadius: 4 }} onClick={() => deleteCustomer(c.id)}>✕</button>
                          </>
                        ) : (
                          <span style={{ fontSize: 10, color: 'var(--muted)' }}>{t('customerPortalOnly')}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {performanceFor && (
        <CustomerPerformanceSheet
          name={resolveCustomerName(performanceFor, t.lang)}
          ids={buyerIds(performanceFor)}
          trades={state.trades}
          appLang={t.lang === 'ar' ? 'ar' : 'en'}
          onClose={() => setPerformanceFor(null)}
        />
      )}

      {showCustModal && (
        <CustomerModal
          title={editingCust ? `Edit — ${resolveCustomerName(editingCust, t.lang)}` : t('addCustomer')}
          onClose={() => setShowCustModal(false)}
          onSave={saveCustomer}
          error={custError}
          isMobile={isMobile}
        >
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 12 }}>
            <FormField label="Name (English)">
              <input
                className="inputBox"
                style={{ padding: isMobile ? '10px 12px' : '6px 10px', width: '100%', fontSize: isMobile ? 14 : undefined }}
                placeholder="e.g. Ahmed Al-Rashid"
                dir="ltr"
                value={custForm.nameEn}
                autoFocus={!isMobile && t.lang !== 'ar'}
                onChange={e => setCustForm(f => ({ ...f, nameEn: e.target.value }))}
              />
            </FormField>
            <FormField label="Name (Arabic)">
              <input
                className="inputBox"
                style={{ padding: isMobile ? '10px 12px' : '6px 10px', width: '100%', fontSize: isMobile ? 14 : undefined }}
                placeholder="مثال: أحمد الراشد"
                dir="rtl"
                value={custForm.nameAr}
                autoFocus={!isMobile && t.lang === 'ar'}
                onChange={e => setCustForm(f => ({ ...f, nameAr: e.target.value }))}
              />
            </FormField>
          </div>
          <FormField label="Phone">
            <input
              className="inputBox"
              style={{ padding: isMobile ? '10px 12px' : '6px 10px', width: '100%', fontSize: isMobile ? 14 : undefined }}
              placeholder="+974 ..."
              value={custForm.phone}
              onChange={e => setCustForm(f => ({ ...f, phone: e.target.value }))}
            />
          </FormField>
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 12 }}>
            <FormField label="Tier">
              <ModernSelect
                style={{ padding: isMobile ? '10px 12px' : '6px 10px', width: '100%', background: 'var(--surface)', color: 'var(--fg)', border: '1px solid var(--line)', borderRadius: 6, fontSize: isMobile ? 14 : 12 }}
                value={custForm.tier}
                onChange={e => setCustForm(f => ({ ...f, tier: e.target.value }))}
              >
                <option value="A">A — VIP</option>
                <option value="B">B — Regular</option>
                <option value="C">C — New</option>
              </ModernSelect>
            </FormField>
            <FormField label="Daily Limit (USDT)">
              <input
                className="inputBox"
                style={{ padding: isMobile ? '10px 12px' : '6px 10px', width: '100%', fontSize: isMobile ? 14 : undefined }}
                type="number"
                min={0}
                placeholder="0"
                value={custForm.dailyLimitUSDT || ''}
                onChange={e => setCustForm(f => ({ ...f, dailyLimitUSDT: parseFloat(e.target.value) || 0 }))}
              />
            </FormField>
          </div>
          <FormField label="Notes">
            <textarea
              style={{ padding: isMobile ? '10px 12px' : '6px 10px', width: '100%', background: 'var(--surface)', color: 'var(--fg)', border: '1px solid var(--line)', borderRadius: 6, fontSize: isMobile ? 14 : 12, resize: 'vertical', minHeight: 64, fontFamily: 'inherit' }}
              placeholder="Optional notes..."
              value={custForm.notes}
              onChange={e => setCustForm(f => ({ ...f, notes: e.target.value }))}
            />
          </FormField>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, background: custForm.multiCurrency ? 'color-mix(in srgb, var(--warn) 10%, transparent)' : undefined }}>
            <input
              type="checkbox"
              checked={!!custForm.multiCurrency}
              onChange={e => setCustForm(f => ({ ...f, multiCurrency: e.target.checked }))}
              style={{ marginTop: 2, accentColor: 'var(--warn)', width: 16, height: 16 }}
            />
            <span>
              <strong style={{ fontSize: 12 }}>Multi-currency customer — sells in EGP</strong>
              <span style={{ display: 'block', fontSize: 10, color: 'var(--muted)', marginTop: 2, lineHeight: 1.45 }}>
                When this buyer is picked on a new order, an EGP sale section appears. The sale keeps its QAR price, carries the EGP amount the buyer paid (like a P2P EGP order), and shows in their customer portal in EGP.
              </span>
            </span>
          </label>
        </CustomerModal>
      )}

      {loginModalCust && (
        <CustomerModal
          title={`Create Portal Login — ${loginModalCust.name}`}
          onClose={() => setLoginModalCust(null)}
          onSave={submitCreateLogin}
          error={loginError}
          isMobile={isMobile}
        >
          <div style={{ fontSize: 11, color: 'var(--muted)' }}>
            The customer signs into the customer portal with this username and password — no email needed.
          </div>
          <FormField label={t.lang==='ar'?'نوع بوابة العميل':'Customer portal type'}>
            <select className="inputBox" style={{width:'100%',minHeight:40}} disabled={loginSaving} value={portalType}
              onChange={e=>setPortalType(e.target.value==='watches'?'watches':'usdt')}>
              <option value="usdt">{t.lang==='ar'?'عميل USDT عادي':'Standard USDT customer'}</option>
              <option value="watches">{t.lang==='ar'?'الساعات الفاخرة':'Luxury Watches'}</option>
            </select>
          </FormField>
          {portalType==='watches'&&<p role="note" style={{fontWeight:600}}>
          {t.lang==='ar'?'أنشئ هذا الحساب لنفسك فقط. يسمح بإدارة الساعات واستخدام مخزون USDT والنقد والحسابات البنكية المرتبطة بنشاطك.':'Create this login only for yourself. It can manage watches and spend from your shared USDT stock, cash and bank accounts.'}
          </p>}
          <FormField label="Username *">
            <input
              className="inputBox"
              style={{ padding: isMobile ? '10px 12px' : '6px 10px', width: '100%', fontSize: isMobile ? 14 : undefined }}
              placeholder="e.g. damrawy"
              value={loginUsername}
              autoFocus={!isMobile}
              disabled={loginSaving}
              onChange={e => setLoginUsername(e.target.value)}
            />
          </FormField>
          <FormField label="Password *">
            <input
              className="inputBox"
              type="text"
              style={{ padding: isMobile ? '10px 12px' : '6px 10px', width: '100%', fontSize: isMobile ? 14 : undefined }}
              placeholder="At least 8 characters"
              value={loginPassword}
              disabled={loginSaving}
              onChange={e => setLoginPassword(e.target.value)}
            />
          </FormField>
          <FormField label="Confirm Password *">
            <input
              className="inputBox"
              type="text"
              style={{ padding: isMobile ? '10px 12px' : '6px 10px', width: '100%', fontSize: isMobile ? 14 : undefined }}
              value={loginConfirm}
              disabled={loginSaving}
              onChange={e => setLoginConfirm(e.target.value)}
            />
          </FormField>
        </CustomerModal>
      )}
    </div>
  );
}
