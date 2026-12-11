import {
  ArrowDownLeft,
  ArrowUpRight,
  HandCoins,
  Landmark,
  ShieldCheck,
  Wallet,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { ModernSelect } from '@/components/shared/ModernSelect';
import { useT } from '@/lib/i18n';
import {
  fmtTotal,
  getAccountBalance,
  type CashAccountType,
  type TrackerState,
} from '@/lib/tracker-helpers';
import { eligibleDefaultAccounts, type DefaultCashAccountKind } from './default-accounts';

interface Props {
  state: TrackerState;
  baseFiat: 'QAR' | 'EGP';
  onChange: (kind: DefaultCashAccountKind, accountId: string) => void;
}

const TYPE_ICONS: Record<CashAccountType, LucideIcon> = {
  hand: Wallet,
  bank: Landmark,
  vault: ShieldCheck,
  merchant_custody: HandCoins,
};

export function DefaultCashAccountsCard({ state, baseFiat, onChange }: Props) {
  const t = useT();
  const accounts = eligibleDefaultAccounts(state, baseFiat);
  const typeLabels: Record<CashAccountType, string> = {
    hand: t('inHandLbl'),
    bank: t('banksLbl'),
    vault: t('vaultLbl'),
    merchant_custody: t('kpiCustody'),
  };
  const rows: {
    kind: DefaultCashAccountKind;
    label: string;
    value: string;
    flow: string;
    caption: string;
    tone: 'in' | 'out';
    FlowIcon: LucideIcon;
  }[] = [
    {
      kind: 'sale',
      label: t('defaultSaleAccountLbl'),
      value: state.defaultSaleCashAccountId || '',
      flow: t('defaultSaleFlow'),
      caption: t('defaultSaleCaption'),
      tone: 'in',
      FlowIcon: ArrowDownLeft,
    },
    {
      kind: 'stock',
      label: t('defaultStockAccountLbl'),
      value: state.defaultStockCashAccountId || '',
      flow: t('defaultStockFlow'),
      caption: t('defaultStockCaption'),
      tone: 'out',
      FlowIcon: ArrowUpRight,
    },
  ];
  const configured = rows.filter(row => accounts.some(a => a.id === row.value)).length;

  return (
    <section className="dc-card" aria-label={t('defaultCashAccountsTitle')}>
      <header className="dc-head">
        <div className="dc-heading">
          <span className="dc-icon"><Zap size={18} /></span>
          <div>
            <span className="dc-kicker">{t('defaultAutomationLbl')}</span>
            <h2>{t('defaultCashAccountsTitle')}</h2>
          </div>
        </div>
        <span className={`dc-status ${configured ? 'is-on' : ''}`}>
          <i aria-hidden="true" />
          {configured === 2
            ? t('defaultAutomationReady')
            : configured === 1
              ? t('defaultAutomationPartial').replace('{0}', '1')
              : t('defaultAutomationOff')}
        </span>
      </header>
      <p className="dc-desc">{t('defaultCashAccountsDesc')}</p>

      <div className="dc-rules">
        {rows.map(({ kind, label, value, flow, caption, tone, FlowIcon }) => {
          const account = accounts.find(a => a.id === value);
          const AccountIcon = account ? TYPE_ICONS[account.type] : Wallet;
          const balance = account ? getAccountBalance(account.id, state.cashLedger || []) : 0;
          return (
            <article key={kind} className={`dc-rule dc-rule-${tone} ${account ? 'is-on' : ''}`}>
              <div className="dc-rule-head">
                <span className="dc-flow-icon"><FlowIcon size={17} /></span>
                <div className="dc-rule-title">
                  <small>{flow}</small>
                  <h3>{label}</h3>
                </div>
                <span className="dc-rule-state">{account ? t('defaultOn') : t('defaultOff')}</span>
              </div>

              <div className={`dc-picker ${account ? 'has-account' : ''}`}>
                <span className="dc-picker-icon"><AccountIcon size={18} /></span>
                <ModernSelect
                  value={account?.id || ''}
                  onChange={e => onChange(kind, e.target.value)}
                  ariaLabel={label}
                  disabled={accounts.length === 0}
                  className="dc-select"
                  placeholder={t('defaultAccountNone')}
                >
                  <option value="">{t('defaultAccountNone')}</option>
                  {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </ModernSelect>
              </div>
              <div className="dc-account-meta">
                {account
                  ? <><span>{typeLabels[account.type]}</span><span>{fmtTotal(balance)} {account.currency}</span></>
                  : <span>{accounts.length === 0 ? t('defaultAccountAddHint').replace('{0}', baseFiat) : t('defaultAccountPickHint')}</span>}
              </div>
              <p className="dc-caption">{caption}</p>
            </article>
          );
        })}
      </div>

      <footer className="dc-foot">
        <ShieldCheck size={13} />
        <span>{t('defaultAccountInactiveHint').replace('{0}', baseFiat)}</span>
      </footer>
    </section>
  );
}
