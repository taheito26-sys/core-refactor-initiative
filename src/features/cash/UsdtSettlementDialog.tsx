import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Coins, Plus, Undo2, Wallet } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useT } from '@/lib/i18n';
import { fmtDate, fmtTotal, type CashAccount, type TrackerState } from '@/lib/tracker-helpers';
import { taggedExchangeTransferIds } from '@/lib/usdt-transfers';
import { useExchangeTransfers } from '@/features/exchanges/hooks/useExchangeTransfers';
import { EXCHANGE_LABELS, transferKindLabel, type ExchangeTransfer } from '@/features/exchanges/types';
import { useBorrowLendCommit } from '@/features/stock/hooks/useBorrowLendCommit';
import { merchantTransfers, undoMerchantTransfer } from '@/features/stock/merchant-transfer';
import { MerchantTransferDialog } from '@/features/stock/components/MerchantTransferDialog';
import '@/styles/loans-desk.css';

type Filter = 'sent' | 'received' | 'all';

const cashBalance = (state: TrackerState, accountId: string): number =>
  (state.cashLedger || []).reduce((sum, e) => {
    if (e.accountId !== accountId) return sum;
    return sum + (e.direction === 'in' ? Number(e.amount) : -Number(e.amount));
  }, 0);

const transferTime = (tr: ExchangeTransfer) => tr.transfer_time ? new Date(tr.transfer_time).getTime() : 0;

/**
 * Opened from a cash account's ⋯ menu: pick one of the pending exchange USDT
 * transfers and settle it against this account. The transfer then goes through
 * the normal merchant-transfer form, so the cash account is fixed here and the
 * merchant, price and preview stay editable there.
 */
