import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  Info,
  Link2,
  Minus,
  Radar,
  RefreshCw,
  ShieldCheck,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useT } from '@/lib/i18n';
import { computeFIFO, getWACOP, type TrackerState } from '@/lib/tracker-helpers';
import { getCurrentTrackerState } from '@/lib/tracker-backup';
import {
  buildRadarSignals,
  priceVolatility,
  recommendPrice,
  type RadarHistoryPoint,
  type RadarReason,
  type RadarRecommendation,
  type RadarSignal,
  type TargetRank,
} from './radar';
import { useMarketRadar, type MerchantDailyPoint, type RadarMerchant } from './useMarketRadar';
import './market-radar.css';

const OWN_USER_KEY = 'raseed.radar.ownUserNo';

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

const normalizeRate = (value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return null;
  return value > 1 ? value / 100 : value;
};

const userNoFromText = (text: string) => text.match(/s[0-9a-f]{32}/i)?.[0]?.toLowerCase() ?? null;

const reasonText = (reason: RadarReason, L: (en: string, ar: string) => string) => {
  switch (reason) {
    case 'middle': return L('Top 3–5 zone', 'منطقة المراكز 3–5');
    case 'one-tick': return L('One tick under target', 'أقل بخطوة من السعر المستهدف');
    case 'never-lowest': return L('Never rank #1', 'لا تكن الأرخص أبدًا');
    case 'step-limit': return L('Max 0.005 step', 'حد الحركة 0.005');
    case 'cost-floor': return L('At cost floor', 'عند حد التكلفة');
    case 'wide-spread': return L('Wide spread', 'فارق واسع');
    case 'thin-margin': return L('Thin margin', 'هامش ضعيف');
    case 'few-merchants': return L('Thin book', 'عرض قليل');
  }
};

const actionText = (action: RadarRecommendation['action'], L: (en: string, ar: string) => string) => {
  switch (action) {
    case 'lower': return L('Lower your ad', 'اخفض إعلانك');
    case 'raise': return L('Raise your ad', 'ارفع إعلانك');
    case 'hold': return L('Hold this price', 'ثبّت هذا السعر');
    case 'link': return L('Suggested price', 'السعر المقترح');
  }
};

function initial(name: string) {
  return (name.trim()[0] || '?').toUpperCase();
}

