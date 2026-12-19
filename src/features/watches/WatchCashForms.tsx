import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import {
  addCashAccount, ALL_CURRENCIES, CATEGORY_NAMES, EXPENSE_CATEGORIES, INCOME_CATEGORIES, money, moveUsdtStock, parseAmount,
  rateBetween, recordCash, setCashRate, transferCash, usdtCost, type CashAccountRow, type CashOverview,
} from './watch-cash';

export const field = 'w-full min-w-0 rounded-md border bg-background px-2 py-2 text-foreground';
export type Tr = (en: string, arabic: string) => string;

/** One submission at a time. The operation id is kept until the server accepts it, so a retry can never post twice. */
export function useSubmit(done: () => Promise<void>) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ key: string; op: string }>();
  return {
    busy,
    async run(payload: unknown, send: (op: string) => Promise<unknown>, success: string) {
      if (busy) return false;
      const key = JSON.stringify(payload);
      if (pending.current?.key !== key) pending.current = { key, op: crypto.randomUUID() };
      setBusy(true);
      try {
        await send(pending.current.op);
        pending.current = undefined;
        await done();
        toast({ title: success });
        return true;
      } catch (e) {
        toast({ variant: 'destructive', title: e instanceof Error ? e.message : 'Could not save' });
        return false;
      } finally {
        setBusy(false);
      }
    },
  };
}

export function Panel({ icon, title, children, open }: { icon: ReactNode; title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="ch-card watch-panel" open={open}>
      <summary>
        {icon}
        {title}
        <Plus size={17} />
      </summary>
      <div className="grid gap-3 p-1 pt-3">{children}</div>
    </details>
  );
}

const accountLabel = (a: CashAccountRow) => `${a.name} · ${a.currency} · ${money(a.balance)}`;
const fail = (submit: ReturnType<typeof useSubmit>, message: string) =>
  void submit.run(null, async () => { throw new Error(message); }, '');

type Props = { data: CashOverview; t: Tr; refresh: () => Promise<void> };

