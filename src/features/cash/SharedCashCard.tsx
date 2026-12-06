import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Share2, Users } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { fmtTotal, type CashAccount, type CashLedgerEntry } from '@/lib/tracker-helpers';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useExchangeBalances } from '@/features/exchanges/hooks/useExchangeBalances';
import { cashShareSources, exchangeShareSources, groupReceived, pairKey, planShareChange, planShareSync } from './cash-shares-model';
import { useCashShares } from './useCashShares';

interface Props {
  accounts: CashAccount[];
  ledger: CashLedgerEntry[];
  /** True once the cloud snapshot has been read, so a stale or empty local state never rewrites what partners see. */
  loaded: boolean;
}

/**
 * The merchant chooses which accounts each connected merchant can see. Nothing is shared until
 * they choose, and a share can cover one account or all of them, for one merchant or several.
 * Below it, the accounts other merchants share with this one.
 */
export function SharedCashCard({ accounts, ledger, loaded }: Props) {
  const t = useT();
  const cs = useCashShares();
  const { data: exchangeBalances } = useExchangeBalances();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Set<string>>(new Set());
  const exchangeSources = useMemo(() => exchangeShareSources(exchangeBalances), [exchangeBalances]);
  const sources = useMemo(() => [...cashShareSources(accounts, ledger), ...exchangeSources], [accounts, ledger, exchangeSources]);
  // Until the exchange balances have loaded, exchange shares must not be treated as gone.
  const exchangeReady = exchangeBalances !== undefined;

  // Keep partners' view in step with my books, once my own state is known to be current.
  const sync = useMemo(() => (cs.myId && loaded && exchangeReady && !cs.isLoading && !cs.tableMissing ? planShareSync(cs.myId, accounts, ledger, cs.mine, exchangeSources) : { writes: [], removeIds: [] }), [cs.myId, loaded, exchangeReady, cs.isLoading, cs.tableMissing, accounts, ledger, cs.mine, exchangeSources]);
  const syncKey = JSON.stringify([sync.writes.map(w => [w.recipient_merchant_id, w.account_id, w.balance, w.account_name]), sync.removeIds]);
  useEffect(() => {
    if (!sync.writes.length && !sync.removeIds.length) return;
    const timer = setTimeout(() => { void cs.apply(sync).catch(() => undefined); }, 2500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey]);

  if (!cs.myId || cs.tableMissing) return null;

  const openPicker = () => { setDraft(new Set(cs.mine.map(r => pairKey(r.recipient_merchant_id, r.account_id)))); setOpen(true); };
  const toggle = (key: string, on: boolean) => setDraft(prev => { const next = new Set(prev); if (on) next.add(key); else next.delete(key); return next; });
  const setAllFor = (merchantId: string, on: boolean) => setDraft(prev => { const next = new Set(prev); for (const s of sources) { if (on) next.add(pairKey(merchantId, s.id)); else next.delete(pairKey(merchantId, s.id)); } return next; });
  const save = async () => {
    try {
      await cs.apply(planShareChange(cs.myId as string, accounts, ledger, cs.mine, draft, exchangeSources));
      toast.success(t('cashShareSaved'));
      setOpen(false);
    } catch { toast.error(t('cashShareFailed')); }
  };

  const sharingNow = cs.connections.map(c => ({ ...c, rows: cs.mine.filter(r => r.recipient_merchant_id === c.merchantId) })).filter(c => c.rows.length);
  const received = groupReceived(cs.received);
  const time = (iso?: string) => iso ? new Date(iso).toLocaleString(t.lang === 'ar' ? 'ar-QA' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '';

  return <>
    <section className="lx-card lx-share" aria-label={t('cashShareTitle')}>
      <h2><Share2 />{t('cashShareTitle')}</h2>
      <p className="lx-share-hint">{t('cashShareDesc')}</p>
      {sharingNow.length ? sharingNow.map(c => <div className="lx-share-row" key={c.merchantId}>
        <span><b>{c.name}</b><small>{c.rows.map(r => r.account_name).join(' · ')}</small></span>
      </div>) : <p className="lx-none">{t('cashShareNone')}</p>}
      <button type="button" className="lx-share-manage" onClick={openPicker} disabled={cs.isLoading}>{t('cashShareManage')}</button>
    </section>

    <section className="lx-card lx-share" aria-label={t('cashSharedWithMe')}>
      <h2><Users />{t('cashSharedWithMe')}</h2>
      {received.length ? received.map(g => <div className="lx-share-group" key={g.merchantId}>
        <div className="lx-share-row"><span><b>{cs.nameOf(g.merchantId)}</b></span><strong className="lx-good">{g.totals.map(x => `${fmtTotal(x.amount)} ${x.currency}`).join(' · ')}</strong></div>
        {g.rows.map(r => <div className="lx-share-row lx-share-sub" key={r.id}>
          <span><b>{r.account_name}</b><small>{t('cashShareUpdated')} {time(r.updated_at)}</small></span>
          <strong>{fmtTotal(Number(r.balance))} <small>{r.currency}</small></strong>
        </div>)}
      </div>) : <p className="lx-none">{t('cashSharedEmpty')}</p>}
    </section>

    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="lx-share-dialog max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('cashShareDialogTitle')}</DialogTitle>
          <DialogDescription>{t('cashShareDialogDesc')}</DialogDescription>
        </DialogHeader>
        {!cs.connections.length ? <p className="lx-none">{t('cashShareNoConnections')}</p>
          : !sources.length ? <p className="lx-none">{t('cashShareNoAccounts')}</p>
            : cs.connections.map(c => {
              const chosen = sources.filter(s => draft.has(pairKey(c.merchantId, s.id))).length;
              return <fieldset className="lx-share-merchant" key={c.merchantId}>
                <legend>{c.name}</legend>
                <div className="lx-share-bulk">
                  <small>{chosen}/{sources.length}</small>
                  <button type="button" onClick={() => setAllFor(c.merchantId, true)} disabled={chosen === sources.length}>{t('cashShareSelectAll')}</button>
                  <button type="button" onClick={() => setAllFor(c.merchantId, false)} disabled={!chosen}>{t('cashShareClear')}</button>
                </div>
                {sources.map(s => {
                  const key = pairKey(c.merchantId, s.id);
                  const id = `share-${key}`;
                  return <label className="lx-share-pick" key={key} htmlFor={id}>
                    <Checkbox id={id} checked={draft.has(key)} onCheckedChange={v => toggle(key, v === true)} aria-label={`${c.name}: ${s.name}`} />
                    <span><b>{s.name}</b><small>{s.currency}{s.type === 'exchange' ? ` · ${t('cashShareExchangeHint')}` : ''}</small></span>
                    <strong>{fmtTotal(s.balance)}</strong>
                  </label>;
                })}
              </fieldset>;
            })}
        <DialogFooter>
          <button type="button" className="lx-share-btn" onClick={() => setOpen(false)}>{t('cancel')}</button>
          <button type="button" className="lx-share-btn is-primary" onClick={() => void save()} disabled={cs.isSaving || !cs.connections.length}>{cs.isSaving ? t('saving') : t('save')}</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
