import { useEffect, useState } from 'react';
import { keyboardInset } from '@/lib/safe-area';

interface MobileViewport {
  /** Visual viewport height; null until the first measurement. */
  height: number | null;
  /** Space covered by the keyboard at the bottom of the layout viewport. */
  keyboardInset: number;
}

/**
 * Keeps a fixed bottom sheet above the on-screen keyboard. Android usually
 * shrinks the layout viewport, while iOS keeps it and shrinks the visual
 * viewport; the bottom offset is what moves the sheet on both.
 */
export function useMobileViewport(enabled: boolean): MobileViewport {
  const [viewport, setViewport] = useState<MobileViewport>({ height: null, keyboardInset: 0 });

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      setViewport({ height: null, keyboardInset: 0 });
      return;
    }

    const vv = window.visualViewport;
    const update = () => {
      if (!vv) {
        setViewport({ height: window.innerHeight, keyboardInset: 0 });
        return;
      }
      setViewport({
        height: vv.height,
        keyboardInset: keyboardInset(window.innerHeight, vv.height, vv.offsetTop),
      });
    };

    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [enabled]);

  return viewport;
}
