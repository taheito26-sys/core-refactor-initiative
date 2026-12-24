export const CALC_CURRENCIES = ['USDT', 'QAR', 'EGP', 'USD'] as const;
export type CalcCurrency = (typeof CALC_CURRENCIES)[number];

/** One "what if I sell at this price" option, as typed. */
export interface PriceScenario {
  id: number;
  /** What is being sold. */
  unit: CalcCurrency;
  amount: string;
  costCurrency: CalcCurrency;
  cost: string;
  saleCurrency: CalcCurrency;
  sell: string;
  /** Exchange rate between the cost and sale currencies, needed only when they differ. */
  rate: string;
  /** In the cost currency. */
  fee: string;
}

export interface ScenarioResult {
  /** What the sale brings in, in the cost currency. */
  revenue: number;
  /** The same in the sale currency. */
  revenueInSale: number;
  /** What it cost plus fees, in the cost currency. */
  spent: number;
  profit: number;
  profitInSale: number;
  /** Profit as a share of what was spent, in percent. */
  returnPct: number;
  /** The selling rate that loses nothing, quoted the same way as the selling rate. */
  breakEven: number;
}

/** Stronger first. A rate is always quoted as the price of one of the stronger currency. */
const STRENGTH: CalcCurrency[] = ['USDT', 'USD', 'QAR', 'EGP'];

export function quotePair(a: CalcCurrency, b: CalcCurrency): { one: CalcCurrency; in: CalcCurrency } {
  return STRENGTH.indexOf(a) <= STRENGTH.indexOf(b) ? { one: a, in: b } : { one: b, in: a };
}

function convert(value: number, from: CalcCurrency, to: CalcCurrency, rate: number): number {
  if (from === to) return value;
  return quotePair(from, to).one === from ? value * rate : value / rate;
}

/**
 * What an amount of the sold currency is worth at a typed rate. The same currency can be on both
 * sides, such as cash sold for money in the bank, and there the rate still applies.
 */
function atRate(amount: number, unit: CalcCurrency, currency: CalcCurrency, rate: number): number {
  return quotePair(unit, currency).one === unit ? amount * rate : amount / rate;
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

/**
 * A break-even rate to four decimals that never loses money: a price is rounded up, and a rate
 * where fewer units per coin is better (selling the weaker currency) is rounded down.
 */
export function roundBreakEven(s: Pick<PriceScenario, 'unit' | 'saleCurrency'>, rate: number): number {
  const scaled = rate * 10_000;
  const sellingStronger = quotePair(s.unit, s.saleCurrency).one === s.unit;
  return (sellingStronger ? Math.ceil(scaled - 1e-6) : Math.floor(scaled + 1e-6)) / 10_000;
}

/** Null until the figures needed are all usable. An empty fee counts as none. */
export function evaluateScenario(s: PriceScenario): ScenarioResult | null {
  const amount = parseFigure(s.amount);
  const cost = parseFigure(s.cost);
  const sell = parseFigure(s.sell);
  const rate = s.costCurrency === s.saleCurrency ? 1 : parseFigure(s.rate);
  const fee = s.fee.trim() ? parseFigure(s.fee) : 0;
  if (!(amount > 0) || !(cost > 0) || !(sell > 0) || !(rate > 0) || !(fee >= 0)) return null;
  const revenueInSale = atRate(amount, s.unit, s.saleCurrency, sell);
  const revenue = convert(revenueInSale, s.saleCurrency, s.costCurrency, rate);
  const spent = atRate(amount, s.unit, s.costCurrency, cost) + fee;
  const profit = revenue - spent;
  const needed = convert(spent, s.costCurrency, s.saleCurrency, rate);
  const sellingStronger = quotePair(s.unit, s.saleCurrency).one === s.unit;
  return {
    revenue,
    revenueInSale,
    spent,
    profit,
    profitInSale: convert(profit, s.costCurrency, s.saleCurrency, rate),
    returnPct: (profit / spent) * 100,
    breakEven: sellingStronger ? needed / amount : amount / needed,
  };
}

/** The id of the most profitable option, once at least two can be compared in one currency. */
export function bestScenarioId(scenarios: PriceScenario[]): number | null {
  const ready = scenarios
    .map(s => ({ s, result: evaluateScenario(s) }))
    .filter(x => x.result);
  if (ready.length < 2 || new Set(ready.map(x => x.s.costCurrency)).size > 1) return null;
  return ready.reduce((best, x) => (x.result!.profit > best.result!.profit ? x : best)).s.id;
}
