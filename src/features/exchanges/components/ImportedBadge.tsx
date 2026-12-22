import { Hand, Zap } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { EXCHANGE_LABELS, type ExchangeId } from '../types';

/** Each exchange's own brand gradient, so the badge reads at a glance without even needing the label. */
const EXCHANGE_STYLE: Record<ExchangeId, { chip: string; glow: string }> = {
  binance: {
    chip: 'bg-gradient-to-r from-[#F0B90B] via-[#F8D12F] to-[#F0B90B] text-[#1E1704] ring-[#F0B90B]/60',
    glow: 'shadow-[0_0_10px_-2px_rgba(240,185,11,0.75)]',
  },
  okx: {
    chip: 'bg-gradient-to-r from-[#00E4C6] via-[#0B0B0D] to-[#00E4C6] text-white ring-[#00E4C6]/60',
    glow: 'shadow-[0_0_10px_-2px_rgba(0,228,198,0.6)]',
  },
  tronlink: {
    chip: 'bg-gradient-to-r from-[#C23631] via-[#FF3B30] to-[#C23631] text-white ring-[#FF3B30]/60',
    glow: 'shadow-[0_0_10px_-2px_rgba(255,59,48,0.6)]',
  },
  trustwallet: {
    chip: 'bg-gradient-to-r from-[#0500FF] via-[#3375BB] to-[#0500FF] text-white ring-[#3375BB]/60',
    glow: 'shadow-[0_0_10px_-2px_rgba(51,117,187,0.6)]',
  },
};

/** Marks a batch/trade row that was created by importing from a connected exchange. */
export function ImportedBadge({ exchange }: { exchange: ExchangeId }) {
  const style = EXCHANGE_STYLE[exchange];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-px text-[9px] font-extrabold leading-tight ring-1 ring-inset',
        style.chip,
        style.glow,
      )}
      title={`Imported from ${EXCHANGE_LABELS[exchange]}`}
    >
      <Zap className="h-2.5 w-2.5 fill-current" />
      {EXCHANGE_LABELS[exchange]}
    </span>
  );
}

/** Marks a batch/trade row typed in by hand rather than imported from an exchange; `iconOnly` draws just the hand. */
export function ManualBadge({ iconOnly = false, className }: { iconOnly?: boolean; className?: string }) {
  const t = useT();
  const label = t('manualEntry');
  if (iconOnly) {
    return <Hand className={cn('manual-mark', className)} aria-label={label} role="img"><title>{label}</title></Hand>;
  }
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-px text-[9px] font-extrabold leading-tight ring-1 ring-inset',
        'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] ring-[hsl(var(--border))]',
        className,
      )}
      title={label}
    >
      <Hand className="h-2.5 w-2.5" />
      {t('manualShort')}
    </span>
  );
}
