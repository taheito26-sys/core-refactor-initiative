import { useId } from 'react';

/*
 * Decorative illustrations for the Cash Management page: the evening skyline
 * in the header, gold coins on the cash card, a shield on custody, a phone on
 * the bank-SMS card and the soft waves on the KPI cards. Pure SVG, colours
 * from the page tokens (currentColor and --lx-* variables), hidden from
 * assistive technology.
 */

const TOWERS: Array<[number, number, number, 'flat' | 'spire' | 'dome' | 'slant']> = [
  // x, width, height, roof
  [8, 16, 46, 'flat'], [26, 12, 62, 'spire'], [40, 18, 54, 'flat'], [60, 14, 88, 'spire'], [76, 20, 70, 'slant'],
  [98, 12, 58, 'flat'], [112, 18, 104, 'spire'], [132, 16, 78, 'dome'], [150, 22, 92, 'flat'], [174, 12, 66, 'spire'],
  [188, 18, 118, 'spire'], [208, 14, 84, 'slant'], [224, 20, 72, 'flat'], [246, 12, 96, 'spire'], [260, 18, 60, 'flat'],
  [280, 14, 80, 'dome'], [296, 20, 52, 'flat'], [318, 12, 70, 'spire'], [332, 18, 44, 'flat'],
];

export function Skyline() {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="lx-skyline" viewBox="0 0 360 140" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}t`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--lx-tower-top)" />
          <stop offset="1" stopColor="var(--lx-tower-bottom)" />
        </linearGradient>
        <linearGradient id={`${id}w`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--lx-gold-soft)" stopOpacity=".35" />
          <stop offset="1" stopColor="var(--lx-gold-soft)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {TOWERS.map(([x, w, h, roof]) => {
        const top = 120 - h;
        return (
          <g key={x}>
            <rect x={x} y={top} width={w} height={h} fill={`url(#${id}t)`} />
            {roof === 'spire' && <path d={`M${x + w / 2 - 2} ${top} L${x + w / 2} ${top - 14} L${x + w / 2 + 2} ${top} Z`} fill={`url(#${id}t)`} />}
            {roof === 'dome' && <path d={`M${x} ${top} Q${x + w / 2} ${top - 12} ${x + w} ${top} Z`} fill={`url(#${id}t)`} />}
            {roof === 'slant' && <path d={`M${x} ${top} L${x + w} ${top - 10} L${x + w} ${top} Z`} fill={`url(#${id}t)`} />}
            {Array.from({ length: Math.floor(h / 9) }, (_, r) => (
              <g key={r}>
                {Array.from({ length: Math.max(1, Math.floor(w / 6)) }, (_, c) => ((r * 7 + c * 3 + x) % 5 === 0 ? null : (
                  <rect key={c} x={x + 2 + c * 6} y={top + 4 + r * 9} width="2.4" height="3" fill="var(--lx-window)" opacity={((r + c + x) % 3) / 3 + 0.3} />
                )))}
              </g>
            ))}
          </g>
        );
      })}
      <rect x="0" y="120" width="360" height="20" fill={`url(#${id}w)`} />
      {TOWERS.filter((_, i) => i % 2 === 0).map(([x, w]) => <rect key={`r${x}`} x={x + w / 3} y="122" width={w / 3} height="10" fill="var(--lx-gold-soft)" opacity=".18" />)}
    </svg>
  );
}

