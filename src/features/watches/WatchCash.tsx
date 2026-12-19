import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Coins, Plus, Wallet } from 'lucide-react';
import { useAuth } from '@/features/auth/auth-context';
import { useT } from '@/lib/i18n';
import { AccountForm, ExchangeForm, MoveForm, Panel, RateForm, UsdtForm } from './WatchCashForms';
import { AccountsView, ActivityView, LinkedView, RatesView } from './WatchCashViews';
import { convert, groupByCurrency, MAIN_CURRENCIES, money, netPosition, readCashOverview } from './watch-cash';

type Segment = 'overview' | 'activity' | 'linked' | 'rates' | 'accounts';

export function WatchCash({ merchantId }: { merchantId: string }) {
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const client = useQueryClient();
  const { userId } = useAuth();
  const [base, setBase] = useState('QAR');
  const [segment, setSegment] = useState<Segment>('overview');
  const overview = useQuery({
    queryKey: ['watch-cash', userId, merchantId],
    queryFn: readCashOverview,
    enabled: !!userId,
    gcTime: 0,
    retry: 1,
    refetchInterval: 30000,
  });
  const refresh = async () => {
    await Promise.all(
      ['watch-cash', 'watch-funds', 'funding-status', 'watch-reconciliation'].map((q) => client.invalidateQueries({ queryKey: [q] })),
    );
  };
  const data = overview.data;
  if (overview.isLoading) return <p role="status">{t('Loading…', 'تحميل…')}</p>;
  if (overview.isError || !data)
    return (
      <p role="alert">
        {t('Could not load cash. ', 'تعذر تحميل النقد. ')}
        <button type="button" onClick={() => void overview.refetch()}>{t('Retry', 'إعادة المحاولة')}</button>
      </p>
    );

  const position = netPosition(data, base);
  const totals = new Map(groupByCurrency(data.accounts));
  const currencies = [...new Set([...MAIN_CURRENCIES, ...totals.keys()])];
  const props = { data, t, refresh };
  const segments: [Segment, string][] = [
    ['overview', t('Overview', 'نظرة عامة')],
    ['activity', t('Activity', 'الحركات')],
    ['linked', t('Linked', 'المرتبط')],
    ['rates', t('Rates', 'الأسعار')],
    ['accounts', t('Accounts', 'الحسابات')],
  ];

  return (
    <div className="grid min-w-0 gap-3 text-sm" data-testid="watch-cash">
      <section className="wd-hero">
        <div className="wd-line">
          <span>{t('Business position', 'مركز الأعمال')} · {base}</span>
          <div className="cs-tabs" role="group" aria-label={t('Show in', 'العرض بعملة')}>
            {MAIN_CURRENCIES.map((c) => (
              <button key={c} type="button" className={'cs-tab' + (base === c ? ' on' : '')} aria-pressed={base === c} onClick={() => setBase(c)}>{c}</button>
            ))}
          </div>
        </div>
        <bdi dir="ltr" className="wd-value" data-testid="net-position">{money(position.net)}</bdi>
        <div className="wd-totals">
          <div>{t('Cash', 'النقد')}<bdi dir="ltr">{money(position.cash)}</bdi></div>
          <div>{t('USDT stock', 'مخزون USDT')}<bdi dir="ltr">{money(position.stock)}</bdi></div>
          <div>{t('Customers owe', 'مستحق من العملاء')}<bdi dir="ltr">{money(position.receivable)}</bdi></div>
          <div>{t('You owe', 'مستحق للموردين')}<bdi dir="ltr">{money(position.payable)}</bdi></div>
        </div>
        {position.unpriced.length > 0 && (
          <small>
            {t('Not counted, no rate set: ', 'غير محسوب لعدم تحديد سعر: ')}{position.unpriced.join(', ')} ·{' '}
            <button type="button" onClick={() => setSegment('rates')}><u>{t('Set rates', 'حدد الأسعار')}</u></button>
          </small>
        )}
      </section>

      <div className="wd-stats">
        {currencies.map((c) => {
          const v = base === c ? null : convert(totals.get(c) ?? 0, c, base, data.rates);
          return (
            <div key={c}>
              {c}
              <bdi dir="ltr">{money(totals.get(c) ?? 0)}</bdi>
              {v !== null && <small dir="ltr">≈ {money(v)} {base}</small>}
            </div>
          );
        })}
        <div>
          {t('USDT stock', 'مخزون USDT')}
          <bdi dir="ltr">{money(data.usdtStock, 8)}</bdi>
        </div>
      </div>

      {!data.enrolled && (
        <p className="text-muted-foreground">
          {t('Your shared balances are being set up. Payments from watch deals start once that finishes.', 'يجري تجهيز الأرصدة المشتركة. تبدأ مدفوعات صفقات الساعات بعد الانتهاء.')}
        </p>
      )}

      <div className="cs-tabs" role="tablist">
        {segments.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={segment === key} className={'cs-tab' + (segment === key ? ' on' : '')} onClick={() => setSegment(key)}>{label}</button>
        ))}
      </div>

      {segment === 'overview' && (
        <>
          <Panel icon={<Wallet size={18} />} title={t('Money in or out', 'إيداع أو سحب')} open><MoveForm {...props} /></Panel>
          <Panel icon={<ArrowLeftRight size={18} />} title={t('Transfer or exchange', 'تحويل أو تصريف')}><ExchangeForm {...props} /></Panel>
          <Panel icon={<Coins size={18} />} title={t('Buy or sell USDT stock', 'شراء أو بيع مخزون USDT')}><UsdtForm {...props} /></Panel>
        </>
      )}
      {segment === 'activity' && <ActivityView data={data} t={t} ar={ar} />}
      {segment === 'linked' && <LinkedView data={data} t={t} ar={ar} base={base} />}
      {segment === 'rates' && (
        <>
          <RatesView data={data} t={t} />
          <Panel icon={<ArrowLeftRight size={18} />} title={t('Set a conversion rate', 'تحديد سعر تحويل')} open><RateForm {...props} /></Panel>
        </>
      )}
      {segment === 'accounts' && (
        <>
          <AccountsView data={data} t={t} />
          <Panel icon={<Plus size={18} />} title={t('Add account', 'إضافة حساب')}><AccountForm t={t} refresh={refresh} /></Panel>
        </>
      )}
    </div>
  );
}
