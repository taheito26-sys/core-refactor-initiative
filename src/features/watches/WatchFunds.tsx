import { WatchShipments } from './WatchShipments';
import { WatchDeals } from './WatchDeals';
import { WatchReservations } from './WatchReservations';
import type { WatchItem, WatchLocation } from './watch-inventory';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Coins, Landmark, RefreshCw } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useAuth } from '@/features/auth/auth-context';
import { Button } from '@/components/ui/button';
import { loadWatchBalances } from './watch-balances';

export function WatchFunds({
  tab,
  book,
  merchantId,
  items,
  locations,
  reload,
}: {
  tab: import('./watch-dashboard').WatchPage;
  book?: import('./watch-deals').DealBook;
  merchantId: string;
  items: WatchItem[];
  locations: WatchLocation[];
  reload: () => Promise<void>;
}) {
  const client = useQueryClient();
  const { userId } = useAuth();
  const ar = useT().isRTL;
  const funds = useQuery({
    queryKey: ['watch-funds', userId, merchantId],
    queryFn: () => loadWatchBalances(merchantId),
    enabled: !!userId,
    gcTime: 0,
    retry: 1,
    refetchInterval: 60000,
  });
  const fmt = (amount: number, digits = 2) =>
    amount.toLocaleString('en-US', { maximumFractionDigits: digits });
  const labels = {
    bank: ar ? 'بنك' : 'Bank',
    hand: ar ? 'نقد' : 'Cash',
    vault: ar ? 'خزنة' : 'Vault',
    merchant_custody: '',
  };
  return (
    <section className="ch-card watch-funds" aria-label={ar ? 'الأرصدة' : 'Balances'}>
      <div hidden={tab !== 'dashboard' && !funds.isError}>
        <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
          <div>
            <h2 className="font-semibold">{ar ? 'الأرصدة المشتركة' : 'Shared balances'}</h2>
            <p className="text-xs text-muted-foreground">
              {ar ? 'آخر بيانات متزامنة' : 'Synced records'}
              {funds.isSuccess && (
                <>
                  {' '}
                  · {ar ? 'آخر تحقق' : 'Checked'} {new Date(funds.dataUpdatedAt).toLocaleTimeString()}
                </>
              )}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            disabled={funds.isFetching}
            onClick={() => {
              void funds.refetch();
              void client.invalidateQueries({ queryKey: ['funding-status'] });
            }}
            aria-label={ar ? 'تحديث الأرصدة' : 'Refresh balances'}
          >
            <RefreshCw className={'h-4 w-4 ' + (funds.isFetching ? 'animate-spin' : '')} />
          </Button>
        </div>
      </div>
      {funds.isError ? (
        <p role="alert" className="p-4 text-sm text-destructive">
          {ar ? 'تعذر التحقق من الأرصدة. حاول التحديث.' : 'Could not verify balances. Refresh to retry.'}
        </p>
      ) : !funds.data ? (
        <p role="status" className="p-4 text-sm">
          {ar ? 'جارٍ التحميل…' : 'Checking balances…'}
        </p>
      ) : (
        <>
          <div hidden={tab !== 'dashboard'}>
            <div className="watch-values">
              {[
                {
                  to: 'stock',
                  icon: Coins,
                  title: ar ? 'مخزون USDT' : 'USDT stock',
                  value: fmt(funds.data.usdt, 8) + ' USDT',
                },
                {
                  to: 'cash',
                  icon: Landmark,
                  title: ar ? 'إجمالي حسابات الريال' : 'QAR accounts',
                  value: fmt(funds.data.qar) + ' QAR',
                },
              ].map(({ to, icon: Icon, title, value }) => (
                <div key={to} className="min-w-0">
                  <span className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Icon className="h-4 w-4 text-primary" />
                    {title}
                  </span>
                  <bdi dir="ltr" className="mt-2 block break-words text-2xl font-bold tabular-nums">
                    {value}
                  </bdi>
                </div>
              ))}
            </div>
            <details className="border-t px-4 py-3 text-sm">
              <summary className="cursor-pointer font-medium">
                {ar ? 'الحسابات حسب العملة' : 'Accounts by currency'} ({funds.data.accounts.length})
              </summary>
              {funds.data.accounts.map((account) => (
                <div key={account.id} className="mt-2 flex flex-wrap justify-between gap-1 border-t pt-2">
                  <span>
                    {account.name} · {labels[account.type] ?? account.type}
                  </span>
                  <bdi dir="ltr" className="font-semibold tabular-nums">
                    {fmt(account.amount, 8)} {account.currency}
                  </bdi>
                </div>
              ))}
            </details>
          </div>
          <WatchDeals
            tab={tab}
            book={book}
            merchantId={merchantId}
            items={items}
            locations={locations}
            balances={funds.data}
            reload={reload}
          />
          {tab === 'dashboard' && (
            <>
              <WatchReservations merchantId={merchantId} balances={funds.data} items={items} />
            </>
          )}
        </>
      )}
      {tab === 'stock' && (
        <details className="border-t p-4">
          <summary>{ar ? 'الشحن والنقل' : 'Shipping & transfers'}</summary>
          <WatchShipments
            merchantId={merchantId}
            items={items}
            locations={locations}
            reload={reload}
            balances={funds.isSuccess ? funds.data : undefined}
          />
        </details>
      )}
    </section>
  );
}
