import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LoginPage from '@/pages/auth/LoginPage';

const mocks = vi.hoisted(() => ({ login: vi.fn(), navigate: vi.fn(), signedIn: { value: false } }));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('@/features/auth/auth-context', () => ({ useAuth: () => ({ login: mocks.login, loginWithGoogle: vi.fn(), devLogin: vi.fn(), isAuthenticated: mocks.signedIn.value }) }));
vi.mock('@/lib/theme-context', () => ({ useTheme: () => ({ settings: { language: 'en' }, update: vi.fn() }) }));
vi.mock('@/lib/i18n', () => ({ useT: () => Object.assign((key: string) => key, { isRTL: false }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); mocks.signedIn.value = false; });

it('leaves at once when the visitor is already signed in', () => {
  mocks.signedIn.value = true;
  render(<LoginPage />);
  expect(mocks.navigate).toHaveBeenCalledWith('/dashboard', { replace: true });
});

it('shows the success check briefly after a sign-in, then goes to the dashboard', async () => {
  vi.useFakeTimers();
  mocks.login.mockResolvedValue(undefined);
  const view = render(<LoginPage />);
  fireEvent.change(screen.getByPlaceholderText('Username or email'), { target: { value: 'a@b.co' } });
  fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'secret-pass' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in' })); });
  mocks.signedIn.value = true;
  view.rerender(<LoginPage />);
  expect(document.querySelector('.auth-check')).not.toBeNull();
  expect(mocks.navigate).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  expect(mocks.navigate).toHaveBeenCalledWith('/dashboard', { replace: true });
});

it('shows and hides the typed password', () => {
  render(<LoginPage />);
  const field = screen.getByPlaceholderText('Password');
  fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
  expect(field).toHaveAttribute('type', 'text');
  fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
  expect(field).toHaveAttribute('type', 'password');
});
