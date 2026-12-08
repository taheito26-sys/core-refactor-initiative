import { describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';

vi.mock('@/lib/i18n', () => ({ useT: () => Object.assign((key: string) => key, { lang: 'en', isRTL: false }) }));
vi.mock('@/lib/theme-context', () => ({ useTheme: () => ({ settings: { language: 'ar' } }) }));
vi.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ merchantProfile: null, logout: vi.fn() }) }));
vi.mock('@/features/admin/hooks/useAdminProfiles', () => ({ useIsAdmin: () => ({ data: false }) }));

import { MobileBottomNav } from '@/components/layout/AppSidebar';
import { useChatStore } from '@/lib/chat-store';

describe('merchant mobile bottom navigation', () => {
  it('is mounted on the body so no page container can push it out of view', () => {
    const { container } = render(<MemoryRouter><div id="page"><MobileBottomNav onMoreClick={() => {}} /></div></MemoryRouter>);
    const nav = document.body.querySelector('nav.mobile-bottom-nav');
    expect(nav).toBeTruthy();
    expect(container.contains(nav)).toBe(false);
    expect(nav?.parentElement).toBe(document.body);
    expect(nav?.getAttribute('dir')).toBe('rtl');
    // Dashboard, Orders, Stock, Cash, Messages and More: the calendar is a tab of the Orders page.
    const items = [...(nav?.querySelectorAll('.mobile-bottom-nav__item') ?? [])];
    expect(items.length).toBe(6);
  });

  it('shows Messages right before More, linking to the chat', () => {
    render(<MemoryRouter><MobileBottomNav onMoreClick={() => {}} /></MemoryRouter>);
    const items = [...document.body.querySelectorAll('nav.mobile-bottom-nav .mobile-bottom-nav__item')];
    expect(items.at(-1)?.textContent).toContain('more');
    expect(items.at(-2)?.textContent).toContain('messages');
    expect(items.at(-2)?.getAttribute('href')).toBe('/chat');
  });

  it('keeps the standard tabs on the P2P page', () => {
    render(<MemoryRouter initialEntries={['/trading/p2p']}><MobileBottomNav onMoreClick={() => {}} /></MemoryRouter>);
    const links = [...document.body.querySelectorAll('nav.mobile-bottom-nav a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/dashboard',
      '/trading/orders',
      '/trading/stock',
      '/trading/cash',
      '/chat',
    ]);
    expect(document.body.querySelector('nav.pm-bottom-nav')).toBeNull();
  });

  it('badges Messages with the total unread count', () => {
    act(() => { useChatStore.setState({ unreadCounts: { a: 2, b: 3, c: 0 } }); });
    render(<MemoryRouter><MobileBottomNav onMoreClick={() => {}} /></MemoryRouter>);
    const messages = [...document.body.querySelectorAll('nav.mobile-bottom-nav a')].find(a => a.getAttribute('href') === '/chat');
    expect(messages?.querySelector('.mobile-bottom-nav__badge')?.textContent).toBe('5');
    act(() => { useChatStore.setState({ unreadCounts: {} }); });
  });

  it('is pinned to the bottom edge of the screen', () => {
    const css = readFileSync('src/index.css', 'utf8');
    const rule = css.slice(css.indexOf('.mobile-bottom-nav {'), css.indexOf('}', css.indexOf('.mobile-bottom-nav {')));
    expect(rule).toContain('position: fixed');
    expect(rule).toContain('bottom: 0');
  });
});
