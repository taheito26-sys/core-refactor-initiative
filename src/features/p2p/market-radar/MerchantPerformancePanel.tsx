import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  Gauge,
  Info,
  RefreshCw,
  Users,
} from 'lucide-react';
import type { MerchantPerformance, MerchantPerformanceTotals, PerformanceRange } from './merchant-performance';

const numberText = (value: number | null | undefined, digits = 0) =>
  value == null || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('en-US', { maximumFractionDigits: digits });

const priceText = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : value.toFixed(3);

const pctText = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : `${(value * 100).toFixed(1)}%`;

const signed = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : ''}${numberText(value, 2)}`;

const initial = (name: string) => (name.trim()[0] || '?').toUpperCase();

const rangeText = (range: PerformanceRange) => (range === 1 ? '24H' : `${range}D`);

function SideCell({
  side,
  rank,
  price,
  stock,
  ads,
  L,
}: {
  side: 'sell' | 'buy';
  rank: number | null;
  price: number | null;
  stock: number;
  ads: number;
  L: (en: string, ar: string) => string;
}) {
  if (rank == null) {
    return <span className="rr-mp-empty">{L('not on this side', 'غير موجود في هذا الجانب')}</span>;
  }
  return (
    <div className={`rr-mp-side rr-mp-side-${side}`}>
      <div className="rr-mp-side-top">
        <span>#{rank}</span>
        <b>{priceText(price)}</b>
      </div>
      <small>{numberText(stock)} USDT · {ads} {L(ads === 1 ? 'ad' : 'ads', ads === 1 ? 'إعلان' : 'إعلانات')}</small>
    </div>
  );
}

export function MerchantPerformancePanel({
  rows,
  totals,
  range,
  onRange,
  onSelect,
  ownUserNo,
  L,
}: {
  rows: MerchantPerformance[];
  totals: MerchantPerformanceTotals;
  range: PerformanceRange;
  onRange: (range: PerformanceRange) => void;
  onSelect: (userNo: string) => void;
  ownUserNo: string | null;
  L: (en: string, ar: string) => string;
}) {
  const hasFlow = totals.sold + totals.bought > 0;

  return (
    <section className="rr-panel rr-mp-panel" aria-label={L('Merchant performance', 'أداء التجار')}>
      <div className="rr-panel-head">
        <div>
          <span className="rr-panel-kicker"><Gauge size={14} /> {L('MERCHANT INTELLIGENCE', 'ذكاء التجار')}</span>
          <h3>{L('What every merchant is doing', 'ماذا يفعل كل تاجر')}</h3>
          <p>
            {L(
              'Both sides of the book: sell ads (red), buy ads (green), visible stock, inferred volume from stock changes, and Binance’s public 30-day order counts.',
              'جانبا السوق: إعلانات البيع (أحمر)، إعلانات الشراء (أخضر)، المخزون الظاهر، الحجم المستنتج من تغير المخزون، وعدد طلبات 30 يومًا العلني من Binance.',
            )}
          </p>
        </div>
        <div className="rr-ranges" role="group" aria-label={L('Performance window', 'فترة الأداء')}>
          {([1, 7, 30] as PerformanceRange[]).map((value) => (
            <button key={value} type="button" aria-pressed={range === value} onClick={() => onRange(value)}>
              {value === 1 ? '24H' : `${value}D`}
            </button>
          ))}
        </div>
      </div>

      <div className="rr-mp-summary">
        <div className="rr-mp-summary-card is-sell">
          <span><ArrowDownRight size={13} /> {L('Sold to customers', 'مباع للعملاء')} · {rangeText(range)}</span>
          <strong>{numberText(totals.sold)} <small>USDT</small></strong>
          <small>{L('inferred from falling sell-ad stock', 'مستنتج من انخفاض مخزون إعلانات البيع')}</small>
        </div>
        <div className="rr-mp-summary-card is-buy">
          <span><ArrowUpRight size={13} /> {L('Bought from customers', 'مشترى من العملاء')} · {rangeText(range)}</span>
          <strong>{numberText(totals.bought)} <small>USDT</small></strong>
          <small>{L('inferred from falling buy-ad stock', 'مستنتج من انخفاض مخزون إعلانات الشراء')}</small>
        </div>
        <div className="rr-mp-summary-card is-restock">
          <span><RefreshCw size={13} /> {L('Restocked', 'إعادة تعبئة')} · {rangeText(range)}</span>
          <strong>{numberText(totals.restocked)} <small>USDT</small></strong>
          <small>{L('new stock added to either side', 'مخزون جديد أضيف لأي جانب')}</small>
        </div>
        <div className={`rr-mp-summary-card ${totals.net >= 0 ? 'is-buy' : 'is-sell'}`}>
          <span><Activity size={13} /> {L('Net flow', 'صافي التدفق')}</span>
          <strong>{signed(totals.net)} <small>USDT</small></strong>
          <small>{L('bought minus sold', 'مشترى ناقص مباع')}</small>
        </div>
        <div className="rr-mp-summary-card is-neutral">
          <span><Users size={13} /> {L('Merchants', 'التجار')}</span>
          <strong>{totals.merchants}</strong>
          <small>{totals.sellers} {L('sell', 'بيع')} · {totals.buyers} {L('buy', 'شراء')} · {totals.online} {L('online', 'متصل')}</small>
        </div>
      </div>

      {!hasFlow && (
        <p className="rr-mp-note">
          <Info size={13} />
          {L(
            'The flow columns start filling after the next scans compare ad stock. Order counts and listing stock are already live.',
            'تبدأ أعمدة التدفق بالامتلاء بعد مقارنة مخزون الإعلانات في المسحات القادمة. عدد الطلبات والمخزون المعروض مباشران بالفعل.',
          )}
        </p>
      )}

      <div className="rr-mp-table-wrap">
        <table className="rr-mp-table">
          <thead>
            <tr>
              <th>#</th>
              <th>{L('Merchant', 'التاجر')}</th>
              <th><span className="rr-sell">{L('Sell ad', 'إعلان البيع')}</span></th>
              <th><span className="rr-sell">{L('Sold', 'المباع')}</span> · {rangeText(range)}</th>
              <th><span className="rr-buy">{L('Buy ad', 'إعلان الشراء')}</span></th>
              <th><span className="rr-buy">{L('Bought', 'المشترى')}</span> · {rangeText(range)}</th>
              <th>{L('30d buy / sell', 'شراء / بيع 30 يوم')}</th>
              <th>{L('Restock', 'إعادة تعبئة')}</th>
              <th>{L('Done', 'الإتمام')}</th>
              <th>{L('Status', 'الحالة')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((merchant) => {
              const isOwn = merchant.userNo === ownUserNo;
              const inTarget = merchant.bestRank != null && merchant.bestRank >= 3 && merchant.bestRank <= 5;
              const orders = merchant.monthBuyOrders + merchant.monthSellOrders;
              return (
                <tr
                  key={merchant.userNo}
                  className={`${isOwn ? 'is-own' : ''} ${inTarget ? 'is-target' : ''}`}
                  onClick={() => onSelect(merchant.userNo)}
                >
                  <td>
                    <span className={`rr-rank ${merchant.bestRank != null && merchant.bestRank <= 2 ? 'is-low' : inTarget ? 'is-target' : ''}`}>
                      {merchant.bestRank == null ? '—' : `#${merchant.bestRank}`}
                    </span>
                    <small className="rr-mp-ranks">
                      {merchant.sellRank != null && `S#${merchant.sellRank}`}
                      {merchant.sellRank != null && merchant.buyRank != null && ' · '}
                      {merchant.buyRank != null && `B#${merchant.buyRank}`}
                    </small>
                  </td>
                  <td>
                    <div className="rr-merchant">
                      <span className="rr-avatar">{initial(merchant.nick)}</span>
                      <div>
                        <b dir="auto">{merchant.nick}</b>
                        <small>
                          {isOwn
                            ? L('YOUR AD', 'إعلانك')
                            : merchant.sellRank != null && merchant.buyRank != null
                              ? L('both sides', 'الجانبان')
                              : merchant.sellRank != null
                                ? L('seller', 'بائع')
                                : L('buyer', 'مشتري')}
                        </small>
                      </div>
                    </div>
                  </td>
                  <td>
                    <SideCell side="sell" rank={merchant.sellRank} price={merchant.sellPrice} stock={merchant.sellStock} ads={merchant.sellAds} L={L} />
                  </td>
                  <td>
                    <div className="rr-mp-flow is-sell">
                      <b>{numberText(merchant.sold)}</b>
                      <small>USDT</small>
                    </div>
                    <small className="rr-mp-today">{L('today', 'اليوم')} {numberText(merchant.soldToday)}</small>
                  </td>
                  <td>
                    <SideCell side="buy" rank={merchant.buyRank} price={merchant.buyPrice} stock={merchant.buyStock} ads={merchant.buyAds} L={L} />
                  </td>
                  <td>
                    <div className="rr-mp-flow is-buy">
                      <b>{numberText(merchant.bought)}</b>
                      <small>USDT</small>
                    </div>
                    <small className="rr-mp-today">{L('today', 'اليوم')} {numberText(merchant.boughtToday)}</small>
                  </td>
                  <td>
                    <div className="rr-split">
                      <span className="rr-buy">{numberText(merchant.monthBuyOrders)}</span>
                      <i>/</i>
                      <span className="rr-sell">{numberText(merchant.monthSellOrders)}</span>
                    </div>
                    <small className="rr-table-note">{orders} {L('orders', 'طلب')}</small>
                  </td>
                  <td className="rr-accent">+{numberText(merchant.restocked)}</td>
                  <td>{pctText(merchant.completion)}</td>
                  <td>
                    <span className={`rr-mp-online ${merchant.online ? 'is-online' : ''}`}>
                      <span /> {merchant.online ? L('online', 'متصل') : L('offline', 'غير متصل')}
                    </span>
                    <small className="rr-mp-today">{merchant.releaseMinutes == null ? '—' : `${merchant.releaseMinutes.toFixed(1)}m`}</small>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="rr-mp-cards">
        {rows.map((merchant) => {
          const isOwn = merchant.userNo === ownUserNo;
          const orders = merchant.monthBuyOrders + merchant.monthSellOrders;
          return (
            <button
              key={merchant.userNo}
              type="button"
              className={`rr-mp-card ${isOwn ? 'is-own' : ''}`}
              onClick={() => onSelect(merchant.userNo)}
            >
              <div className="rr-mp-card-head">
                <span className={`rr-rank ${merchant.bestRank != null && merchant.bestRank <= 2 ? 'is-low' : ''}`}>
                  {merchant.bestRank == null ? '—' : `#${merchant.bestRank}`}
                </span>
                <span className="rr-mp-card-id">
                  <b dir="auto">{merchant.nick}</b>
                  <small>
                    {merchant.sellRank != null && `S#${merchant.sellRank}`}
                    {merchant.sellRank != null && merchant.buyRank != null && ' · '}
                    {merchant.buyRank != null && `B#${merchant.buyRank}`}
                    {' · '}{orders} {L('orders', 'طلب')}
                  </small>
                </span>
                <span className={`rr-mp-online ${merchant.online ? 'is-online' : ''}`}><span /></span>
              </div>
              <div className="rr-mp-card-sides">
                <div className="rr-mp-card-side is-sell">
                  <span>{L('Sells at', 'يبيع بسعر')}</span>
                  <b>{priceText(merchant.sellPrice)}</b>
                  <small>{numberText(merchant.sellStock)} USDT · {numberText(merchant.sold)} {L('sold', 'مباع')}</small>
                </div>
                <div className="rr-mp-card-side is-buy">
                  <span>{L('Buys at', 'يشتري بسعر')}</span>
                  <b>{priceText(merchant.buyPrice)}</b>
                  <small>{numberText(merchant.buyStock)} USDT · {numberText(merchant.bought)} {L('bought', 'مشترى')}</small>
                </div>
              </div>
              <div className="rr-mp-card-foot">
                <span>{L('Restock', 'إعادة تعبئة')} <b className="rr-accent">+{numberText(merchant.restocked)}</b></span>
                <span>{L('Completion', 'الإتمام')} <b>{pctText(merchant.completion)}</b></span>
                <ChevronRight size={14} />
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
