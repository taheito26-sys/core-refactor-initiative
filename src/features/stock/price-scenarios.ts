export const CALC_CURRENCIES = ['USDT', 'QAR', 'EGP', 'USD'] as const;
export type CalcCurrency = (typeof CALC_CURRENCIES)[number];

/** One "what if I sell at this price" option, as typed. */
export interface PriceScenario {
  id: number;
  /** What is being sold. Prices, totals and fees are in the account's currency. */
  unit: CalcCurrency;
  amount: string;
  cost: string;
  /** Price for one. Empty when the total was typed instead. */
  sell: string;
  /** Total received. Empty when the price was typed instead. */
  total: string;
  fee: string;
}

export interface ScenarioResult {
  /** What the sale brings in. */
  revenue: number;
  /** The price for one that the sale works out to. */
  price: number;
  /** What it cost, plus fees. */
  spent: number;
  profit: number;
  /** Profit as a share of what was spent, in percent. */
  returnPct: number;
  /** The lowest price for one that loses nothing. */
  breakEven: number;
}

/** A typed figure, with Arabic digits, an Arabic decimal mark or thousands commas. */
export function parseFigure(text: string): number {
  const plain = text
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/[,٬\s]/g, '');
  return plain === '' ? NaN : Number(plain);
}

/** Rounded up to four decimals, so selling at the figure shown never loses money. */
export function roundPriceUp(price: number): number {
  return Math.ceil(price * 10_000 - 1e-6) / 10_000;
}

/** A worked-out figure for the box that was not typed, without trailing zeros. */
export function plainFigure(value: number, decimals: number): string {
  return Number.isFinite(value) ? String(Number(value.toFixed(decimals))) : '';
}

/** Null until the amount, cost and either selling figure are usable. An empty fee counts as none. */
export function evaluateScenario(s: PriceScenario): ScenarioResult | null {
  const amount = parseFigure(s.amount);
  const cost = parseFigure(s.cost);
  const byTotal = s.total.trim() !== '';
  const typed = parseFigure(byTotal ? s.total : s.sell);
  const fee = s.fee.trim() ? parseFigure(s.fee) : 0;
  if (!(amount > 0) || !(cost > 0) || !(typed > 0) || !(fee >= 0)) return null;
  const revenue = byTotal ? typed : amount * typed;
  const spent = amount * cost + fee;
  const profit = revenue - spent;
  return { revenue, price: revenue / amount, spent, profit, returnPct: (profit / spent) * 100, breakEven: spent / amount };
}

/** The id of the most profitable option, once there are at least two to compare. */
export function bestScenarioId(scenarios: PriceScenario[]): number | null {
  const ready = scenarios
    .map(s => ({ id: s.id, result: evaluateScenario(s) }))
    .filter(x => x.result);
  if (ready.length < 2) return null;
  return ready.reduce((best, x) => (x.result!.profit > best.result!.profit ? x : best)).id;
}
