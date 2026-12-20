// ─── EGP selling-rate maths ───
// Pure functions only. A merchant sells USDT for a target QAR price and wants the EGP price per USDT
// that is worth the same, given the market QAR to EGP rate (EGP per 1 QAR).

export const TARGET_MIN = 3.5;
export const TARGET_MAX = 4.2;
export const TARGET_PRESETS = [3.8, 3.82, 3.85] as const;
export const SENSITIVITY_TARGETS = [3.8, 3.81, 3.82, 3.83, 3.84, 3.85] as const;

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export const isPositive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/** Unrounded EGP per USDT that equals `target` QAR per USDT at `rate` EGP per QAR. */
export function requiredEgpRaw(target: number, rate: number): number | null {
  return isPositive(target) && isPositive(rate) ? target * rate : null;
}

/** The required EGP price as shown to the merchant, rounded to 2 decimals. */
export function requiredEgpPrice(target: number, rate: number): number | null {
  const raw = requiredEgpRaw(target, rate);
  return raw === null ? null : round2(raw);
}

export function sensitivity(rate: number, targets: readonly number[] = SENSITIVITY_TARGETS) {
  return targets.map((target) => ({ target, price: requiredEgpPrice(target, rate) }));
}

export type ProfitFigures = { profitQar: number; marginPct: number; profitEgp: number | null };

/** Profit per USDT at the target price: in QAR, as a margin on cost, and in EGP at the market rate. */
export function profitFigures(target: number, cost: number, rate: number | null): ProfitFigures | null {
  if (!isPositive(target) || !isPositive(cost)) return null;
  const profitQar = target - cost;
  return { profitQar, marginPct: (profitQar / cost) * 100, profitEgp: isPositive(rate) ? profitQar * rate : null };
}

export type RateComparison = { effectiveRate: number; diffPct: number; verdict: 'better' | 'worse' | 'equal' };

/** The EGP per QAR a given EGP/USDT price really amounts to at the target, set against the market rate. */
export function compareEffectiveRate(priceEgp: number, target: number, marketRate: number): RateComparison | null {
  if (!isPositive(priceEgp) || !isPositive(target) || !isPositive(marketRate)) return null;
  const effectiveRate = priceEgp / target;
  const diffPct = (effectiveRate / marketRate - 1) * 100;
  const verdict = Math.abs(diffPct) < 0.005 ? 'equal' : diffPct > 0 ? 'better' : 'worse';
  return { effectiveRate, diffPct, verdict };
}

export type PriceCheck = { verdict: 'above' | 'below' | 'equal'; perUsdt: number; total: number };

/** Whether an offered EGP/USDT price beats the required price, and by how much on a quantity. */
export function checkPrice(offered: number, required: number, quantity: number): PriceCheck | null {
  if (!isPositive(offered) || !isPositive(required)) return null;
  const perUsdt = round2(offered - required);
  const qty = isPositive(quantity) ? quantity : 0;
  return { verdict: perUsdt > 0 ? 'above' : perUsdt < 0 ? 'below' : 'equal', perUsdt, total: round2(perUsdt * qty) };
}

// ─── Choosing the reference rate ───

export const SOURCE_IDS = ['doha_best', 'doha_avg', 'egypt_bank_buy', 'cbe_buy', 'mid_market', 'manual'] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

export type ReferenceChoice = {
  rate: number | null;
  /** The source the rate really came from. */
  sourceId: SourceId | null;
  /** True when the selected source had no usable rate and the manual rate stood in. */
  fellBack: boolean;
};

/** Picks the rate for the selected source, falling back to the manual rate when that source has none. */
export function resolveReference(selected: SourceId, live: Partial<Record<SourceId, number | null>>, manual: number | null): ReferenceChoice {
  if (selected === 'manual') return isPositive(manual) ? { rate: manual, sourceId: 'manual', fellBack: false } : { rate: null, sourceId: null, fellBack: false };
  const liveRate = live[selected];
  if (isPositive(liveRate)) return { rate: liveRate, sourceId: selected, fellBack: false };
  return isPositive(manual) ? { rate: manual, sourceId: 'manual', fellBack: true } : { rate: null, sourceId: null, fellBack: true };
}

// ─── Saved settings ───

export type AdvisorSettings = {
  target: number;
  source: SourceId;
  manualRate: number | null;
  avgBuyCost: number | null;
};

export const DEFAULT_SETTINGS: AdvisorSettings = { target: 3.82, source: 'mid_market', manualRate: null, avgBuyCost: null };

/** Reads stored settings defensively, so a corrupt or old entry can never break the card. */
export function sanitizeSettings(raw: unknown): AdvisorSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const target = isPositive(o.target) && o.target >= TARGET_MIN && o.target <= TARGET_MAX ? o.target : DEFAULT_SETTINGS.target;
  const source = SOURCE_IDS.includes(o.source as SourceId) ? (o.source as SourceId) : DEFAULT_SETTINGS.source;
  return {
    target,
    source,
    manualRate: isPositive(o.manualRate) ? o.manualRate : null,
    avgBuyCost: isPositive(o.avgBuyCost) ? o.avgBuyCost : null,
  };
}
