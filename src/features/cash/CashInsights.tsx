import { useMemo } from 'react';
import { ArrowDown, ArrowLeftRight, ArrowUp, Banknote, Check, ChevronRight, Clock3, FileText, HandCoins, Minus, Plus, ShieldCheck } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { fmtTotal, type TrackerState } from '@/lib/tracker-helpers';
import type { CashSection } from './CashOverview';
import { buildCashFlow } from './cash-flow-model';

interface Props {
  state: TrackerState;
  now: number;
  range: string;
  rangeLabel: string;
  onSection: (section: CashSection) => void;
}

interface ActionProps {
  state: TrackerState;
  onSection: (section: CashSection) => void;
  onAddAccount: () => void;
  onAddCash: () => void;
  onTransfer: () => void;
  onCustody: () => void;
  onNewLoan?: () => void;
}

/** The six shortcuts, laid out as one full-width strip above the accounts. */
export function CashQuickActions({ state, onSection, onAddAccount, onAddCash, onTransfer, onCustody, onNewLoan }: ActionProps) {
  const t = useT();
  const actions = [
    { key: 'account', label: t('addAccountBtn').replace(/^\+\s*/, ''), Icon: Plus, onClick: onAddAccount, tone: 'blue' },
    { key: 'cash', label: t('cmAddCash'), Icon: Banknote, onClick: onAddCash, tone: 'brand' },
    { key: 'transfer', label: t('transferLbl'), Icon: ArrowLeftRight, onClick: onTransfer, tone: 'purple' },
    { key: 'custody', label: t('kpiCustody'), Icon: ShieldCheck, onClick: onCustody, tone: 'gold' },
    { key: 'loan', label: t('newLoan').replace(/^\+\s*/, ''), Icon: HandCoins, onClick: onNewLoan || (() => onSection('loans')), tone: 'blue' },
    { key: 'statement', label: t('cmStatement'), Icon: FileText, onClick: () => onSection('statements'), tone: 'slate' },
  ];
  return <section className="ca-quick" aria-label={t('cmQuickActions')}>{actions.map(({ key, label, Icon, onClick, tone }) => <button key={key} type="button" className={`cm-tone-${tone}`} onClick={onClick} disabled={key === 'transfer' && (state.cashAccounts || []).filter(a => a.status === 'active').length < 2}><span className="ca-quick-icon"><Icon /></span><span>{label}</span></button>)}</section>;
}

/** Money in and out over the chosen period, as bars above and below the line. */
export function CashFlowCard({ state, now, range, rangeLabel }: Omit<Props, 'onSection'>) {
  const t = useT();
  const flow = useMemo(() => buildCashFlow(state, now, range), [state, now, range]);
  const max = Math.max(1, ...flow.bins.flatMap(b => [b.inflow, b.outflow]));
  const date = (ts: number) => new Date(ts).toLocaleDateString(t.lang === 'ar' ? 'ar-QA' : 'en-GB', { month: 'short', day: 'numeric' });
  return <section className="lx-card lx-flow" aria-label={t('cmCashFlow')}>
    <h2><ArrowLeftRight />{t('cmCashFlow')} <small>({rangeLabel})</small></h2>
    <div className="lx-flow-totals">
      <div><ArrowUp className="lx-up" /><span>{t('cmInflow')}<strong className="lx-good">+{fmtTotal(flow.inflow)} <small>QAR</small></strong></span></div>
      <div><ArrowDown className="lx-down" /><span>{t('cmOutflow')}<strong className="lx-bad">−{fmtTotal(flow.outflow)} <small>QAR</small></strong></span></div>
    </div>
    <svg className="lx-flow-chart" viewBox="0 0 300 150" role="img" aria-label={`${t('cmInflow')}: ${fmtTotal(flow.inflow)} QAR; ${t('cmOutflow')}: ${fmtTotal(flow.outflow)} QAR`}>
      {[15, 45, 75, 105, 135].map((y, i) => <g key={y}><line x1="40" x2="298" y1={y} y2={y} className={i === 2 ? 'lx-axis' : 'lx-grid'} /><text x="34" y={y + 3} textAnchor="end">{new Intl.NumberFormat(t.lang, { notation: 'compact', maximumFractionDigits: 1 }).format(max * (2 - i) / 2)}</text></g>)}
      {flow.bins.map((b, i) => { const x = 44 + i * 252 / flow.bins.length; const width = Math.max(1.5, 252 / flow.bins.length * .55); return <g key={b.ts}><title>{date(b.ts)}: +{fmtTotal(b.inflow)} / −{fmtTotal(b.outflow)} QAR</title><rect x={x} y={75 - b.inflow / max * 58} width={width} height={b.inflow / max * 58} rx="1" className="lx-bar-in" /><rect x={x} y="75" width={width} height={b.outflow / max * 58} rx="1" className="lx-bar-out" /></g>; })}
    </svg>
    <div className="lx-flow-dates">{[0, .33, .66, 1].map(part => <span key={part}>{date(flow.start + (flow.end - flow.start) * part)}</span>)}</div>
    {!flow.inflow && !flow.outflow && <p className="lx-none">{t('cmNoFlow')}</p>}
  </section>;
}

/** The latest movements across every account, newest first. */
export function RecentActivityCard({ state, now, range, onSection }: Omit<Props, 'rangeLabel'>) {
  const t = useT();
  const flow = useMemo(() => buildCashFlow(state, now, range), [state, now, range]);
  const date = (ts: number) => new Date(ts).toLocaleDateString(t.lang === 'ar' ? 'ar-QA' : 'en-GB', { month: 'short', day: 'numeric' });
  return <section className="lx-card lx-recent">
    <h2><Clock3 />{t('recentActivity')}<button type="button" onClick={() => onSection('flow')}>{t('viewAllNotifications')}<ChevronRight /></button></h2>
    {flow.recent.length ? flow.recent.map(e => {
      const a = flow.accounts.get(e.accountId);
      const transfer = e.type === 'transfer_out';
      const Icon = transfer ? ArrowLeftRight : e.type === 'loan_repayment' ? Check : e.direction === 'in' ? Plus : Minus;
      const label = transfer ? t('transferLbl') : e.type === 'loan_repayment' ? t('cmRepayment') : e.type === 'deposit' ? t('cmCashAdded') : t(e.type === 'opening' ? 'cmOpening' : e.direction === 'in' ? 'cmInflow' : 'cmOutflow');
      return <button type="button" className="lx-activity" key={e.id} onClick={() => onSection('flow')}><span className={`lx-activity-icon ${transfer ? 'is-transfer' : e.direction === 'in' ? 'is-in' : 'is-out'}`}><Icon /></span><span><b>{label}</b><small>{a?.name} · {date(e.ts)}, {new Date(e.ts).toLocaleTimeString(t.lang, { hour: '2-digit', minute: '2-digit', hour12: false })}</small></span><strong className={e.direction === 'in' ? 'lx-good' : 'lx-bad'}>{e.direction === 'in' ? '+' : '−'}{fmtTotal(e.amount)} <small>{e.currency}</small></strong></button>;
    }) : <p className="lx-none">{t('cmNoFlow')}</p>}
  </section>;
}
