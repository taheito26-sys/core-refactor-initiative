import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useT } from '@/lib/i18n';

export function TransactionPanel({
  children,
  demo = false,
  error,
  active = true,
  busy = false,
  cancel,
}: {
  children: ReactNode;
  demo?: boolean;
  error?: string;
  active?: boolean;
  busy?: boolean;
  cancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ar = useT().isRTL;
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!active || !el) return;
    if (el.showModal) el.showModal();
    else el.open = true;
    el.scrollTop = 0;
    return () => el.close?.();
  }, [active]);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const observer = new MutationObserver(() => {
      if (el.querySelector('[role="alert"]'))
        el.querySelector('[role="alert"]')?.scrollIntoView?.({ block: 'nearest' });
    });
    observer.observe(el, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [active]);
  if (!active) return <>{children}</>;
  const title = demo
    ? ar
      ? 'تجريبي · لا أموال حقيقية'
      : 'Demo only · No real funds'
    : ar
      ? 'الساعات الفاخرة'
      : 'Luxury Watches';
  return (
    <dialog
      className="lw-panel"
      ref={dialog}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (
          !busy &&
          window.confirm(ar ? 'تجاهل العملية غير المحفوظة؟' : 'Discard this unfinished transaction?')
        )
          cancel();
      }}
    >
      <div className="lw-content">
        <div className={demo ? 'lw-mode demo' : 'lw-mode'}>{title}</div>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {children}
      </div>
    </dialog>
  );
}
