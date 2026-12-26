import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import './motion.css';

export const HOLD_MS = 900;

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & { onConfirm: () => void };

/** A button that acts only after being held down, so a stray tap cannot delete anything. */
export function HoldButton({ onConfirm, className, style, children, disabled, ...rest }: Props) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number>();
  const stop = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setHolding(false);
  };
  const start = () => {
    if (disabled || timer.current) return;
    setHolding(true);
    timer.current = window.setTimeout(() => { stop(); onConfirm(); }, HOLD_MS);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const isKey = (key: string) => key === 'Enter' || key === ' ';

  return (
    <button
      {...rest}
      type="button"
      disabled={disabled}
      className={cn('hold-btn', holding && 'holding', className)}
      style={{ ...style, '--hold': `${HOLD_MS}ms` } as CSSProperties}
      // A screen reader sends a click with no pointer behind it, so it is asked to confirm instead.
      onClick={e => { if (e.detail === 0 && window.confirm(e.currentTarget.textContent || '')) onConfirm(); }}
      onPointerDown={e => { if (!e.button) start(); }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onBlur={stop}
      onContextMenu={e => e.preventDefault()}
      onKeyDown={e => { if (isKey(e.key)) { e.preventDefault(); if (!e.repeat) start(); } }}
      onKeyUp={e => { if (isKey(e.key)) { e.preventDefault(); stop(); } }}
    >
      {children}
    </button>
  );
}
