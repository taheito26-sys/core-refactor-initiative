import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowUpRight, Banknote, ChevronLeft, ChevronRight, CreditCard, Landmark, ListFilter, RefreshCw, Search, Wallet, X } from 'lucide-react';
import '@/styles/bank-transactions.css';
import { useT } from '@/lib/i18n';
import type { CashAccount } from '@/lib/tracker-helpers';
import { officialBankName, smsLinkKey } from './links';
import { txAccountKey, txTab, txTitle, type BankTransaction, type TxTab } from './transactions';

interface Props {
  transactions: BankTransaction[];
  /** Cash accounts, to show each linked bank under the name the merchant gave it. */
  accounts: CashAccount[];
  onClose: () => void;
}

const monthKey = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

function TxIcon({ tx }: { tx: BankTransaction }) {
  if (tx.direction === 'in') return <span className="bt-icon is-in"><Wallet /></span>;
  if (tx.direction === 'out') {
    const Icon = tx.channel === 'card' ? CreditCard : tx.channel === 'cash' ? Banknote : ArrowUpRight;
    return <span className="bt-icon is-out"><Icon /></span>;
  }
  return <span className="bt-icon is-other"><RefreshCw /></span>;
}

export function BankTransactionsSheet({ transactions, accounts, onClose }: Props) {
  const t = useT();
  const locale = t.lang === 'ar' ? 'ar' : 'en';
  const [tab, setTab] = useState<TxTab>('income');
  const [month, setMonth] = useState<string>('all');
  const [account, setAccount] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [menu, setMenu] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const accountName = useMemo(() => {
    const names = new Map<string, string>();
    for (const a of accounts) if (a.smsLink) names.set(smsLinkKey(a.smsLink), a.name);
    return (tx: BankTransaction) => names.get(txAccountKey(tx)) ?? officialBankName(tx.sender);
  }, [accounts]);

  const accountOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const tx of transactions) if (!seen.has(txAccountKey(tx))) seen.set(txAccountKey(tx), accountName(tx));
    return [...seen.entries()];
  }, [transactions, accountName]);

  const q = query.trim().toLowerCase();
  const scoped = useMemo(() => transactions.filter((tx) => {
    if (account !== 'all' && txAccountKey(tx) !== account) return false;
    if (!q) return true;
    return [tx.counterparty, tx.reference, tx.body, tx.last4].some((v) => v && v.toLowerCase().includes(q));
  }), [transactions, account, q]);

  const months = useMemo(() => [...new Set(scoped.map((tx) => monthKey(tx.timestamp)))].sort().reverse(), [scoped]);
  const inMonth = useMemo(() => (month === 'all' ? scoped : scoped.filter((tx) => monthKey(tx.timestamp) === month)), [scoped, month]);
  const counts = useMemo(() => {
    const c: Record<TxTab, number> = { expenses: 0, income: 0, others: 0 };
    for (const tx of inMonth) c[txTab(tx)] += 1;
    return c;
  }, [inMonth]);
  const rows = useMemo(() => inMonth.filter((tx) => txTab(tx) === tab), [inMonth, tab]);
  const totals = useMemo(() => {
    const sums = new Map<string, number>();
    for (const tx of rows) sums.set(tx.currency || '—', (sums.get(tx.currency || '—') ?? 0) + tx.amount);
    return [...sums.entries()].map(([cur, n]) => `${cur} ${n.toLocaleString(locale, { maximumFractionDigits: 0 })}`).join(' · ');
  }, [rows, locale]);

  const monthLabel = (key: string) => key === 'all' ? t('btAllMonths') : new Date(`${key}-01T12:00:00`).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  const stepMonth = (dir: 1 | -1) => {
    const order = ['all', ...months];
    const at = order.indexOf(month);
    setMonth(order[Math.min(order.length - 1, Math.max(0, (at < 0 ? 0 : at) + dir))]);
  };

  const when = (ts: number) => {
    const d = new Date(ts);
    const now = new Date();
    const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: true });
    const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((startOf(now) - startOf(d)) / 86400000);
    if (days === 0) return `${t('btToday')}, ${time}`;
    if (days === 1) return `${t('btYesterday')}, ${time}`;
    const wk = d.toLocaleDateString(locale, { weekday: 'short' });
    const mon = d.toLocaleDateString(locale, { month: 'short' }).toUpperCase();
    return `${wk}, ${String(d.getDate()).padStart(2, '0')}-${mon}`;
  };
  const amountText = (tx: BankTransaction) => `${tx.currency === 'QAR' ? 'QR' : tx.currency} ${tx.amount.toLocaleString(locale, { maximumFractionDigits: 2 })}`;
  const channelLabel = (tx: BankTransaction) => ({ transfer: t('btTransfer'), card: t('btCard'), cash: t('btCash'), other: t('btOtherChannel') }[tx.channel]);
  const directionLabel = (tx: BankTransaction) => (tx.direction === 'in' ? t('btMoneyIn') : tx.direction === 'out' ? t('btMoneyOut') : t('btUnclear'));

  const open = openId ? transactions.find((tx) => tx.id === openId) ?? null : null;

  const content = open ? (
    <div className="bt-root" dir={t.isRTL ? 'rtl' : 'ltr'} role="dialog" aria-label={t('btDetails')}>
      <header className="bt-bar">
        <button type="button" className="bt-round" aria-label={t('btBack')} onClick={() => setOpenId(null)}><ArrowLeft /></button>
        <h2>{t('btDetails')}</h2>
      </header>
      <div className="bt-scroll">
        <section className="bt-hero">
          <TxIcon tx={open} />
          <p className="bt-hero-name">{txTitle(open)}</p>
          <p className={`bt-hero-amount ${open.direction === 'in' ? 'is-in' : open.direction === 'out' ? 'is-out' : ''}`} dir="ltr">
            {open.direction === 'in' ? '+' : open.direction === 'out' ? '−' : ''}{amountText(open)}
          </p>
          <p className="bt-hero-when">{new Date(open.timestamp).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</p>
        </section>
        <dl className="bt-facts">
          <div><dt>{t('btType')}</dt><dd>{directionLabel(open)} · {channelLabel(open)}</dd></div>
          {open.counterparty && <div><dt>{t('btNameLabel')}</dt><dd>{open.counterparty}</dd></div>}
          <div><dt>{t('btAccount')}</dt><dd>{accountName(open)}{open.last4 ? ` · ••${open.last4}` : ''}</dd></div>
          <div><dt>{t('btDateTime')}</dt><dd dir="ltr">{new Date(open.timestamp).toLocaleString(locale)}</dd></div>
          {open.balanceAfter != null && <div><dt>{t('btBalanceAfter')}</dt><dd dir="ltr">{open.currency} {open.balanceAfter.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</dd></div>}
          {open.reference && <div><dt>{t('btReference')}</dt><dd dir="ltr">{open.reference}</dd></div>}
        </dl>
        <section className="bt-message">
          <h3>{t('btMessage')}</h3>
          <p>{open.body}</p>
        </section>
      </div>
    </div>
  ) : (
    <div className="bt-root" dir={t.isRTL ? 'rtl' : 'ltr'} role="dialog" aria-label={t('btTitle')}>
      <header className="bt-bar">
        <button type="button" className="bt-round" aria-label={t('btBack')} onClick={onClose}><ArrowLeft /></button>
        {searching ? (
          <label className="bt-search">
            <Search aria-hidden="true" />
            <input autoFocus type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('btSearchHint')} aria-label={t('btSearch')} />
          </label>
        ) : (
          <div className="bt-month">
            <button type="button" aria-label={t('btPrevMonth')} onClick={() => stepMonth(1)}>{t.isRTL ? <ChevronRight /> : <ChevronLeft />}</button>
            <strong>{monthLabel(month)}</strong>
            <button type="button" aria-label={t('btNextMonth')} onClick={() => stepMonth(-1)}>{t.isRTL ? <ChevronLeft /> : <ChevronRight />}</button>
          </div>
        )}
        <div className="bt-tools">
          {accountOptions.length > 1 && (
            <div className="bt-menu-wrap">
              <button type="button" className="bt-round" aria-label={t('btFilter')} aria-pressed={account !== 'all'} onClick={() => setMenu((v) => !v)}><ListFilter /></button>
              {menu && (
                <>
                  <div className="bt-scrim" onClick={() => setMenu(false)} />
                  <ul className="bt-menu" role="menu">
                    {[['all', t('btAllAccounts')] as const, ...accountOptions].map(([key, label]) => (
                      <li key={key}><button type="button" role="menuitemradio" aria-checked={account === key} className={account === key ? 'is-on' : ''} onClick={() => { setAccount(key); setMenu(false); }}>{label}</button></li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
          <button type="button" className="bt-round" aria-label={t('btSearch')} aria-pressed={searching} onClick={() => { setSearching((v) => !v); if (searching) setQuery(''); }}>{searching ? <X /> : <Search />}</button>
        </div>
      </header>

      <nav className="bt-tabs" role="tablist">
        {([['expenses', t('btExpenses')], ['income', t('btIncome')], ['others', t('btOthers')]] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}>
            {label}{counts[id] > 0 && <span className="bt-count">{counts[id]}</span>}
          </button>
        ))}
      </nav>

      <div className="bt-scroll">
        <p className="bt-total"><b>{monthLabel(month)}</b>{totals && <span dir="ltr"> ({totals})</span>}</p>
        {rows.length === 0 ? (
          <p className="bt-empty">{t('btEmpty')}</p>
        ) : (
          <ul className="bt-list">
            {rows.map((tx) => (
              <li key={tx.id}>
                <button type="button" className="bt-row" onClick={() => setOpenId(tx.id)}>
                  <TxIcon tx={tx} />
                  <span className="bt-row-main">
                    <b>{txTitle(tx)}</b>
                    <small>{when(tx.timestamp)}</small>
                  </span>
                  <span className="bt-row-side">
                    <b dir="ltr">{amountText(tx)}</b>
                    <small><Landmark aria-hidden="true" />{tx.last4 || accountName(tx)}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
