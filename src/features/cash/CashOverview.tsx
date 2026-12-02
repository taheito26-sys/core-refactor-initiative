import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeftRight, BarChart3, CalendarDays, ChevronDown, Coins, Database, FileText, Filter, Globe, HandCoins, Landmark, Layers, LayoutGrid, List, PieChart, Plus, Search, Settings, ShieldCheck, Wallet, type LucideIcon } from 'lucide-react';
import { CashAccountActions } from './CashAccountActions';
import { useTheme } from '@/lib/theme-context';
import { CashFlowCard, CashQuickActions, RecentActivityCard } from './CashInsights';
import { cashFlowWindow } from './cash-flow-model';
import { useT } from '@/lib/i18n';
import { fmtTotal, type CashAccount, type CashAccountType, type TrackerState } from '@/lib/tracker-helpers';
import { csvCell, downloadTextFile } from '@/features/stock/utils/loanStatementExport';
import { buildCashOverview } from './cash-overview-model';
import '@/styles/cash-overview.css';
// Loaded after cash-overview.css so the page's own button sizes win.
import '@/styles/cash-lux.css';

export type CashSection = 'accounts' | 'flow' | 'loans' | 'position' | 'statements';
export type CashAccountAction = 'ledger' | 'deposit' | 'withdrawal' | 'transfer' | 'notes' | 'edit' | 'clear' | 'delete' | 'funding' | 'proceeds' | 'settlement';
interface Props {
  state: TrackerState;
  section: CashSection;
  onSection: (section: CashSection) => void;
  onAddAccount: () => void;
  onAddCash: () => void;
  onTransfer: () => void;
  onCustody: () => void;
  onNewLoan?: () => void;
  onAccountAction: (account: CashAccount, action: CashAccountAction) => void;
  loaded: boolean;
  now?: number;
  /** The bank-SMS card, shown between the cash flow and recent activity. */
  smsPanel?: ReactNode;
}
const TYPE_ICONS: Record<CashAccountType, LucideIcon> = { hand: Wallet, bank: Landmark, vault: ShieldCheck, merchant_custody: HandCoins };
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtTotal(Math.abs(n))}`;
const clean = (s: string) => s.replace(/^[^\p{L}\p{N}]+\s*/u, '');

export function CashOverview({ state, section, onSection, onAddAccount, onAddCash, onTransfer, onCustody, onNewLoan, onAccountAction, loaded, now = Date.now(), smsPanel }: Props) {
  const t = useT(); const navigate = useNavigate();
  const { settings, update } = useTheme();
  const range = settings.range || '30d';
  const window = cashFlowWindow(state.cashLedger || [], now, range);
  const rangeLabels = { today: t('today'), '7d': t('cmLast7'), '30d': t('cmLast30'), this_month: t('cmThisMonth'), last_month: t('cmPreviousMonth'), all: t('all') };
  const dateLabel = (ts: number) => new Date(ts).toLocaleDateString(t.lang === 'ar' ? 'ar-QA' : 'en-GB', { month: 'short', day: 'numeric' });
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [view, setView] = useState<'cards' | 'list'>('cards');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [type, setType] = useState('all'), [currency, setCurrency] = useState('all'), [status, setStatus] = useState('all');
  const data = useMemo(() => buildCashOverview(state, now), [state, now]);
  const typeLabels: Record<CashAccountType, string> = { hand: t('inHandLbl'), bank: t('banksLbl'), vault: t('vaultLbl'), merchant_custody: t('kpiCustody') };
  const visible = data.rows.filter(({ account: a }) => (!query.trim() || [a.name, a.bankName, a.branch, a.currency].filter(Boolean).join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) && (type === 'all' || a.type === type) && (currency === 'all' || a.currency === currency) && (status === 'all' || a.status === status));
  const hasFilters = type !== 'all' || currency !== 'all' || status !== 'all';
  const change = (n: number | null) => n === null ? '—' : `${n > 0 ? '+' : ''}${Math.round(n)}%`;
  const tabs: { id: CashSection; label: string; Icon: LucideIcon }[] = [
    { id: 'accounts', label: clean(t('cashAccountsTab')), Icon: Wallet }, { id: 'flow', label: clean(t('cashFlowTab')), Icon: ArrowLeftRight }, { id: 'loans', label: clean(t('cashLoansTab')), Icon: Database }, { id: 'statements', label: clean(t('cashStatementsTab')), Icon: BarChart3 }, { id: 'position', label: clean(t('cashPositionTab')), Icon: PieChart },
  ];
  const exportStatement = (account: CashAccount) => {
    const entries = (state.cashLedger || []).filter(e => e.accountId === account.id).sort((a, b) => a.ts - b.ts);
    let balance = 0;
    const csv = [[t('time'), t('type'), t('note'), t('currency'), t('amount'), t('cv2Balance')].map(csvCell).join(','), ...entries.map(e => { const amount = e.direction === 'in' ? e.amount : -e.amount; balance += amount; return [new Date(e.ts).toISOString(), e.type, e.note || '', account.currency, amount, Number(balance.toFixed(2))].map(csvCell).join(','); })].join('\r\n');
    downloadTextFile(`account-${account.id}-${new Date(now).toISOString().slice(0, 10)}.csv`, csv);
  };


  const [quickOpen, setQuickOpen] = useState(false);
  const activeLoans = (state.customerLoans || []).filter(l => !(state.deletedLoanIds || []).includes(l.id) && l.currency === data.loan.currency && l.principal > (l.repayments || []).reduce((sum, r) => sum + r.amount, 0)).length;
  const pill = (n: number | null) => n === null ? null : <span className={`lx-pill ${n < 0 ? 'is-down' : 'is-up'}`}><i aria-hidden="true">{n < 0 ? '▼' : '▲'}</i>{change(n)}</span>;
  const kpiCards = [
    { key: 'hand', label: t('lxCash'), Icon: Wallet, ...data.hand, currency: 'QAR', showChange: true, go: 'accounts' as CashSection },
    { key: 'bank', label: t('banksLbl'), Icon: Landmark, ...data.banks, currency: 'QAR', showChange: false, go: 'accounts' as CashSection },
    { key: 'loans', label: t('kpiLoansOut'), Icon: Coins, balance: data.loan.remaining, change: data.loan.change, trend: data.loan.trend, currency: data.loan.currency, showChange: true, go: 'loans' as CashSection },
    { key: 'total', label: t('lxInHandTotal'), Icon: Layers, ...data.total, currency: 'QAR', showChange: false, go: 'accounts' as CashSection },
  ];
  const kindOf = (type: CashAccountType) => type === 'hand' ? 'cash' : type === 'bank' ? 'bank' : 'custody';

  return <div className="cm-overview lx-root" dir={t.isRTL ? 'rtl' : 'ltr'}>
    <header className="lx-hero">
      <div className="lx-hero-top">
        <span className="lx-logo"><Layers /></span>
        <span className="lx-divider" aria-hidden="true" />
        <div className="lx-title"><h1>{t('cashManagement')}</h1><p>{t('lxSubtitle')}</p></div>
        <button type="button" className="lx-hero-btn" aria-label={t('cmSearch')} aria-expanded={searchOpen} onClick={() => setSearchOpen(v => !v)}><Search /></button>
      </div>
      <div className="lx-hero-pills">
        <label className="lx-hero-pill"><CalendarDays /><span>{dateLabel(window.start)} – {dateLabel(window.end)}</span><ChevronDown /><select aria-label={t('cmPeriod')} value={range} onChange={e => update({ range: e.target.value as typeof settings.range })}>{Object.entries(rangeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <span className="lx-hero-pill"><span className="lx-flag" aria-hidden="true" />QAR</span>
        <button type="button" className="lx-hero-pill" aria-label={t('language')} onClick={() => update({ language: t.lang === 'ar' ? 'en' : 'ar' })}><Globe />{t.lang === 'ar' ? 'AR' : 'EN'}<ChevronDown /></button>
      </div>
    </header>

    <section className="lx-kpis" aria-label={t('cashManagement')}>
      {kpiCards.map(k => <button type="button" key={k.key} className={`lx-kpi lx-kpi-${k.key}`} onClick={() => onSection(k.go)}>
        <span className="lx-kpi-head"><span className="lx-kpi-icon"><k.Icon /></span><span>{k.label}</span></span>
        <strong>{fmtTotal(k.balance)} <small>{k.currency}</small></strong>
        {k.showChange && pill(k.change)}
      </button>)}
    </section>

    <nav className="lx-tabs" aria-label={t('cashManagement')}>{tabs.map(({ id, label, Icon }) => <button key={id} type="button" className={section === id ? 'is-active' : ''} aria-current={section === id ? 'page' : undefined} onClick={() => onSection(id)}><Icon />{label}</button>)}<button type="button" onClick={() => navigate('/settings')}><Settings />{t('settings')}</button></nav>

    {section === 'accounts' && <>
      {data.owed.length > 0 && <p className="cm-owed-total" role="status">{t('youOweAmount')} {data.owed.map(o => `${fmtTotal(o.amount)} ${o.currency}`).join(' · ')}</p>}
      <div className="lx-acc-head">
        <h2><Layers />{clean(t('cashAccountsTab'))} ({data.rows.length + (data.loan.given > 0 ? 1 : 0)})</h2>
        <button type="button" className="lx-add" aria-label={t('cmQuickActions')} aria-expanded={quickOpen} onClick={() => setQuickOpen(v => !v)}><Plus /></button>
        <div className="lx-toggle"><button type="button" aria-label={t('cmCards')} aria-pressed={view === 'cards'} onClick={() => setView('cards')}><LayoutGrid /></button><button type="button" aria-label={t('cmList')} aria-pressed={view === 'list'} onClick={() => setView('list')}><List /></button></div>
      </div>
      {quickOpen && <CashQuickActions state={state} onSection={onSection} onAddAccount={onAddAccount} onAddCash={onAddCash} onTransfer={onTransfer} onCustody={onCustody} onNewLoan={onNewLoan} />}
      {searchOpen && <div className="lx-search-row"><label className="cm-search"><Search size={15} /><input data-update-passive type="search" value={query} onChange={e => setQuery(e.target.value)} aria-label={t('cmSearch')} placeholder={t('cmSearch')} /></label><button type="button" className={`cm-filter ${hasFilters ? 'is-active' : ''}`} onClick={() => setFiltersOpen(v => !v)} aria-expanded={filtersOpen} aria-label={t('cmFilter')}><Filter size={16} /></button></div>}
      {filtersOpen && <div className="cm-filters"><label>{t('cmAccountType')}<select data-update-passive value={type} onChange={e => setType(e.target.value)}><option value="all">{t('cmAllTypes')}</option>{Object.entries(typeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>{t('currency')}<select data-update-passive value={currency} onChange={e => setCurrency(e.target.value)}><option value="all">{t('cmAllCurrencies')}</option>{[...new Set(data.rows.map(r => r.account.currency))].map(c => <option key={c}>{c}</option>)}</select></label><label>{t('cmStatus')}<select data-update-passive value={status} onChange={e => setStatus(e.target.value)}><option value="all">{t('cmAllStatuses')}</option><option value="active">{t('cv2Active')}</option><option value="inactive">{t('cv2Inactive')}</option></select></label></div>}
      {!loaded && !data.rows.length ? <p className="cm-empty" role="status">{t('cmLoading')}</p> : !data.rows.length ? <div className="cm-empty"><Wallet size={25} /><h3>{t('noCashAccountsTitle')}</h3><p>{t('noCashAccountsDesc')}</p><button type="button" className="is-primary" onClick={onAddAccount}><Plus size={14} />{t('addFirstAccountBtn')}</button></div> : !visible.length ? <p className="cm-empty">{t('cmNoResults')}</p> : <div className={`lx-accounts ${view === 'list' ? 'cm-list-view lx-list-view' : ''}`}>{visible.map(row => {
        const { account: a } = row; const Icon = TYPE_ICONS[a.type]; const kind = kindOf(a.type);
        const share = row.share === null ? null : Math.max(0, Math.min(100, row.share));
        return <article key={a.id} className={`lx-acc lx-acc-${kind} ${a.status === 'inactive' ? 'is-inactive' : ''}`} aria-label={a.name}>
          <div className="lx-acc-top">
            <button type="button" className="lx-acc-open" aria-label={t('cmViewLedger')} onClick={() => onAccountAction(a, 'ledger')}>
              <span className="lx-acc-icon"><Icon /></span>
              <span className="lx-acc-id"><b>{a.name}</b><small>{[typeLabels[a.type], a.bankName && a.bankName !== a.name ? a.bankName : '', a.branch].filter(Boolean).join(' · ')}{a.status === 'inactive' && <em className="lx-tag">{t('cv2Inactive')}</em>}</small></span>
            </button>
            <CashAccountActions compact account={a} balance={row.balance} canTransfer={(state.cashAccounts || []).filter(a => a.status === 'active').length > 1} onAction={onAccountAction} onStatement={exportStatement} />
          </div>
          <div className="lx-acc-amount cm-balance"><strong className={row.balance < 0 ? 'cm-bad' : ''}>{fmtTotal(row.balance)} <small>{a.currency}</small></strong>{row.balance < 0 ? <small className="lx-owe cm-bad">{t('youOweAmount')} {fmtTotal(Math.abs(row.balance))} {a.currency}</small> : kind !== 'bank' && pill(row.change)}</div>
          {share !== null && <div className="lx-bar" aria-hidden="true"><span style={{ width: `${share}%` }} /></div>}
          <p className="lx-acc-meta"><span>{row.batches} {t('caBatches')}</span>{share !== null && <span>{t('cv2Share')} {Math.round(share)}%</span>}</p>
        </article>;
      })}</div>}
      <div className="lx-duo">
        {data.loan.given > 0 && !query && !hasFilters && <article className="lx-loan" aria-label={t('cmLoanPortfolio')}>
          <button type="button" className="lx-loan-open" aria-label={t('cashLoansTab')} onClick={() => onSection('loans')}>
            <span className="lx-loan-icon"><Coins /></span>
            <span className="lx-loan-id"><b>{t('cmLoanPortfolio')}</b><small>{t('kpiLoansOut')}</small></span>
          </button>
          <div className="lx-loan-amount"><strong>{fmtTotal(data.loan.remaining)} <small>{data.loan.currency}</small></strong>{pill(data.loan.change)}</div>
          <div className="lx-loan-foot">
            <span><FileText /><span><b>{activeLoans}</b><small>{t('cmActiveLoans')}</small></span></span>
            <span><span className="lx-ring" style={{ ['--p' as string]: `${Math.round(data.loan.percent)}` }} aria-hidden="true" /><span><b>{Math.round(data.loan.percent)}%</b><small>{t('kpiLoansRepaid')}</small></span></span>
          </div>
        </article>}
        <CashFlowCard state={state} now={now} range={range} rangeLabel={rangeLabels[range]} />
      </div>
      {smsPanel}
      <RecentActivityCard state={state} now={now} range={range} onSection={onSection} />
    </>}
  </div>;
}
