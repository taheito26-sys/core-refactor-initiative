import { Package, Wallet, Zap } from 'lucide-react';
import { ModernSelect } from '@/components/shared/ModernSelect';
import { useT } from '@/lib/i18n';
import { fmtTotal, getAccountBalance, type TrackerState } from '@/lib/tracker-helpers';
import { eligibleDefaultAccounts, type DefaultCashAccountKind } from './default-accounts';

interface Props {
  state: TrackerState;
  baseFiat: 'QAR' | 'EGP';
  onChange: (kind: DefaultCashAccountKind, accountId: string) => void;
}

export function DefaultCashAccountsCard({ state, baseFiat, onChange }: Props) {
  const t = useT();
  const accounts = eligibleDefaultAccounts(state, baseFiat);
  const rows: { kind: DefaultCashAccountKind; label: string; value: string; Icon: typeof Wallet }[] = [
    { kind: 'sale', label: t('defaultSaleAccountLbl'), value: state.defaultSaleCashAccountId || '', Icon: Wallet },
    { kind: 'stock', label: t('defaultStockAccountLbl'), value: state.defaultStockCashAccountId || '', Icon: Package },
  ];

  return (
    <section className="dc-card" aria-label={t('defaultCashAccountsTitle')}>
      <header className="dc-head">
        <span className="dc-icon"><Zap size={17} /></span>
        <div>
          <h2>{t('defaultCashAccountsTitle')}</h2>
          <p>{t('defaultCashAccountsDesc')}</p>
        </div>
      </header>
      <div className="dc-grid">
        {rows.map(({ kind, label, value, Icon }) => (
          <label key={kind} className="dc-field">
            <span className="dc-label"><Icon size={14} />{label}</span>
            <ModernSelect value={value} onChange={e => onChange(kind, e.target.value)}>
              <option value="">{t('defaultAccountNone')}</option>
              {accounts.map(a => (
                <option key={a.id} value={a.id}>
                  {a.name} · {fmtTotal(getAccountBalance(a.id, state.cashLedger || []))} {a.currency}
                </option>
              ))}
            </ModernSelect>
          </label>
        ))}
      </div>
      <p className="dc-hint">{t('defaultAccountInactiveHint').replace('{0}', baseFiat)}</p>
    </section>
  );
}
