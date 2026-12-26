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

const COINS = ['₮', 'ر.ق', '$', 'ج.م', '₮', 'ر.ق', '$', '₮', 'ج.م', '₮', 'ر.ق', '$'];

/** Drifting glows and currency coins behind the sign-in form. */
export function AuthBackdrop({ className }: { className?: string }) {
  return (
    <div className={cn('auth-backdrop', className)} aria-hidden="true">
      <i />
      <i />
      {COINS.map((coin, i) => (
        <b
          key={i}
          style={{ left: `${(i * 29 + 4) % 92}%`, '--s': `${30 + ((i * 11) % 26)}px`, '--t': `${56 + ((i * 3) % 7) * 7}s`, '--d': `${-((i * 17) % 11) * 7}s` } as CSSProperties}
        >
          {coin}
        </b>
      ))}
    </div>
  );
}

/** Coins flying out from the centre of a button when sign-in succeeds. */
export function CoinBurst() {
  return (
    <span className="auth-burst" aria-hidden="true">
      {Array.from({ length: 16 }, (_, i) => {
        const angle = (i / 16) * Math.PI * 2;
        const reach = i % 2 ? 90 : 150;
        return (
          <b key={i} style={{ '--x': `${Math.round(Math.cos(angle) * reach)}px`, '--y': `${Math.round(Math.sin(angle) * reach)}px` } as CSSProperties}>
            {COINS[i % 4]}
          </b>
        );
      })}
    </span>
  );
}

/** A word whose letters drop in one by one and then take turns hopping. */
export function BouncyWord({ text }: { text: string }) {
  // Kept left to right so the separate letters do not reorder on an Arabic page.
  return (
    <span className="auth-word" dir="ltr" role="img" aria-label={text}>
      {[...text].map((letter, i) => (
        <span key={i} style={step(i)} aria-hidden="true">{letter}</span>
      ))}
    </span>
  );
}

/** A spin and squash when the logo is tapped. */
export function jiggle(element: HTMLElement) {
  if (!element.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  element.animate(
    [
      { transform: 'scale(1) rotate(0)' },
      { transform: 'scale(1.35, 0.75) rotate(0)' },
      { transform: 'scale(0.85, 1.2) rotate(180deg)' },
      { transform: 'scale(1) rotate(360deg)' },
    ],
    { duration: 700, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' },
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
