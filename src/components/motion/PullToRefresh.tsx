import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { waitForAppSaves } from '@/lib/app-update-saves';
import { useT } from '@/lib/i18n';
import './motion.css';

export const PULL_TRIGGER = 80;

/**
 * True when a drag starting on this element may refresh: it began inside a pull-to-refresh area, nothing between it
 * and that area is scrolled down, and it is not inside a sheet or dialog.
 */
export function canPullFrom(target: Element | null): boolean {
  for (let el = target; el; el = el.parentElement) {
    if (el.scrollTop > 0) return false;
    if (el.hasAttribute('data-pull-refresh')) return true;
    if (el.getAttribute('role') === 'dialog' || getComputedStyle(el).position === 'fixed') return false;
  }
  return false;
}

// Declared once: a new function on each render would re-attach the listeners and drop the drag in progress.
const reloadPage = () => window.location.reload();

/** Pull down from the top of a page to reload it, once any save in progress has finished. Touch screens only. */
export function PullToRefresh({ reload = reloadPage }: { reload?: () => void }) {
  const t = useT();
  const [pull, setPull] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let start: { x: number; y: number } | null = null;
    let distance = 0;
    let busy = false;
    const reset = () => { start = null; distance = 0; setPull(0); };
    const onStart = (e: TouchEvent) => {
      if (busy || e.touches.length !== 1 || !canPullFrom(e.target as Element)) { reset(); return; }
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };
    const onMove = (e: TouchEvent) => {
      if (!start) return;
      const dy = e.touches[0].clientY - start.y;
      if (e.touches.length !== 1 || dy < 0 || Math.abs(e.touches[0].clientX - start.x) > Math.max(dy, 12)) { reset(); return; }
      distance = dy / 2;
      setPull(distance);
    };
    const onEnd = async () => {
      const go = distance >= PULL_TRIGGER && !busy;
      reset();
      if (!go) return;
      if (navigator.onLine === false) { toast.error(t('refreshOffline')); return; }
      busy = true;
      setLoading(true);
      try {
        await waitForAppSaves();
        reload();
      } catch {
        busy = false;
        setLoading(false);
        toast.error(t('refreshSaveFailed'));
      }
    };
    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchmove', onMove, { passive: true });
    document.addEventListener('touchend', onEnd);
    document.addEventListener('touchcancel', reset);
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', reset);
    };
  }, [t, reload]);

  if (!loading && pull < 12) return null;
  const ready = pull >= PULL_TRIGGER;
  return (
    <div role="status" className={`pull-refresh${loading ? ' spinning' : ''}`} style={{ transform: `translate(-50%, ${loading ? 12 : Math.min(pull, PULL_TRIGGER + 20) - 40}px)` }}>
      <RefreshCw style={loading ? undefined : { transform: `rotate(${pull * 3}deg)` }} />
      {loading ? t('refreshing') : ready ? t('releaseToRefresh') : t('pullToRefresh')}
    </div>
  );
}
