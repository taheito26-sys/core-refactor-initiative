import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { scaledText } from '@/components/motion/CountUp';
import { HOLD_MS, HoldButton } from '@/components/motion/HoldButton';
import { SlideToConfirm, slidFarEnough, trackOffset } from '@/components/motion/SlideToConfirm';
import { canPullFrom, PullToRefresh } from '@/components/motion/PullToRefresh';

vi.mock('@/lib/theme-context', async () => ({ ...await vi.importActual<object>('@/lib/theme-context'), useTheme: () => ({ settings: { language: 'en' } }) }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); document.body.innerHTML = ''; });

describe('hold to delete', () => {
  it('ignores a tap and acts after a full hold', () => {
    const onConfirm = vi.fn();
    render(<HoldButton onConfirm={onConfirm}>Hold to delete</HoldButton>);
    const button = screen.getByRole('button');
    fireEvent.pointerDown(button, { button: 0 });
    act(() => { vi.advanceTimersByTime(HOLD_MS - 100); });
    fireEvent.pointerUp(button);
    act(() => { vi.advanceTimersByTime(HOLD_MS); });
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.pointerDown(button, { button: 0 });
    act(() => { vi.advanceTimersByTime(HOLD_MS); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('slide to approve', () => {
  it('counts only a drag that reaches the far end', () => {
    expect(slidFarEnough(60, 128)).toBe(false);
    expect(slidFarEnough(120, 128)).toBe(true);
    expect(slidFarEnough(0, 0)).toBe(false);
  });

  it('does nothing on a tap and confirms from the keyboard', () => {
    const onConfirm = vi.fn();
    render(<SlideToConfirm onConfirm={onConfirm} />);
    const knob = screen.getByRole('button', { name: 'Slide to approve' });
    fireEvent.click(knob, { detail: 1 });
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.keyDown(knob, { key: 'Enter' });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('pull to refresh', () => {
  it('starts only at the top of a page, outside dialogs', () => {
    document.body.innerHTML = '<div data-pull-refresh><p id="a">a</p><div role="dialog"><p id="b">b</p></div><div id="list"><p id="c">c</p></div></div><p id="d">d</p>';
    const el = (id: string) => document.getElementById(id);
    expect(canPullFrom(el('a'))).toBe(true);
    expect(canPullFrom(el('b'))).toBe(false);
    expect(canPullFrom(el('d'))).toBe(false);
    Object.defineProperty(el('list'), 'scrollTop', { value: 40 });
    expect(canPullFrom(el('c'))).toBe(false);
  });
});

describe('the pull gesture', () => {
  const drag = async (from: number, to: number) => {
    const page = document.getElementById('page')!;
    fireEvent.touchStart(page, { touches: [{ clientX: 0, clientY: from }] });
    for (let y = from + 20; y <= to; y += 20) fireEvent.touchMove(page, { touches: [{ clientX: 0, clientY: y }] });
    await act(async () => { fireEvent.touchEnd(page); });
  };

  it('reloads only after a long enough pull', async () => {
    const reload = vi.fn();
    document.body.innerHTML = '<div data-pull-refresh><p id="page">page</p></div>';
    render(<PullToRefresh reload={reload} />, { container: document.body.appendChild(document.createElement('div')) });
    await drag(0, 100);
    expect(reload).not.toHaveBeenCalled();
    await drag(0, 240);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('app zoom and screen readers', () => {
  it('measures a drag in the track\'s own units', () => {
    expect(trackOffset(64, 0.5, 128)).toBe(128);
    expect(trackOffset(128, 2, 128)).toBe(64);
  });

  it('asks before acting on a click that has no pointer behind it', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    const onConfirm = vi.fn();
    render(<HoldButton onConfirm={onConfirm}>Hold to delete</HoldButton>);
    fireEvent.click(screen.getByRole('button'));
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    confirm.mockRestore();
  });
});

describe('count up', () => {
  it('keeps the format and ends on the exact figure', () => {
    expect(scaledText('44,400 QAR', 0.5)).toBe('22,200 QAR');
    expect(scaledText('+3.70', 0.5)).toBe('+1.85');
    expect(scaledText('44,400.5', 1)).toBe('44,400.5');
    expect(scaledText('••••', 0.2)).toBe('••••');
  });
});