/** A soft area wave for a KPI card, shaped by the card's own recent values. */
export function Wave({ values, className }: { values: number[]; className?: string }) {
  const id = useId().replace(/:/g, '');
  const series = values.length > 1 ? values : [0, 0];
  const lo = Math.min(...series), hi = Math.max(...series), span = hi - lo || 1;
  const pts = series.map((v, i) => [i * 100 / (series.length - 1), 34 - ((v - lo) / span) * 22] as const);
  const line = pts.map(([x, y], i) => {
    if (i === 0) return `M${x},${y}`;
    const [px, py] = pts[i - 1];
    const cx = (px + x) / 2;
    return `C${cx},${py} ${cx},${y} ${x},${y}`;
  }).join(' ');
  return (
    <svg className={`lx-wave ${className ?? ''}`} viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity=".38" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L100,40 L0,40 Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Flowing gold lines in the corner of the dark cards. */
export function GoldLines({ className }: { className?: string }) {
  return (
    <svg className={`lx-goldlines ${className ?? ''}`} viewBox="0 0 120 80" preserveAspectRatio="none" aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => (
        <path key={i} d={`M${-10 + i * 4} 82 C ${40 + i * 3} ${60 - i * 3}, ${70 + i * 2} ${30 - i * 2}, 124 ${-4 + i * 5}`} fill="none" stroke="var(--lx-gold)" strokeOpacity={0.12 + i * 0.05} strokeWidth="0.8" />
      ))}
    </svg>
  );
}

/** Stacks of gold coins for the cash-in-hand card. */
export function Coins() {
  const id = useId().replace(/:/g, '');
  const stack = (x: number, n: number) => Array.from({ length: n }, (_, i) => (
    <g key={i}>
      <ellipse cx={x} cy={74 - i * 5} rx="15" ry="5" fill={`url(#${id}s)`} />
      <ellipse cx={x} cy={72 - i * 5} rx="15" ry="5" fill={`url(#${id}f)`} />
    </g>
  ));
  return (
    <svg className="lx-coins" viewBox="0 0 110 86" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}f`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--lx-gold-light)" /><stop offset="1" stopColor="var(--lx-gold)" /></linearGradient>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="var(--lx-gold-deep)" /><stop offset=".5" stopColor="var(--lx-gold)" /><stop offset="1" stopColor="var(--lx-gold-deep)" /></linearGradient>
      </defs>
      <ellipse cx="62" cy="80" rx="46" ry="5" fill="var(--lx-shadow)" />
      {stack(40, 6)}
      {stack(66, 10)}
      {stack(90, 4)}
      <ellipse cx="22" cy="78" rx="12" ry="4" fill={`url(#${id}f)`} />
    </svg>
  );
}

/** A faint shield for custody. */
export function Shield() {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="lx-shield" viewBox="0 0 80 92" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--lx-gold-light)" stopOpacity=".7" /><stop offset="1" stopColor="var(--lx-gold)" stopOpacity=".25" /></linearGradient></defs>
      <path d="M40 4 L74 16 V44 C74 66 58 82 40 88 C22 82 6 66 6 44 V16 Z" fill={`url(#${id})`} stroke="var(--lx-gold)" strokeOpacity=".45" />
      <path d="M40 14 L64 23 V44 C64 60 53 72 40 77" fill="none" stroke="var(--lx-card)" strokeOpacity=".7" strokeWidth="2" />
    </svg>
  );
}

/** A phone with a gold "SMS" bubble for the bank-balance card. */
export function SmsPhone() {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="lx-phone" viewBox="0 0 110 130" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--lx-phone-edge)" /><stop offset="1" stopColor="var(--lx-navy-1)" /></linearGradient>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--lx-gold-light)" /><stop offset="1" stopColor="var(--lx-gold-deep)" /></linearGradient>
      </defs>
      <g transform="rotate(14 70 70)">
        <rect x="44" y="6" width="58" height="118" rx="12" fill={`url(#${id}b)`} stroke="var(--lx-phone-edge)" />
        <rect x="49" y="13" width="48" height="104" rx="8" fill="var(--lx-navy-2)" />
      </g>
      <g transform="rotate(-12 34 74)">
        <rect x="6" y="58" width="56" height="30" rx="9" fill={`url(#${id}g)`} />
        <path d="M18 86 L14 98 L28 87 Z" fill="var(--lx-gold-deep)" />
        <text x="34" y="78" textAnchor="middle" fontSize="13" fontWeight="800" fontStyle="italic" fill="var(--lx-navy-1)">SMS</text>
      </g>
    </svg>
  );
}
