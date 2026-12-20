import { useMemo, useState } from 'react';
import { recommended, type KpiLayout, type OverviewOption } from '../useKpiLayout';
import { agoLabel, dailyRegister, displayName, lastOnlineAt, onlineState, qatarDateTime } from '@/features/p2p/merchant-watch/merchant-watch';
import { MerchantNameEditor } from '@/features/p2p/merchant-watch/MerchantNameEditor';
import { useMerchantWatch } from '@/features/p2p/merchant-watch/useMerchantWatch';
import { BarChart3, Clock, Percent, ShoppingCart, Star, type LucideIcon } from 'lucide-react';
import { DhSelect } from './home/DhSelect';
import { merchantKpiOptions, resolvePinned, togglePinned, type KpiIcon, type KpiOption, type WatchedKpiSource } from '../kpi-catalog';
import { Sparkline } from './home/Sparkline';

const ICONS: Record<KpiIcon, LucideIcon> = { orders: ShoppingCart, online: Clock, conversion: Percent, clients: Star };
export type KpiPeriod = 'today' | '7d' | '30d';

/**
 * User-chosen KPI boxes: any tracker figure the dashboard passes in plus the
 * daily order counts of the merchants followed on the P2P page.
 */
interface CustomKpisProps {
  layout: KpiLayout;
  overview: OverviewOption[];
  save: (next: KpiLayout) => void;
  saving: boolean;
  trackerOptions: KpiOption[];
  lang: 'en' | 'ar';
  period: KpiPeriod;
  onPeriod: (p: KpiPeriod) => void;
}

