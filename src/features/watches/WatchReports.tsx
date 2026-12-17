import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/auth-context';
import { useT } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { WatchReport } from './WatchReport';
import { readReconciliation, readDeals, fmt, qar, type Deal } from './watch-deals';
import { marginReport, reconciliationIssues, reportingDay } from './watch-reports';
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
  const issues = result ? reconciliationIssues(result, revision, matches, profit, ar) : [];
  const report = (list: Deal[]) => marginReport(list, items, locations, month, city, brand, ar, merchantId);
  const [failed, setFailed] = useState(false);
  async function refresh() {
    setFailed(false);
    try {
      await reload();
      await Promise.all(
        ['watch-deals', 'watch-funds', 'funding-status', 'watch-reconciliation'].map((q) =>
          client.invalidateQueries({ queryKey: [q] }),
        ),
      );
    } catch {
      setFailed(true);
    }
  }
  if (alertsOnly && !failed && !check.isError && !issues.length && !result?.unassigned) return null;
  return (
    <div className="min-w-0 space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{t('Reconciliation', 'المطابقة')}</strong>
        <Button size="sm" variant="outline" disabled={check.isFetching} onClick={() => void refresh()}>
          {t('Refresh', 'تحديث')}
        </Button>
      </div>
      {(failed || check.isError) && (
        <p role="alert">
          {t(
            'Could not verify balances. Refresh before trading.',
            'تعذر التحقق من الأرصدة. حدّث قبل التداول.',
          )}
        </p>
      )}
      {check.isLoading && <p>{t('Checking balances…', 'جارٍ التحقق من الأرصدة…')}</p>}
      {result && (
        <>
          {issues.length ? (
            <div role="alert" className="break-words rounded border border-destructive p-2 text-destructive">
              <strong>{t('Pause trading and verify', 'أوقف التداول وتحقق')}</strong>
              {issues.map((issue) => (
                <p key={issue}>{issue}</p>
              ))}
            </div>
          ) : (
            !failed && (
              <p>
                {t(
                  'Balances, settlements, custody and margin agree',
                  'تطابقت الأرصدة والتسويات والعهدة والأرباح',
                )}
              </p>
            )
          )}
          {!!result.unassigned && (
            <p role="alert">
              {t('Stock missing a location', 'مخزون بلا موقع')} · {result.unassigned}
            </p>
          )}
          <details>
            <summary className="cursor-pointer text-muted-foreground">
              {new Date(result.checked).toLocaleString(ar ? 'ar-QA' : 'en-GB', { timeZone: 'Asia/Qatar' })} ·
              UTC+3 · #{result.revision}
            </summary>
            <p>
              {t('Open shipments', 'الشحنات المفتوحة')} · {result.inTransit} ·{' '}
              {t('Lifetime margin', 'الربح الإجمالي')} <bdi>{qar(result.margin)}</bdi>
            </p>
            {result.accounts.map((a) => (
              <div className="mt-2 break-words border-t pt-2" key={a.source}>
                <strong>
                  {a.source} · {a.currency}
                </strong>
                <p>
                  {t('Book', 'الدفتر')} {fmt(a.balance)} · {t('Journal', 'السجل')}{' '}
                  {a.journal === null ? '—' : fmt(a.journal)} · Tracker{' '}
                  {a.tracker === null ? '—' : fmt(a.tracker)}
                </p>
                <p>
                  {t('Held / journal', 'المحجوز / السجل')} {fmt(a.held)} /{' '}
                  {a.reserved === null ? '—' : fmt(a.reserved)}
                </p>
              </div>
            ))}
          </details>
        </>
      )}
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
