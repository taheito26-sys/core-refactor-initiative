import { afterEach, describe, expect, it, vi } from 'vitest';
import { installKeyboardInset, uncoveredByResize } from '@/platform/keyboard-inset';

const inset = () => document.documentElement.style.getPropertyValue('--kb-inset');

afterEach(() => { delete (window as unknown as { Capacitor?: unknown }).Capacitor; });

describe('keyboard inset', () => {
  it('does not count the part of the keyboard the window already made room for', () => {
    expect(uncoveredByResize(350, 800, 800)).toBe(350);
    expect(uncoveredByResize(350, 800, 450)).toBe(0);
    expect(uncoveredByResize(350, 800, 700)).toBe(250);
  });

  it('takes the height from the native keyboard when the web view does not report it', () => {
    const listeners: Record<string, (info?: { keyboardHeight: number }) => void> = {};
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: { Keyboard: { addListener: vi.fn((event: string, fn) => { listeners[event] = fn; }) } },
    };
    const stop = installKeyboardInset();
    listeners.keyboardDidShow({ keyboardHeight: 350 });
    expect(inset()).toBe('350px');
    listeners.keyboardWillHide();
    expect(inset()).toBe('0px');
    stop();
  });
});
