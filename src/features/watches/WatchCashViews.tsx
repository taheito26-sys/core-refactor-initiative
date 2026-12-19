import { useState } from 'react';
import { Link2 } from 'lucide-react';
import {
  ALL_CURRENCIES, CATEGORY_NAMES, convert, flowsBy, MAIN_CURRENCIES, money, rateBetween, type CashOverview,
} from './watch-cash';
import { field, type Tr } from './WatchCashForms';

type View = { data: CashOverview; t: Tr; ar: boolean };

const category = (c: string | null | undefined, t: Tr) => (c && CATEGORY_NAMES[c] ? t(...CATEGORY_NAMES[c]) : '');

export function ActivityView({ data, t, ar }: View) {
  const [account, setAccount] = useState('');
  const [cat, setCat] = useState('');
  const [link, setLink] = useState('');
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const watches = new Map(data.watches.map((w) => [w.id, w.label]));
  const deals = new Map(data.deals.map((d) => [d.id, d]));
  const contacts = new Map(data.contacts.map((c) => [c.id, c.name]));
  const rows = data.entries.filter((e) => {
    if (account && e.accountId !== account) return false;
    if (cat && e.category !== cat) return false;
    if (link === 'watch' && !e.watchId) return false;
    if (link === 'deal' && !e.dealId) return false;
    if (link === 'contact' && !e.contactId) return false;
    if (link === 'none' && (e.watchId || e.dealId || e.contactId)) return false;
    return true;
  });
  return (
    <section className="ch-card watch-panel grid gap-2" data-testid="cash-activity">
      <div className="grid grid-cols-3 gap-2">
        <select aria-label={t('Filter account', 'تصفية الحساب')} className={field} value={account} onChange={(e) => setAccount(e.target.value)}>
          <option value="">{t('All accounts', 'كل الحسابات')}</option>
          {data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <select aria-label={t('Filter category', 'تصفية التصنيف')} className={field} value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">{t('All categories', 'كل التصنيفات')}</option>
          {Object.keys(CATEGORY_NAMES).map((c) => <option key={c} value={c}>{category(c, t)}</option>)}
        </select>
        <select aria-label={t('Filter link', 'تصفية الارتباط')} className={field} value={link} onChange={(e) => setLink(e.target.value)}>
          <option value="">{t('Any link', 'أي ارتباط')}</option>
          <option value="watch">{t('Linked to a watch', 'مرتبط بساعة')}</option>
          <option value="deal">{t('Linked to a deal', 'مرتبط بصفقة')}</option>
          <option value="contact">{t('Linked to a contact', 'مرتبط بجهة')}</option>
          <option value="none">{t('Not linked', 'غير مرتبط')}</option>
        </select>
      </div>
      {rows.length === 0 && <p>{t('Nothing here.', 'لا توجد حركات.')}</p>}
      {rows.map((e) => {
        const deal = e.dealId ? deals.get(e.dealId) : undefined;
        const chips = [
          category(e.category, t),
          e.watchId ? watches.get(e.watchId) ?? deal?.label : '',
          deal ? (deal.side === 'sell' ? t('Sale', 'بيع') : t('Purchase', 'شراء')) + ' · ' + deal.party : '',
          e.contactId ? contacts.get(e.contactId) : '',
        ].filter(Boolean) as string[];
        const contra = e.contraAccountId ? accounts.get(e.contraAccountId)?.name : '';
        return (
          <div key={e.id} className="flex flex-wrap items-start justify-between gap-2 border-b py-2 last:border-0">
            <span className="min-w-0">
              <b>{accounts.get(e.accountId)?.name ?? e.accountId}{contra ? ' ⇄ ' + contra : ''}</b>
              <br />
              <small>{new Date(e.ts).toLocaleString(ar ? 'ar-QA' : 'en-GB', { timeZone: 'Asia/Qatar' })}{e.note ? ' · ' + e.note : ''}</small>
              {chips.length > 0 && (
                <span className="mt-1 flex flex-wrap gap-1">
                  {chips.map((c, i) => <small key={i} className="rounded-full border px-2 py-0.5"><Link2 size={11} className="inline" /> {c}</small>)}
                </span>
              )}
            </span>
            <b dir="ltr" className={e.direction === 'in' ? 'text-emerald-700' : 'text-destructive'}>
              {e.direction === 'in' ? '+' : '−'}{money(e.amount)} {e.currency}
            </b>
          </div>
        );
      })}
    </section>
  );
}

export function LinkedView({ data, t, base }: View & { base: string }) {
  const [mode, setMode] = useState<'watch' | 'contact' | 'open'>('watch');
  const watches = new Map(data.watches.map((w) => [w.id, w.label]));
  const contacts = new Map(data.contacts.map((c) => [c.id, c.name]));
  const byWatch = flowsBy(data.flows, 'watchId', base, data.rates);
  const byContact = flowsBy(data.flows, 'contactId', base, data.rates);
  const open = data.deals.filter((d) => d.totalQar - d.paidQar > 0.005);
  const list = mode === 'watch' ? byWatch : byContact;
  const names = mode === 'watch' ? watches : contacts;
  const tabs: ['watch' | 'contact' | 'open', string][] = [['watch', t('Watches', 'الساعات')], ['contact', t('Customers and suppliers', 'العملاء والموردون')], ['open', t('Open balances', 'أرصدة مفتوحة')]];
  return (
    <section className="ch-card watch-panel grid gap-2" data-testid="cash-linked">
      <div className="cs-tabs">
        {tabs.map(([key, label]) => <button key={key} type="button" className={'cs-tab' + (mode === key ? ' on' : '')} onClick={() => setMode(key)}>{label}</button>)}
      </div>
      {mode !== 'open' && list.length === 0 && <p>{t('No cash is linked yet. Link entries to a watch or contact when you add them.', 'لا يوجد نقد مرتبط بعد. اربط الحركات بساعة أو جهة عند إضافتها.')}</p>}
      {mode !== 'open' && list.map((r) => (
        <div key={r.id} className="grid gap-1 border-b pb-2 last:border-0">
          <div className="flex justify-between gap-2"><b>{names.get(r.id) ?? '—'}</b><b dir="ltr" className={r.net >= 0 ? 'text-emerald-700' : 'text-destructive'}>{r.net >= 0 ? '+' : '−'}{money(Math.abs(r.net))} {base}</b></div>
          <small>{t('In', 'وارد')} <bdi dir="ltr">{money(r.inflow)}</bdi> · {t('Out', 'صادر')} <bdi dir="ltr">{money(r.outflow)}</bdi>{r.unpriced ? ' · ' + t('some currencies have no rate', 'بعض العملات بلا سعر') : ''}</small>
        </div>
      ))}
      {mode === 'open' && open.length === 0 && <p>{t('No open balances.', 'لا توجد أرصدة مفتوحة.')}</p>}
      {mode === 'open' && open.map((d) => {
        const left = d.totalQar - d.paidQar;
        const v = convert(left, 'QAR', base, data.rates);
        return (
          <div key={d.id} className="flex flex-wrap justify-between gap-2 border-b pb-2 last:border-0">
            <span><b>{d.label}</b><br /><small>{d.side === 'sell' ? t('Customer owes you', 'العميل مدين لك') : t('You owe supplier', 'أنت مدين للمورد')} · {d.party}</small></span>
            <span className="text-end"><b dir="ltr" className={d.side === 'sell' ? 'text-emerald-700' : 'text-destructive'}>{money(left)} QAR</b>{base !== 'QAR' && v !== null && <><br /><small dir="ltr">≈ {money(v)} {base}</small></>}</span>
          </div>
        );
      })}
    </section>
  );
}

export function RatesView({ data, t }: Pick<View, 'data' | 't'>) {
  const used = new Set<string>([...MAIN_CURRENCIES, ...data.accounts.map((a) => a.currency), ...Object.keys(data.rates)]);
  const shown = ALL_CURRENCIES.filter((c) => c !== 'QAR' && used.has(c));
  return (
    <section className="ch-card watch-panel grid gap-3" data-testid="cash-rates">
      <div className="grid gap-2">
        <strong>{t('Your rates against QAR', 'أسعارك مقابل الريال')}</strong>
        {shown.map((c) => {
          const r = data.rates[c];
          return (
            <div key={c} className="flex flex-wrap justify-between gap-2 border-b pb-2 last:border-0">
              <b>1 {c}</b>
              {r ? <span dir="ltr"><b>{money(r.qarPerUnit, 6)} QAR</b> <small>· {new Date(r.updatedAt).toLocaleDateString('en-GB', { timeZone: 'Asia/Qatar' })}</small></span> : <small className="text-destructive">{t('Not set', 'غير محدد')}</small>}
            </div>
          );
        })}
      </div>
      <div className="grid gap-1">
        <strong>{t('Between your main currencies', 'بين عملاتك الرئيسية')}</strong>
        {MAIN_CURRENCIES.flatMap((a) => MAIN_CURRENCIES.filter((b) => b !== a).map((b) => ({ a, b }))).map(({ a, b }) => {
          const r = rateBetween(a, b, data.rates);
          return <small key={a + b} dir="ltr">1 {a} = {r === null ? '—' : money(r, 6)} {b}</small>;
        })}
      </div>
    </section>
  );
}

export function AccountsView({ data, t }: Pick<View, 'data' | 't'>) {
  const typeName = (type: string) => (type === 'bank' ? t('Bank', 'بنك') : type === 'vault' ? t('Vault', 'خزنة') : t('Cash', 'نقد'));
  return (
    <section className="ch-card watch-panel grid gap-2">
      {data.accounts.length === 0 && <p>{t('No accounts yet. Add one below.', 'لا توجد حسابات بعد. أضف حساباً بالأسفل.')}</p>}
      {data.accounts.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 last:border-0">
          <span><b>{a.name}</b><br /><small>{typeName(a.type)} · {a.currency}{a.held > 0 ? ` · ${t('held', 'محجوز')} ${money(a.held)}` : ''}</small></span>
          <b dir="ltr">{money(a.balance)}</b>
        </div>
      ))}
    </section>
  );
}
