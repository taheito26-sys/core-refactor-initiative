import { describe, expect, it } from 'vitest';
import {
  checkPrice, compareToMarket, houseSummary, misrMarket, compareEffectiveRate, DEFAULT_SETTINGS, profitFigures, requiredEgpPrice, requiredEgpRaw, resolveReference, sanitizeSettings, sensitivity,
} from '@/lib/fx/sellingRate';

describe('required EGP selling price', () => {
  it('turns 3.82 QAR at 14.84 EGP per QAR into 56.69 EGP per USDT', () => {
    expect(requiredEgpRaw(3.82, 14.84)).toBeCloseTo(56.6888, 4);
    expect(requiredEgpPrice(3.82, 14.84)).toBe(56.69);
  });
  it('handles the other targets', () => {
    expect(requiredEgpPrice(3.8, 14.84)).toBe(56.39);
    expect(requiredEgpPrice(3.85, 14.84)).toBe(57.13);
  });
  it('refuses missing or non-positive input', () => {
    expect(requiredEgpPrice(0, 14.84)).toBeNull();
    expect(requiredEgpPrice(3.82, NaN)).toBeNull();
    expect(requiredEgpPrice(3.82, -1)).toBeNull();
  });
  it('lists the sensitivity row for 3.80 to 3.85', () => {
    expect(sensitivity(14.84).map((r) => r.price)).toEqual([56.39, 56.54, 56.69, 56.84, 56.99, 57.13]);
  });
});

describe('profit and effective rate', () => {
  it('computes profit per USDT in QAR, margin and EGP', () => {
    const p = profitFigures(3.82, 3.7, 14.84)!;
    expect(p.profitQar).toBeCloseTo(0.12, 6);
    expect(p.marginPct).toBeCloseTo(3.2432, 3);
    expect(p.profitEgp).toBeCloseTo(1.7808, 4);
  });
  it('needs a positive cost', () => {
    expect(profitFigures(3.82, 0, 14.84)).toBeNull();
  });
  it('reports the effective rate of an entered price against the market', () => {
    const c = compareEffectiveRate(57, 3.82, 14.84)!;
    expect(c.effectiveRate).toBeCloseTo(14.9215, 3);
    expect(c.verdict).toBe('better');
    expect(compareEffectiveRate(56, 3.82, 14.84)!.verdict).toBe('worse');
    expect(compareEffectiveRate(56.6888, 3.82, 14.84)!.verdict).toBe('equal');
  });
});

describe('check a price', () => {
  it('says above, below or equal with the difference on a quantity', () => {
    expect(checkPrice(57, 56.69, 1000)).toEqual({ verdict: 'above', perUsdt: 0.31, total: 310 });
    expect(checkPrice(56.5, 56.69, 1000)).toEqual({ verdict: 'below', perUsdt: -0.19, total: -190 });
    expect(checkPrice(56.69, 56.69, 1000)).toEqual({ verdict: 'equal', perUsdt: 0, total: 0 });
  });
  it('ignores a bad quantity and rejects a bad price', () => {
    expect(checkPrice(57, 56.69, 0)!.total).toBe(0);
    expect(checkPrice(0, 56.69, 1000)).toBeNull();
  });
});

describe('reference rate selection', () => {
  it('uses the live rate of the selected source', () => {
    expect(resolveReference('mid_market', { mid_market: 14.87 }, 14.5)).toEqual({ rate: 14.87, sourceId: 'mid_market', fellBack: false });
  });
  it('falls back to the manual rate when the source has none', () => {
    expect(resolveReference('doha_best', { mid_market: 14.87 }, 14.84)).toEqual({ rate: 14.84, sourceId: 'manual', fellBack: true });
  });
  it('gives no rate when nothing usable exists', () => {
    expect(resolveReference('doha_best', {}, null)).toEqual({ rate: null, sourceId: null, fellBack: true });
    expect(resolveReference('manual', {}, null).rate).toBeNull();
  });
  it('uses the manual rate when manual is selected', () => {
    expect(resolveReference('manual', { mid_market: 14.87 }, 14.84)).toEqual({ rate: 14.84, sourceId: 'manual', fellBack: false });
  });
});

describe('saved settings', () => {
  it('keeps valid values and repairs bad ones', () => {
    expect(sanitizeSettings({ target: 3.85, source: 'manual', manualRate: 14.84, avgBuyCost: 3.7 })).toEqual({ target: 3.85, source: 'manual', manualRate: 14.84, avgBuyCost: 3.7, houses: [] });
    expect(sanitizeSettings({ target: 9, source: 'nope', manualRate: -1 })).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });
});

const ad = (price: number, nick: string, ...methods: string[]) => ({ price, nick, methods, available: 5000 });

describe('Banque Misr buy market', () => {
  it('averages every Banque Misr ad with 3,000+ USDT, one per merchant, ignoring small ads and other methods', () => {
    const ads = [
      ad(56.1, 'a', 'Instapay', 'Banque Misr'), ad(56.12, 'b', 'Bank Misr'), ad(56.3, 'a', 'Banque Misr'),
      ad(55.0, 'c', 'Instapay'), ad(56.2, 'd', 'بنك مصر'), { ...ad(50, 'e', 'Misr Bank'), available: 2999 },
    ];
    const m = misrMarket(ads)!;
    expect(m.adsFound).toBe(5);
    expect(m.adsUsed).toBe(3);
    expect(m.highest).toBe(56.3);
    expect(m.lowest).toBe(56.12);
    expect(m.average).toBeCloseTo((56.3 + 56.12 + 56.2) / 3, 6);
  });
  it('is null when no ad accepts Banque Misr', () => {
    expect(misrMarket([ad(55, 'a', 'Instapay')])).toBeNull();
  });
  it('compares the market with the required price', () => {
    const c = compareToMarket(56.69, 56.12, 14.84)!;
    expect(c.verdict).toBe('market_below');
    expect(c.gap).toBe(0.57);
    expect(c.gapPct).toBeCloseTo(1.0055, 3);
    expect(c.impliedQar).toBeCloseTo(3.7816, 3);
    expect(compareToMarket(56.69, 57.5, null)).toMatchObject({ verdict: 'market_above', gap: -0.81, impliedQar: null });
  });
});

describe('Doha exchange-house quotes', () => {
  it('finds the best and the average of the entered rates', () => {
    const houses = [{ id: '1', name: 'A', rate: 14.8, updatedAt: '' }, { id: '2', name: 'B', rate: 14.86, updatedAt: '' }];
    expect(houseSummary(houses)).toEqual({ best: houses[1], average: 14.83 });
    expect(houseSummary([])).toBeNull();
  });
});
