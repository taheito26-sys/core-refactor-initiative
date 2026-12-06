import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Handshake, RefreshCw, Undo2 } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { fmtDate, fmtTotal, type TrackerState } from '@/lib/tracker-helpers';
import { taggedExchangeTransferIds } from '@/lib/usdt-transfers';
import { useExchangeTransfers } from '@/features/exchanges/hooks/useExchangeTransfers';
import { useExchangeCredentials } from '@/features/exchanges/hooks/useExchangeCredentials';
import { syncExchange } from '@/features/exchanges/api';
import { EXCHANGE_LABELS, transferKindLabel, type ExchangeTransfer } from '@/features/exchanges/types';
import { MerchantTransferDialog } from '@/features/stock/components/MerchantTransferDialog';
import { useBorrowLendCommit } from '@/features/stock/hooks/useBorrowLendCommit';
import { merchantTransfers, undoMerchantTransfer } from '@/features/stock/merchant-transfer';
import '@/styles/cash-lux.css';

type Filter = 'all' | 'sent' | 'received';

/**
 * The USDT tab in Cash: every exchange USDT transfer not yet imported, plus a
 * "Merchant transfer" action that records it at cost instead of as a sale.
 * The cash account held for that merchant moves by the same value, so the
 * cash and the USDT both tell the same story.
 */
