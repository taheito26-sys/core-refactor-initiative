import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Coins, Plus, Wallet } from 'lucide-react';
import { useAuth } from '@/features/auth/auth-context';
import { useT } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import {
  addCashAccount, groupByCurrency, money, moveUsdtStock, parseAmount, readCashOverview, recordCash, transferCash, usdtCost,
  type CashAccountRow,
} from './watch-cash';

const field = 'w-full min-w-0 rounded-md border bg-background px-2 py-2 text-foreground';

/** One submission at a time. The operation id is kept until the server accepts it, so a retry can never post twice. */
function useSubmit(done: () => Promise<void>) {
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

function Panel({ icon, title, children, open }: { icon: ReactNode; title: string; children: ReactNode; open?: boolean }) {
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

export function WatchCash({ merchantId }: { merchantId: string }) {
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const client = useQueryClient();
  const { userId } = useAuth();
  const overview = useQuery({
    queryKey: ['watch-cash', userId, merchantId],
    queryFn: readCashOverview,
    enabled: !!userId,
    gcTime: 0,
    retry: 1,
    refetchInterval: 30000,
  });
  const refresh = async () => {
    await Promise.all(
      ['watch-cash', 'watch-funds', 'funding-status', 'watch-reconciliation'].map((q) => client.invalidateQueries({ queryKey: [q] })),
    );
  };
  const data = overview.data;
  const accounts = data?.accounts ?? [];
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const qarAccounts = accounts.filter((a) => a.currency === 'QAR');
  const label = (a: CashAccountRow) => `${a.name} · ${a.currency} · ${money(a.balance)}`;
  const typeName = (type: string) => (type === 'bank' ? t('Bank', 'بنك') : type === 'vault' ? t('Vault', 'خزنة') : t('Cash', 'نقد'));

  const add = useSubmit(refresh);
  const move = useSubmit(refresh);
  const swap = useSubmit(refresh);
  const stock = useSubmit(refresh);

  const [acc, setAcc] = useState({ name: '', type: 'bank', currency: 'QAR' });
  const [mv, setMv] = useState({ account: '', kind: 'deposit' as 'deposit' | 'withdrawal', amount: '', note: '' });
  const [tr, setTr] = useState({ from: '', to: '', amount: '', received: '' });
  const [us, setUs] = useState({ direction: 'in' as 'in' | 'out', qty: '', rate: '', account: '' });

  const from = byId.get(tr.from);
  const to = byId.get(tr.to);
  const sameCurrency = !!from && !!to && from.currency === to.currency;
  const usQty = parseAmount(us.qty, 8);
  const usRate = parseAmount(us.rate, 4);
  const usTotal = usQty && usRate ? usdtCost(usQty, usRate) : null;

  async function submitAccount(e: FormEvent) {
    e.preventDefault();
    const ok = await add.run(acc, () => addCashAccount(acc.name, acc.type, acc.currency), t('Account added', 'تمت إضافة الحساب'));
    if (ok) setAcc({ ...acc, name: '' });
  }
  async function submitMove(e: FormEvent) {
    e.preventDefault();
    const amount = parseAmount(mv.amount);
    if (!mv.account || !amount) return void move.run(null, async () => { throw new Error(t('Choose an account and a valid amount', 'اختر حساباً ومبلغاً صحيحاً')); }, '');
    const ok = await move.run(mv, (op) => recordCash(op, mv.account, mv.kind, amount, mv.note), mv.kind === 'deposit' ? t('Cash added', 'تمت إضافة الرصيد') : t('Cash withdrawn', 'تم السحب'));
    if (ok) setMv({ ...mv, amount: '', note: '' });
  }
  async function submitTransfer(e: FormEvent) {
    e.preventDefault();
    const amount = parseAmount(tr.amount);
    const received = sameCurrency ? amount : parseAmount(tr.received);
    if (!tr.from || !tr.to || !amount || !received) return void swap.run(null, async () => { throw new Error(t('Fill in both accounts and amounts', 'أكمل الحسابين والمبالغ')); }, '');
    const ok = await swap.run(tr, (op) => transferCash(op, tr.from, tr.to, amount, received), sameCurrency ? t('Transfer done', 'تم التحويل') : t('Exchange done', 'تم التصريف'));
    if (ok) setTr({ ...tr, amount: '', received: '' });
  }
  async function submitStock(e: FormEvent) {
    e.preventDefault();
    if (!usQty || !usRate) return void stock.run(null, async () => { throw new Error(t('Enter a quantity and a rate', 'أدخل الكمية والسعر')); }, '');
    const ok = await stock.run(us, (op) => moveUsdtStock(op, us.direction, usQty, usRate, us.account || null), us.direction === 'in' ? t('USDT bought', 'تم شراء USDT') : t('USDT sold', 'تم بيع USDT'));
    if (ok) setUs({ ...us, qty: '' });
  }

  if (overview.isLoading) return <p role="status">{t('Loading…', 'تحميل…')}</p>;
  if (overview.isError)
    return (
      <p role="alert">
        {t('Could not load cash. ', 'تعذر تحميل النقد. ')}
        <button type="button" onClick={() => void overview.refetch()}>{t('Retry', 'إعادة المحاولة')}</button>
      </p>
    );

  return (
    <div className="grid min-w-0 gap-3 text-sm" data-testid="watch-cash">
      <section className="ch-card watch-panel">
        <div className="wd-line">
          <strong><Wallet size={16} /> {t('Balances', 'الأرصدة')}</strong>
          <small>{accounts.length} {t('accounts', 'حسابات')}</small>
        </div>
        <div className="flex flex-wrap gap-2 pt-2">
          {groupByCurrency(accounts).map(([currency, total]) => (
            <span key={currency} className="rounded-lg border px-3 py-2">
              <small>{currency}</small>
              <br />
              <b dir="ltr">{money(total)}</b>
            </span>
          ))}
          <span className="rounded-lg border px-3 py-2">
            <small>{t('USDT stock', 'مخزون USDT')}</small>
            <br />
            <b dir="ltr">{money(data?.usdtStock ?? 0, 8)}</b>
          </span>
        </div>
        {!data?.enrolled && (
          <p className="pt-2 text-muted-foreground">
            {t('Your shared balances are being set up. Payments from watch deals start once that finishes.', 'يجري تجهيز الأرصدة المشتركة. تبدأ مدفوعات صفقات الساعات بعد الانتهاء.')}
          </p>
        )}
      </section>

      <section className="ch-card watch-panel grid gap-2">
        {accounts.length === 0 && <p>{t('No accounts yet. Add one below.', 'لا توجد حسابات بعد. أضف حساباً بالأسفل.')}</p>}
        {accounts.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 last:border-0">
            <span>
              <b>{a.name}</b>
              <br />
              <small>{typeName(a.type)} · {a.currency}{a.held > 0 ? ` · ${t('held', 'محجوز')} ${money(a.held)}` : ''}</small>
            </span>
            <b dir="ltr">{money(a.balance)}</b>
          </div>
        ))}
      </section>

      <Panel icon={<Coins size={18} />} title={t('Add cash or withdraw', 'إيداع أو سحب')} open>
        <form className="grid gap-3" onSubmit={submitMove}>
          <select aria-label={t('Account', 'الحساب')} className={field} value={mv.account} onChange={(e) => setMv({ ...mv, account: e.target.value })} required>
            <option value="">{t('Choose account', 'اختر الحساب')}</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant={mv.kind === 'deposit' ? 'default' : 'outline'} onClick={() => setMv({ ...mv, kind: 'deposit' })}>
              <ArrowDownToLine size={16} /> {t('Add', 'إيداع')}
            </Button>
            <Button type="button" variant={mv.kind === 'withdrawal' ? 'default' : 'outline'} onClick={() => setMv({ ...mv, kind: 'withdrawal' })}>
              <ArrowUpFromLine size={16} /> {t('Withdraw', 'سحب')}
            </Button>
          </div>
          <input aria-label={t('Amount', 'المبلغ')} className={field} inputMode="decimal" placeholder={t('Amount', 'المبلغ')} value={mv.amount} onChange={(e) => setMv({ ...mv, amount: e.target.value })} required />
          <input aria-label={t('Note', 'ملاحظة')} className={field} placeholder={t('Note (optional)', 'ملاحظة (اختياري)')} maxLength={200} value={mv.note} onChange={(e) => setMv({ ...mv, note: e.target.value })} />
          <Button type="submit" disabled={move.busy}>{move.busy ? t('Saving…', 'جارٍ الحفظ…') : t('Save', 'حفظ')}</Button>
        </form>
      </Panel>

      <Panel icon={<ArrowLeftRight size={18} />} title={t('Transfer or exchange', 'تحويل أو تصريف')}>
        <form className="grid gap-3" onSubmit={submitTransfer}>
          <select aria-label={t('From', 'من')} className={field} value={tr.from} onChange={(e) => setTr({ ...tr, from: e.target.value })} required>
            <option value="">{t('From account', 'من حساب')}</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}
          </select>
          <select aria-label={t('To', 'إلى')} className={field} value={tr.to} onChange={(e) => setTr({ ...tr, to: e.target.value })} required>
            <option value="">{t('To account', 'إلى حساب')}</option>
            {accounts.filter((a) => a.id !== tr.from).map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}
          </select>
          <input aria-label={t('Amount sent', 'المبلغ المرسل')} className={field} inputMode="decimal" placeholder={t('Amount sent', 'المبلغ المرسل') + (from ? ' (' + from.currency + ')' : '')} value={tr.amount} onChange={(e) => setTr({ ...tr, amount: e.target.value })} required />
          {to && !sameCurrency && (
            <input aria-label={t('Amount received', 'المبلغ المستلم')} className={field} inputMode="decimal" placeholder={t('Amount received', 'المبلغ المستلم') + ' (' + to.currency + ')'} value={tr.received} onChange={(e) => setTr({ ...tr, received: e.target.value })} required />
          )}
          <Button type="submit" disabled={swap.busy}>{swap.busy ? t('Saving…', 'جارٍ الحفظ…') : sameCurrency || !to ? t('Transfer', 'تحويل') : t('Exchange', 'تصريف')}</Button>
        </form>
      </Panel>

      <Panel icon={<Coins size={18} />} title={t('Buy or sell USDT stock', 'شراء أو بيع مخزون USDT')}>
        <form className="grid gap-3" onSubmit={submitStock}>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant={us.direction === 'in' ? 'default' : 'outline'} onClick={() => setUs({ ...us, direction: 'in' })}>{t('Buy USDT', 'شراء USDT')}</Button>
            <Button type="button" variant={us.direction === 'out' ? 'default' : 'outline'} onClick={() => setUs({ ...us, direction: 'out' })}>{t('Sell USDT', 'بيع USDT')}</Button>
          </div>
          <input aria-label={t('USDT quantity', 'كمية USDT')} className={field} inputMode="decimal" placeholder={t('USDT quantity', 'كمية USDT')} value={us.qty} onChange={(e) => setUs({ ...us, qty: e.target.value })} required />
          <input aria-label={t('Rate (QAR per USDT)', 'السعر (ر.ق لكل USDT)')} className={field} inputMode="decimal" placeholder={t('Rate (QAR per USDT)', 'السعر (ر.ق لكل USDT)')} value={us.rate} onChange={(e) => setUs({ ...us, rate: e.target.value })} required />
          <select aria-label={t('QAR account', 'حساب بالريال')} className={field} value={us.account} onChange={(e) => setUs({ ...us, account: e.target.value })}>
            <option value="">{t('Stock only, no cash movement', 'المخزون فقط بدون حركة نقد')}</option>
            {qarAccounts.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}
          </select>
          {usTotal !== null && us.account && (
            <p>
              {us.direction === 'in' ? t('Paid from the account: ', 'يُدفع من الحساب: ') : t('Received into the account: ', 'يُودع في الحساب: ')}
              <b dir="ltr">{money(usTotal)} QAR</b>
            </p>
          )}
          <Button type="submit" disabled={stock.busy}>{stock.busy ? t('Saving…', 'جارٍ الحفظ…') : t('Save', 'حفظ')}</Button>
        </form>
      </Panel>

      <Panel icon={<Plus size={18} />} title={t('Add account', 'إضافة حساب')}>
        <form className="grid gap-3" onSubmit={submitAccount}>
          <input aria-label={t('Account name', 'اسم الحساب')} className={field} placeholder={t('Account name', 'اسم الحساب')} maxLength={60} value={acc.name} onChange={(e) => setAcc({ ...acc, name: e.target.value })} required />
          <div className="grid grid-cols-2 gap-2">
            <select aria-label={t('Type', 'النوع')} className={field} value={acc.type} onChange={(e) => setAcc({ ...acc, type: e.target.value })}>
              <option value="bank">{t('Bank', 'بنك')}</option>
              <option value="hand">{t('Cash', 'نقد')}</option>
              <option value="vault">{t('Vault', 'خزنة')}</option>
            </select>
            <select aria-label={t('Currency', 'العملة')} className={field} value={acc.currency} onChange={(e) => setAcc({ ...acc, currency: e.target.value })}>
              {['QAR', 'USDT', 'USD', 'EGP', 'AED', 'SAR'].map((c) => <option key={c}>{c}</option>)}
            </select>
          </div>
          <Button type="submit" disabled={add.busy}>{add.busy ? t('Saving…', 'جارٍ الحفظ…') : t('Add account', 'إضافة حساب')}</Button>
        </form>
      </Panel>

      <section className="ch-card watch-panel">
        <div className="wd-line"><strong>{t('Recent activity', 'آخر الحركات')}</strong></div>
        {(data?.entries ?? []).length === 0 && <p className="pt-2">{t('Nothing yet.', 'لا توجد حركات بعد.')}</p>}
        {(data?.entries ?? []).map((e) => (
          <div key={e.id} className="flex flex-wrap items-start justify-between gap-2 border-b py-2 last:border-0">
            <span className="min-w-0">
              <b>{byId.get(e.accountId)?.name ?? e.accountId}</b>
              <br />
              <small>{new Date(e.ts).toLocaleString(ar ? 'ar-QA' : 'en-GB', { timeZone: 'Asia/Qatar' })}{e.note ? ' · ' + e.note : ''}</small>
            </span>
            <b dir="ltr" className={e.direction === 'in' ? 'text-emerald-700' : 'text-destructive'}>
              {e.direction === 'in' ? '+' : '−'}{money(e.amount)} {e.currency}
            </b>
          </div>
        ))}
      </section>
    </div>
  );
}
