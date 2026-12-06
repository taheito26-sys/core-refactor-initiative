import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ArrowDownLeft, ArrowUpRight, CalendarDays, Handshake, Info, Wallet } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ModernSelect } from '@/components/shared/ModernSelect';
import { useT } from '@/lib/i18n';
import { computeFIFO, fmtDate, fmtTotal, getWACOP, num, type TrackerState } from '@/lib/tracker-helpers';
import type { ExchangeTransfer } from '@/features/exchanges/types';
import { EXCHANGE_LABELS, transferKindLabel } from '@/features/exchanges/types';
import { useBorrowLendCommit } from '../hooks/useBorrowLendCommit';
import { useLoanMerchantNames } from '../hooks/useLoanMerchantNames';
import {
  MerchantTransferError,
  applyMerchantTransfer,
  merchantTransferAvailableStock,
  merchantTransferCashValue,
  newMerchantTransferId,
  type MerchantTransferDirection,
} from '../merchant-transfer';
import '@/styles/loans-desk.css';

const MANUAL = '__manual__';

const nowInput = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

const cashBalance = (state: TrackerState, accountId: string): number =>
  (state.cashLedger || []).reduce((sum, e) => {
    if (e.accountId !== accountId) return sum;
    return sum + (e.direction === 'in' ? Number(e.amount) : -Number(e.amount));
  }, 0);

/**
 * The merchant-transfer form: USDT changes hands between two merchants at the
 * same cost price, so it is neither a sale nor a loan. The stock moves at the
 * entered price and the QAR account held for that merchant moves by exactly
 * the same value — no order, no revenue, no profit.
 */
