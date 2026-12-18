import { useState } from 'react';
import { useT } from '@/lib/i18n';
export function useSwapSteps() {
  const [step, setStep] = useState(0);
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  function go(next: number) {
    setStep(next);
    document.querySelector('.lw-panel')?.scrollTo?.({ top: 0 });
  }
  const progress = (
    <div className="wf-steps">
      {[t('Outgoing', 'التسليم'), t('Incoming', 'الاستلام'), t('Review', 'المراجعة')].map((v, i) => (
        <span key={v} data-done={i <= step} aria-current={step === i ? 'step' : undefined}>
          {i + 1} · {v}
        </span>
      ))}
    </div>
  );
  const controls = (confirm: string, disabled: boolean, busy = false) => (
    <div className="lw-review flex gap-2">
      {step > 0 && (
        <button type="button" className="px-4" disabled={busy} onClick={() => go(step - 1)}>
          {t('Back', 'رجوع')}
        </button>
      )}
      <button
        key={step}
        type="submit"
        disabled={busy || disabled}
        className="wf-primary flex-1 disabled:opacity-50"
      >
        {step === 0
          ? t('Next · Incoming watch', 'التالي · الساعة الواردة')
          : step === 1
            ? t('Review swap', 'مراجعة المبادلة')
            : confirm}
      </button>
    </div>
  );
  return { step, go, progress, controls };
}
