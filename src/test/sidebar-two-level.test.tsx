import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppSidebar } from '@/components/layout/AppSidebar';

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({ merchantProfile: { display_name: 'Shop', nickname: 'shop' }, logout: vi.fn() }),
}));
vi.mock('@/features/admin/hooks/useAdminProfiles', () => ({ useIsAdmin: () => ({ data: false }) }));
vi.mock('@/lib/theme-context', () => ({ useTheme: () => ({ settings: { language: 'en' } }) }));
vi.mock('@/lib/i18n', () => ({ useT: () => (key: string) => key }));
vi.mock('@/lib/chat-store', () => ({ useChatStore: () => 0 }));

const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><AppSidebar /></MemoryRouter>);

describe('two-level sidebar', () => {
  it('opens the section that holds the current page', () => {
    open('/marketplace');
    expect(screen.getByRole('link', { name: 'marketplace' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('link', { name: 'orders' })).toBeNull();
  });

  it('switches the pages when another section is chosen, and hides them on request', () => {
    open('/trading/orders');
    fireEvent.click(screen.getByRole('button', { name: 'network' }));
    expect(screen.getByRole('link', { name: 'theMerchants' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'collapseMenu' }));
    expect(screen.queryByRole('link', { name: 'theMerchants' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'trading' }));
    expect(screen.getByRole('link', { name: 'orders' })).toBeInTheDocument();
  });
});
