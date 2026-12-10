import { useEffect } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Clock3,
  ExternalLink,
  Info,
  RefreshCw,
  X,
} from 'lucide-react';
import type { MerchantPerformance } from './merchant-performance';
import { qatarDay } from './merchant-performance';
import { useMerchantDetail, type MerchantAdState, type MerchantEvent } from './useMerchantDetail';
import type { MerchantFlowPoint } from './useMarketRadar';

const numberText = (value: number | null | undefined, digits = 0) =>
  value == null || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('en-US', { maximumFractionDigits: digits });

const priceText = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : value.toFixed(3);

const signed = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : ''}${numberText(value, 2)}`;

const initial = (name: string) => (name.trim()[0] || '?').toUpperCase();

const normalizeRate = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return null;
  return value > 1 ? value / 100 : value;
};

function FlowChart({ points, L }: { points: MerchantFlowPoint[]; L: (en: string, ar: string) => string }) {
  const days = [...new Set(points.map((point) => point.day))].sort().slice(-30);
  if (days.length === 0) {
    return <div className="rr-mp-chart-empty">{L('Flow history builds after the next scans.', 'يُبنى سجل التدفق بعد المسحات القادمة.')}</div>;
  }
  const rows = days.map((day) => ({
    day,
    sold: points.filter((point) => point.day === day && point.side === 'sell').reduce((sum, point) => sum + point.sold_qty, 0),
    bought: points.filter((point) => point.day === day && point.side === 'buy').reduce((sum, point) => sum + point.bought_qty, 0),
  }));
  const max = Math.max(1, ...rows.map((row) => Math.max(row.sold, row.bought)));
  const width = 360;
  const height = 132;
  const pad = { left: 8, right: 8, top: 8, bottom: 18 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const step = innerW / Math.max(1, rows.length);
  const barW = Math.max(2, Math.min(8, step / 2.6));

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="rr-mp-chart-svg" preserveAspectRatio="none" role="img" aria-label={L('Daily sold and bought volume', 'الحجم اليومي المباع والمشترى')}>
      <line x1={pad.left} x2={width - pad.right} y1={pad.top + innerH} y2={pad.top + innerH} className="rr-mp-chart-axis" />
      {rows.map((row, index) => {
        const x = pad.left + index * step + (step - barW * 2) / 2;
        const sellH = (row.sold / max) * innerH;
        const buyH = (row.bought / max) * innerH;
        return (
          <g key={row.day}>
            <rect x={x} y={pad.top + innerH - sellH} width={barW} height={sellH} rx="1" className="rr-mp-bar-sell" />
            <rect x={x + barW} y={pad.top + innerH - buyH} width={barW} height={buyH} rx="1" className="rr-mp-bar-buy" />
          </g>
        );
      })}
      <text x={pad.left} y={height - 4} className="rr-mp-chart-label">{rows[0].day.slice(5)}</text>
      <text x={width - pad.right} y={height - 4} textAnchor="end" className="rr-mp-chart-label">{rows[rows.length - 1].day.slice(5)}</text>
    </svg>
  );
}

function PriceChart({ points, L }: { points: MerchantFlowPoint[]; L: (en: string, ar: string) => string }) {
  const sell = points.filter((point) => point.side === 'sell' && point.price_close != null);
  const buy = points.filter((point) => point.side === 'buy' && point.price_close != null);
  if (sell.length < 2 && buy.length < 2) {
    return <div className="rr-mp-chart-empty">{L('Price history builds after a few scans.', 'يُبنى سجل الأسعار بعد عدة مسحات.')}</div>;
  }
  const values = [...sell, ...buy].map((point) => point.price_close as number);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(0.001, max - min);
  const width = 360;
  const height = 118;
  const pad = { left: 8, right: 8, top: 8, bottom: 18 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const count = Math.max(sell.length, buy.length);
  const x = (index: number) => pad.left + (index / Math.max(1, count - 1)) * innerW;
  const y = (value: number) => pad.top + (1 - (value - min) / span) * innerH;
  const path = (rows: MerchantFlowPoint[]) => rows.map((row, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(row.price_close as number).toFixed(1)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="rr-mp-chart-svg" preserveAspectRatio="none" role="img" aria-label={L('Sell and buy price history', 'تاريخ أسعار البيع والشراء')}>
      <line x1={pad.left} x2={width - pad.right} y1={pad.top + innerH} y2={pad.top + innerH} className="rr-mp-chart-axis" />
      {buy.length >= 2 && <path d={path(buy)} className="rr-mp-line-buy" />}
      {sell.length >= 2 && <path d={path(sell)} className="rr-mp-line-sell" />}
      <text x={pad.left} y={height - 4} className="rr-mp-chart-label">{priceText(max)}</text>
      <text x={width - pad.right} y={height - 4} textAnchor="end" className="rr-mp-chart-label">{priceText(min)}</text>
    </svg>
  );
}

const eventLabel = (event: MerchantEvent, L: (en: string, ar: string) => string) => {
  switch (event.event_type) {
    case 'new_ad': return L('New ad', 'إعلان جديد');
    case 'removed_ad': return L('Ad removed', 'إعلان أُزيل');
    case 'price_up': return L('Price raised', 'رفع السعر');
    case 'price_down': return L('Price lowered', 'خفض السعر');
    case 'stock_drain': return event.side === 'buy' ? L('Buy stock drained', 'نقص مخزون الشراء') : L('Sell stock drained', 'نقص مخزون البيع');
    case 'restock': return L('Restocked', 'إعادة تعبئة');
    case 'online': return L('Came online', 'اتصل');
    case 'offline': return L('Went offline', 'انقطع');
    default: return event.event_type.replace(/_/g, ' ');
  }
};

const eventValue = (event: MerchantEvent) => {
  if (event.event_type === 'stock_drain' && event.delta_qty != null) return `-${numberText(Math.abs(event.delta_qty), 2)} USDT`;
  if (event.event_type === 'restock' && event.delta_qty != null) return `+${numberText(event.delta_qty, 2)} USDT`;
  if (event.event_type === 'price_up' || event.event_type === 'price_down') return priceText(event.price);
  if (event.price != null) return `${priceText(event.price)} QAR`;
  if (event.available != null) return `${numberText(event.available)} USDT`;
  return '—';
};

const eventTone = (event: MerchantEvent) => {
  if (event.event_type === 'price_up' || event.event_type === 'restock' || event.event_type === 'online') return 'is-up';
  if (event.event_type === 'price_down' || event.event_type === 'stock_drain' || event.event_type === 'offline') return 'is-down';
  return 'is-neutral';
};

function AdRow({ ad, L, lang }: { ad: MerchantAdState; L: (en: string, ar: string) => string; lang: 'en' | 'ar' }) {
  return (
    <div className={`rr-mp-ad is-${ad.side}`}>
      <div className="rr-mp-ad-head">
        <span className={`rr-mp-side-badge is-${ad.side}`}>{ad.side === 'sell' ? L('SELL', 'بيع') : L('BUY', 'شراء')}</span>
        <b>{priceText(ad.price)} <small>QAR</small></b>
        <span>{numberText(ad.available)} <small>USDT</small></span>
      </div>
      <div className="rr-mp-ad-meta">
        <span>{L('limits', 'الحدود')} {numberText(ad.min_amount)}–{numberText(ad.max_amount)}</span>
        <span>{ad.methods.length > 0 ? ad.methods.join(' · ') : L('no payment methods', 'لا طرق دفع')}</span>
        <span>{L('seen', 'آخر ظهور')} {ad.last_seen ? new Date(ad.last_seen).toLocaleTimeString(lang === 'ar' ? 'ar-QA' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'}</span>
      </div>
    </div>
  );
}

export function MerchantPerformanceDrawer({
  userNo,
  fallback,
  onClose,
  L,
  lang,
}: {
  userNo: string;
  fallback: MerchantPerformance | null;
  onClose: () => void;
  L: (en: string, ar: string) => string;
  lang: 'en' | 'ar';
}) {
  const { hourly, flowDaily, ads, events, totals, profile, loading, error } = useMerchantDetail(userNo);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const nick = profile?.nick || fallback?.nick || userNo;
  const completion = normalizeRate(profile?.finish_rate_30d ?? fallback?.completion);
  const monthBuy = profile?.month_buy_orders ?? fallback?.monthBuyOrders ?? 0;
  const monthSell = profile?.month_sell_orders ?? fallback?.monthSellOrders ?? 0;
  const monthOrders = monthBuy + monthSell || profile?.month_orders || fallback?.monthOrders || 0;
  const today = qatarDay();
  const sold30 = flowDaily.filter((point) => point.side === 'sell').reduce((sum, point) => sum + point.sold_qty, 0);
  const bought30 = flowDaily.filter((point) => point.side === 'buy').reduce((sum, point) => sum + point.bought_qty, 0);
  const restock30 = flowDaily.reduce((sum, point) => sum + point.restocked_qty, 0);
  const soldToday = flowDaily.filter((point) => point.side === 'sell' && point.day === today).reduce((sum, point) => sum + point.sold_qty, 0);
  const boughtToday = flowDaily.filter((point) => point.side === 'buy' && point.day === today).reduce((sum, point) => sum + point.bought_qty, 0);
  const dayAgo = Date.now() - 86_400_000;
  const sold24h = hourly.filter((point) => point.side === 'sell' && new Date(point.hour).getTime() >= dayAgo).reduce((sum, point) => sum + point.sold_qty, 0);
  const bought24h = hourly.filter((point) => point.side === 'buy' && new Date(point.hour).getTime() >= dayAgo).reduce((sum, point) => sum + point.bought_qty, 0);
  const lifetimeSold = totals.reduce((sum, row) => sum + row.sold_qty, 0);
  const lifetimeBought = totals.reduce((sum, row) => sum + row.bought_qty, 0);
  const lifetimeRestock = totals.reduce((sum, row) => sum + row.restocked_qty, 0);
  const sellAds = ads.filter((ad) => ad.side === 'sell');
  const buyAds = ads.filter((ad) => ad.side === 'buy');

  return (
    <div className="rr-mp-drawer-backdrop" onClick={onClose}>
      <aside className="rr-mp-drawer" onClick={(event) => event.stopPropagation()} aria-label={nick}>
        <header className="rr-mp-drawer-head">
          <div className="rr-mp-drawer-id">
            <span className="pmr-avatar pmr-avatar-lg">{initial(nick)}</span>
            <div>
              <div className="rr-mp-drawer-title">
                <h3 dir="auto">{nick}</h3>
                <span className={`pmr-online ${(profile?.online ?? fallback?.online) ? 'is-online' : ''}`}>
                  <span /> {(profile?.online ?? fallback?.online) ? L('online', 'متصل') : L('offline', 'غير متصل')}
                </span>
              </div>
              <p>
                {fallback?.sellRank != null && <span className="rr-sell">S#{fallback.sellRank} · {priceText(fallback.sellPrice)}</span>}
                {fallback?.sellRank != null && fallback?.buyRank != null && ' · '}
                {fallback?.buyRank != null && <span className="rr-buy">B#{fallback.buyRank} · {priceText(fallback.buyPrice)}</span>}
                {fallback == null && userNo}
              </p>
            </div>
          </div>
          <button type="button" className="pmr-icon-btn" onClick={onClose} aria-label={L('Close', 'إغلاق')}><X size={17} /></button>
        </header>

        <div className="rr-mp-drawer-scroll">
          {error && <p className="rr-mp-error">{error}</p>}
          {loading && flowDaily.length === 0 && <p className="rr-mp-loading"><RefreshCw size={14} className="rr-spin" /> {L('Loading every recorded signal…', 'جارٍ تحميل كل الإشارات المسجلة…')}</p>}

          <div className="rr-mp-drawer-stats">
            <div><span>{L('30d orders', 'طلبات 30 يوم')}</span><strong>{numberText(monthOrders)}</strong></div>
            <div><span>{L('Buy / sell 30d', 'شراء / بيع 30 يوم')}</span><strong><span className="rr-buy">{numberText(monthBuy)}</span> / <span className="rr-sell">{numberText(monthSell)}</span></strong></div>
            <div><span>{L('Completion', 'الإتمام')}</span><strong>{completion == null ? '—' : `${(completion * 100).toFixed(1)}%`}</strong></div>
            <div><span>{L('All-time orders', 'إجمالي الطلبات')}</span><strong>{numberText(profile?.total_orders ?? fallback?.totalOrders)}</strong></div>
            <div><span>{L('Avg release', 'متوسط الإفراج')}</span><strong>{profile?.avg_release_minutes == null ? '—' : `${profile.avg_release_minutes.toFixed(1)}m`}</strong></div>
            <div><span>{L('Counterparties', 'الأطراف المقابلة')}</span><strong>{numberText(profile?.counterparties ?? fallback?.counterparties)}</strong></div>
            <div><span>{L('Registered', 'مسجل منذ')}</span><strong>{profile?.register_days == null ? '—' : `${numberText(profile.register_days)}d`}</strong></div>
            <div><span>{L('Sell / buy ads', 'إعلانات بيع / شراء')}</span><strong>{profile?.sell_ad_count ?? sellAds.length} / {profile?.buy_ad_count ?? buyAds.length}</strong></div>
          </div>

          <section className="rr-mp-drawer-section">
            <div className="rr-mp-drawer-section-head">
              <h4>{L('Volume recorded', 'الحجم المسجل')}</h4>
              <span>{L('stock-drain estimate', 'تقدير نقص المخزون')}</span>
            </div>
            <div className="rr-mp-flow-cards">
              <div className="rr-mp-flow-card is-sell">
                <span><ArrowDownRight size={13} /> {L('Sold', 'مباع')} · 30D</span>
                <strong>{numberText(sold30)} <small>USDT</small></strong>
                <small>{L('today', 'اليوم')} {numberText(soldToday)}</small>
              </div>
              <div className="rr-mp-flow-card is-buy">
                <span><ArrowUpRight size={13} /> {L('Bought', 'مشترى')} · 30D</span>
                <strong>{numberText(bought30)} <small>USDT</small></strong>
                <small>{L('today', 'اليوم')} {numberText(boughtToday)}</small>
              </div>
              <div className="rr-mp-flow-card is-restock">
                <span><RefreshCw size={13} /> {L('Restocked', 'إعادة تعبئة')} · 30D</span>
                <strong>{numberText(restock30)} <small>USDT</small></strong>
                <small>{L('new stock', 'مخزون جديد')}</small>
              </div>
              <div className={`rr-mp-flow-card ${bought30 - sold30 >= 0 ? 'is-buy' : 'is-sell'}`}>
                <span><Activity size={13} /> {L('Net', 'الصافي')} · 30D</span>
                <strong>{signed(bought30 - sold30)} <small>USDT</small></strong>
                <small>{L('bought minus sold', 'مشترى ناقص مباع')}</small>
              </div>
            </div>
            <p className="rr-mp-listing">
              {L('All active ads on the profile', 'كل الإعلانات النشطة في الملف')}:
              {' '}<b className="rr-sell">{numberText(profile?.sell_listing_qty)} USDT</b> {L('sell', 'بيع')}
              {' · '}<b className="rr-buy">{numberText(profile?.buy_listing_qty)} USDT</b> {L('buy', 'شراء')}
            </p>
            <p className="rr-mp-listing">
              {L('Last 24 hours from hourly rollups', 'آخر 24 ساعة من السجلات الساعية')}:
              {' '}<b className="rr-sell">{numberText(sold24h)} USDT</b> {L('sold', 'مباع')}
              {' · '}<b className="rr-buy">{numberText(bought24h)} USDT</b> {L('bought', 'مشترى')}
            </p>
          </section>

          <section className="rr-mp-drawer-section">
            <div className="rr-mp-drawer-section-head">
              <h4>{L('Daily flow · 30 days', 'التدفق اليومي · 30 يوم')}</h4>
              <div className="rr-mp-chart-legend">
                <span><i className="rr-dot rr-dot-sell" /> {L('sold', 'مباع')}</span>
                <span><i className="rr-dot rr-dot-buy" /> {L('bought', 'مشترى')}</span>
              </div>
            </div>
            <div className="rr-mp-chart"><FlowChart points={flowDaily} L={L} /></div>
          </section>

          <section className="rr-mp-drawer-section">
            <div className="rr-mp-drawer-section-head">
              <h4>{L('Price history · 30 days', 'تاريخ السعر · 30 يوم')}</h4>
              <div className="rr-mp-chart-legend">
                <span><i className="rr-dot rr-dot-sell" /> {L('sell', 'بيع')}</span>
                <span><i className="rr-dot rr-dot-buy" /> {L('buy', 'شراء')}</span>
              </div>
            </div>
            <div className="rr-mp-chart"><PriceChart points={flowDaily} L={L} /></div>
          </section>

          <section className="rr-mp-drawer-section">
            <div className="rr-mp-drawer-section-head">
              <h4>{L('Active ads', 'الإعلانات النشطة')}</h4>
              <span>{ads.length} {L('tracked', 'متتبع')}</span>
            </div>
            <div className="rr-mp-ads">
              {ads.length === 0 && <p className="rr-mp-chart-empty">{L('No active ad is stored for this merchant yet.', 'لا يوجد إعلان نشط محفوظ لهذا التاجر بعد.')}</p>}
              {ads.map((ad) => <AdRow key={`${ad.side}-${ad.adv_no}`} ad={ad} L={L} lang={lang} />)}
            </div>
          </section>

          <section className="rr-mp-drawer-section">
            <div className="rr-mp-drawer-section-head">
              <h4>{L('Event timeline', 'الجدول الزمني للأحداث')}</h4>
              <span>{events.length} {L('latest', 'الأحدث')}</span>
            </div>
            <div className="rr-mp-events">
              {events.length === 0 && <p className="rr-mp-chart-empty">{L('Events appear as the scanner sees price, stock and online changes.', 'تظهر الأحداث عندما يرصد الماسح تغيرات السعر والمخزون والاتصال.')}</p>}
              {events.map((event) => (
                <div key={event.id} className="rr-mp-event">
                  <span className={`rr-mp-event-icon ${eventTone(event)}`}><Clock3 size={12} /></span>
                  <div className="rr-mp-event-body">
                    <b>{eventLabel(event, L)}</b>
                    <small>{eventValue(event)}</small>
                  </div>
                  <span className="rr-mp-event-time">
                    {event.created_at ? new Date(event.created_at).toLocaleString(lang === 'ar' ? 'ar-QA' : 'en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="rr-mp-drawer-section">
            <div className="rr-mp-drawer-section-head">
              <h4>{L('Lifetime recorded', 'الإجمالي المسجل')}</h4>
              <span>{L('since first scan', 'منذ أول مسح')}</span>
            </div>
            <div className="rr-mp-lifetime">
              <span>{L('Sold', 'مباع')} <b className="rr-sell">{numberText(lifetimeSold)} USDT</b></span>
              <span>{L('Bought', 'مشترى')} <b className="rr-buy">{numberText(lifetimeBought)} USDT</b></span>
              <span>{L('Restocked', 'إعادة تعبئة')} <b className="rr-accent">{numberText(lifetimeRestock)} USDT</b></span>
            </div>
          </section>

          <p className="rr-mp-disclaimer">
            <Info size={13} />
            {L(
              'Binance does not publish the exact USDT executed per order. Sold and bought are inferred from the fall of the merchant’s visible ad stock between scans; restock is a rise. Order counts, completion, release time and listing quantities are public profile data.',
              'لا تنشر Binance كمية USDT المنفذة بدقة لكل طلب. المباع والمشترى مستنتجان من انخفاض مخزون إعلانات التاجر الظاهر بين المسحات؛ وإعادة التعبئة هي ارتفاع المخزون. عدد الطلبات والإتمام ووقت الإفراج وكميات العرض بيانات ملف عامة.',
            )}
          </p>

          <div className="rr-mp-drawer-footer">
            <a
              className="pmr-drawer-link"
              href={`https://p2p.binance.com/en/advertiserDetail?advertiserNo=${encodeURIComponent(userNo)}`}
              target="_blank"
              rel="noreferrer"
            >
              {L('Open Binance profile', 'افتح ملف Binance')} <ExternalLink size={13} />
            </a>
            <span className="pmr-updated">{L('Profile updated', 'آخر تحديث للملف')} {profile?.updated_at ? new Date(profile.updated_at).toLocaleString(lang === 'ar' ? 'ar-QA' : 'en-GB') : '—'}</span>
          </div>
        </div>
      </aside>
    </div>
  );
}
