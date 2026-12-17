import { ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useT } from '@/lib/i18n';
import type { P2POrderHistoryRow } from '../hooks/useP2POrderAlerts';
import { openBinanceOrderInApp } from '../open-binance';

/** The log of every Binance P2P order the alert has seen, newest first. */
export function P2POrderHistoryList({ rows }: { rows: P2POrderHistoryRow[] }) {
  const t = useT();
  return (
    <div className="flex max-h-[50vh] flex-col gap-2 overflow-y-auto">
      {rows.map((r) => {
        const state = r.resolved_at ? t('p2pHistoryClosed') : r.acknowledged_at ? t('p2pHistoryAcknowledged') : t('p2pHistoryOpen');
        return (
          <div key={r.id} className="rounded-lg border bg-muted/40 p-2 text-sm">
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
