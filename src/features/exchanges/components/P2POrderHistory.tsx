import { useState } from 'react';
import { ChevronDown, ExternalLink, History } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useT } from '@/lib/i18n';
import { useP2POrderHistory } from '../hooks/useP2POrderAlerts';
import { openBinanceOrderInApp } from '../open-binance';

/** Collapsible log of every Binance P2P order the alert has seen. */
export function P2POrderHistory() {
  const t = useT();
  const { data: rows } = useP2POrderHistory();
  const [expanded, setExpanded] = useState(false);
  if (!rows || rows.length === 0) return null;

  return (
    <div className="rounded-md border bg-card px-3 py-2 text-sm">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 font-medium"
        aria-expanded={expanded}
      >
        <History className="h-4 w-4 text-muted-foreground" />
        <span className="flex-1 text-start">{t('p2pHistoryTitle')} ({rows.length})</span>
        <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} />
      </button>
      {expanded && <P2POrderHistoryList rows={rows} />}
    </div>
  );
}

/** The scrollable list of seen Binance P2P orders. */
export function P2POrderHistoryList({ rows }: { rows: NonNullable<ReturnType<typeof useP2POrderHistory>['data']> }) {
  const t = useT();
  return (
        <div className="mt-2 flex max-h-[50vh] flex-col gap-2 overflow-y-auto">
          {rows.map((r) => {
            const state = r.resolved_at ? t('p2pHistoryClosed') : r.acknowledged_at ? t('p2pHistoryAcknowledged') : t('p2pHistoryOpen');
            return (
              <div key={r.id} className="rounded-md border bg-muted/40 p-2">
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <span className={r.side === 'buy' ? 'text-emerald-600' : 'text-destructive'}>
                    {r.side === 'buy' ? t('p2pAlertBuy') : t('p2pAlertSell')} {r.amount?.toLocaleString() ?? ''} {r.asset ?? 'USDT'}
                  </span>
                  {r.total != null && <span>{r.total.toLocaleString()} {r.fiat ?? ''}</span>}
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="truncate">{r.counterparty ?? ''} · #{r.order_number}</span>
                  <Badge variant="outline">{state}</Badge>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>{new Date(r.first_seen_at).toLocaleString()}</span>
                  <button
                    type="button"
                    onClick={() => openBinanceOrderInApp(r.order_number)}
                    className="inline-flex items-center gap-1 text-primary underline"
                  >
                    {t('p2pAlertOpenBinance')}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
  );
}