function PriceBandChart({
  points,
  recommendation,
  range,
  L,
}: {
  points: RadarHistoryPoint[];
  recommendation: RadarRecommendation;
  range: '24h' | '7d' | '30d';
  L: (en: string, ar: string) => string;
}) {
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const update = () => setWidth(window.innerWidth < 640 ? 360 : 720);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const rangeMs = range === '24h' ? 86_400_000 : range === '7d' ? 7 * 86_400_000 : 30 * 86_400_000;
  const visible = useMemo(() => {
    const cutoff = Date.now() - rangeMs;
    return points.filter((point) => point.ts >= cutoff && (point.rank4 != null || point.lowest != null));
  }, [points, rangeMs]);

  if (visible.length < 2) {
    return (
      <div className="pmr-chart-empty">
        <Activity size={20} />
        <span>{L('History builds after a few scans. The ladder above is already live.', 'يُبنى السجل بعد عدة عمليات مسح. القائمة أعلاه مباشرة بالفعل.')}</span>
      </div>
    );
  }

  const height = width < 500 ? 220 : 240;
  const pad = { left: 46, right: 14, top: 16, bottom: 26 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const prices = visible.flatMap((point) => [point.lowest, point.rank3, point.rank4, point.rank5, point.median, recommendation.suggestedPrice])
    .filter((value): value is number => value != null && Number.isFinite(value));
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const pricePad = Math.max(0.001, (maxPrice - minPrice) * 0.12);
  const yMin = minPrice - pricePad;
  const yMax = maxPrice + pricePad;
  const minTs = visible[0].ts;
  const maxTs = visible[visible.length - 1].ts || minTs + 1;
  const x = (ts: number) => pad.left + ((ts - minTs) / Math.max(1, maxTs - minTs)) * innerW;
  const y = (price: number) => pad.top + (1 - (price - yMin) / Math.max(0.0001, yMax - yMin)) * innerH;
  const line = (key: 'rank4' | 'lowest' | 'median') => visible
    .filter((point) => point[key] != null)
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${x(point.ts).toFixed(1)},${y(point[key] as number).toFixed(1)}`)
    .join(' ');

  const band = visible.filter((point) => point.rank3 != null && point.rank5 != null);
  const bandPath = band.length >= 2
    ? `${band.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(point.ts).toFixed(1)},${y(point.rank3 as number).toFixed(1)}`).join(' ')} ${[...band].reverse().map((point) => `L${x(point.ts).toFixed(1)},${y(point.rank5 as number).toFixed(1)}`).join(' ')} Z`
    : '';

  const yTicks = Array.from({ length: 4 }, (_, index) => yMin + ((yMax - yMin) * index) / 3);
  const xTickCount = width < 500 ? 3 : 4;
  const xTicks = Array.from({ length: xTickCount }, (_, index) => minTs + ((maxTs - minTs) * index) / (xTickCount - 1));

  return (
    <div className="pmr-chart-wrap" dir="ltr">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={L('Qatar USDT price band', 'نطاق سعر USDT القطري')}>
        {yTicks.map((price) => (
          <g key={price}>
            <line x1={pad.left} x2={width - pad.right} y1={y(price)} y2={y(price)} className="pmr-gridline" />
            <text x={pad.left - 7} y={y(price) + 3} textAnchor="end" className="pmr-axis-text">{price.toFixed(3)}</text>
          </g>
        ))}
        {xTicks.map((ts) => (
          <text key={ts} x={x(ts)} y={height - 7} textAnchor="middle" className="pmr-axis-text">
            {new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
          </text>
        ))}
        {bandPath && <path d={bandPath} className="pmr-band" />}
        {recommendation.suggestedPrice != null && (
          <line
            x1={pad.left}
            x2={width - pad.right}
            y1={y(recommendation.suggestedPrice)}
            y2={y(recommendation.suggestedPrice)}
            className="pmr-target-line"
          />
        )}
        <path d={line('lowest')} className="pmr-lowest-line" />
        <path d={line('median')} className="pmr-median-line" />
        <path d={line('rank4')} className="pmr-rank4-line" />
        {recommendation.suggestedPrice != null && (
          <text x={width - pad.right - 4} y={y(recommendation.suggestedPrice) - 5} textAnchor="end" className="pmr-target-label">
            {L('coach', 'المقترح')} {priceText(recommendation.suggestedPrice)}
          </text>
        )}
      </svg>
    </div>
  );
}

function MerchantTrend({ daily, kind }: { daily: MerchantDailyPoint[]; kind: 'price' | 'stock' }) {
  const points = daily
    .map((row) => ({ day: row.day, value: kind === 'price' ? row.last_price : row.last_available }))
    .filter((row): row is { day: string; value: number } => row.value != null && Number.isFinite(row.value));

  if (points.length < 2) {
    return <div className="pmr-mini-empty">—</div>;
  }

  const width = 360;
  const height = 64;
  const values = points.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(kind === 'price' ? 0.001 : 1, max - min);
  const x = (index: number) => 2 + (index / Math.max(1, points.length - 1)) * (width - 4);
  const y = (value: number) => 4 + (1 - (value - min) / span) * (height - 8);
  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ');
  const area = `${path} L${x(points.length - 1)},${height} L${x(0)},${height} Z`;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={`pmr-mini pmr-mini-${kind}`} preserveAspectRatio="none" aria-hidden="true">
      {kind === 'stock' && <path d={area} className="pmr-mini-area" />}
      <path d={path} className="pmr-mini-line" />
    </svg>
  );
}

function MerchantDrawer({
  merchant,
  daily,
  onClose,
  L,
  lang,
}: {
  merchant: RadarMerchant;
  daily: MerchantDailyPoint[];
  onClose: () => void;
  L: (en: string, ar: string) => string;
  lang: 'en' | 'ar';
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const rows = daily.filter((row) => row.user_no === merchant.userNo);
  const first = rows[0];
  const last = rows[rows.length - 1];
  const stockDelta = first?.last_available != null && last?.last_available != null
    ? last.last_available - first.last_available
    : null;
  const completion = normalizeRate(merchant.finish_rate_30d ?? merchant.monthFinishRate);
  const sellShare = merchant.month_sell_orders != null && merchant.month_sell_orders + (merchant.month_buy_orders ?? 0) > 0
    ? (merchant.month_sell_orders / (merchant.month_sell_orders + (merchant.month_buy_orders ?? 0))) * 100
    : null;

  return (
    <div className="pmr-drawer-backdrop" onClick={onClose}>
      <aside className="pmr-drawer" onClick={(event) => event.stopPropagation()} aria-label={merchant.nick}>
        <header className="pmr-drawer-head">
          <div className="pmr-drawer-id">
            <span className="pmr-avatar pmr-avatar-lg">{initial(merchant.nick)}</span>
            <div>
              <div className="pmr-drawer-title">
                <h3 dir="auto">{merchant.nick}</h3>
                <span className={`pmr-online ${merchant.online ? 'is-online' : ''}`}>
                  <span /> {merchant.online ? L('online', 'متصل') : L('offline', 'غير متصل')}
                </span>
              </div>
              <p>#{merchant.rank} · {priceText(merchant.price)} QAR/USDT · {numberText(merchant.available)} USDT</p>
            </div>
          </div>
          <button type="button" className="pmr-icon-btn" onClick={onClose} aria-label={L('Close', 'إغلاق')}><X size={17} /></button>
        </header>

        <div className="pmr-drawer-scroll">
          <div className="pmr-drawer-stats">
            <div><span>{L('30d orders', 'طلبات 30 يوم')}</span><strong>{numberText(merchant.monthOrders)}</strong></div>
            <div><span>{L('Sell / buy 30d', 'بيع / شراء 30 يوم')}</span><strong>{numberText(merchant.month_sell_orders)} / {numberText(merchant.month_buy_orders)}</strong></div>
            <div><span>{L('Completion', 'نسبة الإتمام')}</span><strong>{completion == null ? '—' : `${(completion * 100).toFixed(1)}%`}</strong></div>
            <div><span>{L('All-time orders', 'إجمالي الطلبات')}</span><strong>{numberText(merchant.total_orders)}</strong></div>
            <div><span>{L('Avg release', 'متوسط الإفراج')}</span><strong>{merchant.avg_release_minutes == null ? '—' : `${merchant.avg_release_minutes.toFixed(1)}m`}</strong></div>
            <div><span>{L('Counterparties', 'الأطراف المقابلة')}</span><strong>{numberText(merchant.counterparties)}</strong></div>
            <div><span>{L('Registered', 'مسجل منذ')}</span><strong>{merchant.register_days == null ? '—' : `${numberText(merchant.register_days)}d`}</strong></div>
            <div><span>{L('Sell share', 'حصة البيع')}</span><strong>{sellShare == null ? '—' : `${sellShare.toFixed(0)}%`}</strong></div>
          </div>

          <section className="pmr-drawer-section">
            <div className="pmr-drawer-section-head">
              <h4>{L('Price · 30 days', 'السعر · 30 يوم')}</h4>
              <span>{rows.length > 0 ? `${rows[0].day} → ${rows[rows.length - 1].day}` : '—'}</span>
            </div>
            <MerchantTrend daily={rows} kind="price" />
            <div className="pmr-mini-labels">
              <span>{L('low', 'أدنى')} {priceText(Math.min(...rows.map((row) => row.min_price ?? row.last_price ?? Infinity)))}</span>
              <span>{L('high', 'أعلى')} {priceText(Math.max(...rows.map((row) => row.max_price ?? row.last_price ?? -Infinity)))}</span>
            </div>
          </section>

          <section className="pmr-drawer-section">
            <div className="pmr-drawer-section-head">
              <h4>{L('Visible stock · 30 days', 'المخزون الظاهر · 30 يوم')}</h4>
              <span className={stockDelta == null ? '' : stockDelta >= 0 ? 'pmr-up' : 'pmr-down'}>
                {stockDelta == null ? '—' : `${stockDelta >= 0 ? '+' : ''}${numberText(stockDelta)} USDT`}
              </span>
            </div>
            <MerchantTrend daily={rows} kind="stock" />
            <div className="pmr-mini-labels">
              <span>{L('now', 'الآن')} {numberText(merchant.available)} USDT</span>
              <span>{L('limits', 'الحدود')} {numberText(merchant.min)}–{numberText(merchant.max)}</span>
            </div>
          </section>

          <section className="pmr-drawer-section">
            <h4>{L('Payment methods', 'طرق الدفع')}</h4>
            <div className="pmr-methods">
              {merchant.methods.length > 0
                ? merchant.methods.map((method) => <span key={method}>{method}</span>)
                : <span className="pmr-muted">{L('Not listed', 'غير متاحة')}</span>}
            </div>
          </section>

          <p className="pmr-disclaimer">
            <Info size={13} />
            {L('Binance does not publish the exact USDT a merchant sold. Order counts, sell/buy split and visible stock are the public signals; the stock drain is the closest proxy.', 'لا تنشر Binance كمية USDT التي باعها التاجر بالضبط. عدد الطلبات وتوزيع البيع/الشراء والمخزون الظاهر هي الإشارات العامة؛ ونقص المخزون هو أقرب مؤشر.')}
          </p>

          <a
            className="pmr-drawer-link"
            href={`https://p2p.binance.com/en/advertiserDetail?advertiserNo=${encodeURIComponent(merchant.userNo)}`}
            target="_blank"
            rel="noreferrer"
          >
            {L('Open Binance profile', 'افتح ملف Binance')} <ExternalLink size={13} />
          </a>
          <span className="pmr-updated">{L('Profile updated', 'آخر تحديث للملف')} {merchant.profile_updated_at ? new Date(merchant.profile_updated_at).toLocaleString(lang === 'ar' ? 'ar-QA' : 'en-GB') : '—'}</span>
        </div>
      </aside>
    </div>
  );
}

function SignalCard({ signal, L }: { signal: RadarSignal; L: (en: string, ar: string) => string }) {
  const labels: Record<RadarSignal['key'], [string, string]> = {
    rank4: ['#4 price', 'سعر المركز 4'],
    lowest: ['Lowest ask', 'أدنى عرض'],
    depth: ['Visible depth', 'العمق الظاهر'],
    spread: ['Top-15 spread', 'فارق أعلى 15'],
  };
  const goodWhenUp = signal.key !== 'spread';
  const good = signal.direction === 'flat' ? null : (signal.direction === 'up') === goodWhenUp;
  const Icon = signal.direction === 'up' ? ArrowUpRight : signal.direction === 'down' ? ArrowDownRight : Minus;
  return (
    <div className="pmr-signal">
      <span className={`pmr-signal-icon ${good == null ? '' : good ? 'pmr-up-bg' : 'pmr-down-bg'}`}><Icon size={14} /></span>
      <div><span>{L(...labels[signal.key])}</span><strong className={good == null ? '' : good ? 'pmr-up' : 'pmr-down'}>{pctText(signal.changePct)}</strong></div>
      <small>{L('vs 24h ago', 'مقارنة بأمس')}</small>
    </div>
  );
}

export function MarketRadarCard({ market = 'qatar' }: { market?: string }) {
  const t = useT();
  const lang = t.lang;
  const L = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const { scan, offers, history, merchantDaily, loading, error, refresh } = useMarketRadar(market);
  const [targetRank, setTargetRank] = useState<TargetRank>(4);
  const [selected, setSelected] = useState<RadarMerchant | null>(null);
  const [range, setRange] = useState<'24h' | '7d' | '30d'>('7d');
  const [ownUserNo, setOwnUserNo] = useState<string | null>(() => {
    try { return localStorage.getItem(OWN_USER_KEY); } catch { return null; }
  });
  const [linkInput, setLinkInput] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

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
  const signals = useMemo(() => scan ? buildRadarSignals(scan, history) : [], [scan, history]);

  const scanAge = scan ? Date.now() - new Date(scan.scanned_at).getTime() : null;
  const stale = scanAge != null && scanAge > 3 * 60_000;

  const scanNow = async () => {
    setRefreshing(true);
    setActionError(null);
    try {
      const { error: invokeError } = await supabase.functions.invoke('p2p-market-radar', { body: { market } });
      if (invokeError) throw invokeError;
      await new Promise((resolve) => window.setTimeout(resolve, 1800));
      await refresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  };

  const saveOwnAd = () => {
    const id = userNoFromText(linkInput.trim()) ?? linkInput.trim().toLowerCase();
    if (!/^s[0-9a-f]{32}$/.test(id)) {
      setActionError(L('Paste your Binance profile link or merchant ID (starts with s).', 'الصق رابط ملفك في Binance أو معرّف التاجر (يبدأ بحرف s).'));
      return;
    }
    try { localStorage.setItem(OWN_USER_KEY, id); } catch { /* private mode */ }
    setOwnUserNo(id);
    setLinkInput('');
    setActionError(null);
  };

  const unlinkOwnAd = () => {
    try { localStorage.removeItem(OWN_USER_KEY); } catch { /* private mode */ }
    setOwnUserNo(null);
  };

  const targetChip = (rank: TargetRank) => (
    <button
      key={rank}
      type="button"
      className="pmr-chip"
      aria-pressed={targetRank === rank}
      onClick={() => setTargetRank(rank)}
    >
      <b>#{rank}</b>
      <span>{priceText(offers[rank - 1]?.price)}</span>
    </button>
  );

  if (loading && !scan) {
    return (
      <section className="pmr-card pmr-loading" aria-label={L('Market Radar', 'رادار السوق')}>
        <Radar size={22} className="pmr-spin-slow" />
        <span>{L('Scanning the Qatar P2P book…', 'جارٍ مسح سوق P2P القطري…')}</span>
      </section>
    );
  }

  if (!scan) {
    return (
      <section className="pmr-card pmr-empty" aria-label={L('Market Radar', 'رادار السوق')}>
        <span className="pmr-empty-icon"><Radar size={26} /></span>
        <div>
          <span className="pmr-kicker">{L('MARKET RADAR', 'رادار السوق')}</span>
          <h2>{L('Watch the top 15. Sell in the middle.', 'راقب أعلى 15. بِع في المنتصف.')}</h2>
          <p>{L('The radar scans the green side of Binance Qatar every minute, tracks the top merchants, and coaches a price between rank #3 and #5 — never the cheapest.', 'يرصد الرادار الجانب الأخضر في Binance قطر كل دقيقة، ويتابع كبار التجار، ويقترح سعرًا بين المراكز 3 و5 — وليس الأرخص أبدًا.')}</p>
          {error && <p className="pmr-error">{error}</p>}
          {actionError && <p className="pmr-error">{actionError}</p>}
          <button type="button" className="pmr-primary" onClick={scanNow} disabled={refreshing}>
            {refreshing ? <RefreshCw size={15} className="pmr-spin" /> : <Radar size={15} />}
            {refreshing ? L('Scanning…', 'جارٍ المسح…') : L('Scan Qatar now', 'امسح قطر الآن')}
          </button>
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="pmr-card pmr-hero" aria-label={L('Market Radar', 'رادار السوق')}>
        <header className="pmr-head">
          <div>
            <span className="pmr-kicker"><Radar size={13} /> {L('MARKET RADAR', 'رادار السوق')} <span className="pmr-sub">QATAR · USDT/QAR</span></span>
            <h2>{L('Price coach', 'مدرب السعر')} <span className="pmr-muted">· {L('top 15 merchants', 'أعلى 15 تاجرًا')}</span></h2>
          </div>
          <div className="pmr-head-actions">
            <span className={`pmr-live ${stale ? 'is-stale' : ''}`}><span /> {stale ? L('STALE', 'قديم') : L('LIVE', 'مباشر')}</span>
            <span className="pmr-updated">{new Date(scan.scanned_at).toLocaleTimeString(lang === 'ar' ? 'ar-QA' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}</span>
            <button type="button" className="pmr-icon-btn" onClick={scanNow} disabled={refreshing} aria-label={L('Refresh radar', 'تحديث الرادار')}>
              <RefreshCw size={15} className={refreshing ? 'pmr-spin' : ''} />
            </button>
          </div>
        </header>
        {(error || actionError) && (
          <div className="pmr-error-bar" role="alert"><Info size={13} /> {error ?? actionError}</div>
        )}

        <div className="pmr-hero-grid">
          <div className="pmr-quote">
            <span className="pmr-label">{L('YOUR NEXT SELL PRICE', 'سعر البيع المقترح')}</span>
            <div className="pmr-big-price">
              {priceText(recommendation.suggestedPrice)}<small>QAR</small>
            </div>
            <div className="pmr-quote-meta">
              <span className={`pmr-action pmr-action-${recommendation.action}`}>
                {recommendation.action === 'lower' ? <TrendingDown size={13} /> : recommendation.action === 'raise' ? <TrendingUp size={13} /> : <Target size={13} />}
                {actionText(recommendation.action, L)}
              </span>
              <span>{L('expected rank', 'المركز المتوقع')} <b>#{recommendation.expectedRank ?? '—'}</b></span>
              {recommendation.currentRank != null && <span>{L('now', 'الآن')} #{recommendation.currentRank}</span>}
            </div>
            <div className="pmr-reasons">
              {recommendation.reasons.slice(0, 5).map((reason) => <span key={reason}>{reasonText(reason, L)}</span>)}
            </div>
            <p className="pmr-never-lowest"><ShieldCheck size={13} /> {L('Never rank #1. The lowest ask is', 'لا تكن رقم 1 أبدًا. أدنى عرض هو')} <b>{priceText(scan.lowest)}</b> QAR.</p>
          </div>

          <div className="pmr-side">
            <div>
              <span className="pmr-label">{L('TARGET POSITION', 'المركز المستهدف')}</span>
              <div className="pmr-chips">{([3, 4, 5] as TargetRank[]).map(targetChip)}</div>
            </div>
            <div className="pmr-stat-grid">
              <div><span>{L('FIFO cost floor', 'حد تكلفة FIFO')}</span><strong>{priceText(recommendation.floor)}</strong><small>{cost == null ? L('no stock cost', 'لا توجد تكلفة مخزون') : `${priceText(cost)} + 0.8%`}</small></div>
              <div><span>{L('Margin at quote', 'الهامش عند السعر')}</span><strong className={(recommendation.marginPct ?? 0) >= 0 ? 'pmr-up' : 'pmr-down'}>{pctText(recommendation.marginPct)}</strong><small>{L('vs landed cost', 'مقابل التكلفة')}</small></div>
              <div><span>{L('Above lowest', 'فوق الأرخص')}</span><strong>{recommendation.aboveLowest == null ? '—' : `+${priceText(recommendation.aboveLowest)}`}</strong><small>QAR</small></div>
              <div><span>{L('Confidence', 'الثقة')}</span><strong className={`pmr-confidence pmr-confidence-${recommendation.confidence}`}>{L(recommendation.confidence, recommendation.confidence === 'high' ? 'عالية' : recommendation.confidence === 'low' ? 'منخفضة' : 'متوسطة')}</strong><small>{L('7d volatility', 'تقلب 7 أيام')}</small></div>
            </div>
            {own ? (
              <div className="pmr-own-row">
                <span className="pmr-own-badge">YOU</span>
                <span>#{own.rank} · {priceText(own.price)} QAR · {numberText(own.available)} USDT</span>
                <button type="button" className="pmr-text-btn" onClick={unlinkOwnAd}><Trash2 size={12} /> {L('Unlink', 'إلغاء الربط')}</button>
              </div>
            ) : ownUserNo ? (
              <div className="pmr-own-row">
                <span className="pmr-own-badge">YOU</span>
                <span>{L('Your ad is outside the top 15.', 'إعلانك خارج أعلى 15.')}</span>
                <button type="button" className="pmr-text-btn" onClick={unlinkOwnAd}><Trash2 size={12} /> {L('Unlink', 'إلغاء الربط')}</button>
              </div>
            ) : (
              <div className="pmr-link-row">
                <Link2 size={14} />
                <input
                  value={linkInput}
                  onChange={(event) => setLinkInput(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') saveOwnAd(); }}
                  placeholder={L('Paste your Binance profile link / merchant ID', 'الصق رابط ملف Binance أو معرّف التاجر')}
                  aria-label={L('Your Binance profile link or merchant ID', 'رابط ملف Binance أو معرّف التاجر')}
                  dir="ltr"
                />
                <button type="button" onClick={saveOwnAd}>{L('Link ad', 'ربط الإعلان')}</button>
              </div>
            )}
          </div>
        </div>

        <div className="pmr-pulse">
          <div><span>{L('Lowest ask', 'أدنى عرض')}</span><strong>{priceText(scan.lowest)}</strong><small>#1</small></div>
          <div><span>{L('#4 price', 'سعر المركز 4')}</span><strong>{priceText(scan.rank4)}</strong><small>{L('target zone', 'منطقة الهدف')}</small></div>
          <div><span>{L('Top-5 average', 'متوسط أعلى 5')}</span><strong>{priceText(scan.top5Avg)}</strong><small>{L('median', 'الوسيط')} {priceText(scan.median)}</small></div>
          <div><span>{L('Visible depth', 'العمق الظاهر')}</span><strong>{numberText(scan.depth)}</strong><small>USDT</small></div>
          <div><span>{L('Top-15 spread', 'فارق أعلى 15')}</span><strong>{scan.spreadPct == null ? '—' : `${scan.spreadPct.toFixed(2)}%`}</strong><small>{scan.merchantCount} {L('merchants', 'تاجر')}</small></div>
        </div>
      </section>

      <section className="pmr-card pmr-chart-card">
        <div className="pmr-section-head">
          <div><h3>{L('Price band', 'نطاق السعر')}</h3><p>{L('Rank #3–5 band, #4 line, lowest ask and coach price', 'نطاق المراكز 3–5، خط المركز 4، أدنى عرض وسعر المدرب')}</p></div>
          <div className="pmr-ranges">
            {(['24h', '7d', '30d'] as const).map((value) => (
              <button key={value} type="button" aria-pressed={range === value} onClick={() => setRange(value)}>{value.toUpperCase()}</button>
            ))}
          </div>
        </div>
        <PriceBandChart points={history} recommendation={recommendation} range={range} L={L} />
        <div className="pmr-legend">
          <span><i className="pmr-dot-band" /> {L('#3–#5 band', 'نطاق 3–5')}</span>
          <span><i className="pmr-dot-rank4" /> {L('#4', 'المركز 4')}</span>
          <span><i className="pmr-dot-lowest" /> {L('lowest', 'الأرخص')}</span>
          <span><i className="pmr-dot-target" /> {L('coach', 'المقترح')}</span>
        </div>
      </section>

      <section className="pmr-card">
        <div className="pmr-section-head">
          <div><h3>{L('Top 15 ladder', 'قائمة أعلى 15')}</h3><p>{L('Green side · unique merchants · cheapest ad per merchant', 'الجانب الأخضر · تجار فريدون · أرخص إعلان لكل تاجر')}</p></div>
          <span className="pmr-table-hint"><ChevronRight size={12} /> {L('Tap a merchant', 'اضغط على تاجر')}</span>
        </div>
        <div className="pmr-table-wrap">
          <table className="pmr-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{L('Merchant', 'التاجر')}</th>
                <th>{L('Price', 'السعر')}</th>
                <th>{L('30d orders', 'طلبات 30 يوم')}</th>
                <th>{L('Sell / buy', 'بيع / شراء')}</th>
                <th>{L('Done', 'الإتمام')}</th>
                <th>{L('Stock', 'المخزون')}</th>
                <th>{L('7d stock', 'مخزون 7 أيام')}</th>
                <th>{L('Payments', 'الدفع')}</th>
              </tr>
            </thead>
            <tbody>
              {offers.map((offer) => {
                const rows = merchantDaily.filter((row) => row.user_no === offer.userNo);
                const first = rows[0];
                const last = rows[rows.length - 1];
                const delta = first?.last_available != null && last?.last_available != null ? last.last_available - first.last_available : null;
                const completion = normalizeRate(offer.finish_rate_30d ?? offer.monthFinishRate);
                const isOwn = own?.userNo === offer.userNo;
                return (
                  <tr key={offer.userNo} className={isOwn ? 'pmr-row-own' : ''} onClick={() => setSelected(offer)}>
                    <td><span className={`pmr-rank ${offer.rank <= 2 ? 'pmr-rank-low' : offer.rank <= 5 ? 'pmr-rank-target' : ''}`}>#{offer.rank}</span></td>
                    <td>
                      <div className="pmr-merchant">
                        <span className="pmr-avatar">{initial(offer.nick)}</span>
                        <div>
                          <b dir="auto">{offer.nick}</b>
                          <small>{offer.online ? L('online', 'متصل') : offer.last_active_at ? L('last seen', 'آخر ظهور') : L('merchant', 'تاجر')}</small>
                        </div>
                        {isOwn && <span className="pmr-you">YOU</span>}
                      </div>
                    </td>
                    <td className="pmr-price-cell">{priceText(offer.price)}</td>
                    <td>{numberText(offer.monthOrders)}</td>
                    <td><span className="pmr-split"><b>{numberText(offer.month_sell_orders)}</b><i>/</i>{numberText(offer.month_buy_orders)}</span></td>
                    <td>{completion == null ? '—' : `${(completion * 100).toFixed(1)}%`}</td>
                    <td>{numberText(offer.available)}</td>
                    <td className={delta == null ? '' : delta >= 0 ? 'pmr-up' : 'pmr-down'}>{delta == null ? '—' : `${delta >= 0 ? '+' : ''}${numberText(delta)}`}</td>
                    <td>
                      <div className="pmr-methods pmr-methods-compact">
                        {offer.methods.slice(0, 2).map((method) => <span key={method}>{method}</span>)}
                        {offer.methods.length > 2 && <span>+{offer.methods.length - 2}</span>}
                        {offer.methods.length === 0 && <span>—</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="pmr-card pmr-signals-card">
        <div className="pmr-section-head">
          <div><h3>{L('What changed', 'ما الذي تغير')}</h3><p>{L('The four numbers that move your quote', 'الأرقام الأربعة التي تحرك سعرك')}</p></div>
          <span className="pmr-live"><span /> 24H</span>
        </div>
        <div className="pmr-signal-grid">
          {signals.map((signal) => <SignalCard key={signal.key} signal={signal} L={L} />)}
        </div>
        <div className="pmr-insight-line">
          <Users size={14} />
          <span>{L('The radar tracks the top 15 by price. A merchant with several ads is merged into one row, so the ladder is people, not duplicate ads.', 'يتابع الرادار أعلى 15 حسب السعر. يتم دمج التاجر الذي لديه عدة إعلانات في صف واحد، لذا القائمة أشخاص وليست إعلانات مكررة.')}</span>
        </div>
      </section>

      {selected && (
        <MerchantDrawer
          merchant={selected}
          daily={merchantDaily}
          onClose={() => setSelected(null)}
          L={L}
          lang={lang}
        />
      )}
    </>
  );
}
