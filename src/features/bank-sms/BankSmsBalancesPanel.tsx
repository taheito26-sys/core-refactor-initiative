import { useEffect, useMemo, useState } from 'react';
import { Landmark, Link2Off, ListOrdered, Plus, RefreshCw, Search, Smartphone } from 'lucide-react';
import '@/styles/cash-lux.css';
import { useAuth } from '@/features/auth/auth-context';
import { useT } from '@/lib/i18n';
import type { CashAccount } from '@/lib/tracker-helpers';
import { useBankSmsBalances } from './useBankSmsBalances';
import { BankTransactionsSheet } from './BankTransactionsSheet';
import { officialBankName, smsLinkKey, unlinkedCandidates } from './links';
import type { ParsedBalance } from './parser';
import type { BankTransaction } from './transactions';

/** Currencies a cash account can hold. */
const LINKABLE_CURRENCIES = new Set(['QAR', 'USDT', 'USD', 'EGP']);

export type SmsLinkTarget = { kind: 'new' } | { kind: 'existing'; accountId: string };

interface Props {
  accounts: CashAccount[];
  balances: Map<string, number>;
  onLink: (sms: ParsedBalance, target: SmsLinkTarget) => void;
  onUnlink: (accountId: string) => void;
  onRead?: (data: { owner: string; balances: ParsedBalance[]; transactions: BankTransaction[] }) => void;
}

/**
 * Android-only. Lists the banks found in SMS so the merchant can link each one
 * to a cash account; after that only linked banks are read and their SMS
 * balance drives the account. Renders nothing elsewhere.
 */
export function BankSmsBalancesPanel(props: Props) {
  const { userId } = useAuth();
  return userId ? <AccountSmsPanel key={userId} userId={userId} {...props} /> : null;
}

