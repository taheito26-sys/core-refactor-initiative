/** One "what if I sell at this price" option, as typed. */
export interface PriceScenario {
  id: number;
  amount: string;
  cost: string;
  sell: string;
  fee: string;
}

export interface ScenarioResult {
  /** What the sale brings in. */
  revenue: number;
  /** What the USDT cost, plus fees. */
  spent: number;
  profit: number;
  /** Profit as a share of what was spent, in percent. */
  returnPct: number;
  /** The lowest price per USDT that loses nothing. */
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

/** Null until the amount, cost and selling price are all usable. An empty fee counts as none. */
export function evaluateScenario(s: PriceScenario): ScenarioResult | null {
  const amount = parseFigure(s.amount);
  const cost = parseFigure(s.cost);
  const sell = parseFigure(s.sell);
  const fee = s.fee.trim() ? parseFigure(s.fee) : 0;
  if (!(amount > 0) || !(cost > 0) || !(sell > 0) || !(fee >= 0)) return null;
  const revenue = amount * sell;
  const spent = amount * cost + fee;
  const profit = revenue - spent;
  return { revenue, spent, profit, returnPct: (profit / spent) * 100, breakEven: spent / amount };
}

/** The id of the most profitable option, once there are at least two to compare. */
export function bestScenarioId(scenarios: PriceScenario[]): number | null {
  const ready = scenarios
    .map(s => ({ id: s.id, result: evaluateScenario(s) }))
    .filter(x => x.result);
  if (ready.length < 2) return null;
  return ready.reduce((best, x) => (x.result!.profit > best.result!.profit ? x : best)).id;
}