export function UsdtSettlementDialog({
  open,
  account,
  state,
  applyStateAndCommit,
  onClose,
}: {
  open: boolean;
  account: CashAccount | null;
  state: TrackerState;
  applyStateAndCommit: (next: TrackerState) => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const { data: transfers, isLoading } = useExchangeTransfers();
  const { commit, busy } = useBorrowLendCommit(applyStateAndCommit);
  const [source, setSource] = useState<ExchangeTransfer | null>(null);
  const [manual, setManual] = useState(false);
  const [filter, setFilter] = useState<Filter>('sent');

  useEffect(() => {
    if (!open) {
      setSource(null);
      setManual(false);
      setFilter('sent');
    }
  }, [open, account?.id]);

  const tagged = useMemo(() => taggedExchangeTransferIds(state.usdtTransfers), [state.usdtTransfers]);
  const pending = useMemo(() => (transfers || [])
    .filter(tr => tr.asset.toUpperCase() === 'USDT'
      && !tr.dismissed_at
      && !tr.linked_at
      && !tagged.has(tr.id)
      && (filter === 'all' || (filter === 'sent' ? tr.direction === 'out' : tr.direction === 'in')))
    .sort((a, b) => transferTime(b) - transferTime(a)), [transfers, tagged, filter]);

  const recorded = useMemo(() => {
    if (!account) return [];
    return merchantTransfers(state).filter(mt => {
      const cashEntryId = mt.merchantTransfer?.cashEntryId;
      return !!cashEntryId && (state.cashLedger || []).some(e => e.id === cashEntryId && e.accountId === account.id);
    });
  }, [state, account]);

  if (!account) return null;

  if (source || manual) {
    return (
      <MerchantTransferDialog
        open
        state={state}
        applyStateAndCommit={applyStateAndCommit}
        source={source}
        fixedAccountId={account.id}
        onClose={onClose}
      />
    );
  }

  const balance = cashBalance(state, account.id);

  const undo = async (id: string) => {
    if (!window.confirm(t('merchantTransferUndoConfirm'))) return;
    try {
      const result = undoMerchantTransfer(state, id);
      await commit({ state: result.state, undismiss: result.undismiss }, 'merchantTransferUndone');
    } catch {
      toast.error(t('merchantTransferErrSave'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="ld-dialog tracker-root" overlayClassName="ld-overlay" dir={t.isRTL ? 'rtl' : 'ltr'}>
        <DialogTitle className="sr-only">{t('usdtSettlementAction')}</DialogTitle>
        <DialogDescription className="sr-only">{t('usdtSettlementDesc')}</DialogDescription>
        <div className="ld-dialog-head">
          <div>
            <div className="ld-kicker"><Coins /> {t('cashUsdtTitle')}</div>
            <h2 className="ld-dialog-title">{t('usdtSettlementAction')}</h2>
            <p className="ld-dialog-sub">{t('usdtSettlementDesc')}</p>
          </div>
        </div>

        <div className="ld-dialog-body">
          <div className="ld-source">
            <Wallet />
            <div>
              <strong>{account.name}</strong>
              <div>{fmtTotal(balance)} {account.currency} · {t('usdtSettlementPick')}</div>
            </div>
          </div>

          <div className="ld-pick-chips" role="tablist" aria-label={t('usdtSettlementPick')}>
            {(['sent', 'received', 'all'] as Filter[]).map(f => (
              <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? 'is-active' : ''} onClick={() => setFilter(f)}>
                {t(f === 'sent' ? 'cashUsdtSent' : f === 'received' ? 'cashUsdtReceived' : 'cashUsdtAll')}
              </button>
            ))}
          </div>

          {isLoading ? (
            <p className="ld-pick-empty">{t('cmLoading')}</p>
          ) : pending.length === 0 ? (
            <p className="ld-pick-empty">{t('usdtSettlementEmpty')}</p>
          ) : (
            <div className="ld-pick-list">
              {pending.map(tr => (
                <button key={tr.id} type="button" className="ld-pick-row" onClick={() => setSource(tr)}>
                  <span className={`ld-pick-dir ${tr.direction}`} aria-hidden="true">
                    {tr.direction === 'in' ? <ArrowDownLeft /> : <ArrowUpRight />}
                  </span>
                  <span className="ld-pick-main">
                    <strong>{fmtTotal(tr.amount)} USDT</strong>
                    <span>
                      {t(tr.direction === 'in' ? 'cashUsdtReceived' : 'cashUsdtSent')} · {EXCHANGE_LABELS[tr.exchange]} · {transferKindLabel(tr)}
                      {tr.counterparty ? ` · ${tr.counterparty}` : ''} · {fmtDate(transferTime(tr) || Date.now())}
                    </span>
                  </span>
                  <ChevronRight className="ld-pick-chevron" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}

          {recorded.length > 0 && (
            <>
              <p className="ld-pick-sub">{t('usdtSettlementRecorded')}</p>
              <div className="ld-pick-list">
                {recorded.map(mt => {
                  const meta = mt.merchantTransfer!;
                  const sent = mt.kind === 'lend_out';
                  return (
                    <div key={mt.id} className="ld-pick-row static">
                      <span className={`ld-pick-dir ${sent ? 'out' : 'in'}`} aria-hidden="true">
                        {sent ? <ArrowUpRight /> : <ArrowDownLeft />}
                      </span>
                      <span className="ld-pick-main">
                        <strong>{mt.counterpartyName} · {fmtTotal(mt.amountUSDT)} USDT</strong>
                        <span>
                          {sent ? t('merchantTransferSent') : t('merchantTransferReceived')} @ {fmtTotal(meta.priceQAR)} QAR/USDT
                          {' · '}{fmtTotal(mt.amountUSDT * meta.priceQAR)} QAR · {fmtDate(mt.ts)}
                        </span>
                      </span>
                      <button type="button" className="ld-btn small ghost" disabled={busy} onClick={() => { void undo(mt.id); }}>
                        <Undo2 /> {t('merchantTransferUndo')}
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="ld-dialog-foot">
          <button type="button" className="ld-btn ghost" onClick={() => setManual(true)}>
            <Plus /> {t('cashUsdtRecordManual')}
          </button>
          <button type="button" className="ld-btn ghost" onClick={onClose}>{t('cancel')}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
