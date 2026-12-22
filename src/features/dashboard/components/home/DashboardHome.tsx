import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDown, ArrowRight, ArrowUp, BarChart3, CalendarDays, Crown, Landmark, Layers, Target, Wallet,
  type LucideIcon,
} from 'lucide-react';
import { useT } from '@/lib/i18n';
import {
  calendarMonthComparison, pctChange, scopePoints, sparkline, summarize, summarizeWithPrevious, topClients,
  type DashPoint, type RangeWindow,
} from '../../dashboard-model';
import { Sparkline } from './Sparkline';
import { ProfitTrendCard } from './ProfitTrendCard';
import { MASK, useHiddenNetProfit } from '../../hide-net-profit';
import { NetProfitToggle } from '../../NetProfitToggle';
import { DashboardFilterSheet, DashboardSearchSheet } from './DashboardSheets';

/** A theme colour a card is tinted with. Every one resolves through the active theme's variables. */
export type Tone = 'good' | 'bad' | 'warn' | 'brand' | 'brand2' | 't5';
const toneVar = (tone: Tone) => `var(--${tone === 't5' ? 't5' : tone})`;

export interface HomeTile {
  key: string;
  label: string;
  Icon: LucideIcon | (() => ReactNode);
  tone: Tone;
  value: string;
  unit?: string;
  /** Colour of the value itself: a status, or the card's own tone. */
  valueTone?: Tone;
  /** Colour of the unit next to the value; the brand colour when not given. */
  unitTone?: Tone;
  /** The icon sits in a circle by default, or a rounded square. */
  square?: boolean;
  /** Scale the trend line to its own range (prices) instead of from zero. */
  fit?: boolean;
  sub?: ReactNode;
  spark?: number[];
  path?: string;
  /** A small control in the header, e.g. the net profit eye. */
  action?: ReactNode;
}

export interface HomeCash {
  total: string;
  unit: string;
  counted: number;
  active: number;
  accounts: Array<{ name: string; balance: number; shown: string }>;
}

/** USDT held on one connected exchange or wallet. */
export interface HomeExchangeHolding {
  id: string;
  name: string;
  usdt: number;
  shown: string;
  tone: Tone;
}

interface DashboardHomeProps {
  points: DashPoint[];
  allPoints: DashPoint[];
  win: RangeWindow;
  rangeText: string;
  comparisonText: string;
  now: number;
  lang: 'en' | 'ar';
  isAdminView?: boolean;
  money: (qar: number) => string;
  parts: (qar: number) => { n: string; u: string };
  tiles: HomeTile[];
  /** Extra figures shown under the main ones. */
  moreTiles: HomeTile[];
  /** Trading fees paid inside the selected period. */
  fees: number;
  cash: HomeCash;
  /** Where the exchange balance sits; with none, the plain tile stays. */
  holdings?: HomeExchangeHolding[];
  onGo: (path: string) => void;
  /** The My KPIs card. */
  children?: ReactNode;
}

const SEGMENT_TONES: Tone[] = ['good', 'brand', 't5', 'warn', 'bad'];
/** Gold, silver, bronze, then two soft reds, each mixed from the theme's own colours. */
const MEDALS = [
  'var(--warn)',
  'color-mix(in srgb, var(--muted) 65%, var(--card-bg))',
  'color-mix(in srgb, var(--warn) 55%, var(--bad))',
  'color-mix(in srgb, var(--bad) 70%, var(--card-bg))',
  'color-mix(in srgb, var(--bad) 55%, var(--card-bg))',
];
const BARS = [
  'var(--good)',
  'var(--brand)',
  'var(--t5)',
  'color-mix(in srgb, var(--t5) 55%, var(--card-bg))',
  'color-mix(in srgb, var(--bad) 55%, var(--card-bg))',
];

