import { useState, type CSSProperties, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useT } from '@/lib/i18n';
import '@/styles/auth-motion.css';

/** Place of an element in the entrance cascade. */
export const step = (i: number) => ({ '--i': i }) as CSSProperties;

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { id: string; label: string; showHint?: boolean };

/** Input with a floating label; password fields also get a show/hide toggle. */
export function FloatingField({ label, showHint, className, type, ...input }: FieldProps) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const secret = type === 'password';
  return (
    <div className={cn('auth-field', showHint && 'auth-hint')}>
      <input
        {...input}
        type={secret && shown ? 'text' : type}
        placeholder={input.placeholder ?? label}
        className={cn('w-full h-12 rounded-xl px-4 text-sm border focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--auth-accent)]', secret && 'pe-12', className)}
      />
      <label htmlFor={input.id}>{label}</label>
      {secret && (
        <button
          type="button"
          className="auth-reveal rounded-lg opacity-60 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--auth-accent)]"
          aria-pressed={shown}
          aria-label={t.isRTL ? 'إظهار كلمة المرور' : 'Show password'}
          disabled={input.disabled}
          onClick={() => setShown(v => !v)}
        >
          <Eye className="h-4 w-4" data-on={!shown} />
          <EyeOff className="h-4 w-4" data-on={shown} />
        </button>
      )}
    </div>
  );
}

/** Button content that turns into a spinner or a check without changing the button's size. */
export function ButtonLabel({ children, busy, done }: { children: React.ReactNode; busy?: boolean; done?: boolean }) {
  return (
    <span className="auth-swap">
      <span data-on={!busy && !done}>{children}</span>
      {busy && !done && <Loader2 className="h-5 w-5 animate-spin" />}
      {done && (
        <svg className="auth-check h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 13l4 4L19 7" />
        </svg>
      )}
    </span>
  );
}

/** A short sideways shake for a rejected form. */
export function shake(element: HTMLElement | null) {
  if (!element?.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  element.animate(
    [0, -8, 7, -5, 3, 0].map(x => ({ transform: `translateX(${x}px)` })),
    { duration: 320, easing: 'ease-out' },
  );
}