export function MoveForm({ data, t, refresh }: Props) {
  const submit = useSubmit(refresh);
  const [f, setF] = useState({ account: '', kind: 'deposit' as 'deposit' | 'withdrawal', amount: '', note: '', category: '', watch: '', deal: '', contact: '' });
  const categories = f.kind === 'deposit' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  async function go(e: FormEvent) {
    e.preventDefault();
    const amount = parseAmount(f.amount);
    if (!f.account || !amount) return fail(submit, t('Choose an account and a valid amount', 'اختر حساباً ومبلغاً صحيحاً'));
    const ok = await submit.run(f, (op) => recordCash(op, f.account, f.kind, amount, f.note, f), f.kind === 'deposit' ? t('Cash added', 'تمت إضافة الرصيد') : t('Cash withdrawn', 'تم السحب'));
    if (ok) setF({ ...f, amount: '', note: '', category: '', watch: '', deal: '', contact: '' });
  }
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  return (
    <form className="grid gap-3" onSubmit={go}>
      <select aria-label={t('Account', 'الحساب')} className={field} value={f.account} onChange={(e) => set({ account: e.target.value })} required>
        <option value="">{t('Choose account', 'اختر الحساب')}</option>
        {data.accounts.map((a) => <option key={a.id} value={a.id}>{accountLabel(a)}</option>)}
      </select>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant={f.kind === 'deposit' ? 'default' : 'outline'} onClick={() => set({ kind: 'deposit', category: '' })}><ArrowDownToLine size={16} /> {t('Money in', 'إيداع')}</Button>
        <Button type="button" variant={f.kind === 'withdrawal' ? 'default' : 'outline'} onClick={() => set({ kind: 'withdrawal', category: '' })}><ArrowUpFromLine size={16} /> {t('Money out', 'سحب')}</Button>
      </div>
      <input aria-label={t('Amount', 'المبلغ')} className={field} inputMode="decimal" placeholder={t('Amount', 'المبلغ')} value={f.amount} onChange={(e) => set({ amount: e.target.value })} required />
      <select aria-label={t('Category', 'التصنيف')} className={field} value={f.category} onChange={(e) => set({ category: e.target.value })}>
        <option value="">{t('Category (optional)', 'التصنيف (اختياري)')}</option>
        {categories.map((c) => <option key={c} value={c}>{t(...CATEGORY_NAMES[c])}</option>)}
      </select>
      <select aria-label={t('Linked watch', 'ساعة مرتبطة')} className={field} value={f.watch} onChange={(e) => set({ watch: e.target.value })}>
        <option value="">{t('Watch (optional)', 'الساعة (اختياري)')}</option>
        {data.watches.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
      </select>
      <select aria-label={t('Linked deal', 'صفقة مرتبطة')} className={field} value={f.deal} onChange={(e) => set({ deal: e.target.value })}>
        <option value="">{t('Deal (optional)', 'الصفقة (اختياري)')}</option>
        {data.deals.map((d) => <option key={d.id} value={d.id}>{(d.side === 'sell' ? t('Sale', 'بيع') : t('Purchase', 'شراء')) + ' · ' + d.label + ' · ' + d.party}</option>)}
      </select>
      <select aria-label={t('Linked contact', 'جهة مرتبطة')} className={field} value={f.contact} onChange={(e) => set({ contact: e.target.value })}>
        <option value="">{t('Customer or supplier (optional)', 'عميل أو مورد (اختياري)')}</option>
        {data.contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <input aria-label={t('Note', 'ملاحظة')} className={field} placeholder={t('Note (optional)', 'ملاحظة (اختياري)')} maxLength={200} value={f.note} onChange={(e) => set({ note: e.target.value })} />
      <Button type="submit" disabled={submit.busy}>{submit.busy ? t('Saving…', 'جارٍ الحفظ…') : t('Save', 'حفظ')}</Button>
    </form>
  );
}

export function ExchangeForm({ data, t, refresh }: Props) {
  const submit = useSubmit(refresh);
  const [f, setF] = useState({ from: '', to: '', amount: '', received: '' });
  const from = data.accounts.find((a) => a.id === f.from);
  const to = data.accounts.find((a) => a.id === f.to);
  const same = !!from && !!to && from.currency === to.currency;
  const amount = parseAmount(f.amount);
  const quoted = from && to && !same ? rateBetween(from.currency, to.currency, data.rates) : null;
  const suggested = amount && quoted ? (Math.round(amount * quoted * 100) / 100).toString() : '';
  const shown = f.received !== '' ? f.received : suggested;
  const received = same ? amount : parseAmount(shown);
  const implied = amount && received && from && to && !same ? received / amount : null;
  const off = implied && quoted ? Math.abs(implied / quoted - 1) : 0;
  async function go(e: FormEvent) {
    e.preventDefault();
    if (!f.from || !f.to || !amount || !received) return fail(submit, t('Fill in both accounts and amounts', 'أكمل الحسابين والمبالغ'));
    const ok = await submit.run({ ...f, received }, (op) => transferCash(op, f.from, f.to, amount, received), same ? t('Transfer done', 'تم التحويل') : t('Exchange done', 'تم التصريف'));
    if (ok) setF({ ...f, amount: '', received: '' });
  }
  const saveRate = () =>
    from && to && implied
      ? void submit.run({ rate: implied, f: from.currency + to.currency }, () => setCashRate(from.currency, to.currency, Number(implied.toFixed(6))), t('Rate saved', 'تم حفظ السعر'))
      : undefined;
  return (
    <form className="grid gap-3" onSubmit={go}>
      <select aria-label={t('From', 'من')} className={field} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, received: '' })} required>
        <option value="">{t('From account', 'من حساب')}</option>
        {data.accounts.map((a) => <option key={a.id} value={a.id}>{accountLabel(a)}</option>)}
      </select>
      <select aria-label={t('To', 'إلى')} className={field} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value, received: '' })} required>
        <option value="">{t('To account', 'إلى حساب')}</option>
        {data.accounts.filter((a) => a.id !== f.from).map((a) => <option key={a.id} value={a.id}>{accountLabel(a)}</option>)}
      </select>
      <input aria-label={t('Amount sent', 'المبلغ المرسل')} className={field} inputMode="decimal" placeholder={t('Amount sent', 'المبلغ المرسل') + (from ? ' (' + from.currency + ')' : '')} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required />
      {to && !same && (
        <input aria-label={t('Amount received', 'المبلغ المستلم')} className={field} inputMode="decimal" placeholder={t('Amount received', 'المبلغ المستلم') + ' (' + to.currency + ')'} value={shown} onChange={(e) => setF({ ...f, received: e.target.value })} required />
      )}
      {from && to && !same && (
        <p className="text-muted-foreground" data-testid="exchange-rate">
          {quoted ? t('Your rate: ', 'سعرك: ') + `1 ${from.currency} = ${money(quoted, 6)} ${to.currency}` : t('No rate set between these currencies yet.', 'لم يُحدد سعر بين العملتين بعد.')}
          {implied ? ` · ${t('This exchange: ', 'هذا التصريف: ')}1 ${from.currency} = ${money(implied, 6)} ${to.currency}` : ''}
          {off > 0.01 ? ` · ${t('differs from your rate by', 'يختلف عن سعرك بنسبة')} ${(off * 100).toFixed(1)}%` : ''}
        </p>
      )}
      <Button type="submit" disabled={submit.busy}>{submit.busy ? t('Saving…', 'جارٍ الحفظ…') : same || !to ? t('Transfer', 'تحويل') : t('Exchange', 'تصريف')}</Button>
      {implied && (!quoted || off > 0.01) && (
        <Button type="button" variant="outline" disabled={submit.busy} onClick={saveRate}>{t('Use this as my rate', 'اعتمد هذا السعر')}</Button>
      )}
    </form>
  );
}

