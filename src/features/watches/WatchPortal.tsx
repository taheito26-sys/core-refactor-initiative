import type { ReactNode } from 'react';
import { Watch, type LucideIcon } from 'lucide-react';
import { ZoomControls } from '@/components/shared/ZoomControls';
import { Bell, ZoomIn } from 'lucide-react';
import { useState, useEffect, useRef } from 'react';

import { useT } from '@/lib/i18n';

import '@/styles/customer-home.css';
import '@/styles/customer-orders.css';
import '@/styles/customer-theme.css';
import '@/styles/customer-shipments.css';
import '@/styles/customer-watches.css';
import '@/styles/watch-desk.css';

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
  const [profile, setProfile] = useState(false);
  const [compact, setCompact] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const check = () => {
      const y = root.current?.getBoundingClientRect().top ?? 0;
      setCompact((current) => y < (current ? -8 : -70));
    };
    check();
    window.addEventListener('scroll', check, true);
    return () => window.removeEventListener('scroll', check, true);
  }, []);
  const brand = ar ? 'الساعات الفاخرة' : 'Luxury Watches';
  return (
    <div ref={root} className="ch-root co-root watch-portal" dir={ar ? 'rtl' : 'ltr'}>
      <header data-compact={compact && !profile} className="lw-header">
        <div className="lw-bar">
          <Watch size={26} strokeWidth={1.6} />
          <div className="lw-brand">
            <h1>{brand}</h1>
            <span>{name}</span>
          </div>
          {controls && (
            <>
              <button onClick={controls.onBell} aria-label={ar ? 'التنبيهات' : 'Notifications'}>
                <Bell size={19} />
                {controls.unreadCount > 0 && (
                  <sup>{controls.unreadCount > 9 ? '9+' : controls.unreadCount}</sup>
                )}
              </button>
              <button
                onClick={() => controls.onLanguage(ar ? 'en' : 'ar')}
                aria-label={ar ? 'English' : 'العربية'}
              >
                {ar ? 'EN' : 'AR'}
              </button>
            </>
          )}
          <button
            aria-expanded={profile}
            aria-label={ar ? 'الحساب والتكبير' : 'Account and zoom'}
            onClick={() => setProfile(!profile)}
          >
            <ZoomIn size={19} />
          </button>
        </div>
        {profile && (
          <div className="lw-account">
            <div>
              {name}
              <br />
              {subtitle}
            </div>
            {controls && <ZoomControls variant="hero" label={ar ? 'تكبير' : 'Zoom'} />}
          </div>
        )}
        <div className="lw-title">
          <h2>{title === brand ? (ar ? 'الرئيسية' : 'Dashboard') : title}</h2>
          <span>
            <b>{count ?? '—'}</b> {countLabel}
          </span>
        </div>
      </header>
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
