import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ChevronsRight, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useT } from '@/lib/i18n';
import './motion.css';

const KNOB = 38;
const EDGE = 2;

/** A drag measured on screen, in the track's own units: `scale` is the on-screen width over the layout width. */
export const trackOffset = (screenDelta: number, scale: number, travel: number) => Math.min(travel, Math.max(0, screenDelta / (scale || 1)));

/** True once the knob has been dragged far enough along the track to count. */
export const slidFarEnough = (offset: number, travel: number) => travel > 0 && offset >= travel * 0.85;

interface Props { onConfirm: () => void; busy?: boolean; disabled?: boolean; label?: string; className?: string }

/** Drag the knob to the far end to confirm. The keyboard confirms with Enter or Space. */
export function SlideToConfirm({ onConfirm, busy, disabled, label, className }: Props) {
  const t = useT();
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; travel: number; scale: number; rtl: boolean } | null>(null);
  const [offset, setOffset] = useState(0);
  const [settling, setSettling] = useState(true);
  const text = label ?? t('slideToApprove');

  const moved = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return 0;
    return trackOffset((e.clientX - d.x) * (d.rtl ? -1 : 1), d.scale, d.travel);
  };
  const down = (e: PointerEvent<HTMLButtonElement>) => {
    const el = track.current;
    if (!el || busy || disabled) return;
    drag.current = { x: e.clientX, travel: el.clientWidth - KNOB - EDGE * 2, scale: el.getBoundingClientRect().width / el.offsetWidth, rtl: getComputedStyle(el).direction === 'rtl' };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setSettling(false);
  };
  const release = (e: PointerEvent, confirm: boolean) => {
    const d = drag.current;
    if (!d) return;
    const done = confirm && slidFarEnough(moved(e), d.travel);
    drag.current = null;
    setSettling(true);
    setOffset(0);
    if (done) onConfirm();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    if (!e.repeat && !busy && !disabled) onConfirm();
  };

  return (
    <div ref={track} className={cn('slide-confirm', settling && 'settling', className)} aria-busy={busy || undefined} style={disabled ? { opacity: 0.5 } : undefined}>
      <i style={{ width: offset ? offset + KNOB : 0 }} />
      <span>{text}</span>
      <button
        type="button"
        aria-label={text}
        disabled={disabled || busy}
        style={{ insetInlineStart: EDGE + offset }}
        onPointerDown={down}
        onPointerMove={e => { if (drag.current) setOffset(moved(e)); }}
        onPointerUp={e => release(e, true)}
        onPointerCancel={e => release(e, false)}
        onKeyDown={key}
        // A screen reader sends a click with no pointer behind it, so it is asked to confirm instead.
        onClick={e => { if (e.detail === 0 && window.confirm(text)) onConfirm(); }}
      >
        {busy ? <Loader2 className="animate-spin" /> : <ChevronsRight />}
      </button>
    </div>
  );
}
