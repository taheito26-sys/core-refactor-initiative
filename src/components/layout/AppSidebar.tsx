import { useLocation, Link } from 'react-router-dom';
import {
  BarChart3,
  Box,
  Database,
  Plus,
  LayoutDashboard,
  TrendingUp,
  Wallet,
  Banknote,
  MessageCircle,
  NotebookPen,
  Settings,
  Bell,
  LogOut,
  ChevronLeft,
  X,
  MoreHorizontal,
  Store,
  ShieldCheck,
  Globe,
  Handshake,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/features/auth/auth-context';
import { useT } from '@/lib/i18n';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '@/lib/theme-context';
import { useChatStore } from '@/lib/chat-store';
import { useIsAdmin } from '@/features/admin/hooks/useAdminProfiles';

interface NavItem {
  labelKey: string;
  fallback: string;
  icon: LucideIcon;
  path: string;
}

export const tradingNav: NavItem[] = [
  { labelKey: 'dashboard', fallback: 'Dashboard', icon: LayoutDashboard, path: '/dashboard' },
  { labelKey: 'orders', fallback: 'Orders', icon: TrendingUp, path: '/trading/orders' },
  { labelKey: 'stock', fallback: 'Stock', icon: Wallet, path: '/trading/stock' },
  { labelKey: 'cashManagement', fallback: 'Cash', icon: Banknote, path: '/trading/cash' },
  { labelKey: 'messages', fallback: 'Chat', icon: MessageCircle, path: '/chat' },
  { labelKey: 'notebook', fallback: 'Notebook', icon: NotebookPen, path: '/notes' },
  { labelKey: 'p2pTracker', fallback: 'P2P Market', icon: Globe, path: '/trading/p2p' },
];

export const networkNav: NavItem[] = [
  { labelKey: 'theMerchants', fallback: 'The Merchants', icon: Store, path: '/merchants' },
  { labelKey: 'marketplace', fallback: 'OTC Market', icon: Handshake, path: '/marketplace' },
  { labelKey: 'settings', fallback: 'Settings', icon: Settings, path: '/settings' },
];

type AppSidebarProps = {
  isMobile?: boolean;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
};

export function MobileBottomNav({ onMoreClick }: { onMoreClick: () => void }) {
  const location = useLocation();
  const t = useT();
  const isLoans = location.pathname === '/trading/orders' && new URLSearchParams(location.search).get('tab') === 'usdt';
  const primaryNav = isLoans ? [
    tradingNav[0],
    { labelKey: 'mloanTab', fallback: 'Loans', icon: Database, path: '/trading/orders?tab=usdt' },
    { ...tradingNav[2], icon: Box },
    { labelKey: 'add', fallback: 'Add', icon: Plus, path: '#new-loan' },
    tradingNav[4], // Messages
    { labelKey: 'loansReports', fallback: 'Reports', icon: BarChart3, path: '#loan-reports' },
  ] : [
    tradingNav[0], // Dashboard
    tradingNav[1], // Orders
    tradingNav[2], // Stock
    tradingNav[3], // Cash
    tradingNav[4], // Messages
  ].filter(Boolean) as NavItem[];

  const { settings } = useTheme();
  const unreadMessages = useChatStore((s) => Object.values(s.unreadCounts).reduce((sum, n) => sum + (n > 0 ? n : 0), 0));

  // Mounted straight on the body and pinned to the screen's bottom edge, so no page height, zoom level,
  // transform or scroll container above it can push the main navigation out of view.
  const bar = (
    <nav className={cn('mobile-bottom-nav', isLoans && 'loans-bottom-nav')} dir={settings.language === 'ar' ? 'rtl' : 'ltr'} aria-label="Main">
      {primaryNav.map((item) => {
        const [itemPath, itemQuery] = item.path.split('?');
        const active = itemQuery
          ? location.pathname === itemPath && location.search.includes(itemQuery)
          : !isLoans && (location.pathname === item.path || location.pathname.startsWith(item.path + '/'));
        if (item.path === '#new-loan' || item.path === '#loan-reports') return (
          <button key={item.path} type="button" className={cn('mobile-bottom-nav__item', item.path === '#new-loan' && 'loans-nav-add')} onClick={() => window.dispatchEvent(new Event(item.path === '#new-loan' ? 'loans:new-movement' : 'loans:reports'))}>
            <span className="mobile-bottom-nav__icon-wrap"><item.icon className="mobile-bottom-nav__icon" /></span>
            <span className="mobile-bottom-nav__label">{t(item.labelKey as any)}</span>
          </button>
        );
        return (
          <Link
            key={item.path}
            to={item.path}
            className={cn('mobile-bottom-nav__item', active && 'is-active')}
          >
            <span className="mobile-bottom-nav__icon-wrap">
              <item.icon className="mobile-bottom-nav__icon" />
              {item.path === '/chat' && unreadMessages > 0 && <span className="mobile-bottom-nav__badge" aria-label={`${unreadMessages}`}>{unreadMessages > 99 ? '99+' : unreadMessages}</span>}
            </span>
            <span className="mobile-bottom-nav__label">{t(item.labelKey as any) || item.fallback}</span>
          </Link>
        );
      })}
      <button onClick={onMoreClick} className="mobile-bottom-nav__item">
        <span className="mobile-bottom-nav__icon-wrap">
          <MoreHorizontal className="mobile-bottom-nav__icon" />
        </span>
        <span className="mobile-bottom-nav__label">{t('more')}</span>
      </button>
    </nav>
  );
  return typeof document === 'undefined' ? bar : createPortal(bar, document.body);
}

type NavGroup = { id: string; title: string; icon: LucideIcon; items: NavItem[] };

const adminNav: NavItem[] = [{ labelKey: 'admin', fallback: 'Admin Center', icon: ShieldCheck, path: '/admin' }];

/** Two-level sidebar: a rail of sections, and beside it the pages of the chosen section. */
export function AppSidebar({ isMobile = false, mobileOpen = false, onMobileClose }: AppSidebarProps) {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const { merchantProfile, logout } = useAuth();
  const { data: isAdmin } = useIsAdmin();
  const t = useT();

  const isActive = (path: string) =>
    location.pathname === path || location.pathname.startsWith(path + '/');

  const groups: NavGroup[] = [
    { id: 'trading', title: t('trading'), icon: TrendingUp, items: tradingNav },
    { id: 'network', title: t('network'), icon: Store, items: networkNav },
    ...(isAdmin ? [{ id: 'admin', title: t('admin'), icon: ShieldCheck, items: adminNav }] : []),
  ];
  const routeGroup = groups.find(g => g.items.some(item => isActive(item.path)))?.id;
  // A tapped section stays open until the page changes, then the rail follows the page again.
  const [picked, setPicked] = useState<{ id: string; at: string } | null>(null);
  const openId = picked?.at === location.pathname ? picked.id : routeGroup ?? 'trading';
  const open = groups.find(g => g.id === openId) ?? groups[0];

  const railButton = 'flex w-full flex-col items-center gap-1 rounded-xl px-1 py-2 text-[9px] font-bold leading-tight transition-colors';
  const railIdle = 'text-muted-foreground hover:bg-muted/60 hover:text-foreground';

  const sidebarContent = (
    <aside
      className="flex h-full overflow-hidden bg-background border-border ltr:border-r rtl:border-l"
      style={isMobile ? {
        paddingTop: 'var(--safe-area-inset-top, env(safe-area-inset-top, 0px))',
        paddingBottom: 'var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))',
        paddingLeft: 'var(--safe-area-inset-left, env(safe-area-inset-left, 0px))',
        paddingRight: 'var(--safe-area-inset-right, env(safe-area-inset-right, 0px))',
      } : undefined}
    >
      {/* Level one: sections */}
      <div className={cn('flex w-[68px] shrink-0 flex-col items-center gap-1 overflow-y-auto bg-muted/30 px-1.5 py-3', !collapsed && 'border-e border-border')}>
        {groups.map(group => (
          <button
            key={group.id}
            type="button"
            aria-pressed={!collapsed && open.id === group.id}
            onClick={() => { setPicked({ id: group.id, at: location.pathname }); setCollapsed(false); }}
            className={cn(railButton, open.id === group.id ? 'bg-primary text-primary-foreground shadow-sm' : railIdle)}
          >
            <group.icon className="h-4 w-4 shrink-0" />
            <span className="max-w-full text-center">{group.title}</span>
          </button>
        ))}
        <div className="mt-auto w-full space-y-1">
          <Link
            to="/notifications"
            onClick={isMobile ? onMobileClose : undefined}
            className={cn(railButton, isActive('/notifications') ? 'bg-primary/10 text-primary' : railIdle)}
          >
            <Bell className="h-4 w-4 shrink-0" />
            <span className="max-w-full text-center">{t('notifications')}</span>
          </Link>
          <button type="button" onClick={logout} className={cn(railButton, 'text-muted-foreground hover:bg-destructive/10 hover:text-destructive')}>
            <LogOut className="h-4 w-4 shrink-0" />
            <span className="max-w-full text-center">{t('signOut')}</span>
          </button>
          {!isMobile && (
            <button
              type="button"
              onClick={() => setCollapsed(!collapsed)}
              aria-expanded={!collapsed}
              aria-label={collapsed ? t('expandMenu') : t('collapseMenu')}
              className={cn(railButton, railIdle)}
            >
              <ChevronLeft className={cn('h-4 w-4 transition-transform duration-300', collapsed && 'ltr:rotate-180 rtl:rotate-0', !collapsed && 'rtl:rotate-180')} />
            </button>
          )}
        </div>
      </div>

      {/* Level two: pages of the chosen section */}
      {!collapsed && (
        <div className="flex w-[172px] shrink-0 flex-col">
          <div className="flex items-center justify-between px-3 py-4 shrink-0">
            <span className="font-black text-[14px] text-foreground tracking-tighter uppercase">{t('appName')}</span>
            {isMobile && (
              <button onClick={onMobileClose} className="p-1 rounded-lg hover:bg-muted text-muted-foreground/40">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {merchantProfile && (
            <div className="px-3 py-1 mb-3 shrink-0">
              <div className="text-[12px] font-black text-foreground truncate tracking-tight uppercase">
                {merchantProfile.display_name}
              </div>
              <div className="text-[10px] text-muted-foreground/50 font-bold truncate">
                @{merchantProfile.nickname}
              </div>
            </div>
          )}

          <div className="px-3 py-1 text-[9px] font-black uppercase tracking-[0.2em] text-muted-foreground/40">{open.title}</div>
          <ul key={open.id} className="flex-1 space-y-0.5 overflow-y-auto px-2 py-1 custom-scrollbar animate-in fade-in slide-in-from-bottom-2 duration-200 motion-reduce:animate-none">
            {open.items.map(item => {
              const active = isActive(item.path);
              return (
                <li key={item.path}>
                  <Link
                    to={item.path}
                    onClick={isMobile ? onMobileClose : undefined}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12px] transition-all duration-200 group',
                      active
                        ? 'bg-primary/10 text-primary font-bold shadow-sm'
                        : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                    )}
                  >
                    <item.icon className={cn(
                      'h-3.5 w-3.5 shrink-0 transition-colors',
                      active ? 'text-primary' : 'text-muted-foreground/40 group-hover:text-muted-foreground/70'
                    )} />
                    <span className="truncate tracking-tight">{t(item.labelKey as any) || item.fallback}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </aside>
  );

  if (!isMobile) {
    return sidebarContent;
  }

  // Mobile overlay
  return (
    <>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 bg-black/80 backdrop-blur-sm transition-opacity duration-300" onClick={onMobileClose} />
      )}
      <div
        className={cn(
          'fixed top-0 z-50 h-full transition-transform duration-300 ease-in-out',
          'ltr:left-0 rtl:right-0',
          mobileOpen ? 'translate-x-0' : 'ltr:-translate-x-full rtl:translate-x-full'
        )}
      >
        {sidebarContent}
      </div>
    </>
  );
}