export function UsdtForm({ data, t, refresh }: Props) {
  const submit = useSubmit(refresh);
  const suggestion = data.rates.USDT ? String(data.rates.USDT.qarPerUnit) : '';
  const [f, setF] = useState({ direction: 'in' as 'in' | 'out', qty: '', rate: '', account: '' });
  const qty = parseAmount(f.qty, 8);
  const rateText = f.rate !== '' ? f.rate : suggestion;
  const rate = parseAmount(rateText, 4);
  const total = qty && rate ? usdtCost(qty, rate) : null;
  const qar = data.accounts.filter((a) => a.currency === 'QAR');
  async function go(e: FormEvent) {
    e.preventDefault();
    if (!qty || !rate) return fail(submit, t('Enter a quantity and a rate', 'أدخل الكمية والسعر'));
    const ok = await submit.run({ ...f, rate }, (op) => moveUsdtStock(op, f.direction, qty, rate, f.account || null), f.direction === 'in' ? t('USDT bought', 'تم شراء USDT') : t('USDT sold', 'تم بيع USDT'));
    if (ok) setF({ ...f, qty: '' });
  }
  return (
    <form className="grid gap-3" onSubmit={go}>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant={f.direction === 'in' ? 'default' : 'outline'} onClick={() => setF({ ...f, direction: 'in' })}>{t('Buy USDT', 'شراء USDT')}</Button>
        <Button type="button" variant={f.direction === 'out' ? 'default' : 'outline'} onClick={() => setF({ ...f, direction: 'out' })}>{t('Sell USDT', 'بيع USDT')}</Button>
      </div>
      <input aria-label={t('USDT quantity', 'كمية USDT')} className={field} inputMode="decimal" placeholder={t('USDT quantity', 'كمية USDT')} value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} required />
      <input aria-label={t('Rate (QAR per USDT)', 'السعر (ر.ق لكل USDT)')} className={field} inputMode="decimal" placeholder={t('Rate (QAR per USDT)', 'السعر (ر.ق لكل USDT)')} value={rateText} onChange={(e) => setF({ ...f, rate: e.target.value })} required />
      <select aria-label={t('QAR account', 'حساب بالريال')} className={field} value={f.account} onChange={(e) => setF({ ...f, account: e.target.value })}>
        <option value="">{t('Stock only, no cash movement', 'المخزون فقط بدون حركة نقد')}</option>
        {qar.map((a) => <option key={a.id} value={a.id}>{accountLabel(a)}</option>)}
      </select>
      {total !== null && f.account && (
        <p>
          {f.direction === 'in' ? t('Paid from the account: ', 'يُدفع من الحساب: ') : t('Received into the account: ', 'يُودع في الحساب: ')}
          <b dir="ltr">{money(total)} QAR</b>
        </p>
      )}
      <p className="text-muted-foreground">{t('To pay in another currency, exchange it to QAR first.', 'للدفع بعملة أخرى صرّفها إلى ريال أولاً.')}</p>
      <Button type="submit" disabled={submit.busy}>{submit.busy ? t('Saving…', 'جارٍ الحفظ…') : t('Save', 'حفظ')}</Button>
    </form>
  );
}