export function CashUsdtPanel({
  state,
  applyStateAndCommit,
}: {
  state: TrackerState;
  applyStateAndCommit: (next: TrackerState) => Promise<void>;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const { data: transfers, isFetching } = useExchangeTransfers();
  const { data: credentials } = useExchangeCredentials();
  const { commit, busy } = useBorrowLendCommit(applyStateAndCommit);
  const [filter, setFilter] = useState<Filter>('all');
  const [source, setSource] = useState<ExchangeTransfer | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const tagged = useMemo(() => taggedExchangeTransferIds(state.usdtTransfers), [state.usdtTransfers]);
  const pending = useMemo(() => (transfers || [])
    .filter(tr => tr.asset.toUpperCase() === 'USDT'
      && !tr.dismissed_at
      && !tr.linked_at
      && !tagged.has(tr.id)
      && (filter === 'all' || (filter === 'sent' ? tr.direction === 'out' : tr.direction === 'in')))
    .sort((a, b) => (b.transfer_time ? new Date(b.transfer_time).getTime() : 0) - (a.transfer_time ? new Date(a.transfer_time).getTime() : 0)), [transfers, tagged, filter]);

  const recorded = useMemo(() => merchantTransfers(state), [state]);

  const refresh = async () => {
    if (!credentials?.length) {
      toast.error(t('cashUsdtNoExchanges'));
      return;
    }
    setRefreshing(true);
    try {
      await Promise.all(credentials.map(c => syncExchange(c.exchange, 'all')));
      await queryClient.invalidateQueries({ queryKey: ['exchange-transfers'] });
      await queryClient.invalidateQueries({ queryKey: ['exchange-balances'] });
      await queryClient.invalidateQueries({ queryKey: ['exchange-credentials'] });
    } catch {
      toast.error(t('cashShareRefreshFailed'));
    } finally {
      setRefreshing(false);
    }
  };

  const undo = async (id: string) => {
    if (!window.confirm(t('merchantTransferUndoConfirm'))) return;
    try {
      const result = undoMerchantTransfer(state, id);
      await commit({ state: result.state, undismiss: result.undismiss }, 'merchantTransferUndone');
    } catch {
      toast.error(t('merchantTransferErrSave'));
    }
  };

  const accountName = (id: string) => (state.cashAccounts || []).find(a => a.id === id)?.name ?? '—';

  return (
    <section className="lx-usdt-panel" dir={t.isRTL ? 'rtl' : 'ltr'}>
      <header className="lx-usdt-head">
        <div>
          <h2><ArrowLeftRight /> {t('cashUsdtTab')}</h2>
          <p>{t('cashUsdtDesc')}</p>
        </div>
        <button type="button" className="lx-usdt-refresh" disabled={refreshing || isFetching} onClick={() => { void refresh(); }}>
          <RefreshCw className={refreshing ? 'is-spinning' : ''} /> {refreshing ? t('cashShareRefreshing') : t('cashUsdtRefresh')}
        </button>
      </header>

      <div className="lx-usdt-toolbar">
        <div className="lx-usdt-chips" role="tablist" aria-label={t('cashUsdtTab')}>
          {(['all', 'sent', 'received'] as Filter[]).map(f => (
            <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? 'is-active' : ''} onClick={() => setFilter(f)}>
              {t(f === 'all' ? 'cashUsdtAll' : f === 'sent' ? 'cashUsdtSent' : 'cashUsdtReceived')}
            </button>
          ))}
        </div>
        <button type="button" className="lx-usdt-manual" onClick={() => setManualOpen(true)}>
          <Handshake /> {t('cashUsdtRecordManual')}
        </button>
      </div>

      <div className="lx-usdt-list">
        {pending.length === 0 ? (
          <p className="lx-usdt-empty">{credentials?.length ? t('cashUsdtEmpty') : t('cashUsdtNoExchanges')}</p>
        ) : pending.map(tr => (
          <article key={tr.id} className="lx-usdt-row">
            <span className={`lx-usdt-dir ${tr.direction === 'in' ? 'is-in' : 'is-out'}`} aria-hidden="true">
              {tr.direction === 'in' ? <ArrowDownLeft /> : <ArrowUpRight />}
            </span>
            <div className="lx-usdt-main">
              <strong>{fmtTotal(tr.amount)} <small>{tr.asset}</small></strong>
              <span>
                {t(tr.direction === 'in' ? 'cashUsdtReceived' : 'cashUsdtSent')} · {EXCHANGE_LABELS[tr.exchange]} · {transferKindLabel(tr)}
                {tr.counterparty ? ` · ${tr.counterparty}` : ''} · {fmtDate(tr.transfer_time ? new Date(tr.transfer_time).getTime() : Date.now())}
              </span>
            </div>
            <button type="button" className="lx-usdt-action" onClick={() => setSource(tr)}>
              <Handshake /> {t('merchantTransferButton')}
            </button>
          </article>
        ))}
      </div>

      <h3 className="lx-usdt-subtitle">{t('cashUsdtRecorded')}</h3>
      <div className="lx-usdt-list">
        {recorded.length === 0 ? (
          <p className="lx-usdt-empty">{t('cashUsdtRecordedEmpty')}</p>
        ) : recorded.map(mt => {
          const meta = mt.merchantTransfer!;
          const sent = mt.kind === 'lend_out';
          return (
            <article key={mt.id} className="lx-usdt-row is-recorded">
              <span className={`lx-usdt-dir ${sent ? 'is-out' : 'is-in'}`} aria-hidden="true">
                {sent ? <ArrowUpRight /> : <ArrowDownLeft />}
              </span>
              <div className="lx-usdt-main">
                <strong>{mt.counterpartyName} · {fmtTotal(mt.amountUSDT)} <small>USDT</small></strong>
                <span>
                  {sent ? t('merchantTransferSent') : t('merchantTransferReceived')} @ {fmtTotal(meta.priceQAR)} QAR/USDT · {fmtTotal(mt.amountUSDT * meta.priceQAR)} QAR · {accountName((state.cashLedger || []).find(e => e.id === meta.cashEntryId)?.accountId ?? '')} · {fmtDate(mt.ts)}
                </span>
              </div>
              <button type="button" className="lx-usdt-undo" disabled={busy} onClick={() => { void undo(mt.id); }}>
                <Undo2 /> {t('merchantTransferUndo')}
              </button>
            </article>
          );
        })}
      </div>

      {(source || manualOpen) && (
        <MerchantTransferDialog
          open
          state={state}
          applyStateAndCommit={applyStateAndCommit}
          source={source}
          onClose={() => { setSource(null); setManualOpen(false); }}
        />
      )}
    </section>
  );
}
