import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { APP_DESIGN_KEY, DEFAULT_APP_DESIGN, readStoredDesign, usesNewLayout } from '@/lib/app-design';
import { readPageDesign } from '@/features/orders/v2/design';
import { LayoutSwitch } from '@/features/orders/v2/LayoutSwitch';

vi.mock('@/lib/theme-context', async () => ({ ...await vi.importActual<object>('@/lib/theme-context'), useTheme: () => ({ settings: { language: 'en' } }) }));

beforeEach(() => { localStorage.clear(); document.documentElement.className = ''; document.documentElement.removeAttribute('data-app-design'); });
afterEach(() => cleanup());

describe('the saved design', () => {
  it('treats the removed Taheito choice as New', () => {
    localStorage.setItem(APP_DESIGN_KEY, 'taheito');
    expect(readStoredDesign()).toBe(DEFAULT_APP_DESIGN);
  });

  it('keeps Classic apart from the redesigned pages', () => {
    expect(usesNewLayout('v2')).toBe(true);
    expect(usesNewLayout('classic')).toBe(false);
  });

  it('lets the address choose it and remembers the choice', () => {
    expect(readPageDesign(APP_DESIGN_KEY, ['home'], '?home=classic')).toBe('classic');
    expect(localStorage.getItem(APP_DESIGN_KEY)).toBe('classic');
  });
});

describe('LayoutSwitch', () => {
  it('offers New and Classic, and reports the choice', () => {
    const onChange = vi.fn();
    render(<LayoutSwitch design="v2" onChange={onChange} />);
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('tab')[1]);
    expect(onChange).toHaveBeenCalledWith('classic');
  });
});