function Delta({ pct, label }: { pct: number | null; label: string }) {
  if (pct == null) return <div className="dh-delta none">—</div>;
  const up = pct >= 0;
  return (
    <div className={`dh-delta ${up ? 'up' : 'down'}`}>
      <p>{up ? <ArrowUp /> : <ArrowDown />}<b>{up ? '+' : ''}{pct.toFixed(1)}%</b></p>
      <span>{label}</span>
    </div>
  );
}

/** The merchant dashboard home: every colour comes from the active theme's variables. */
export function DashboardHome({
  points, allPoints, win, rangeText, comparisonText, now, lang, isAdminView, money, parts, tiles, moreTiles, fees, cash, holdings = [], onGo, children,
}: DashboardHomeProps) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);

  // Everything on this page is sized in units that follow the screen's real width, so it fills a
  // small phone and a large one alike; the app zoom is divided back out so zoom still enlarges it.
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const fit = () => {
      const zoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-zoom')) || 1;
      const width = el.clientWidth * zoom;
      el.style.setProperty('--s', Math.max(0.85, Math.min(1.45, width / 430)).toFixed(3));
      if (width < 430) el.setAttribute('data-narrow', ''); else el.removeAttribute('data-narrow');
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [clientMetric, setClientMetric] = useState<'profit' | 'volume'>('profit');
  const [netHidden] = useHiddenNetProfit();
  const hideNet = (v: string) => (netHidden ? MASK : v);

  const { cur } = useMemo(() => summarizeWithPrevious(points, win), [points, win]);
  const monthly = useMemo(() => calendarMonthComparison(points, now), [points, now]);
  const monthLocale = lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB';
  const monthLabel = new Date(monthly.window.from).toLocaleDateString(monthLocale, { month: 'short', year: '2-digit' });
  const previousMonthLabel = new Date(monthly.window.prevFrom!).toLocaleDateString(monthLocale, { month: 'short', year: '2-digit' });
  const monthlyComparisonLabel = lang === 'ar'
    ? `${monthLabel} حتى الآن مقابل ${previousMonthLabel} كاملًا`
    : `${monthLabel} so far vs ${previousMonthLabel} in full`;
  const volSpark = useMemo(() => sparkline(points, monthly.window, p => p.vol, 6), [points, monthly.window]);
  const netSpark = useMemo(() => sparkline(points, monthly.window, p => p.net, 12), [points, monthly.window]);
  const clients = useMemo(() => topClients(points, monthly.window, clientMetric), [points, monthly.window, clientMetric]);
  const maxOrders = Math.max(1, ...clients.map(c => c.orders));

  const stats: Array<{ key: string; label: string; Icon: LucideIcon; tone: Tone; unit: string; value: number; previous: number; pct: number | null; spark: number[]; kind: 'bars' | 'line' }> = [
    { key: 'total', label: t('dhTotalVolume'), Icon: Layers, tone: 't5', unit: 'var(--t5)', value: monthly.cur.vol, previous: monthly.prev?.vol ?? 0, pct: pctChange(monthly.cur.vol, monthly.prev?.vol), spark: volSpark, kind: 'bars' },
    { key: 'net', label: t('dhMyNetProfit'), Icon: Target, tone: 'good', unit: 'var(--text)', value: monthly.cur.net, previous: monthly.prev?.net ?? 0, pct: pctChange(monthly.cur.net, monthly.prev?.net), spark: netSpark, kind: 'line' },
  ];

  const monthStats = useMemo(() => {
    const d = new Date(now);
    const start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const prevStart = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
    const own = allPoints.filter(p => p.own);
    const label = (ts: number) => new Date(ts).toLocaleDateString(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { month: 'long' });
    return [
      { label: label(start), all: summarize(allPoints, start, now), own: summarize(own, start, now) },
      { label: label(prevStart), all: summarize(allPoints, prevStart, start - 1), own: summarize(own, prevStart, start - 1) },
    ];
  }, [allPoints, now, lang]);
  const margin = cur.vol > 0 ? (cur.net / cur.vol) * 100 : 0;
  const totalCash = cash.accounts.reduce((s, a) => s + Math.max(0, a.balance), 0);

  const held = holdings.reduce((s, h) => s + Math.max(0, h.usdt), 0);
  const share = (usdt: number) => `${held > 0 ? ((Math.max(0, usdt) / held) * 100).toFixed(1) : '0.0'}%`;
  const exchangeTile = tiles.find(x => x.key === 'exchange');
  // With the balance on its own card, stock cover takes its place so the grid keeps no hole.
  const cover = holdings.length ? moreTiles.find(x => x.key === 'cover') : undefined;
  const mainTiles = holdings.length ? tiles.flatMap(x => (x.key === 'exchange' ? (cover ? [cover] : []) : [x])) : tiles;
  const restTiles = cover ? moreTiles.filter(x => x !== cover) : moreTiles;

  const renderTile = (tile: HomeTile) => (
    <section key={tile.key} className={`dh-card dh-tile${tile.path ? ' link' : ''}`} style={{ ['--tone' as string]: toneVar(tile.tone) }}
      onClick={tile.path && !isAdminView ? () => onGo(tile.path as string) : undefined}>
      <header>
        <span className={`dh-ic solid${tile.square ? ' sq' : ''}`}><tile.Icon /></span>
        <h3>{tile.label}</h3>
        {tile.action}
        {tile.path && !isAdminView && <span className="dh-go" aria-hidden="true"><ArrowRight /></span>}
      </header>
      <div className="dh-val" style={tile.valueTone ? { color: toneVar(tile.valueTone) } : undefined}><b>{tile.value}</b>{tile.unit && <small style={{ color: tile.unitTone ? toneVar(tile.unitTone) : undefined }}>{tile.unit}</small>}</div>
      {tile.sub && <div className="dh-sub">{tile.sub}</div>}
      {tile.spark && <Sparkline className="dh-tile-spark" values={tile.spark} color={toneVar(tile.tone)} fit={tile.fit} />}
    </section>
  );

  return (
    <div className="dh" ref={rootRef} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Three headline figures */}
      <div className="dh-stats">
        {stats.map(s => {
          const p = parts(s.value);
          // The net profit can be masked; while hidden nothing that reveals it is drawn.
          const masked = s.key === 'net' && netHidden;
          return (
            <section key={s.key} className="dh-card dh-stat" style={{ ['--tone' as string]: toneVar(s.tone) }}>
              <header>
                <span className="dh-ic solid"><s.Icon /></span><h3>{s.label}</h3>
                {s.key === 'net' && <NetProfitToggle className="dh-eye" />}
              </header>
              {masked ? (
                <div className="dh-val"><b>{MASK}</b></div>
              ) : (
                <>
                  <div className="dh-val"><b>{p.n}</b><small style={{ color: s.unit }}>{p.u}</small></div>
                  <Delta pct={s.pct} label={monthlyComparisonLabel} />
                  <p className="dh-sub">{previousMonthLabel} {lang === 'ar' ? 'الإجمالي' : 'total'}: {parts(s.previous).n} {parts(s.previous).u}</p>
                  <Sparkline className={`dh-stat-spark ${s.kind}`} values={s.spark} color={toneVar(s.tone)} kind={s.kind} />
                </>
              )}
            </section>
          );
        })}
      </div>

      <ProfitTrendCard
        points={allPoints}
        now={now}
        lang={lang}
        money={money}
        profitHidden={netHidden}
        labels={{ title: t('dhProfitTrend'), profit: t('dhProfit'), volume: t('dhVolume'), monthly: t('dhMonthly'), weekly: t('dhWeekly'), daily: t('dhDaily') }}
      />

      {/* Six figures */}
      <div className="dh-tiles">{mainTiles.map(renderTile)}</div>

      {/* Exchange and wallet balances */}
      {holdings.length > 0 && exchangeTile && (
        <section className="dh-card dh-cash dh-exchange" style={{ ['--tone' as string]: 'var(--brand)', ['--dh-cash' as string]: 'var(--brand)' }}>
          <div className="dh-cash-l">
            <span className="dh-ic big solid"><Landmark /></span>
            <div>
              <h3>{exchangeTile.label}</h3>
              <div className="dh-val"><b>{exchangeTile.value}</b><small>USDT</small></div>
              <div className="dh-sub">{exchangeTile.sub}</div>
            </div>
          </div>
          {held > 0 && (
            <div className="dh-cash-bar">
              {holdings.filter(h => h.usdt > 0).map(h => (
                <i key={h.id} style={{ flexGrow: h.usdt, background: toneVar(h.tone) }} title={`${h.name} ${share(h.usdt)}`} />
              ))}
            </div>
          )}
          <ul className="dh-cash-legend">
            {holdings.map(h => (
              <li key={h.id}><i style={{ background: toneVar(h.tone) }} />{h.name}<b>{h.shown}</b><span dir="ltr">({share(h.usdt)})</span></li>
            ))}
          </ul>
          {!isAdminView && (
            <button type="button" className="dh-btn out" onClick={() => onGo('/trading/stock')}>{t('dhOpenStock')}<ArrowRight /></button>
          )}
        </section>
      )}

      {/* Cash */}
      <section className="dh-card dh-cash" style={{ ['--tone' as string]: 'var(--dh-cash, var(--warn))' }}>
        <div className="dh-cash-l">
          <span className="dh-ic big solid"><Wallet /></span>
          <div>
            <h3>{t('dhCash')}</h3>
            <div className="dh-val"><b>{cash.total}</b><small>{cash.unit}</small></div>
            <div className="dh-sub">{cash.counted} {t('kpiOf')} {cash.active} {cash.counted === 1 ? t('kpiAccountUnit') : t('kpiAccountsUnit')}</div>
          </div>
        </div>
        {totalCash > 0 && (
          <div className="dh-cash-bar">
            {cash.accounts.filter(a => a.balance > 0).map((a, i) => (
              <i key={a.name + i} style={{ flexGrow: a.balance, background: toneVar(SEGMENT_TONES[i % SEGMENT_TONES.length]) }} title={a.name} />
            ))}
          </div>
        )}
        <ul className="dh-cash-legend">
          {cash.accounts.map((a, i) => (
            <li key={a.name + i}><i style={{ background: toneVar(SEGMENT_TONES[i % SEGMENT_TONES.length]) }} />{a.name}<b>{a.shown}</b></li>
          ))}
        </ul>
        {!isAdminView && (
          <button type="button" className="dh-btn out" onClick={() => onGo('/trading/cash')}>{t('dhOpenCash')}<ArrowRight /></button>
        )}
      </section>

      {children}

      {/* Top clients */}
      <section className="dh-card dh-top">
        <header className="dh-top-head">
          <h2><Crown />{t('top5Clients')} · {monthLabel}{clientMetric === 'profit' && <NetProfitToggle className="inline" />}</h2>
          <div className="dh-seg sm">
            <button type="button" className={clientMetric === 'profit' ? 'on' : ''} onClick={() => setClientMetric('profit')}>{t('dhNetProfitTab')}</button>
            <button type="button" className={clientMetric === 'volume' ? 'on' : ''} onClick={() => setClientMetric('volume')}>{t('dhVolume')}</button>
          </div>
        </header>
        <p className="muted" style={{ fontSize: 'calc(10px * var(--s))', margin: '0 0 8px' }}>{monthlyComparisonLabel}</p>
        {clients.length === 0 ? (
          <div className="dh-empty">{t('noDataAvailable')}</div>
        ) : (
          <table className="dh-table">
            <thead>
              <tr><th>#</th><th>{t('dhClient')}</th><th>{t('dhOrders')}</th><th className="r">{clientMetric === 'profit' ? t('dhNetProfitTab') : t('dhVolume')}</th><th className="r">{t('dhChange')}</th></tr>
            </thead>
            <tbody>
              {clients.map((c, i) => {
                const change = c.change;
                return (
                  <tr key={c.name}>
                    <td><span className="dh-medal" style={{ background: MEDALS[i] }}>{i + 1}</span></td>
                    <td className="dh-client-td"><div className="dh-client"><span className="dh-avatar" style={{ ['--tone' as string]: toneVar(SEGMENT_TONES[i % SEGMENT_TONES.length]) }}>{c.name.slice(0, 1).toUpperCase()}</span><span title={c.name}>{c.name}</span></div></td>
                    <td className="dh-ord-td"><div className="dh-ord"><span className="dh-ord-n">{c.orders}</span><span className="dh-ord-bar"><i><em style={{ width: `${(c.orders / maxOrders) * 100}%`, background: BARS[i] }} /></i></span></div></td>
                    <td className="r dh-good">{clientMetric === 'profit' && netHidden ? MASK : <>{clientMetric === 'profit' && c.value >= 0 ? '+' : ''}{money(c.value)}<div className="muted" style={{ fontSize: 'calc(9px * var(--s))', fontWeight: 400 }}>{previousMonthLabel}: {money(c.previousValue)}</div></>}</td>
                    <td className={`r ${change == null || (clientMetric === 'profit' && netHidden) ? '' : change >= 0 ? 'dh-good' : 'dh-bad'}`}>{change == null ? '—' : clientMetric === 'profit' && netHidden ? MASK : `${change >= 0 ? '+' : ''}${change.toFixed(1)}%`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {/* More metrics */}
      <section className="dh-more">
        <h2 className="dh-sec-t">{t('dhMoreMetrics')}</h2>
        <div className="dh-tiles">{restTiles.map(renderTile)}</div>
      </section>

      <div className="dh-pair">
        <section className="dh-card dh-stats-list">
          <h2 className="dh-sec-t">{t('dhPeriodStats')}<NetProfitToggle className="inline" /><span>{rangeText}</span></h2>
          {[
            { k: t('dhVolume'), v: money(cur.vol) },
            { k: t('dhCost'), v: hideNet(money(cur.vol - cur.net - fees)) },
            ...(fees > 0 ? [{ k: t('dhFees'), v: money(fees) }] : []),
            { k: t('dhNetProfitTab'), v: hideNet(money(cur.net)), tone: netHidden ? undefined : cur.net >= 0 ? 'good' : 'bad' },
            { k: t('dhAvgMargin'), v: hideNet(`${margin.toFixed(2)}%`) },
            { k: t('dhTrades'), v: String(cur.orders) },
          ].map(r => (
            <div key={r.k} className="dh-row"><span>{r.k}</span><b className={r.tone ? `dh-${r.tone}` : ''}>{r.v}</b></div>
          ))}
        </section>
        <section className="dh-card dh-stats-list">
          <h2 className="dh-sec-t">{t('dhThisVsLast')}<NetProfitToggle className="inline" /></h2>
          <div className="dh-months">
            {monthStats.map(m => (
              <div key={m.label}>
                <div className="dh-month-t">{m.label}</div>
                <div className="dh-row"><span>{t('dhOwnLabel')}</span><b>{money(m.own.vol)}</b></div>
                <div className="dh-row"><span>{t('dhTotalLabel')} {t('dhVolume')}</span><b>{money(m.all.vol)}</b></div>
                <div className="dh-row"><span>{t('dhMyNetProfit')}</span><b className={netHidden ? '' : m.all.net >= 0 ? 'dh-good' : 'dh-bad'}>{hideNet(`${m.all.net >= 0 ? '+' : ''}${money(m.all.net)}`)}</b></div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <DashboardFilterSheet />
      <DashboardSearchSheet points={scopePoints(allPoints, 'all')} />
    </div>
  );
}
