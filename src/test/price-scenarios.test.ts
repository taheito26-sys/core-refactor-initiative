import { describe, expect, it } from 'vitest';
import { bestScenarioId, evaluateScenario, parseFigure, plainFigure, roundPriceUp, type PriceScenario } from '@/features/stock/price-scenarios';

const option = (id: number, sell: string, more: Partial<PriceScenario> = {}): PriceScenario => ({
  id, unit: 'USDT', amount: '1,000', cost: '3.70', sell, total: '', fee: '', ...more,
});

describe('price scenarios', () => {
  it('works out revenue, profit and break-even from a price', () => {
    const r = evaluateScenario(option(1, '3.80', { fee: '10' }))!;
    expect(r.revenue).toBeCloseTo(3800);
    expect(r.spent).toBeCloseTo(3710);
    expect(r.profit).toBeCloseTo(90);
    expect(r.returnPct).toBeCloseTo(2.426, 2);
    expect(r.breakEven).toBeCloseTo(3.71);
  });

  it('takes the total received instead of a price', () => {
    const r = evaluateScenario(option(1, '', { amount: '140000', cost: '3.76', total: '530,000' }))!;
    expect(r.revenue).toBe(530000);
    expect(r.profit).toBeCloseTo(3600);
    expect(plainFigure(r.price, 6)).toBe('3.785714');
  });

  it('never shows a break-even price that still loses', () => {
    expect(roundPriceUp(evaluateScenario(option(1, '3.80', { fee: '0.8' }))!.breakEven)).toBe(3.7008);
    expect(roundPriceUp(3.7)).toBe(3.7);
  });

  it('reads Arabic digits and decimal mark', () => {
    expect(parseFigure('٣٫٧٥')).toBe(3.75);
    expect(parseFigure('١٬٠٠٠')).toBe(1000);
  });

  it('waits for the figures and refuses nonsense', () => {
    expect(evaluateScenario(option(1, ''))).toBeNull();
    expect(evaluateScenario(option(1, 'abc'))).toBeNull();
    expect(evaluateScenario(option(1, '3.8', { fee: '-5' }))).toBeNull();
  });

  it('marks the most profitable option only when there is a comparison', () => {
    expect(bestScenarioId([option(1, '3.80')])).toBeNull();
    expect(bestScenarioId([option(1, '3.75'), option(2, '3.82'), option(3, '')])).toBe(2);
  });
});
