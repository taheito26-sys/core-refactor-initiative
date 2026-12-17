import type { LucideIcon } from 'lucide-react';
import { ArrowUp, ArrowDown, Filter, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { V2Kpi } from './OrdersV2';
import '@/styles/orders-new-header.css';

export interface OrdersNewHeaderTab<T extends string> { id: T; label: string; Icon: LucideIcon }

interface Props<T extends string> {
  kpis: V2Kpi[];
  extras?: Array<{ key: string; label: string; value: string }>;
  tabs: Array<OrdersNewHeaderTab<T>>;
  active: T;
  onSelect: (id: T) => void;
  search?: { value: string; onChange: (v: string) => void; placeholder: string; onFilter: () => void; filterActive: boolean; filterLabel: string };
}

const toneVar = (tone: string) => `var(--${tone})`;

/** The Orders header: figures on one line, large tabs with the icon above the label, then search and filter. */
export function OrdersNewHeader<T extends string>({ kpis, extras, tabs, active, onSelect, search }: Props<T>) {
  return (
    <div className="onh">
      {(kpis.length > 0 || (extras?.length ?? 0) > 0) && (
        <div className="onh-kpis">
          {kpis.map(k => (
            <div key={k.key} className="onh-kpi">
              <span className="onh-klabel">{k.label}</span>
              <span className="onh-kval" style={k.valueTone ? { color: toneVar(k.valueTone) } : undefined}>
                <b>{k.value}</b>{k.unit && <small>{k.unit}</small>}
              </span>
              {k.delta != null && (
                <span className={cn('onh-kdelta', k.delta >= 0 ? 'up' : 'down')} title={k.deltaLabel}>
                  {k.delta >= 0 ? <ArrowUp /> : <ArrowDown />}{k.delta >= 0 ? '+' : ''}{Math.round(k.delta)}%
                </span>
              )}
              {k.action}
            </div>
          ))}
          {extras?.map(x => (
            <div key={x.key} className="onh-kpi"><span className="onh-klabel">{x.label}</span><span className="onh-kval"><b>{x.value}</b></span></div>
          ))}
        </div>
      )}

      <div className="onh-tabs" role="tablist" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
        {tabs.map(tab => (
          <button key={tab.id} type="button" role="tab" aria-selected={active === tab.id} className={cn('onh-tab', active === tab.id && 'on')} onClick={() => onSelect(tab.id)}>
            <tab.Icon />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {search && (
        <div className="onh-search">
          <label className="onh-search-box">
            <Search />
            <input value={search.value} onChange={e => search.onChange(e.target.value)} placeholder={search.placeholder} autoComplete="off" spellCheck={false} />
            {search.value && <button type="button" onClick={() => search.onChange('')} aria-label="Clear"><X /></button>}
          </label>
          <button type="button" className={cn('onh-filter', search.filterActive && 'on')} onClick={search.onFilter} aria-label={search.filterLabel} title={search.filterLabel}>
            <Filter />{search.filterActive && <i />}
          </button>
        </div>
      )}
    </div>
  );
}
