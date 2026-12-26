import { PullToRefresh } from '@/components/motion/PullToRefresh';
import {isDemoPath,demoRoute} from '@/features/watches/watch-demo';
import {watchPage} from '@/features/watches/watch-dashboard';
import {useWatchAccess} from '@/features/watches/useWatchAccess';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ZoomControls } from '@/components/shared/ZoomControls';
import { Home, ShoppingCart, Wallet, MessageCircle, Menu, X, Settings, Store, Bell, LogOut, Truck, Watch, type LucideIcon } from 'lucide-react';
import { useState, useEffect } from 'react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/features/auth/auth-context';
import { useTheme } from '@/lib/theme-context';
import { useIsMobile } from '@/hooks/use-mobile';
import { usePushRegistration } from '@/hooks/usePushRegistration';
import { useWebPushRegistration } from '@/hooks/useWebPush';
import { useNotificationPresence } from '@/hooks/useNotificationPresence';
import { useNotifications } from '@/hooks/useNotifications';
import CustomerActivityCenter from '@/components/notifications/CustomerActivityCenter';
import { CustomerHomeNav } from '@/features/customer/home/CustomerHomeNav';
import { P2POrderAlertOverlay } from '@/features/exchanges/components/P2POrderAlertOverlay';
import { useChatStore } from '@/lib/chat-store';
import { resolveCustomerDisplayName } from '@/features/customer/customer-portal';
import '@/styles/tracker.css';
import '@/styles/customer-portal.css';

// Primary nav order: Home, Orders, Cash, Shipments, Notifications, Chat; the rest live under More
const PRIMARY_NAV = [
  { path: '/c/home',    icon: Home,          en: 'Home',   ar: 'الرئيسية' },
  { path: '/c/orders',  icon: ShoppingCart,  en: 'Orders', ar: 'الطلبات' },
  { path: '/c/wallet',  icon: Wallet,        en: 'Cash',   ar: 'النقد' },
  { path: '/c/shipments', icon: Truck,       en: 'Shipments', ar: 'الشحنات' },
  { path: '/c/notifications', icon: Bell, en: 'Notifications', ar: 'التنبيهات' },
  { path: '/c/chat',    icon: MessageCircle, en: 'Chat',   ar: 'المحادثات' },
] as const;

const DRAWER_NAV = [
  { path: '/c/merchants',     icon: Store,      en: 'Merchants',     ar: 'التجار' },

  { path: '/c/settings',      icon: Settings,   en: 'Settings',      ar: 'الإعدادات' },
] as const;

/** Ticks every second on its own, so the clock redraws instead of the whole portal shell. */
function LiveClock({ isRTL }: { isRTL: boolean }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  const time = now.toLocaleTimeString(isRTL ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: !isRTL });
  const date = now.toLocaleDateString(isRTL ? 'ar-EG' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return <span className="hidden sm:inline text-xs text-muted-foreground whitespace-nowrap">{`${date} ${time}`}</span>;
}