export function AccountForm({ t, refresh }: Omit<Props, 'data'>) {
  const submit = useSubmit(refresh);
  const [f, setF] = useState({ name: '', type: 'bank', currency: 'QAR' });
  async function go(e: FormEvent) {
    e.preventDefault();
    const ok = await submit.run(f, () => addCashAccount(f.name, f.type, f.currency), t('Account added', 'تمت إضافة الحساب'));
    if (ok) setF({ ...f, name: '' });
  }
  return (
    <form className="grid gap-3" onSubmit={go}>
      <input aria-label={t('Account name', 'اسم الحساب')} className={field} placeholder={t('Account name', 'اسم الحساب')} maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
      <div className="grid grid-cols-2 gap-2">
        <select aria-label={t('Type', 'النوع')} className={field} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
          <option value="bank">{t('Bank', 'بنك')}</option>
          <option value="hand">{t('Cash', 'نقد')}</option>
          <option value="vault">{t('Vault', 'خزنة')}</option>
        </select>
        <select aria-label={t('Currency', 'العملة')} className={field} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>
          {ALL_CURRENCIES.map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>
      <Button type="submit" disabled={submit.busy}>{submit.busy ? t('Saving…', 'جارٍ الحفظ…') : t('Add account', 'إضافة حساب')}</Button>
    </form>
  );
}

export function RateForm({ data, t, refresh }: Props) {
  const submit = useSubmit(refresh);
  const [f, setF] = useState({ from: 'USDT', to: 'QAR', rate: '' });
  const rate = parseAmount(f.rate, 6);
  const current = rateBetween(f.from, f.to, data.rates);
  async function go(e: FormEvent) {
    e.preventDefault();
    if (f.from === f.to || !rate) return fail(submit, t('Choose two currencies and a valid rate', 'اختر عملتين وسعراً صحيحاً'));
    const ok = await submit.run(f, () => setCashRate(f.from, f.to, rate), t('Rate saved', 'تم حفظ السعر'));
    if (ok) setF({ ...f, rate: '' });
  }
  return (
    <form className="grid gap-3" onSubmit={go}>
      <div className="grid grid-cols-2 gap-2">
        <select aria-label={t('Currency from', 'من عملة')} className={field} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })}>
          {ALL_CURRENCIES.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select aria-label={t('Currency to', 'إلى عملة')} className={field} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}>
          {ALL_CURRENCIES.map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>
      <input aria-label={t('Rate', 'السعر')} className={field} inputMode="decimal" placeholder={`1 ${f.from} = ? ${f.to}`} value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} required />
      {current !== null && f.from !== f.to && <small>{t('Current: ', 'الحالي: ')}1 {f.from} = {money(current, 6)} {f.to}</small>}
      <Button type="submit" disabled={submit.busy}><ArrowLeftRight size={16} /> {submit.busy ? t('Saving…', 'جارٍ الحفظ…') : t('Save rate', 'حفظ السعر')}</Button>
    </form>
  );
}

