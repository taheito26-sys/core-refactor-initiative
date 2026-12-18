import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useFundingStatus } from './useFundingStatus';
import { fundingMatches } from './watch-funding';
import { WatchShipments } from './WatchShipments';
import { WatchDeals } from './WatchDeals';
import { WatchReservations } from './WatchReservations';
import type { WatchItem, WatchLocation } from './watch-inventory';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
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
  const [showAccounts, setShowAccounts] = useState(false);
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
  const funding = useFundingStatus(merchantId);
  const status = funding.data;
  const opening = !!status?.pilot && status.revision === null && !funding.isError;
  const ready =
    status?.pilot &&
    status.revision != null &&
    !funding.isError &&
    funds.isSuccess &&
    fundingMatches(funds.data, status);
  const setup =
    tab === 'dashboard' &&
    funds.isSuccess &&
    book &&
    (opening || (ready && (!locations.length || (!items.length && !book.deals.length))));
  const step = opening ? 0 : !locations.length ? 1 : 2;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const fmt = (amount: number, digits = 2) =>
    amount.toLocaleString('en-US', { maximumFractionDigits: digits });
  const qarByType = (type: 'hand' | 'bank') =>
    funds.data?.accounts
      .filter(
        (a) =>
          a.currency === 'QAR' &&
          (type === 'bank' ? a.type === 'bank' : a.type === 'hand' || a.type === 'vault'),
      )
      .reduce((n, a) => n + a.amount, 0) ?? 0;
  const labels = {
    bank: ar ? 'بنك' : 'Bank',
    hand: ar ? 'نقد' : 'Cash',
    vault: ar ? 'خزنة' : 'Vault',
    merchant_custody: '',
  };
  return (
    <>
      {setup && (
        <section className="ch-card watch-panel wf-start">
          <div className="wd-line">
            <strong>{t('Set up your watch business', 'إعداد تجارة الساعات')}</strong>
            <small>{step + 1} / 3</small>
          </div>
          <div className="wf-steps">
            {[t('Balances', 'الأرصدة'), t('Location', 'الموقع'), t('First watch', 'أول ساعة')].map(
              (name, i) => (
                <span key={name} data-done={i <= step}>
                  {name}
                </span>
              ),
            )}
          </div>
          {opening ? (
            <WatchReservations merchantId={merchantId} balances={funds.data!} items={items} />
          ) : (
            <>
              <h2>
                {step === 1
                  ? t('Add your first location', 'أضف موقعك الأول')
                  : t('Record your first purchase', 'سجّل أول عملية شراء')}
              </h2>
              <p>
                {step === 1
                  ? t(
                      'Enter the city and the store or vault where you keep your watches.',
                      'أدخل المدينة واسم المتجر أو الخزنة التي تحفظ فيها ساعاتك.',
                    )
                  : t(
                      'Choose a watch, enter its cost and record how you paid.',
                      'اختر الساعة وأدخل تكلفتها وسجّل طريقة الدفع.',
                    )}
              </p>
              <Link className="wf-primary" to="/c/watches/stock?new=buy">
                {step === 1 ? t('Add location', 'إضافة موقع') : t('Buy watch', 'شراء ساعة')}
              </Link>
            </>
          )}
        </section>
      )}
      <section
        className="ch-card lw-shared"
        hidden={tab !== 'dashboard' && !funds.isError}
        aria-label={ar ? 'الأرصدة' : 'Balances'}
      >
        <div hidden={!showAccounts && !funds.isError}>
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
        {funds.data && !funds.isError && (
          <div hidden={tab !== 'dashboard'}>
            <button
              className="lw-wallets"
              aria-expanded={showAccounts}
              onClick={() => setShowAccounts(!showAccounts)}
            >
              {[
                [t('USDT stock', 'رصيد USDT'), fmt(funds.data.usdt, 8)],
                [t('Bank · QAR', 'بنك · ر.ق'), fmt(qarByType('bank'))],
                [t('Cash · QAR', 'نقد · ر.ق'), fmt(qarByType('hand'))],
              ].map(([label, value]) => (
                <div key={label}>
                  <small>{label}</small>
                  <strong dir="ltr">{value}</strong>
                </div>
              ))}
              <span>{showAccounts ? '−' : '+'}</span>
            </button>
            <details hidden={!showAccounts} className="border-t px-4 py-3 text-sm">
              <summary className="cursor-pointer font-medium">
                {ar ? 'الحسابات حسب العملة' : 'Accounts by currency'} ({funds.data.accounts.length})
              </summary>
              <bdi dir="ltr">{fmt(funds.data.qar)} QAR</bdi>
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
        )}
      </section>
      <section className="ch-card watch-funds">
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
            <WatchDeals
              tab={tab}
              book={book}
              merchantId={merchantId}
              items={items}
              locations={locations}
              balances={funds.data}
              reload={reload}
            />
            {tab === 'dashboard' && !(setup && opening) && (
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
    </>
  );
}
