import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/auth-context';
import { useT } from '@/lib/i18n';
import { WatchReport } from './WatchReport';
import { readReconciliation, readDeals, type Deal } from './watch-deals';
import { marginReport, reportingDay } from './watch-reports';
import type { WatchItem, WatchLocation } from './watch-inventory';

export function WatchReports({
  alertsOnly = false,
  merchantId,
  revision,
  matches,
  profit,
  items,
  locations,
  deals,
  reload,
}: {
  alertsOnly?: boolean;
  merchantId: string;
  revision: number;
  matches: boolean;
  profit: number;
  items: WatchItem[];
  locations: WatchLocation[];
  deals: Deal[];
  reload: () => Promise<void>;
}) {
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const { userId } = useAuth();
  const client = useQueryClient();
  const [month, setMonth] = useState(() => reportingDay().slice(0, 7));
  const [city, setCity] = useState('');
  const [brand, setBrand] = useState('');
  const check = useQuery({
    queryKey: ['watch-reconciliation', userId, merchantId, revision],
    queryFn: readReconciliation,
    refetchInterval: 30000,
    retry: 1,
    gcTime: 0,
  });
  const result = check.isError ? undefined : check.data;
  const report = (list: Deal[]) => marginReport(list, items, locations, month, city, brand, ar, merchantId);
  const stale = !!result && (result.revision !== revision || !matches);
  const lastRefresh = useRef(0);
  useEffect(() => {
    if (!stale || Date.now() - lastRefresh.current < 10000) return;
    lastRefresh.current = Date.now();
    void reload()
      .then(() =>
        Promise.all(
          ['watch-deals', 'watch-funds', 'funding-status', 'watch-reconciliation'].map((q) =>
            client.invalidateQueries({ queryKey: [q] }),
          ),
        ),
      )
      .catch(() => undefined);
  }, [stale, check.dataUpdatedAt, revision, matches, reload, client]);
  if (alertsOnly) return null;
  return (
    <div className="min-w-0 space-y-2 rounded-lg border p-3">
      <details hidden={alertsOnly} className="border-t pt-2">
        <summary className="cursor-pointer font-semibold">
          {t('Monthly margin by sale city and brand', 'الربح الشهري حسب مدينة البيع والعلامة')}
        </summary>
        <div className="my-3 flex flex-wrap gap-2">
          <input
            aria-label={t('Month', 'الشهر')}
            className="min-w-0 rounded border bg-background text-foreground p-2"
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
          <select
            aria-label={t('City', 'المدينة')}
            className="max-w-full rounded border bg-background text-foreground p-2"
            value={city}
            onChange={(e) => setCity(e.target.value)}
          >
            <option value="">{t('All cities', 'كل المدن')}</option>
            {[...new Set(locations.map((l) => l.city))].sort().map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <select
            aria-label={t('Brand', 'العلامة')}
            className="max-w-full rounded border bg-background text-foreground p-2"
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
          >
            <option value="">{t('All brands', 'كل العلامات')}</option>
            {[...new Set(items.map((w) => w.brand))].sort().map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </div>
        {month && (
          <WatchReport report={report(deals)} getReport={async () => report((await readDeals()).deals)} />
        )}
      </details>
    </div>
  );
}