function AccountSmsPanel({ userId, accounts, balances, onLink, onUnlink, onRead }: Props & { userId: string }) {
  const t = useT();
  const linked = accounts.filter((a) => a.smsLink);
  const senders = useMemo(() => linked.map((a) => a.smsLink!.sender), [linked]);
  const sms = useBankSmsBalances(userId, senders);
  const [showTransactions, setShowTransactions] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [target, setTarget] = useState<string>('new');

  const latestByKey = useMemo(() => {
    const map = new Map<string, ParsedBalance>();
    for (const b of sms.balances) {
      const key = smsLinkKey(b);
      const seen = map.get(key);
      if (!seen || b.smsTimestamp > seen.smsTimestamp) map.set(key, b);
    }
    return map;
  }, [sms.balances]);
  const candidates = useMemo(
    () => unlinkedCandidates(sms.balances, accounts, sms.ignored).filter((c) => LINKABLE_CURRENCIES.has(c.currency)),
    [sms.balances, accounts, sms.ignored],
  );

  useEffect(() => {
    onRead?.({ owner: userId, balances: sms.balances, transactions: sms.transactions });
  }, [userId, sms.balances, sms.transactions, onRead]);

  if (!sms.supported) return null;
  const locale = t.lang === 'ar' ? 'ar' : 'en';
  const money = (n: number, cur: string) => `${n.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
  const label = (b: Pick<ParsedBalance, 'sender'>) => officialBankName(b.sender);

  const confirm = (c: ParsedBalance) => {
    onLink(c, target === 'new' ? { kind: 'new' } : { kind: 'existing', accountId: target });
    setAdding(null);
    setTarget('new');
  };

  return (
    <section className="lx-sms" aria-label={t('smsBalTitle')}>
      <div className="lx-sms-head">
        <span className="lx-sms-icon"><Smartphone /></span>
        <div className="lx-sms-title">
          <h3>{t('smsBalTitle')}</h3>
          {sms.permission === 'granted' && linked.length > 0 && <small>{t('lxSmsLatest').replace('{n}', String(linked.length))}</small>}
        </div>
        {sms.permission === 'granted' && linked.length > 0 && (
          <button type="button" className="lx-sms-refresh" onClick={() => setShowTransactions(true)}>
            <ListOrdered />{t('btOpen')}{sms.transactions.length > 0 ? ` (${sms.transactions.length})` : ''}
          </button>
        )}
        {sms.permission === 'granted' && linked.length > 0 && (
          <button type="button" className="lx-sms-refresh" onClick={() => void sms.sync()} disabled={sms.syncing}>
            <RefreshCw className={sms.syncing ? 'animate-spin' : ''} />{t('smsBalRefresh')}
          </button>
        )}
      </div>

      {sms.permission === 'denied' ? (
        <p className="lx-sms-note">{t('smsBalDenied')}</p>
      ) : sms.permission !== 'granted' ? (
        <div className="lx-sms-body">
          <p className="lx-sms-note">{t('smsBalEnableDesc')}</p>
          <button type="button" className="lx-sms-primary" onClick={() => void sms.requestAccess()}>{t('smsBalEnable')}</button>
        </div>
      ) : (
        <div className="lx-sms-body">
          {linked.length > 0 && (
            <ul className="lx-sms-list">
              {linked.map((a) => {
                const link = a.smsLink!;
                const last = latestByKey.get(smsLinkKey(link));
                return (
                  <li key={a.id} className="lx-sms-row">
                    <span className="lx-sms-bank"><Landmark /></span>
                    <span className="lx-sms-id">
                      <b>{a.name}</b>
                      <small>{[a.name !== label(link) ? label(link) : '', last ? `${t('smsBalAsOf')} ${new Date(last.smsTimestamp).toLocaleString(locale)}` : ''].filter(Boolean).join(' · ')}</small>
                    </span>
                    <strong dir="ltr">{money(last?.balance ?? balances.get(a.id) ?? 0, a.currency)}</strong>
                    <button type="button" className="lx-sms-unlink" aria-label={`${t('smsUnlink')} · ${a.name}`} title={t('smsUnlink')} onClick={() => onUnlink(a.id)}><Link2Off /></button>
                  </li>
                );
              })}
            </ul>
          )}

          {candidates.length > 0 && (
            <div className="lx-sms-found">
              <p>{t('smsFoundTitle')}</p>
              <ul className="lx-sms-list">
                {candidates.map((c) => {
                  const key = smsLinkKey(c);
                  const options = accounts.filter((a) => a.status === 'active' && a.type === 'bank' && !a.smsLink && a.currency === c.currency);
                  return (
                    <li key={key} className="lx-sms-row lx-sms-candidate">
                      <span className="lx-sms-bank"><Landmark /></span>
                      <span className="lx-sms-id">
                        <b>{label(c)}</b>
                        <small dir="ltr">{money(c.balance, c.currency)} · {new Date(c.smsTimestamp).toLocaleDateString(locale)}</small>
                      </span>
                      {adding !== key && (
                        <span className="lx-sms-actions">
                          <button type="button" className="lx-sms-primary" onClick={() => { setAdding(key); setTarget('new'); }}><Plus />{t('smsAddToCash')}</button>
                          <button type="button" className="lx-sms-ghost" onClick={() => sms.ignore(key)}>{t('smsIgnore')}</button>
                        </span>
                      )}
                      {adding === key && (
                        <div className="lx-sms-link">
                          <label>
                            {t('smsLinkTo')}
                            <select value={target} onChange={(e) => setTarget(e.target.value)}>
                              <option value="new">{t('smsNewAccount')}: {label(c)}</option>
                              {options.map((a) => <option key={a.id} value={a.id}>{a.name} · {money(balances.get(a.id) ?? 0, a.currency)}</option>)}
                            </select>
                          </label>
                          <p>{t('smsLinkExplain')}</p>
                          <span className="lx-sms-actions">
                            <button type="button" className="lx-sms-primary" onClick={() => confirm(c)}>{t('smsLinkConfirm')}</button>
                            <button type="button" className="lx-sms-ghost" onClick={() => setAdding(null)}>{t('cancel')}</button>
                          </span>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {linked.length === 0 && candidates.length === 0 && (
            <p className="lx-sms-note">{sms.syncing ? t('smsSearching') : t('smsNoBanksFound')}</p>
          )}

          <div className="lx-sms-foot">
            <span>{t('smsOnlyLinkedNote')}</span>
            <button type="button" className="lx-sms-ghost" onClick={() => void sms.discover()} disabled={sms.syncing}><Search />{t('smsFindBanks')}</button>
          </div>
        </div>
      )}
      {showTransactions && <BankTransactionsSheet transactions={sms.transactions} accounts={accounts} onClose={() => setShowTransactions(false)} />}
    </section>
  );
}
