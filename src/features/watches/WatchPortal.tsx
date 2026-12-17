import type { ReactNode } from 'react';
import { Watch, type LucideIcon } from 'lucide-react';
import { PortalHero } from '@/features/customer/components/PortalHero';
import { useT } from '@/lib/i18n';

import '@/styles/customer-home.css';
import '@/styles/customer-orders.css';
import '@/styles/customer-theme.css';
import '@/styles/customer-shipments.css';
import '@/styles/customer-watches.css';

export type WatchPortalProps = {
  name: string;
  title: string;
  subtitle: string;
  count?: number;
  countLabel: string;
  controls?: { onLanguage: (lang: 'en' | 'ar') => void; onBell: () => void; unreadCount: number };
  children: ReactNode;
};
export function WatchPortal({
  name,
  title,
  subtitle,
  count,
  countLabel,
  controls,
  children,
}: WatchPortalProps) {
  const ar = useT().isRTL;
  return (
    <div className="ch-root co-root watch-portal" dir={ar ? 'rtl' : 'ltr'}>
      <PortalHero
        lang={ar ? 'ar' : 'en'}
        displayName={name}
        title={title}
        subtitle={subtitle}
        icon={<Watch className="co-ttl-ic" strokeWidth={1.7} />}
        trendDown={false}
        trendTitle={count == null ? '—' : String(count)}
        trendText={countLabel}
        hideTop={!controls}
        onLanguage={controls?.onLanguage ?? (() => {})}
        onBell={controls?.onBell}
        unreadCount={controls?.unreadCount}
      />
      <div className="ch-gap watch-body">{children}</div>
    </div>
  );
}

export function WatchTabs<T extends string>({
  tabs,
  active,
  change,
  label,
}: {
  tabs: readonly [T, string, LucideIcon][];
  active: T;
  change: (key: T) => void;
  label: string;
}) {
  return (
    <div className="ch-card co-main">
      <div role="group" aria-label={label} className="cs-tabs">
        {tabs.map(([key, title, Icon]) => (
          <button
            type="button"
            key={key}
            className={'cs-tab' + (active === key ? ' on' : '')}
            aria-pressed={active === key}
            onClick={() => change(key)}
          >
            <Icon aria-hidden />
            {title}
          </button>
        ))}
      </div>
    </div>
  );
}
