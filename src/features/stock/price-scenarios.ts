export const CALC_CURRENCIES = ['USDT', 'QAR', 'EGP', 'USD'] as const;
export type CalcCurrency = (typeof CALC_CURRENCIES)[number];
/** CASH is the account's own currency sold for itself, such as cash for money in the bank. */
export type CalcUnit = CalcCurrency | 'CASH';

/** One "what if I sell at this price" option, as typed. */
export interface PriceScenario {
  id: number;
  /**
   * What the amount is in. Prices, totals and fees are in the account's currency, and choosing that
   * same currency means the amount is the money a USDT sale comes to.
   */
  unit: CalcUnit;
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
  total: number;
  /** The total amount less fees. */
  net: number;
  /** How much is sold, such as the USDT behind a riyal amount. */
  quantity: number;
  /** The price for one that the sale works out to. */
  price: number;
  /** What the quantity sold cost, without fees. */
  spent: number;
  profit: number;
  /** Profit as a share of cost and fees, in percent. */
  returnPct: number;
  /** The lowest price for one that loses nothing; NaN when the fees eat the whole amount. */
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

/** Null until the amount, cost and a selling figure are usable. An empty fee counts as none. */
export function evaluateScenario(s: PriceScenario, currency: CalcCurrency): ScenarioResult | null {
  const amount = parseFigure(s.amount);
  const cost = parseFigure(s.cost);
  const inMoney = s.unit === currency;
  const byTotal = !inMoney && s.total.trim() !== '';
  const typed = parseFigure(byTotal ? s.total : s.sell);
  const fee = s.fee.trim() ? parseFigure(s.fee) : 0;
  if (!(amount > 0) || !(cost > 0) || !(typed > 0) || !(fee >= 0)) return null;
  const total = inMoney ? amount : byTotal ? typed : amount * typed;
  const price = byTotal ? typed / amount : typed;
  const quantity = inMoney ? amount / price : amount;
  const spent = quantity * cost;
  const net = total - fee;
  const profit = net - spent;
  const breakEven = inMoney
    ? (amount > fee ? (amount * cost) / (amount - fee) : NaN)
    : (spent + fee) / amount;
  return { total, net, quantity, price, spent, profit, returnPct: (profit / (spent + fee)) * 100, breakEven };
}

/** The id of the most profitable option, once there are at least two to compare. */
export function bestScenarioId(scenarios: PriceScenario[], currency: CalcCurrency): number | null {
  const ready = scenarios
    .map(s => ({ id: s.id, result: evaluateScenario(s, currency) }))
    .filter(x => x.result);
  if (ready.length < 2) return null;
  return ready.reduce((best, x) => (x.result!.profit > best.result!.profit ? x : best)).id;
}
