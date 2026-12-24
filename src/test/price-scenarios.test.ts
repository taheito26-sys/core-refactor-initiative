import { describe, expect, it } from 'vitest';
import { bestScenarioId, evaluateScenario, parseFigure, roundPriceUp } from '@/features/stock/price-scenarios';

const option = (id: number, sell: string, fee = '') => ({ id, amount: '1,000', cost: '3.70', sell, fee });

describe('price scenarios', () => {
  it('works out revenue, profit and break-even', () => {
    const r = evaluateScenario(option(1, '3.80', '10'))!;
    expect(r.revenue).toBeCloseTo(3800);
    expect(r.spent).toBeCloseTo(3710);
    expect(r.profit).toBeCloseTo(90);
    expect(r.returnPct).toBeCloseTo(2.426, 2);
    expect(r.breakEven).toBeCloseTo(3.71);
  });

  it('never shows a break-even price that still loses', () => {
    const r = evaluateScenario(option(1, '3.80', '0.8'))!;
    expect(roundPriceUp(r.breakEven)).toBe(3.7008);
    expect(roundPriceUp(3.70081)).toBe(3.7009);
    expect(roundPriceUp(3.7)).toBe(3.7);
  });

  it('reads Arabic digits and decimal mark', () => {
    expect(parseFigure('٣٫٧٥')).toBe(3.75);
    expect(parseFigure('١٬٠٠٠')).toBe(1000);
  });

  it('waits for the three figures and refuses nonsense', () => {
    expect(evaluateScenario(option(1, ''))).toBeNull();
    expect(evaluateScenario(option(1, 'abc'))).toBeNull();
    expect(evaluateScenario(option(1, '3.8', '-5'))).toBeNull();
  });

  it('marks the most profitable option only when there is a comparison', () => {
    expect(bestScenarioId([option(1, '3.80')])).toBeNull();
    expect(bestScenarioId([option(1, '3.75'), option(2, '3.82'), option(3, '')])).toBe(2);
  });
});
