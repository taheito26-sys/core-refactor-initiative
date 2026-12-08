import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Check,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  ExternalLink,
  Gauge,
  Info,
  Link2,
  Minus,
  Radar,
  RefreshCw,
  ShieldCheck,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { computeFIFO, getWACOP, type TrackerState } from '@/lib/tracker-helpers';
import { getCurrentTrackerState } from '@/lib/tracker-backup';
import { useTheme } from '@/lib/theme-context';
import {
  actionText,
  MerchantDrawer,
  PriceBandChart,
  reasonText,
} from '@/features/p2p/market-radar/MarketRadarCard';
import {
  buildMarketIntelligence,
  type MerchantInsight,
  type MarketIntelligence,
} from '@/features/p2p/market-radar/intelligence';
import { OwnAdLinkDialog } from '@/features/p2p/market-radar/OwnAdLinkDialog';
import {
  buildRadarSignals,
  priceVolatility,
  recommendPrice,
  type RadarSignal,
  type TargetRank,
} from '@/features/p2p/market-radar/radar';
import { useMarketRadar, type RadarMerchant } from '@/features/p2p/market-radar/useMarketRadar';
import '@/features/p2p/p2p-market.css';
import './public-radar.css';

const OWN_USER_KEY = 'raseed.radar.ownUserNo';
const LANG_KEY = 'raseed.radar.lang';

const priceText = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : value.toFixed(3);

const numberText = (value: number | null | undefined, digits = 0) =>
  value == null || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('en-US', { maximumFractionDigits: digits });

const pctText = (value: number | null | undefined, digits = 2) =>
  value == null || !Number.isFinite(value)
    ? '—'
    : `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`;