export function CustomKpis({
  trackerOptions, lang, period, onPeriod, layout, overview, save, saving,
}: CustomKpisProps) {
  const L = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const { watched, dailyByMerchant, byMerchant, rename } = useMerchantWatch();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<KpiLayout | null>(null);
  const [query, setQuery] = useState('');
  const matches = (label: string) => label.toLowerCase().includes(query.trim().toLowerCase());
  const sources = useMemo<WatchedKpiSource[]>(() => watched.filter(m => m.user_no).map(m => {
    const register = dailyRegister(dailyByMerchant.get(m.user_no!) ?? [], { since: new Date(m.created_at).getTime() });
    const latest = byMerchant.get(m.user_no!)?.at(-1);
    const seenAt = lastOnlineAt(latest);
    const state = onlineState(latest);
    return {
      userNo: m.user_no!, nick: displayName(m), binanceNick: m.nick, aka: m.aka ?? [],
      online: state.online,
      lastOnline: !latest || seenAt == null ? null : state.online ? L('Online now', 'متصل الآن') : agoLabel(Math.round((Date.now() - seenAt) / 1000), lang),
      lastOnlineExact: seenAt == null ? null : `${state.online ? L('now', 'الآن') : qatarDateTime(seenAt, lang)} · ${L('Qatar time', 'بتوقيت قطر')}`,
      today: register[0]?.orders ?? null, soldToday: register[0]?.sold ?? null,
      total: latest?.total_orders ?? null, month: latest?.month_orders ?? null,
    };
  }), [watched, dailyByMerchant, byMerchant, lang]);

  const options = useMemo(() => [...trackerOptions, ...merchantKpiOptions(sources, L('Followed P2P merchants', 'تجار P2P المتابَعون'))], [trackerOptions, sources, lang]);

  const shown = resolvePinned(layout.pinned, options);
  const filtered = options.filter(o => matches(o.label + ' ' + o.group));
  const groups = Array.from(new Set(filtered.map(o => o.group)));
  const showPeriod = shown.some(o => ['tracker:newOrders', 'tracker:conversion'].includes(o.id));

  return (
    <section className="dh-card dh-kpis">
      <header className="dh-kpis-head">
        <h2><svg className="dh-bars" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="11" width="5.5" height="11" rx="1.6" /><rect x="9.2" y="3" width="5.5" height="19" rx="1.6" /><rect x="16.5" y="8" width="5.5" height="14" rx="1.6" /></svg>{L('My KPIs', 'مؤشراتي')}</h2>
        {!draft && showPeriod && <DhSelect
          value={period}
          onChange={onPeriod}
          ariaLabel={L('Period', 'الفترة')}
          options={[{ value: 'today', label: L('Today', 'اليوم') }, { value: '7d', label: L('7 Days', '7 أيام') }, { value: '30d', label: L('30 Days', '30 يوماً') }]}
        />}
        {!draft && <button className="kpi-edit" type="button" disabled={saving}
          onClick={() => { setQuery(''); setDraft(layout); }}>
          {saving ? L('Saving…', 'جارٍ الحفظ…') : L('Customize KPIs', 'تخصيص المؤشرات')}
        </button>}
      </header>
      {shown.length === 0 && !draft && !overview.some(o => layout.overview.includes(o.key)) && (
        <div className="dh-kempty">{L('Pick any figure to show here.', 'اختر أي رقم ليظهر هنا.')}</div>
      )}
      {!draft && shown.length > 0 && (
        <div className="dh-kgrid">
          {shown.map(o => {
            const Icon = o.icon ? ICONS[o.icon] : BarChart3;
            const tone = o.tone ?? 'brand';
            return (
              <div key={o.id} className="dh-kbox" style={{ ['--tone' as string]: `var(--${tone})` }}>
                <span className="dh-ic"><Icon /></span>
                <div className="dh-kbox-t">
                  <h3>{o.label}</h3>
                  <div className={`dh-val ${o.strong ? 'strong' : ''}`}><b>{o.value}</b></div>
                </div>
                <div className="dh-kbox-b">
                  {o.spark && o.spark.some(v => v !== 0) ? <Sparkline className="dh-kbox-spark" values={o.spark} color={`var(--${tone})`} /> : <span className="dh-kbox-spark" />}
                  {o.sub && <div className="dh-sub">{o.sub}</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {draft && (
        <div className="dh-kpick">
          <div className="kpi-actions">
            <button type="button" onClick={() => setDraft({ overview: [], pinned: [] })}>{L('Clear all', 'إلغاء تحديد الكل')}</button>
            <button type="button" onClick={() => { setDraft(recommended); setQuery(''); }}>{L('Restore defaults', 'استعادة الافتراضي')}</button>
            <button type="button" onClick={() => setDraft(null)}>{L('Cancel', 'إلغاء')}</button>
            <button type="button" className="on" onClick={() => { save(draft); setDraft(null); }}>{L('Save KPIs', 'حفظ المؤشرات')}</button>
          </div>
          <input type="search" aria-label={L('Search KPIs', 'بحث في المؤشرات')} placeholder={L('Search KPIs', 'بحث في المؤشرات')}
            value={query} onChange={e => setQuery(e.target.value)} />
          <div className="kpi-scroll">
            {overview.some(o => matches(o.label)) && <div>
              <div className="grp">{L('Dashboard cards', 'بطاقات لوحة التحكم')}</div>
              <div className="opts">
                {overview.filter(o => matches(o.label)).map(o => {
                  const active = draft.overview.includes(o.key);
                  return <button type="button" key={o.key} aria-pressed={active} className={active ? 'on' : ''}
                    onClick={() => setDraft({ ...draft, overview: togglePinned(draft.overview, o.key) })}>
                    {active ? '✓ ' : '+ '}{o.label}
                  </button>;
                })}
              </div>
            </div>}
            {!groups.length && !overview.some(o => matches(o.label)) && <p>{L('No matching KPIs', 'لا توجد مؤشرات مطابقة')}</p>}

            {groups.map(g => (
              <div key={g}>
                <div className="grp">{g}</div>
                <div className="opts">
                  {filtered.filter(o => o.group === g).map(o => {
                    const on = draft.pinned.includes(o.id);
                    return (
                      <button key={o.id} type="button" className={on ? 'on' : ''}
                        aria-pressed={on} onClick={() => setDraft({ ...draft, pinned: togglePinned(draft.pinned, o.id) })}>
                        {on ? '✓ ' : '+ '}{o.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            {!query && watched.filter(m => m.user_no).length > 0 && (
              <div>
                <div className="grp">{L('Edit merchant names', 'تعديل أسماء التجار')}</div>
                <div className="opts">
                  {watched.filter(m => m.user_no).map(m => editingId === m.id ? (
                    <MerchantNameEditor key={m.id} merchant={m} lang={lang} busy={rename.isPending}
                      onCancel={() => setEditingId(null)}
                      onSave={(alias, aka) => rename.mutate({ id: m.id, alias, aka }, { onSuccess: () => setEditingId(null) })} />
                  ) : (
                    <button key={m.id} type="button" onClick={() => setEditingId(m.id)}>
                      ✎ {displayName(m)}{m.alias ? ` (${m.nick})` : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