export function CustomerLayout() {
  const location  = useLocation();
  const navigate  = useNavigate();
  const isMobile  = useIsMobile();
  const { logout, customerProfile } = useAuth();
  const { settings, update } = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { unreadCount } = useNotifications();
  usePushRegistration();
  useWebPushRegistration();
  useNotificationPresence();

  const isRTL = settings.language === 'ar';
  const lang  = isRTL ? 'ar' : 'en';
  const isChatRoute = location.pathname.startsWith('/c/chat');
  const isWideRoute = location.pathname.startsWith('/c/orders') || location.pathname.startsWith('/c/shipments');
  // The home page draws its own header, bottom bar and background.
  const isHomeRoute = location.pathname === '/c/home' || location.pathname === '/c/home/';
  // On a phone the orders page draws its own header and uses the same bottom bar as home.
  const isOrdersPhone = isMobile && (location.pathname === '/c/orders' || location.pathname === '/c/orders/');
  // The Cash page draws its own header on a phone too, with the Cash tab lit in the shared bottom bar.
  const isWalletPhone = isMobile && (location.pathname === '/c/wallet' || location.pathname === '/c/wallet/');
  // Shipments draws the same header on a phone, with its own tab lit in the bottom bar.
  const isShipmentsPhone = isMobile && (location.pathname === '/c/shipments' || location.pathname === '/c/shipments/');
  const isWatchesPhone = isMobile && /^\/c\/watches(\/|$)/.test(location.pathname);
  const ownsShell = isWatchesPhone || isHomeRoute || isOrdersPhone || isWalletPhone || isShipmentsPhone;
  const chatUnread = useChatStore(s => Object.values(s.unreadCounts).reduce((sum, n) => sum + (n || 0), 0));
  const displayName = resolveCustomerDisplayName(customerProfile, lang);

  const isActive = (path: string) => location.pathname === path || location.pathname.startsWith(`${path}/`);
  // Merchants, Settings and any other drawer-only page belong to More.
  const watchAccess=useWatchAccess();
  const watches=!!watchAccess.merchantId;
  const primary=watches?[{path:'/c/watches',icon:Watch,en:'Luxury Watches',ar:'الساعات الفاخرة'},...PRIMARY_NAV.filter(item=>['/c/notifications','/c/chat'].includes(item.path))]:PRIMARY_NAV;
  const moreActive = !primary.some(item => isActive(item.path));
  const go = (path: string) => { navigate(path); setDrawerOpen(false); };

  const allNav = [...primary, ...DRAWER_NAV.filter(item=>!watches||item.path==='/c/settings')];
  const landing=isHomeRoute||location.pathname==='/c/dashboard';
  if(watchAccess.checking&&landing)return <p role="status">{isRTL?'جارٍ التحميل…':'Loading…'}</p>;
  if(watches&&(landing||/^\/c\/(orders|wallet|shipments|merchants)(\/|$)/.test(location.pathname)))return <Navigate to="/c/watches" replace/>;

  const sidebar = (
    <aside
      aria-label={isRTL ? 'القائمة الجانبية' : 'Sidebar'}
      className="flex h-full w-60 shrink-0 flex-col border-r border-border/50 bg-background"
      style={isMobile ? {
        paddingTop: 'var(--safe-area-inset-top, env(safe-area-inset-top, 0px))',
        paddingBottom: 'var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))',
        paddingLeft: 'var(--safe-area-inset-left, env(safe-area-inset-left, 0px))',
        paddingRight: 'var(--safe-area-inset-right, env(safe-area-inset-right, 0px))',
      } : undefined}
    >
      <div className="flex items-center justify-between px-4 py-4">
        <span className="text-sm font-black uppercase tracking-widest">{isRTL ? 'رصيد' : 'Raseed'}</span>
        {isMobile && <button aria-label={isRTL ? 'إغلاق القائمة' : 'Close menu'} onClick={() => setDrawerOpen(false)} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>}
      </div>
      <div className="mx-3 mb-3 rounded-xl bg-muted/60 px-3 py-2.5">
        <p className="text-sm font-semibold truncate">{displayName ?? '—'}</p>
        <p className="text-xs text-muted-foreground">{customerProfile?.country ?? ''}</p>
      </div>
      <nav aria-label={isRTL ? 'التنقل الرئيسي' : 'Main navigation'} className="flex-1 space-y-0.5 px-2">
        {allNav.map(item => (
          <button key={item.path} aria-current={isActive(item.path) ? 'page' : undefined} onClick={() => go(item.path)} className={cn('flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors', isActive(item.path) ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground')}>
            <item.icon className="h-4 w-4 shrink-0" />
            <span className="truncate">{item[lang]}</span>
            {item.path === '/c/notifications' && unreadCount > 0 && (
              <span className="ms-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-black text-white">{unreadCount > 99 ? '99+' : unreadCount}</span>
            )}
          </button>
        ))}
      </nav>
      <div className="border-t border-border/50 p-3 space-y-1">
        <div className="flex items-center gap-1 rounded-lg bg-muted/60 p-0.5">
          {(['en', 'ar'] as const).map(l => (
            <button key={l} onClick={() => update({ language: l })} className={cn('flex-1 rounded-md py-1 text-[11px] font-semibold transition-colors', settings.language === l ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground')}>
              {l === 'en' ? 'EN' : 'AR'}
            </button>
          ))}
        </div>
        <button onClick={() => logout()} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors">
          <LogOut className="h-4 w-4" /><span>{isRTL ? 'تسجيل خروج' : 'Sign out'}</span>
        </button>
      </div>
    </aside>
  );

  return (
    <div className="tracker-root customer-portal app-shell flex h-dvh overflow-hidden" dir={isRTL ? 'rtl' : 'ltr'}>
      {!isMobile && sidebar}
      {isMobile && drawerOpen && <div className="fixed inset-0 z-40 bg-black/50" onClick={() => setDrawerOpen(false)} />}
      {isMobile && drawerOpen && <div className={cn('fixed top-0 z-50 h-full', isRTL ? 'right-0' : 'left-0')}>{sidebar}</div>}

      <div className="main-shell flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top bar */}
        {!ownsShell && <header
          className="app-topbar sticky top-0 z-20 flex h-12 items-center gap-2 border-b border-border/50 bg-background/95 px-3 backdrop-blur"
          style={isMobile ? {
            height: 'calc(3rem + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))',
            paddingTop: 'var(--safe-area-inset-top, env(safe-area-inset-top, 0px))',
            paddingLeft: 'max(12px, var(--safe-area-inset-left, env(safe-area-inset-left, 0px)))',
            paddingRight: 'max(12px, var(--safe-area-inset-right, env(safe-area-inset-right, 0px)))',
          } : undefined}
        >
          {isMobile && <button aria-label={isRTL ? 'فتح القائمة' : 'Open menu'} aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"><Menu className="h-4 w-4" /></button>}
          <span className="text-sm font-semibold truncate">{displayName ?? 'Customer'}</span>
          <div className="flex-1" />
          <LiveClock isRTL={isRTL} />
          <ZoomControls />
          <CustomerActivityCenter />
          {isMobile && (
            <div className="flex items-center gap-0.5 rounded-md bg-muted p-0.5">
              {(['en', 'ar'] as const).map(l => (
                <button key={l} onClick={() => update({ language: l })} className={cn('rounded px-2 py-0.5 text-[10px] font-bold transition-colors', settings.language === l ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}>
                  {l.toUpperCase()}
                </button>
              ))}
            </div>
          )}
        </header>}

        {/* Content. Bottom padding on mobile reserves space for the fixed
            nav below so it never covers the last bit of content (or, on
            the chat route, the message composer). */}
        <main
          data-pull-refresh={isChatRoute ? undefined : true}
          className={cn('flex-1 min-h-0', isChatRoute ? 'overflow-hidden' : 'overflow-y-auto')}
          style={ownsShell ? { background: 'var(--th-page, #f1f8f5)' } : isMobile ? { paddingBottom: 'calc(56px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))' } : undefined}
        >
          {isChatRoute ? (
            <div className="flex h-full min-h-0 flex-col overflow-hidden"><Outlet /></div>
          ) : ownsShell ? (
            <Outlet context={{ openMenu: isMobile ? () => setDrawerOpen(true) : undefined }} />
          ) : (
            // No max-width below the lg breakpoint — a wide phone or tablet
            // viewport (well under 1024px but still bigger than a typical
            // phone) was hitting max-w-2xl and leaving dead space on both
            // sides instead of filling the screen. Full width up to lg,
            // capped only on genuine desktop.
            <div className={cn('mx-auto w-full px-4 py-4', isWideRoute ? 'lg:max-w-6xl' : 'lg:max-w-2xl')}><Outlet /></div>
          )}
        </main>
        <PullToRefresh />

        {/* Mobile bottom nav — 4 primary items + More. `fixed` (not just
            relying on the flex/h-dvh column above to clip exactly right)
            is deliberate: some mobile browsers under-report `dvh` or don't
            settle the flex column's height before first paint, and
            without an explicit viewport-relative anchor here the nav just
            flowed past the fold, so the user had to scroll the whole page
            to reach it instead of it always being visible. `main`'s
            bottom padding above keeps content from sitting underneath it. */}
        {isMobile && ownsShell && (
          <CustomerHomeNav watchSection={watchPage(location.pathname)} lang={lang} chatUnread={chatUnread} notificationsUnread={unreadCount} onNavigate={isDemoPath(location.pathname)?path=>go(demoRoute(path)):go} onMore={() => setDrawerOpen(true)} activeKey={isWatchesPhone ? 'watches' : isHomeRoute ? 'home' : isWalletPhone ? 'cash' : isShipmentsPhone ? 'shipments' : 'orders'} />
        )}
        {isMobile && !ownsShell && (
          <nav
            aria-label={isRTL ? 'التنقل الرئيسي' : 'Main navigation'}
            className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-stretch border-t border-border/50 bg-background/95 backdrop-blur"
            style={{
              height: 'calc(3.5rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))',
              paddingBottom: 'var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))',
              paddingLeft: 'var(--safe-area-inset-left, env(safe-area-inset-left, 0px))',
              paddingRight: 'var(--safe-area-inset-right, env(safe-area-inset-right, 0px))',
            }}
          >
            {primary.map(item => {
              const active = isActive(item.path);
              return (
                <button key={item.path} aria-current={active ? 'page' : undefined} onClick={() => go(item.path)} className={cn('flex flex-1 flex-col items-center justify-center gap-0.5 text-[9px] font-semibold transition-colors', active ? 'text-primary' : 'text-muted-foreground')}>
                  <span className="relative">
                    <item.icon className="h-[18px] w-[18px]" />
                    {item.path === '/c/notifications' && unreadCount > 0 && (
                      <span className="absolute -end-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-black leading-none text-white ring-2 ring-background">{unreadCount > 99 ? '99+' : unreadCount}</span>
                    )}
                  </span>
                  <span>{item[lang]}</span>
                </button>
              );
            })}
            <button aria-current={moreActive ? 'page' : undefined} aria-expanded={drawerOpen} aria-haspopup="dialog" onClick={() => setDrawerOpen(true)} className={cn('flex flex-1 flex-col items-center justify-center gap-0.5 text-[9px] font-semibold transition-colors', moreActive ? 'text-primary' : 'text-muted-foreground')}>
              <span className="relative">
                <Menu className="h-[18px] w-[18px]" />
              </span>
              <span>{isRTL ? 'المزيد' : 'More'}</span>
            </button>
          </nav>
        )}
      </div>
      <P2POrderAlertOverlay />
    </div>
  );
}