const signedNumber = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : ''}${numberText(value)}`;

const initial = (name: string) => (name.trim()[0] || '?').toUpperCase();

const changeText = (value: number | null | undefined, L: (en: string, ar: string) => string) => {
  if (value == null) return L('no history yet', 'لا يوجد سجل بعد');
  if (Math.abs(value) < 0.01) return L('flat', 'مستقر');
  return value > 0 ? L('up', 'ارتفع') : L('down', 'انخفض');
};

const signalLabel = (key: RadarSignal['key'], L: (en: string, ar: string) => string) => {
  switch (key) {
    case 'rank4': return L('#4 reference', 'مرجع #4');
    case 'lowest': return L('Lowest ask', 'أدنى عرض');
    case 'depth': return L('Visible depth', 'العمق الظاهر');
    case 'spread': return L('Top-15 spread', 'فارق أعلى 15');
  }
};

const signalMeaning = (signal: RadarSignal, L: (en: string, ar: string) => string) => {
  const up = signal.direction === 'up';
  if (signal.key === 'rank4') return up ? L('The middle of the book is firmer.', 'منتصف السوق أقوى.') : L('The middle of the book is softer.', 'منتصف السوق أضعف.');
  if (signal.key === 'lowest') return up ? L('The bottom ask is rising.', 'أدنى عرض يرتفع.') : L('The bottom ask is falling.', 'أدنى عرض ينخفض.');
  if (signal.key === 'depth') return up ? L('More USDT is visible; supply is building.', 'المزيد من USDT ظاهر؛ العرض يتراكم.') : L('Visible stock is draining.', 'المخزون الظاهر ينخفض.');
  return up ? L('The book is wider; more room between ranks.', 'السوق أوسع؛ مساحة أكبر بين المراكز.') : L('The book is tighter; less room between ranks.', 'السوق أضيق؛ مساحة أقل بين المراكز.');
};

function FlowBar({ buyShare, sellShare, L }: { buyShare: number | null; sellShare: number | null; L: (en: string, ar: string) => string }) {
  const buy = buyShare ?? 50;
  return (
    <div className="rr-flow">
      <div className="rr-flow-head">
        <span><i className="rr-dot rr-dot-buy" /> {L('Buy orders', 'طلبات الشراء')} <b className="rr-buy">{buyShare == null ? '—' : `${buy.toFixed(0)}%`}</b></span>
        <span><i className="rr-dot rr-dot-sell" /> {L('Sell orders', 'طلبات البيع')} <b className="rr-sell">{sellShare == null ? '—' : `${(sellShare ?? 0).toFixed(0)}%`}</b></span>
      </div>
      <div className="rr-flow-track">
        <i className="rr-flow-buy" style={{ width: `${buy}%` }} />
        <i className="rr-flow-sell" style={{ width: `${100 - buy}%` }} />
      </div>
      <small>{L('30-day order split across the top 15', 'توزيع طلبات 30 يومًا على أعلى 15')}</small>
    </div>
  );
}

function Kpi({
  label,
  value,
  hint,
  tone = '',
  big = false,
}: {
  label: string;
  value: string;
  hint: string;
  tone?: string;
  big?: boolean;
}) {
  return (
    <div className={`rr-kpi ${big ? 'rr-kpi-primary' : ''}`}>
      <span>{label}</span>
      <strong className={tone}>{value}</strong>
      <small>{hint}</small>
    </div>
  );
}

function Insight({
  icon,
  label,
  value,
  detail,
  tone = '',
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail: string;
  tone?: string;
}) {
  return (
    <div className="rr-insight">
      <span className={`rr-insight-icon ${tone}`}>{icon}</span>
      <div>
        <span>{label}</span>
        <strong className={tone}>{value}</strong>
        <p>{detail}</p>
      </div>
    </div>
  );
}

function MoverGroup({
  title,
  items,
  kind,
  L,
  onSelect,
}: {
  title: string;
  items: MerchantInsight[];
  kind: 'price' | 'stock' | 'sold';
  L: (en: string, ar: string) => string;
  onSelect: (userNo: string) => void;
}) {
  return (
    <div className="rr-mover-group">
      <h4>{title}</h4>
      {items.length === 0 && <p className="rr-muted">{L('No daily change yet.', 'لا يوجد تغيير يومي بعد.')}</p>}
      {items.slice(0, 3).map((merchant) => {
        const value = kind === 'price'
          ? pctText(merchant.priceChangePct)
          : kind === 'stock'
            ? `${signedNumber(merchant.stockDelta)} USDT`
            : `${numberText(merchant.estimatedSold)} USDT`;
        const tone = kind === 'price'
          ? (merchant.priceChangePct ?? 0) < 0 ? 'rr-down' : 'rr-up'
          : kind === 'stock'
            ? (merchant.stockDelta ?? 0) < 0 ? 'rr-down' : 'rr-up'
            : 'rr-sell';
        return (
          <button key={merchant.userNo} type="button" className="rr-mover" onClick={() => onSelect(merchant.userNo)}>
            <span className="rr-mover-name"><b dir="auto">{merchant.nick}</b><small>#{merchant.rank}</small></span>
            <strong className={tone}>{value}</strong>
          </button>
        );
      })}
    </div>
  );
}

function MerchantTable({
  insights,
  minPrice,
  maxPrice,
  ownUserNo,
  onSelect,
  L,
}: {
  insights: MerchantInsight[];
  minPrice: number;
  maxPrice: number;
  ownUserNo: string | null;
  onSelect: (userNo: string) => void;
  L: (en: string, ar: string) => string;
}) {
  const span = Math.max(0.001, maxPrice - minPrice);

  return (
    <div className="rr-table-wrap">
      <table className="rr-table">
        <thead>
          <tr>
            <th>#</th>
            <th>{L('Merchant', 'التاجر')}</th>
            <th>{L('Ask price', 'سعر البيع')}</th>
            <th>
              <span className="rr-th-split">
                <span className="rr-buy">{L('Buy', 'شراء')}</span>
                <span>/</span>
                <span className="rr-sell">{L('Sell', 'بيع')}</span>
              </span>
              <small>30d</small>
            </th>
            <th>{L('Visible stock', 'المخزون الظاهر')}</th>
            <th>{L('30d stock Δ', 'تغير المخزون 30 يوم')}</th>
            <th>{L('Est. sold', 'المبيع التقديري')}</th>
            <th className="rr-col-secondary">{L('Done', 'الإتمام')}</th>
            <th className="rr-col-secondary">{L('Release', 'الإفراج')}</th>
          </tr>
        </thead>
        <tbody>
          {insights.map((merchant) => {
            const isOwn = merchant.userNo === ownUserNo;
            const inTarget = merchant.rank >= 3 && merchant.rank <= 5;
            const total = merchant.buyOrders30d + merchant.sellOrders30d;
            const width = 8 + ((merchant.price - minPrice) / span) * 92;
            return (
              <tr
                key={merchant.userNo}
                className={`${isOwn ? 'is-own' : ''} ${inTarget ? 'is-target' : ''}`}
                onClick={() => onSelect(merchant.userNo)}
              >
                <td><span className={`rr-rank ${merchant.rank <= 2 ? 'is-low' : inTarget ? 'is-target' : ''}`}>#{merchant.rank}</span></td>
                <td>
                  <div className="rr-merchant">
                    <span className="rr-avatar">{initial(merchant.nick)}</span>
                    <div>
                      <b dir="auto">{merchant.nick}</b>
                      <small>{isOwn ? L('YOUR AD', 'إعلانك') : inTarget ? L('target zone', 'منطقة الهدف') : L('top 15', 'أعلى 15')}</small>
                    </div>
                  </div>
                </td>
                <td>
                  <div className="rr-price-cell">
                    <b>{priceText(merchant.price)}</b>
                    <span className="rr-price-track"><i style={{ width: `${width}%` }} /></span>
                  </div>
                </td>
                <td>
                  <div className="rr-split">
                    <span className="rr-buy">{numberText(merchant.buyOrders30d)}</span>
                    <i>/</i>
                    <span className="rr-sell">{numberText(merchant.sellOrders30d)}</span>
                  </div>
                  <span className="rr-split-track">
                    <i className="rr-split-buy" style={{ flex: merchant.buyOrders30d || 0.001 }} />
                    <i className="rr-split-sell" style={{ flex: merchant.sellOrders30d || 0.001 }} />
                  </span>
                  <small className="rr-table-note">{total === 0 ? L('no orders', 'لا طلبات') : L(`${total} orders`, `${total} طلب`)}</small>
                </td>
                <td><b>{numberText(merchant.available)}</b> <small>USDT</small></td>
                <td className={(merchant.stockDelta ?? 0) < 0 ? 'rr-down' : (merchant.stockDelta ?? 0) > 0 ? 'rr-up' : ''}>
                  {merchant.stockDelta == null ? '—' : `${signedNumber(merchant.stockDelta)} USDT`}
                </td>
                <td className="rr-est-sold">
                  {merchant.estimatedSold == null ? '—' : `${numberText(merchant.estimatedSold)} USDT`}
                  <small>{L('stock drain', 'نقص المخزون')}</small>
                </td>
                <td className="rr-col-secondary">{merchant.completion == null ? '—' : `${(merchant.completion * 100).toFixed(1)}%`}</td>
                <td className="rr-col-secondary">{merchant.releaseMinutes == null ? '—' : `${merchant.releaseMinutes.toFixed(1)}m`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function MerchantCards({
  insights,
  minPrice,
  maxPrice,
  ownUserNo,
  onSelect,
  L,
}: {
  insights: MerchantInsight[];
  minPrice: number;
  maxPrice: number;
  ownUserNo: string | null;
  onSelect: (userNo: string) => void;
  L: (en: string, ar: string) => string;
}) {
  const span = Math.max(0.001, maxPrice - minPrice);

  return (
    <div className="rr-mobile-merchants">
      {insights.map((merchant) => {
        const isOwn = merchant.userNo === ownUserNo;
        const inTarget = merchant.rank >= 3 && merchant.rank <= 5;
        const width = 8 + ((merchant.price - minPrice) / span) * 92;
        const buyShare = merchant.buyShare == null ? null : Math.round(merchant.buyShare);
        const sellShare = buyShare == null ? null : 100 - buyShare;
        return (
          <button
            key={merchant.userNo}
            type="button"
            className={`rr-mobile-merchant ${isOwn ? 'is-own' : ''} ${inTarget ? 'is-target' : ''}`}
            onClick={() => onSelect(merchant.userNo)}
          >
            <div className="rr-mobile-top">
              <span className={`rr-rank ${merchant.rank <= 2 ? 'is-low' : inTarget ? 'is-target' : ''}`}>#{merchant.rank}</span>
              <span className="rr-mobile-id">
                <b dir="auto">{merchant.nick}</b>
                <small>{isOwn ? L('YOUR AD', 'إعلانك') : inTarget ? L('TARGET ZONE', 'منطقة الهدف') : L('TOP 15', 'أعلى 15')} · {merchant.completion == null ? L('n/a completion', 'إتمام غير متاح') : `${(merchant.completion * 100).toFixed(0)}% ${L('completion', 'إتمام')}`}</small>
              </span>
              <span className="rr-mobile-price">{priceText(merchant.price)} <small>QAR</small></span>
            </div>
            <span className="rr-price-track"><i style={{ width: `${width}%` }} /></span>
            <div className="rr-mobile-flow">
              <div className="rr-mobile-flow-side is-buy">
                <span>{L('Merchant buys', 'شراء التاجر')} <small>30D</small></span>
                <b>{numberText(merchant.buyOrders30d)}</b>
                <small>{buyShare == null ? '—' : `${buyShare}%`} {L('of orders', 'من الطلبات')}</small>
              </div>
              <div className="rr-mobile-flow-side is-sell">
                <span>{L('Merchant sells', 'بيع التاجر')} <small>30D</small></span>
                <b>{numberText(merchant.sellOrders30d)}</b>
                <small>{sellShare == null ? '—' : `${sellShare}%`} {L('of orders', 'من الطلبات')}</small>
              </div>
            </div>
            <div className="rr-mobile-stats">
              <div>
                <span>{L('Visible stock', 'المخزون الظاهر')}</span>
                <b>{numberText(merchant.available)} <small>USDT</small></b>
                <small className={(merchant.stockDelta ?? 0) < 0 ? 'rr-down' : 'rr-up'}>{signedNumber(merchant.stockDelta)} {L('24h', '24 س')}</small>
              </div>
              <div>
                <span>{L('Est. sold', 'المبيع التقديري')}</span>
                <b className="rr-sell">{merchant.estimatedSold == null ? '—' : numberText(merchant.estimatedSold)} <small>USDT</small></b>
                <small>{L('from stock drain', 'من نقص المخزون')}</small>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function SignalTile({ signal, L }: { signal: RadarSignal; L: (en: string, ar: string) => string }) {
  const up = signal.direction === 'up';
  const Icon = signal.direction === 'flat' ? Minus : up ? ArrowUpRight : ArrowDownRight;
  const tone = signal.direction === 'flat'
    ? 'rr-muted'
    : signal.key === 'depth' || signal.key === 'spread'
      ? 'rr-accent'
      : up ? 'rr-up' : 'rr-down';
  return (
    <div className="rr-signal">
      <div className="rr-signal-head">
        <span className={`rr-signal-icon ${tone}`}><Icon size={16} /></span>
        <span>{signalLabel(signal.key, L)}</span>
        <small>24H</small>
      </div>
      <strong className={tone}>{pctText(signal.changePct)}</strong>
      <p>{signalMeaning(signal, L)}</p>
    </div>
  );
}

function RadarNav({
  scanTime,
  stale,
  refreshing,
  onRefresh,
  lang,
  onToggleLang,
  L,
  embedded = false,
}: {
  scanTime: string;
  stale: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  lang: 'en' | 'ar';
  onToggleLang: () => void;
  L: (en: string, ar: string) => string;
  embedded?: boolean;
}) {
  return (
    <header className={`rr-nav ${embedded ? 'is-embedded' : ''}`}>
      {embedded ? (
        <div className="rr-brand rr-brand-static">
          <span className="rr-brand-mark"><Radar size={21} /></span>
          <span>
            <b>Raseed <em>Radar</em></b>
            <small>{L('Qatar P2P market intelligence', 'ذكاء سوق P2P القطري')}</small>
          </span>
        </div>
      ) : (
        <Link to="/radar" className="rr-brand">
          <span className="rr-brand-mark"><Radar size={21} /></span>
          <span>
            <b>Raseed <em>Radar</em></b>
            <small>{L('Qatar P2P market intelligence', 'ذكاء سوق P2P القطري')}</small>
          </span>
        </Link>
      )}
      <div className="rr-nav-right">
        <span className="rr-market-pill">QATAR · USDT/QAR</span>
        <span className={`rr-live ${stale ? 'is-stale' : ''}`}><span /> {stale ? L('STALE', 'قديم') : L('LIVE', 'مباشر')}</span>
        <span className="rr-scan-time"><Clock3 size={13} /> {scanTime}</span>
        <button type="button" className="rr-lang" onClick={onToggleLang} aria-label={L('Switch language', 'تغيير اللغة')}>
          {lang === 'ar' ? 'EN' : 'ع'}
        </button>
        <button type="button" className="rr-refresh" onClick={onRefresh} disabled={refreshing} aria-label={L('Refresh data', 'تحديث البيانات')}>
          <RefreshCw size={15} className={refreshing ? 'rr-spin' : ''} />
        </button>
        {!embedded && <Link to="/login" className="rr-app-link">{L('Open app', 'افتح التطبيق')} <ArrowUpRight size={14} /></Link>}
      </div>
    </header>
  );
}

export default function PublicRadarPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { settings, update } = useTheme();
  const [publicLang, setPublicLang] = useState<'en' | 'ar'>(() => {
    try { return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'ar'; } catch { return 'ar'; }
  });
  const lang: 'en' | 'ar' = embedded ? (settings.language === 'en' ? 'en' : 'ar') : publicLang;
  const isRTL = lang === 'ar';
  const L = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const toggleLang = () => {
    if (embedded) {
      update({ language: lang === 'ar' ? 'en' : 'ar' });
      return;
    }
    setPublicLang((value) => (value === 'ar' ? 'en' : 'ar'));
  };
  const { scan, offers, history, merchantDaily, loading, error, refresh } = useMarketRadar('qatar');
  const [targetRank, setTargetRank] = useState<TargetRank>(4);
  const [range, setRange] = useState<'24h' | '7d' | '30d'>('7d');
  const [selected, setSelected] = useState<RadarMerchant | null>(null);
  const [ownUserNo, setOwnUserNo] = useState<string | null>(() => {
    try { return localStorage.getItem(OWN_USER_KEY); } catch { return null; }
  });
  const [linkOpen, setLinkOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (embedded) return;
    document.title = L('Raseed Radar — Qatar P2P Market Intelligence', 'رصيد رادار — ذكاء سوق P2P القطري');
    const description = document.querySelector('meta[name="description"]');
    if (description) {
      description.setAttribute('content', L(
        'Live Qatar P2P market intelligence: top-15 USDT sellers, buy/sell flow, visible stock drain, price history and a price coach that keeps you between rank #3 and #5.',
        'ذكاء مباشر لسوق P2P القطري: أعلى 15 بائع USDT، تدفق الشراء والبيع، نقص المخزون الظاهر، تاريخ الأسعار ومدرب سعر يبقيك بين المراكز 3 و5.',
      ));
    }
    try { localStorage.setItem(LANG_KEY, lang); } catch { /* private mode */ }
  }, [lang, embedded]);

  const cost = useMemo(() => {
    try {
      const raw = getCurrentTrackerState(localStorage) as unknown as TrackerState;
      if (!raw?.batches?.length) return null;
      const derived = computeFIFO(raw.batches, raw.trades || [], raw.usdtTransfers);
      return getWACOP(derived);
    } catch {
      return null;
    }
  }, []);

  const own = ownUserNo ? offers.find((offer) => offer.userNo === ownUserNo) ?? null : null;
  const volatility7d = useMemo(
    () => priceVolatility(history.filter((point) => point.ts >= Date.now() - 7 * 86_400_000)),
    [history],
  );
  const recommendation = useMemo(() => recommendPrice({
    offers,
    targetRank,
    cost,
    ownPrice: own?.price ?? null,
    volatility7d,
  }), [offers, targetRank, cost, own?.price, volatility7d]);

  const intel = useMemo<MarketIntelligence | null>(
    () => (scan ? buildMarketIntelligence(scan, offers, merchantDaily, history) : null),
    [scan, offers, merchantDaily, history],
  );
  const signals = useMemo(() => (scan ? buildRadarSignals(scan, history) : []), [scan, history]);

  const scanAge = scan ? Date.now() - new Date(scan.scanned_at).getTime() : null;
  const stale = scanAge != null && scanAge > 3 * 60_000;
  const scanTime = scan ? new Date(scan.scanned_at).toLocaleTimeString(lang === 'ar' ? 'ar-QA' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) : '—';

  const refreshNow = async () => {
    setRefreshing(true);
    try { await refresh(); } finally { setRefreshing(false); }
  };

  const saveOwnAd = (userNo: string) => {
    try { localStorage.setItem(OWN_USER_KEY, userNo); } catch { /* private mode */ }
    setOwnUserNo(userNo);
  };

  const unlinkOwnAd = () => {
    try { localStorage.removeItem(OWN_USER_KEY); } catch { /* private mode */ }
    setOwnUserNo(null);
  };

  const marketRead = useMemo(() => {
    if (!intel || !scan) return null;
    const buyShare = intel.buyShare;
    const depthChange = intel.depthChange24h;
    const rank4Change = intel.rank4Change24h;
    const sentences: string[] = [];

    if (buyShare != null) {
      if (buyShare >= 55) {
        sentences.push(L(
          `Buy orders are ${buyShare.toFixed(0)}% of the top-15's 30-day activity. More customers are selling USDT into the book, which adds supply and makes a higher ask harder to hold.`,
          `طلبات الشراء تشكل ${buyShare.toFixed(0)}% من نشاط أعلى 15 خلال 30 يومًا. المزيد من العملاء يبيعون USDT في السوق، وهذا يضيف عرضًا ويجعل تثبيت سعر أعلى أصعب.`,
        ));
      } else if (buyShare <= 45) {
        sentences.push(L(
          `Sell orders are ${(intel.sellShare ?? 0).toFixed(0)}% of activity. Customers are buying more USDT than they are selling, so demand is absorbing visible stock and a firmer quote is supported.`,
          `طلبات البيع تشكل ${(intel.sellShare ?? 0).toFixed(0)}% من النشاط. العملاء يشترون USDT أكثر مما يبيعون، لذا الطلب يمتص المخزون الظاهر ويدعم سعرًا أعلى.`,
        ));
      } else {
        sentences.push(L(
          'Buy and sell flow are almost balanced; the ladder is setting the price rather than one-sided pressure.',
          'تدفق الشراء والبيع متوازن تقريبًا؛ قائمة الأسعار هي التي تحدد السعر وليس ضغطًا من طرف واحد.',
        ));
      }
    }

    if (depthChange != null) {
      sentences.push(L(
        `Visible depth is ${changeText(depthChange, L)} ${Math.abs(depthChange).toFixed(1)}% versus 24h ago.`,
        `العمق الظاهر ${changeText(depthChange, L)} ${Math.abs(depthChange).toFixed(1)}% مقارنة بأمس.`,
      ));
    }
    if (rank4Change != null) {
      sentences.push(L(
        `The #4 reference is ${changeText(rank4Change, L)} ${Math.abs(rank4Change).toFixed(2)}% over the same window.`,
        `مرجع #4 ${changeText(rank4Change, L)} ${Math.abs(rank4Change).toFixed(2)}% خلال نفس الفترة.`,
      ));
    }
    if (intel.nearLowestCount > 0) {
      sentences.push(L(
        `${intel.nearLowestCount} of ${offers.length} sellers are within 0.003 QAR of the lowest ask, so the bottom is crowded.`,
        `${intel.nearLowestCount} من ${offers.length} بائعًا ضمن 0.003 ريال من أدنى عرض، لذا القاع مزدحم.`,
      ));
    }

    let headline = L('A balanced, two-way book', 'سوق متوازن الاتجاهين');
    let playbook = L(
      'Two-way flow. Sit near #4 and move in 0.001 steps; do not chase rank #1.',
      'تدفق متوازن. ابقَ قرب #4 وتحرك بخطوات 0.001؛ لا تطارد المركز الأول.',
    );
    if (intel.regime === 'buy-flow') {
      headline = L('Supply is building', 'العرض يتراكم');
      playbook = depthChange != null && depthChange > 2
        ? L('Sellers are adding stock. Stay at #4/#5, protect margin, and lower only in 0.001 steps. Never sit at #1.', 'البائعون يضيفون مخزونًا. ابقَ عند #4/#5، احمِ هامشك، واخفض فقط بخطوات 0.001. لا تجلس في المركز الأول أبدًا.')
        : L('Buy-side flow is heavier. Keep a cushion above the lowest ask and protect margin rather than chasing volume.', 'تدفق الشراء أثقل. احتفظ بمسافة فوق أدنى عرض واحمِ هامشك بدل مطاردة الحجم.');
    } else if (intel.regime === 'sell-flow') {
      headline = L('Demand is absorbing the book', 'الطلب يمتص السوق');
      playbook = depthChange != null && depthChange < -2
        ? L('Demand is eating visible stock. Hold near #3/#4; raise only after the merchant above you moves, in 0.001 steps.', 'الطلب يستهلك المخزون الظاهر. ابقَ قرب #3/#4؛ ارفع فقط بعد تحرك التاجر الذي فوقك، بخطوات 0.001.')
        : L('Sell-side flow is stronger. A firm #3/#4 quote is supported; still keep a cushion above the lowest ask.', 'تدفق البيع أقوى. سعر ثابت عند #3/#4 مدعوم؛ لكن احتفظ بمسافة فوق أدنى عرض.');
    }

    return { headline, summary: sentences.join(' '), playbook };
  }, [intel, scan, offers.length, L]);

  if (loading && !scan) {
    return (
      <div className={`pm-page rr-page ${embedded ? 'is-embedded' : ''}`}>
        <div className="rr-shell">
          <RadarNav scanTime="—" stale={false} refreshing={false} onRefresh={() => void refreshNow()} lang={lang} onToggleLang={toggleLang} L={L} embedded={embedded} />
          <div className="rr-loading">
            <Radar size={28} className="rr-spin-slow" />
            <b>{L('Reading the Qatar P2P book…', 'جارٍ قراءة سوق P2P القطري…')}</b>
            <span>{L('Loading the latest scan, price history and merchant activity.', 'تحميل أحدث مسح وتاريخ الأسعار ونشاط التجار.')}</span>
          </div>
        </div>
      </div>
    );
  }

  if (!scan || !intel || !recommendation) {
    return (
      <div className={`pm-page rr-page ${embedded ? 'is-embedded' : ''}`}>
        <div className="rr-shell">
          <RadarNav scanTime={scanTime} stale={false} refreshing={refreshing} onRefresh={() => void refreshNow()} lang={lang} onToggleLang={toggleLang} L={L} embedded={embedded} />
          <div className="rr-empty">
            <span className="rr-empty-icon"><Radar size={30} /></span>
            <span className="rr-eyebrow">{L('QATAR P2P MARKET INTELLIGENCE', 'ذكاء سوق P2P القطري')}</span>
            <h1>{L('The radar is waiting for the next scan.', 'الرادار ينتظر المسح القادم.')}</h1>
            <p>{error ?? L('The scanner runs every minute. Refresh to pull the latest snapshot.', 'الماسح يعمل كل دقيقة. حدّث لجلب أحدث لقطة.')}</p>
            <button type="button" className="rr-primary" onClick={() => void refreshNow()} disabled={refreshing}>
              <RefreshCw size={15} className={refreshing ? 'rr-spin' : ''} /> {L('Refresh now', 'حدّث الآن')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const targetChip = (rank: TargetRank) => (
    <button
      key={rank}
      type="button"
      className="rr-target"
      aria-pressed={targetRank === rank}
      onClick={() => setTargetRank(rank)}
    >
      <span>#{rank}</span>
      <b>{priceText(offers[rank - 1]?.price)}</b>
    </button>
  );

  const minPrice = Math.min(...offers.map((offer) => offer.price));
  const maxPrice = Math.max(...offers.map((offer) => offer.price));
  const actionTone = recommendation.action === 'raise' ? 'rr-up' : recommendation.action === 'lower' ? 'rr-down' : 'rr-hold';
  const ActionIcon = recommendation.action === 'raise' ? TrendingUp : recommendation.action === 'lower' ? TrendingDown : Target;

  return (
    <div className={`pm-page rr-page ${embedded ? 'is-embedded' : ''}`} dir={isRTL ? 'rtl' : 'ltr'}>
      <div className="rr-shell">
        <RadarNav scanTime={scanTime} stale={stale} refreshing={refreshing} onRefresh={() => void refreshNow()} lang={lang} onToggleLang={toggleLang} L={L} embedded={embedded} />

        <main>
          <section className="rr-hero">
            <div className="rr-hero-copy">
              <span className="rr-eyebrow"><span className="rr-eyebrow-dot" /> {L('QATAR P2P · LIVE MARKET INTELLIGENCE', 'سوق P2P القطري · ذكاء مباشر')}</span>
              <h1>{L('See the book.', 'شاهد السوق.')}<br /><em>{L('Price with intent.', 'سعّر بوعي.')}</em></h1>
              <p>
                {L(
                  'The top 15 USDT sellers, decoded. Track who is moving, how much stock is draining, and where your next ask belongs — never rank #1.',
                  'أعلى 15 بائع USDT، بشكل واضح. تابع من يتحرك، كم ينخفض المخزون، وأين يجب أن يكون سعرك القادم — وليس المركز الأول أبدًا.',
                )}
              </p>
              <div className="rr-hero-notes">
                <span><Users size={14} /> {offers.length} {L('unique merchants', 'تاجرًا فريدًا')}</span>
                <span><Activity size={14} /> {L('scanned every minute', 'مسح كل دقيقة')}</span>
                <span><ShieldCheck size={14} /> {L('never rank #1', 'لا المركز الأول أبدًا')}</span>
              </div>
            </div>

            <div className="rr-read">
              <div className="rr-read-head">
                <span>{L('MARKET READ', 'قراءة السوق')}</span>
                <span className={`rr-regime rr-regime-${intel.regime}`}>
                  {intel.regime === 'buy-flow' ? L('BUY-SIDE FLOW', 'تدفق شراء') : intel.regime === 'sell-flow' ? L('SELL-SIDE FLOW', 'تدفق بيع') : L('BALANCED', 'متوازن')}
                </span>
              </div>
              <h2>{marketRead?.headline}</h2>
              <p>{marketRead?.summary}</p>
              <div className="rr-playbook"><Info size={14} /><span>{marketRead?.playbook}</span></div>
              <FlowBar buyShare={intel.buyShare} sellShare={intel.sellShare} L={L} />
            </div>
          </section>

          <section className="rr-kpis" aria-label={L('Market snapshot', 'لقطة السوق')}>
            <Kpi
              big
              label={L('Suggested sell price', 'سعر البيع المقترح')}
              value={priceText(recommendation.suggestedPrice)}
              hint={`${actionText(recommendation.action, L)} · ${L('expected', 'المتوقع')} #${recommendation.expectedRank ?? '—'}`}
            />
            <Kpi label={L('Lowest ask', 'أدنى عرض')} value={priceText(scan.lowest)} hint={`#1 · ${L('never undercut', 'لا تنزل تحته')}`} tone="rr-sell" />
            <Kpi label={L('#4 reference', 'مرجع #4')} value={priceText(scan.rank4)} hint={L('target zone #3–#5', 'منطقة الهدف #3–#5')} tone="rr-accent" />
            <Kpi label={L('Visible depth', 'العمق الظاهر')} value={numberText(scan.depth)} hint={`USDT · ${offers.length} ${L('merchants', 'تاجر')}`} />
            <Kpi label={L('Est. sold · stock drain', 'المبيع التقديري · نقص المخزون')} value={numberText(intel.estimatedSoldTotal)} hint={`USDT · ${intel.estimatedSoldMerchants} ${L('merchants with daily data', 'تاجرًا ببيانات يومية')}`} tone="rr-sell" />
            <Kpi label={L('Top-15 spread', 'فارق أعلى 15')} value={scan.spreadPct == null ? '—' : `${scan.spreadPct.toFixed(2)}%`} hint={`${intel.nearLowestCount} ${L('within 0.003 of #1', 'ضمن 0.003 من #1')}`} />
          </section>

          <div className="rr-layout">
            <div className="rr-main">
              <section className="rr-panel rr-chart-panel">
                <div className="rr-panel-head">
                  <div>
                    <span className="rr-panel-kicker"><BarChart3 size={14} /> {L('PRICE MAP', 'خريطة السعر')}</span>
                    <h3>{L('Where the book has been', 'أين كان السوق')}</h3>
                    <p>{L('Rank #3–#5 band, #4 line, lowest ask and the coach price.', 'نطاق المراكز 3–5، خط #4، أدنى عرض وسعر المدرب.')}</p>
                  </div>
                  <div className="rr-ranges">
                    {(['24h', '7d', '30d'] as const).map((value) => (
                      <button key={value} type="button" aria-pressed={range === value} onClick={() => setRange(value)}>{value.toUpperCase()}</button>
                    ))}
                  </div>
                </div>
                <div className="rr-chart">
                  <PriceBandChart points={history} recommendation={recommendation} range={range} L={L} />
                </div>
                <div className="rr-chart-legend">
                  <span><i className="rr-dot rr-dot-band" /> {L('#3–#5 band', 'نطاق #3–#5')}</span>
                  <span><i className="rr-dot rr-dot-rank4" /> #4</span>
                  <span><i className="rr-dot rr-dot-sell" /> {L('lowest ask', 'أدنى عرض')}</span>
                  <span><i className="rr-dot rr-dot-target" /> {L('coach', 'المقترح')}</span>
                </div>
              </section>

              <section className="rr-panel rr-ladder-panel">
                <div className="rr-panel-head">
                  <div>
                    <span className="rr-panel-kicker"><Gauge size={14} /> {L('LIVE ASK LADDER', 'قائمة البيع المباشرة')}</span>
                    <h3>{L('Top 15 merchant intelligence', 'ذكاء أعلى 15 تاجرًا')}</h3>
                    <p>{L('Ask bars are red; buy orders green, sell orders red. Tap any row for the full profile.', 'أعمدة البيع حمراء؛ طلبات الشراء خضراء وطلبات البيع حمراء. اضغط أي صف للملف الكامل.')}</p>
                  </div>
                  <div className="rr-legend">
                    <span><i className="rr-dot rr-dot-buy" /> {L('Buy', 'شراء')}</span>
                    <span><i className="rr-dot rr-dot-sell" /> {L('Sell', 'بيع')}</span>
                    <span><i className="rr-dot rr-dot-target" /> {L('Target', 'الهدف')}</span>
                  </div>
                </div>
                <MerchantTable
                  insights={intel.merchants}
                  minPrice={minPrice}
                  maxPrice={maxPrice}
                  ownUserNo={ownUserNo}
                  onSelect={(userNo) => setSelected(offers.find((offer) => offer.userNo === userNo) ?? null)}
                  L={L}
                />
                <MerchantCards
                  insights={intel.merchants}
                  minPrice={minPrice}
                  maxPrice={maxPrice}
                  ownUserNo={ownUserNo}
                  onSelect={(userNo) => setSelected(offers.find((offer) => offer.userNo === userNo) ?? null)}
                  L={L}
                />
              </section>
            </div>

            <aside className="rr-side">
              <section className="rr-panel rr-play-panel">
                <span className="rr-panel-kicker"><Target size={14} /> {L('YOUR NEXT MOVE', 'خطوتك القادمة')}</span>
                <div className="rr-play-price">{priceText(recommendation.suggestedPrice)}<small>QAR</small></div>
                <div className="rr-play-meta">
                  <span className={`rr-action ${actionTone}`}><ActionIcon size={14} /> {actionText(recommendation.action, L)}</span>
                  <span>{L('expected', 'المتوقع')} <b>#{recommendation.expectedRank ?? '—'}</b></span>
                  {recommendation.currentRank != null && <span>{L('now', 'الآن')} <b>#{recommendation.currentRank}</b></span>}
                </div>
                <div className="rr-targets">{([3, 4, 5] as TargetRank[]).map(targetChip)}</div>
                <div className="rr-reasons">
                  {recommendation.reasons.slice(0, 5).map((reason) => <span key={reason}>{reasonText(reason, L)}</span>)}
                </div>
                <p className="rr-never"><ShieldCheck size={14} /> {L('Never #1. Lowest ask is', 'لا #1 أبدًا. أدنى عرض هو')} <b>{priceText(scan.lowest)}</b> QAR.</p>

                <div className="rr-own-block">
                  {own ? (
                    <>
                      <div className="rr-own-row">
                        <span className="rr-you">YOU</span>
                        <div>
                          <b>#{own.rank} · {priceText(own.price)} QAR</b>
                          <small>{numberText(own.available)} USDT {L('visible', 'ظاهر')}</small>
                        </div>
                        <button type="button" className="rr-text-btn" onClick={() => setLinkOpen(true)}>{L('Change', 'تغيير')}</button>
                        <button type="button" className="rr-text-btn rr-danger" onClick={unlinkOwnAd}>{L('Unlink', 'إلغاء')}</button>
                      </div>
                      <p className="rr-own-note"><Check size={13} /> {L('This ad is linked locally in your browser. The public page does not store your identity.', 'هذا الإعلان مربوط محليًا في متصفحك. الصفحة العامة لا تحفظ هويتك.')}</p>
                    </>
                  ) : ownUserNo ? (
                    <div className="rr-own-row">
                      <span className="rr-you">YOU</span>
                      <div>
                        <b>{L('Linked, but outside the top 15', 'مربوط، لكن خارج أعلى 15')}</b>
                        <small>{L('The radar only stores the top 15 merchants.', 'الرادار يحفظ أعلى 15 تاجرًا فقط.')}</small>
                      </div>
                      <button type="button" className="rr-text-btn" onClick={() => setLinkOpen(true)}>{L('Change', 'تغيير')}</button>
                      <button type="button" className="rr-text-btn rr-danger" onClick={unlinkOwnAd}>{L('Unlink', 'إلغاء')}</button>
                    </div>
                  ) : (
                    <button type="button" className="rr-link-cta" onClick={() => setLinkOpen(true)}>
                      <Link2 size={16} />
                      <span>
                        <b>{L('Link your Binance ad', 'اربط إعلانك في Binance')}</b>
                        <small>{L('Pick yourself from the top 15 or paste your profile link.', 'اختر نفسك من أعلى 15 أو الصق رابط ملفك.')}</small>
                      </span>
                      <ChevronRight size={16} />
                    </button>
                  )}
                </div>

                <div className="rr-confidence">
                  <span>{L('Confidence', 'الثقة')}</span>
                  <div className={`rr-confidence-bars rr-confidence-${recommendation.confidence}`}>
                    <i /><i /><i />
                  </div>
                  <b className={`rr-confidence-${recommendation.confidence}`}>{L(recommendation.confidence, recommendation.confidence === 'high' ? 'عالية' : recommendation.confidence === 'low' ? 'منخفضة' : 'متوسطة')}</b>
                </div>
              </section>

              <section className="rr-panel rr-intel-panel">
                <div className="rr-panel-head">
                  <div>
                    <span className="rr-panel-kicker"><CircleDollarSign size={14} /> {L('THE NUMBERS', 'الأرقام')}</span>
                    <h3>{L('What the market is saying', 'ماذا يقول السوق')}</h3>
                  </div>
                </div>
                <Insight
                  icon={<ArrowUpRight size={16} />}
                  label={L('Buy-side flow', 'تدفق الشراء')}
                  value={intel.buyShare == null ? '—' : `${intel.buyShare.toFixed(0)}%`}
                  detail={`${numberText(intel.buyOrders30d)} ${L('buy orders vs', 'طلب شراء مقابل')} ${numberText(intel.sellOrders30d)} ${L('sell orders · 30d', 'طلب بيع · 30 يوم')}`}
                  tone="rr-buy"
                />
                <Insight
                  icon={<Wallet size={16} />}
                  label={L('Visible depth', 'العمق الظاهر')}
                  value={`${numberText(scan.depth)} USDT`}
                  detail={`${pctText(intel.depthChange24h)} ${L('vs 24h', 'مقارنة بأمس')} · ${L('top 3 hold', 'أعلى 3 يملكون')} ${intel.top3DepthShare == null ? '—' : `${intel.top3DepthShare.toFixed(0)}%`}`}
                  tone="rr-accent"
                />
                <Insight
                  icon={<Users size={16} />}
                  label={L('Bottom is crowded', 'القاع مزدحم')}
                  value={`${intel.nearLowestCount} / ${offers.length}`}
                  detail={L('sellers within 0.003 QAR of the lowest ask', 'بائعًا ضمن 0.003 ريال من أدنى عرض')}
                  tone="rr-sell"
                />
                <Insight
                  icon={<Clock3 size={16} />}
                  label={L('Execution quality', 'جودة التنفيذ')}
                  value={intel.avgReleaseMinutes == null ? '—' : `${intel.avgReleaseMinutes.toFixed(1)}m`}
                  detail={`${intel.avgCompletion == null ? '—' : `${(intel.avgCompletion * 100).toFixed(1)}%`} ${L('avg completion · top 15', 'متوسط الإتمام · أعلى 15')}`}
                  tone="rr-accent"
                />
                <Insight
                  icon={<TrendingDown size={16} />}
                  label={L('Estimated sold', 'المبيع التقديري')}
                  value={`${numberText(intel.estimatedSoldTotal)} USDT`}
                  detail={L('visible stock drain, not Binance’s private sold count', 'نقص المخزون الظاهر، وليس عدد المبيعات الخاص في Binance')}
                  tone="rr-sell"
                />
              </section>

              <section className="rr-panel rr-movers-panel">
                <div className="rr-panel-head">
                  <div>
                    <span className="rr-panel-kicker"><Activity size={14} /> {L('WHO IS MOVING', 'من يتحرك')}</span>
                    <h3>{L('Merchant watchlist', 'قائمة متابعة التجار')}</h3>
                  </div>
                </div>
                <MoverGroup title={L('Cutting price', 'يخفضون السعر')} items={intel.priceCutters} kind="price" L={L} onSelect={(userNo) => setSelected(offers.find((offer) => offer.userNo === userNo) ?? null)} />
                <MoverGroup title={L('Raising price', 'يرفعون السعر')} items={intel.priceRaisers} kind="price" L={L} onSelect={(userNo) => setSelected(offers.find((offer) => offer.userNo === userNo) ?? null)} />
                <MoverGroup title={L('Stock draining', 'المخزون ينخفض')} items={intel.stockDrainers} kind="stock" L={L} onSelect={(userNo) => setSelected(offers.find((offer) => offer.userNo === userNo) ?? null)} />
                <MoverGroup title={L('Adding stock', 'يضيفون مخزونًا')} items={intel.stockBuilders} kind="stock" L={L} onSelect={(userNo) => setSelected(offers.find((offer) => offer.userNo === userNo) ?? null)} />
              </section>
            </aside>
          </div>

          <section className="rr-panel rr-signals-panel">
            <div className="rr-panel-head">
              <div>
                <span className="rr-panel-kicker"><Activity size={14} /> {L('WHAT CHANGED', 'ما الذي تغير')}</span>
                <h3>{L('The 24-hour move', 'حركة 24 ساعة')}</h3>
                <p>{L('The four numbers that should change your quote.', 'الأرقام الأربعة التي يجب أن تغير سعرك.')}</p>
              </div>
              <span className="rr-live"><span /> 24H</span>
            </div>
            <div className="rr-signal-grid">
              {signals.map((signal) => <SignalTile key={signal.key} signal={signal} L={L} />)}
            </div>
          </section>
        </main>

        <footer className="rr-footer">
          <span><Radar size={14} /> Raseed Radar · {L('Qatar P2P market intelligence', 'ذكاء سوق P2P القطري')}</span>
          <span>{L('Public Binance P2P data. Not financial advice. Est. sold is visible stock drain, not Binance’s private sold count.', 'بيانات Binance P2P عامة. ليست نصيحة مالية. المبيع التقديري هو نقص المخزون الظاهر وليس عدد المبيعات الخاص في Binance.')}</span>
          {!embedded && <Link to="/login">{L('Open trader app', 'افتح تطبيق التاجر')} <ExternalLink size={12} /></Link>}
        </footer>
      </div>

      {selected && (
        <MerchantDrawer
          merchant={selected}
          daily={merchantDaily}
          onClose={() => setSelected(null)}
          L={L}
          lang={lang}
        />
      )}

      <OwnAdLinkDialog
        open={linkOpen}
        offers={offers}
        currentUserNo={ownUserNo}
        onClose={() => setLinkOpen(false)}
        onLink={saveOwnAd}
        L={L}
      />
    </div>
  );
}