export function MerchantTransferDialog({
  open,
  state,
  applyStateAndCommit,
  source,
  fixedAccountId,
  onClose,
}: {
  open: boolean;
  state: TrackerState;
  applyStateAndCommit: (next: TrackerState) => Promise<void>;
  /** An exchange transfer being reclassified; absent for a manual entry. */
  source?: ExchangeTransfer | null;
  /** The cash account the cash moves on, when the dialog is opened from that account's menu. */
  fixedAccountId?: string;
  onClose: () => void;
}) {
  const t = useT();
  const { commit, busy } = useBorrowLendCommit(applyStateAndCommit);
  const merchants = useLoanMerchantNames(state);
  const accounts = useMemo(
    () => (state.cashAccounts || []).filter(a => a.status === 'active' && a.currency === 'QAR'),
    [state.cashAccounts],
  );

  const [direction, setDirection] = useState<MerchantTransferDirection>('sent');
  const [name, setName] = useState('');
  const [manualMode, setManualMode] = useState(false);
  const [amount, setAmount] = useState('');
  const [price, setPrice] = useState('');
  const [accountId, setAccountId] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(nowInput());

  const defaultPrice = useMemo(() => {
    const wacop = getWACOP(computeFIFO(state.batches || [], state.trades || [], state.usdtTransfers));
    if (wacop && wacop > 0) return wacop;
    const latest = [...(state.batches || [])].sort((a, b) => b.ts - a.ts)[0];
    return latest?.buyPriceQAR || 0;
  }, [state.batches, state.trades, state.usdtTransfers]);

  const preferredAccount = (merchantName: string, relationshipId?: string) =>
    accounts.find(a => relationshipId && a.relationshipId === relationshipId)?.id
    ?? accounts.find(a => a.type === 'merchant_custody' && merchantName && a.name.toLocaleLowerCase().includes(merchantName.toLocaleLowerCase()))?.id
    ?? accounts.find(a => a.type !== 'merchant_custody')?.id
    ?? accounts[0]?.id
    ?? '';

  useEffect(() => {
    if (!open) return;
    const dir: MerchantTransferDirection = source ? (source.direction === 'out' ? 'sent' : 'received') : 'sent';
    const counterparty = source?.counterparty?.trim() || '';
    const known = merchants.find(m => m.name.toLocaleLowerCase() === counterparty.toLocaleLowerCase());
    setDirection(dir);
    setName(known?.name ?? counterparty);
    setManualMode(!!counterparty && !known);
    setAmount(source ? String(source.amount) : '');
    setPrice(defaultPrice > 0 ? String(Math.round(defaultPrice * 10000) / 10000) : '');
    setAccountId(fixedAccountId ?? preferredAccount(known?.name ?? counterparty, known?.relationshipId));
    setNote('');
    setDate(nowInput());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const finalName = name.trim();
  const selectedOption = merchants.find(m => m.name.toLocaleLowerCase() === finalName.toLocaleLowerCase());
  const showManualInput = manualMode || (!!finalName && !selectedOption);
  const selectValue = manualMode ? MANUAL : (selectedOption?.name ?? '');

  const connected = merchants.filter(m => m.connected);
  const history = merchants.filter(m => !m.connected);

  const choose = (value: string) => {
    if (value === MANUAL) {
      setManualMode(true);
      setName('');
      return;
    }
    setManualMode(false);
    setName(value);
    const option = merchants.find(m => m.name === value);
    if (!fixedAccountId) setAccountId(preferredAccount(value, option?.relationshipId));
  };

  const amountNum = num(amount, 0);
  const priceNum = num(price, 0);
  const cashValue = merchantTransferCashValue(amountNum, priceNum);
  const availableStock = useMemo(() => merchantTransferAvailableStock(state), [state]);
  const account = accounts.find(a => a.id === accountId);
  const cashBefore = account ? cashBalance(state, account.id) : 0;
  const cashAfter = direction === 'sent' ? cashBefore + cashValue : cashBefore - cashValue;

  const error = !finalName
    ? t('merchantTransferErrMerchant')
    : !(amountNum > 0)
      ? t('merchantTransferErrAmount')
      : !(priceNum > 0)
        ? t('merchantTransferErrPrice')
        : !account
          ? t('merchantTransferErrCash')
          : direction === 'sent' && amountNum > availableStock + 1e-6
            ? t('merchantTransferErrStock')
            : direction === 'received' && !account.allowNegative && cashBefore + 1e-6 < cashValue
              ? t('merchantTransferErrCashFunds')
              : null;

  const save = async () => {
    if (error || !account) {
      toast.error(error || t('merchantTransferErrCash'));
      return;
    }
    const ts = source?.transfer_time ? new Date(source.transfer_time).getTime() : new Date(date).getTime();
    try {
      const result = applyMerchantTransfer(state, {
        id: newMerchantTransferId(),
        direction,
        merchantName: finalName,
        relationshipId: selectedOption?.relationshipId,
        amountUSDT: amountNum,
        priceQAR: priceNum,
        cashAccountId: account.id,
        ...(source ? {
          source: {
            type: 'exchange' as const,
            exchange: source.exchange,
            transferIds: [source.id],
            reference: source.reference,
          },
        } : {}),
        ts: Number.isFinite(ts) ? ts : Date.now(),
        note,
      });
      if (await commit({ state: result.state, dismiss: result.dismiss }, 'merchantTransferSaved')) onClose();
    } catch (err) {
      const code = err instanceof MerchantTransferError ? err.code : null;
      toast.error(code === 'insufficient_stock'
        ? t('merchantTransferErrStock')
        : code === 'insufficient_cash'
          ? t('merchantTransferErrCashFunds')
          : code === 'no_cash_account'
            ? t('merchantTransferErrCash')
            : t('merchantTransferErrSave'));
    }
  };

  const balanceSuffix = (net?: number) => {
    if (net === undefined) return t('loansConnected');
    if (Math.abs(net) <= 1e-6) return t('mloanSettledShort');
    return net > 0 ? `${t('mloanYouOweShort')} ${fmtTotal(net)}` : `${t('mloanOwesYouShort')} ${fmtTotal(-net)}`;
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="ld-dialog tracker-root" overlayClassName="ld-overlay" dir={t.isRTL ? 'rtl' : 'ltr'}>
        <DialogTitle className="sr-only">{t('merchantTransferTitle')}</DialogTitle>
        <DialogDescription className="sr-only">{t('merchantTransferDesc')}</DialogDescription>
        <div className="ld-dialog-head">
          <div>
            <div className="ld-kicker"><Handshake /> {t('cashUsdtTitle')}</div>
            <h2 className="ld-dialog-title">{t('merchantTransferTitle')}</h2>
            <p className="ld-dialog-sub">{t('merchantTransferDesc')}</p>
          </div>
        </div>

        <div className="lg-loan-banner" role="note">
          <Handshake /> <strong>{t('merchantTransferBanner')}</strong>
        </div>

        <div className="ld-dialog-body">
          {source && (
            <div className="ld-source">
              <Info />
              <div>
                <strong>{source.direction === 'out' ? t('merchantTransferSent') : t('merchantTransferReceived')} · {fmtTotal(source.amount)} USDT</strong>
                <div style={{ marginTop: 3 }}>
                  {EXCHANGE_LABELS[source.exchange]} {transferKindLabel(source)} · {fmtDate(source.transfer_time ? new Date(source.transfer_time).getTime() : Date.now())}
                  {source.counterparty ? ` · ${source.counterparty}` : ''}
                </div>
              </div>
            </div>
          )}

          {!source && (
            <div className="ld-field">
              <label>{t('merchantTransferDirection')}</label>
              <div className="ld-dir-grid">
                <button type="button" className={`ld-dir ${direction === 'sent' ? 'active' : ''}`} onClick={() => setDirection('sent')}>
                  <ArrowUpRight />
                  <span><strong>{t('merchantTransferSent')}</strong><span>{t('merchantTransferSentHint')}</span></span>
                </button>
                <button type="button" className={`ld-dir ${direction === 'received' ? 'active' : ''}`} onClick={() => setDirection('received')}>
                  <ArrowDownLeft />
                  <span><strong>{t('merchantTransferReceived')}</strong><span>{t('merchantTransferReceivedHint')}</span></span>
                </button>
              </div>
            </div>
          )}

          <div className="ld-field">
            <label>{t('merchantTransferWhich')}</label>
            <ModernSelect value={selectValue} onChange={(e) => choose(e.target.value)} placeholder={t('merchantTransferChoose')} ariaLabel={t('merchantTransferWhich')}>
              <option value="">{t('merchantTransferChoose')}</option>
              {connected.length > 0 && (
                <optgroup label={t('loansConnectedGroup')}>
                  {connected.map(m => <option key={`connected-${m.name}`} value={m.name}>{m.name} · {balanceSuffix(m.net)}</option>)}
                </optgroup>
              )}
              {history.length > 0 && (
                <optgroup label={t('loansHistoryGroup')}>
                  {history.map(m => <option key={`history-${m.name}`} value={m.name}>{m.name}{m.net !== undefined ? ` · ${balanceSuffix(m.net)}` : ''}</option>)}
                </optgroup>
              )}
              <option value={MANUAL}>{t('loansManualMerchant')}</option>
            </ModernSelect>
            {showManualInput && (
              <input
                className="ld-input"
                style={{ marginTop: 6 }}
                placeholder={t('merchantTransferManualName')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus={!source}
              />
            )}
            {!showManualInput && !selectedOption?.connected && finalName && (
              <small>{t('loansManualSync')}</small>
            )}
          </div>

          <div className="ld-form-grid">
            <div className="ld-field">
              <label htmlFor="mt-amount">{t('merchantTransferAmount')}</label>
              <input id="mt-amount" className="ld-input" inputMode="decimal" placeholder="USDT" value={amount} readOnly={!!source} onChange={(e) => setAmount(e.target.value)} />
              <small>{t('merchantTransferStockOut')}: {fmtTotal(availableStock)} USDT</small>
            </div>
            <div className="ld-field">
              <label htmlFor="mt-price">{t('merchantTransferPrice')}</label>
              <input id="mt-price" className="ld-input" inputMode="decimal" placeholder="3.79" value={price} onChange={(e) => setPrice(e.target.value)} autoFocus={!!source} />
              <small>{t('merchantTransferPriceHint')}</small>
            </div>
          </div>

          <div className="ld-field">
            <label htmlFor="mt-account">{t('merchantTransferCashAccount')}</label>
            {fixedAccountId ? (
              <div className="ld-input" aria-label={t('merchantTransferCashAccount')} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span>{account?.name ?? '—'}</span>
                <span style={{ color: 'var(--muted)' }}>{fmtTotal(cashBefore)} QAR</span>
              </div>
            ) : (
              <ModernSelect value={accountId} onChange={(e) => setAccountId(e.target.value)} placeholder={t('merchantTransferCashAccount')} ariaLabel={t('merchantTransferCashAccount')}>
                {accounts.map(a => (
                  <option key={a.id} value={a.id}>{a.name} · {fmtTotal(cashBalance(state, a.id))} QAR</option>
                ))}
              </ModernSelect>
            )}
            <small>{fixedAccountId ? t('usdtSettlementFixedHint') : t('merchantTransferCashHint')}</small>
          </div>

          <div className="ld-form-grid">
            {!source && (
              <div className="ld-field">
                <label htmlFor="mt-date">{t('merchantTransferDate')}</label>
                <div style={{ position: 'relative' }}>
                  <input id="mt-date" className="ld-input" type="datetime-local" max={nowInput()} value={date} onChange={(e) => setDate(e.target.value)} style={{ paddingInlineStart: 34 }} />
                  <CalendarDays size={14} style={{ position: 'absolute', insetInlineStart: 11, top: 12, color: 'var(--muted)', pointerEvents: 'none' }} />
                </div>
              </div>
            )}
            <div className="ld-field">
              <label htmlFor="mt-note">{t('merchantTransferNote')}</label>
              <input id="mt-note" className="ld-input" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>

          <div className="ld-preview">
            <div className="ld-preview-title">{t('merchantTransferPreview')}</div>
            <div className="ld-preview-row">
              {direction === 'sent' ? <ArrowUpRight /> : <ArrowDownLeft />}
              <span>
                {direction === 'sent' ? t('merchantTransferStockOut') : t('merchantTransferStockIn')}: <strong>{fmtTotal(amountNum)} USDT</strong>
                {' · '}{direction === 'sent' ? '−' : '+'}{fmtTotal(amountNum)} → {fmtTotal(direction === 'sent' ? availableStock - amountNum : availableStock + amountNum)} USDT
              </span>
            </div>
            <div className="ld-preview-row">
              <Wallet />
              <span>
                {direction === 'sent' ? t('merchantTransferCashIn') : t('merchantTransferCashOut')}: <strong>{fmtTotal(cashValue)} QAR</strong>
                {' · '}{account?.name ?? '—'}
              </span>
            </div>
            <div className="ld-preview-after">{t('merchantTransferCashAfter')}: {fmtTotal(cashAfter)} QAR</div>
            <div className="ld-preview-note">{t('merchantTransferNoOrder')} · {priceNum > 0 ? `${fmtTotal(priceNum)} QAR/USDT` : '—'}</div>
          </div>
          {error && <div className="ld-connected-line" style={{ color: 'var(--bad)' }}><Info /> {error}</div>}
        </div>

        <div className="ld-dialog-foot">
          <button type="button" className="ld-btn secondary" onClick={onClose}>{t('cancel')}</button>
          <button type="button" className="ld-btn primary" disabled={busy || !!error} onClick={() => { void save(); }}>
            <Handshake /> {t('merchantTransferSave')}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
