import { describe, expect, it } from 'vitest';
import { buildEgpFiatLeg } from '@/features/orders/utils/egp-sale';

describe('buildEgpFiatLeg', () => {
  it('records the EGP total the buyer paid, rounded to cents', () => {
    expect(buildEgpFiatLeg(1802, 55.55)).toEqual({ fiat: 'EGP', amount: 100101.1, price: 55.55 });
  });

  it('rounds the total to two decimals', () => {
    expect(buildEgpFiatLeg(3, 33.333)).toEqual({ fiat: 'EGP', amount: 100, price: 33.333 });
  });

  it('returns null when either side is missing or not positive', () => {
    expect(buildEgpFiatLeg(0, 55.5)).toBeNull();
    expect(buildEgpFiatLeg(1802, 0)).toBeNull();
    expect(buildEgpFiatLeg(-1, 55.5)).toBeNull();
    expect(buildEgpFiatLeg(Number.NaN, 55.5)).toBeNull();
    expect(buildEgpFiatLeg(1802, Number.POSITIVE_INFINITY)).toBeNull();
  });
});
