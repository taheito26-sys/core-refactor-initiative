import { describe, expect, it } from 'vitest';
import { bestScenarioId, evaluateScenario, parseFigure, roundBreakEven, type PriceScenario } from '@/features/stock/price-scenarios';

const option = (id: number, sell: string, fee = '', more: Partial<PriceScenario> = {}): PriceScenario => ({
  id, unit: 'USDT', amount: '1,000', costCurrency: 'QAR', cost: '3.70', saleCurrency: 'QAR', sell, rate: '', fee, ...more,
});

describe('price scenarios', () => {
  it('works out revenue, profit and break-even', () => {
    const r = evaluateScenario(option(1, '3.80', '10'))!;
    expect(r.revenue).toBeCloseTo(3800);
    expect(r.spent).toBeCloseTo(3710);
    expect(r.profit).toBeCloseTo(90);
    expect(r.returnPct).toBeCloseTo(2.426, 2);
    expect(r.breakEven).toBeCloseTo(3.71);
  });

  it('converts a sale in another currency back to the cost currency', () => {
    const s = option(1, '52', '', { saleCurrency: 'EGP', rate: '13.6' });
    const r = evaluateScenario(s)!;
    expect(r.revenueInSale).toBeCloseTo(52000);
    expect(r.revenue).toBeCloseTo(52000 / 13.6);
    expect(r.profitInSale).toBeCloseTo(52000 - 3700 * 13.6);
    expect(r.breakEven).toBeCloseTo(3.7 * 13.6);
    expect(evaluateScenario({ ...s, rate: '' })).toBeNull();
  });

  it('quotes a weaker currency as units per one of the stronger', () => {
    const s = option(1, '13.5', '', { unit: 'EGP', amount: '13600', cost: '13.6' });
    const r = evaluateScenario(s)!;
    expect(r.spent).toBeCloseTo(1000);
    expect(r.revenue).toBeCloseTo(13600 / 13.5);
    expect(r.profit).toBeGreaterThan(0);
    expect(r.breakEven).toBeCloseTo(13.6);
  });

  it('applies the rates when the same currency is on both sides', () => {
    const r = evaluateScenario(option(1, '1.01', '', { unit: 'QAR', amount: '10000', cost: '1' }))!;
    expect(r.revenue).toBeCloseTo(10100);
    expect(r.spent).toBeCloseTo(10000);
    expect(r.profit).toBeCloseTo(100);
    expect(r.breakEven).toBeCloseTo(1);
  });

  it('never shows a break-even rate that still loses', () => {
    const usdt = option(1, '3.80', '0.8');
    expect(roundBreakEven(usdt, evaluateScenario(usdt)!.breakEven)).toBe(3.7008);
    expect(roundBreakEven(usdt, 3.7)).toBe(3.7);
    expect(roundBreakEven({ unit: 'EGP', saleCurrency: 'QAR' }, 13.58899)).toBe(13.5889);
  });

  it('reads Arabic digits and decimal mark', () => {
    expect(parseFigure('٣٫٧٥')).toBe(3.75);
    expect(parseFigure('١٬٠٠٠')).toBe(1000);
  });

  it('waits for the figures and refuses nonsense', () => {
    expect(evaluateScenario(option(1, ''))).toBeNull();
    expect(evaluateScenario(option(1, 'abc'))).toBeNull();
    expect(evaluateScenario(option(1, '3.8', '-5'))).toBeNull();
  });

  it('marks the most profitable option only when profits share a currency', () => {
    expect(bestScenarioId([option(1, '3.80')])).toBeNull();
    expect(bestScenarioId([option(1, '3.75'), option(2, '3.82'), option(3, '')])).toBe(2);
    expect(bestScenarioId([option(1, '3.75'), option(2, '52', '', { costCurrency: 'EGP', saleCurrency: 'EGP', cost: '50' })])).toBeNull();
  });
});
