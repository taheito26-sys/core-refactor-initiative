import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useT } from '@/lib/i18n';
import { parseTrc20Transfers } from '../../../../supabase/functions/_shared/tron';
import { fetchAuditBalances, fetchAuditRecords, fetchUsedGasFreeAddress } from '../address-audit-api';
import { bucketTransfers, summarizeTransfers, topCounterparties, transfersToCsv, type AuditPeriod } from '../address-audit';

const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const when = (iso: string) => (iso ? format(new Date(iso), 'yy-MM-dd HH:mm') : '—');
const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-6)}`;

const TRANSFERS_SHOWN = 100;

const cell: CSSProperties = { padding: '4px 6px', borderTop: '1px solid var(--line)', whiteSpace: 'nowrap', textAlign: 'start', maxWidth: 'none', overflow: 'visible', textOverflow: 'clip' };
// The window sits outside the page's own button colours, so each button names its colour.
const button: CSSProperties = { color: 'var(--text)', borderColor: 'var(--line)' };
const heading: CSSProperties = { fontSize: 10, fontWeight: 800, textTransform: 'uppercase', color: 'var(--muted)' };

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div style={{ overflowX: 'auto', maxHeight: 320, overflowY: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
        <thead>
          <tr>{head.map((h) => <th key={h} style={{ ...cell, ...heading, borderTop: 0 }}>{h}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Amount({ value, direction }: { value: number; direction: 'in' | 'out' }) {
  if (!value) return <span style={{ color: 'var(--muted)' }}>—</span>;
  return <span className="mono" dir="ltr" style={{ color: direction === 'in' ? 'var(--good)' : 'var(--bad)' }}>{direction === 'in' ? '+' : '−'}{fmt(value)}</span>;
}

/** Everything public about one Tron address: balance, USDT in and out, and who it dealt with. */
export function AddressAuditReport({ address, onOpen }: { address: string; onOpen: (next: string) => void }) {
  const t = useT();
  const [period, setPeriod] = useState<AuditPeriod>('day');

  const balances = useQuery({ queryKey: ['address-audit-balances', address], queryFn: () => fetchAuditBalances(address), staleTime: 60_000, retry: false });
  const gasFree = useQuery({ queryKey: ['address-audit-gasfree', address], queryFn: () => fetchUsedGasFreeAddress(address), staleTime: 300_000, retry: 1 });
  const history = useInfiniteQuery({
    queryKey: ['address-audit-records', address],
    queryFn: ({ pageParam }) => fetchAuditRecords(address, pageParam),
    initialPageParam: '',
    getNextPageParam: (last) => last.next || undefined,
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const rows = useMemo(
    () => parseTrc20Transfers(history.data?.pages.flatMap((p) => p.records) ?? [], address, true)
      .sort((a, b) => String(b.transfer_time).localeCompare(String(a.transfer_time))),
    [history.data, address],
  );
  const totals = useMemo(() => summarizeTransfers(rows), [rows]);
  const buckets = useMemo(() => bucketTransfers(rows, period), [rows, period]);
  const others = useMemo(() => topCounterparties(rows), [rows]);

  const download = () => {
    const url = URL.createObjectURL(new Blob([`\uFEFF${transfersToCsv(rows)}`], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `audit-${address}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const addressButton = (other: string | null) => (other
    ? <button type="button" className="mono" dir="ltr" title={other} style={{ background: 'none', border: 0, padding: 0, fontSize: 10, color: 'var(--brand)', textDecoration: 'underline', cursor: 'pointer' }} onClick={() => onOpen(other)}>{short(other)}</button>
    : '—');

  const stats: Array<[string, ReactNode]> = [
    [t('auditBalance'), balances.data ? `${fmt(balances.data.usdt)} USDT` : balances.isError ? '—' : '…'],
    ['TRX', balances.data ? fmt(balances.data.trx) : balances.isError ? '—' : '…'],
    [`${t('auditReceived')} (${totals.receivedCount})`, <Amount value={totals.received} direction="in" />],
    [`${t('auditSent')} (${totals.sentCount})`, <Amount value={totals.sent} direction="out" />],
    [t('auditNet'), <span dir="ltr">{fmt(totals.received - totals.sent)}</span>],
    [t('auditLargestIn'), fmt(totals.largestIn)],
    [t('auditLargestOut'), fmt(totals.largestOut)],
    [t('auditFirst'), when(totals.first)],
    [t('auditLast'), when(totals.last)],
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="mono" dir="ltr" style={{ fontSize: 10, overflowWrap: 'anywhere' }}>{address}</div>
      {gasFree.data && (
        <div style={{ fontSize: 11, color: 'var(--warn)', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {t('auditHasGasFree')}
          <button type="button" className="rowBtn" style={button} onClick={() => onOpen(gasFree.data)}>{t('auditOpenGasFree')} <span className="mono" dir="ltr">{short(gasFree.data)}</span></button>
        </div>
      )}

      {history.isLoading && <div style={{ fontSize: 11, color: 'var(--muted)' }}>{t('auditLoading')}</div>}
      {history.isError && (
        <div style={{ fontSize: 11, color: 'var(--bad)' }}>
          {t('auditFailed')}{' '}
          <button type="button" className="rowBtn" style={button} onClick={() => { void (history.data ? history.fetchNextPage() : history.refetch()); }}>{t('auditRetry')}</button>
        </div>
      )}

      {history.data && (
        <>
          {history.hasNextPage && (
            <div style={{ fontSize: 11, color: 'var(--warn)' }}>
              {t('auditPartial').replace('{date}', totals.first ? new Date(totals.first).toLocaleDateString() : '—')}{' '}
              <button type="button" className="rowBtn" style={button} disabled={history.isFetchingNextPage} onClick={() => { void history.fetchNextPage(); }}>
                {history.isFetchingNextPage ? t('auditLoading') : t('auditLoadOlder')}
              </button>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 6 }}>
            {stats.map(([label, value]) => (
              <div key={label} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '6px 8px', background: 'var(--panel2)' }}>
                <div style={heading}>{label}</div>
                <div className="mono" style={{ fontSize: 12, fontWeight: 800 }}>{value}</div>
              </div>
            ))}
          </div>

          {rows.length === 0 ? (
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>{t('auditEmpty')}</div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {(['day', 'week', 'month'] as const).map((p) => (
                  <button key={p} type="button" className="rowBtn" aria-pressed={period === p} style={period === p ? { borderColor: 'var(--brand)', color: 'var(--brand)', fontWeight: 800 } : button} onClick={() => setPeriod(p)}>
                    {t(p === 'day' ? 'auditByDay' : p === 'week' ? 'auditByWeek' : 'auditByMonth')}
                  </button>
                ))}
                <button type="button" className="rowBtn" style={{ ...button, marginInlineStart: 'auto' }} onClick={download}>⬇ CSV</button>
              </div>

              <Table head={[t('auditPeriod'), t('auditReceived'), t('auditSent'), t('auditNet')]}>
                {buckets.map((b) => (
                  <tr key={b.key}>
                    <td style={cell} dir="ltr">{b.key}</td>
                    <td style={cell}><Amount value={b.received} direction="in" /> {b.receivedCount > 0 && <small>({b.receivedCount})</small>}</td>
                    <td style={cell}><Amount value={b.sent} direction="out" /> {b.sentCount > 0 && <small>({b.sentCount})</small>}</td>
                    <td style={cell} className="mono"><span dir="ltr">{fmt(b.received - b.sent)}</span></td>
                  </tr>
                ))}
              </Table>

              <div style={heading}>{t('auditTopAddresses')}</div>
              <Table head={[t('auditAddress'), t('auditReceived'), t('auditSent'), t('auditCount')]}>
                {others.map((o) => (
                  <tr key={o.address}>
                    <td style={cell}>{addressButton(o.address)}</td>
                    <td style={cell}><Amount value={o.received} direction="in" /></td>
                    <td style={cell}><Amount value={o.sent} direction="out" /></td>
                    <td style={cell}>{o.count}</td>
                  </tr>
                ))}
              </Table>

              <div style={heading}>{t('auditTransfers')} ({Math.min(rows.length, TRANSFERS_SHOWN)} / {rows.length})</div>
              <Table head={[t('auditTime'), t('auditAmount'), t('auditAddress'), 'Hash']}>
                {rows.slice(0, TRANSFERS_SHOWN).map((r) => (
                  <tr key={`${r.direction}-${r.reference}-${r.counterparty}`}>
                    <td style={cell}>{when(r.transfer_time ?? '')}</td>
                    <td style={cell}><Amount value={r.amount} direction={r.direction} /></td>
                    <td style={cell}>{addressButton(r.counterparty)}</td>
                    <td style={cell}><a className="mono" dir="ltr" href={`https://tronscan.org/#/transaction/${r.reference}`} target="_blank" rel="noreferrer">{r.reference.slice(0, 8)}…</a></td>
                  </tr>
                ))}
              </Table>
              <div style={{ fontSize: 10, color: 'var(--muted)' }}>{t('auditNote')}</div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** The report in a full-screen window that stays until Close is pressed. */
export function AddressAuditDialog({ address, onOpen, onClose }: { address: string; onOpen: (next: string) => void; onClose: () => void }) {
  const t = useT();
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        aria-describedby={undefined}
        onInteractOutside={(e) => e.preventDefault()}
        className="tracker-root left-0 top-0 flex h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden border-0 p-0 !animate-none sm:rounded-none [&>button]:hidden"
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '10px 12px', paddingTop: 'calc(10px + env(safe-area-inset-top, 0px))', borderBottom: '1px solid var(--line)' }}>
          <DialogTitle style={{ fontSize: 13 }}>{t('auditTitle')} · USDT TRC20</DialogTitle>
          <button type="button" className="btn secondary" style={button} onClick={onClose}>✕ {t('close')}</button>
        </div>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 12, paddingBottom: 'calc(12px + env(safe-area-inset-bottom, 0px))' }}>
          <AddressAuditReport key={address} address={address} onOpen={onOpen} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
