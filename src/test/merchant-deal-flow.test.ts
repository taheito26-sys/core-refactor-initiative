import { describe, expect, it } from 'vitest';
import { calculateAllocationEconomics } from '@/hooks/useOrderAllocations';
import { buildDealRowModel } from '@/features/orders/utils/dealRowModel';
import { dealLegAfterSaleEdit, dealLegOfSale } from '@/features/orders/utils/dealShare';

/**
 * A deal as the creating merchant saves it (OrdersPage, allocation flow): the
 * same note keys and metadata, built from one allocation of a sale.
 */
function createDeal(sale: { quantity: number; sell: number; avgBuy: number; fee: number }, alloc: { usdt: number; partnerPct: number }) {
  const fifoCost = sale.quantity * sale.avgBuy;
  const leg = dealLegOfSale({ quantity: sale.quantity, fee: sale.fee, fifoCost }, alloc.usdt);
  const merchantPct = 100 - alloc.partnerPct;
  return {
    deal_type: 'profit_share',
    status: 'pending',
    title: `Profit share · Buyer · ${alloc.partnerPct}/${merchantPct}`,
    notes: [
      'template: profit_share_family', 'customer: Buyer', 'local_trade: t1',
      `quantity: ${alloc.usdt}`, `sell_price: ${sale.sell}`, `fifo_cost: ${leg.fifoCost}`, `avg_buy: ${sale.avgBuy}`, `fee: ${leg.fee}`,
      `merchant_cost: ${sale.avgBuy}`, `partner_ratio: ${alloc.partnerPct}, merchant_ratio: ${merchantPct}`,
    ].join(' | '),
    metadata: { quantity: alloc.usdt, sell_price: sale.sell, avg_buy: sale.avgBuy, fee: leg.fee, partner_ratio: alloc.partnerPct, merchant_ratio: merchantPct },
  };
}

const economics = (sale: { quantity: number; sell: number; avgBuy: number; fee: number }, alloc: { usdt: number; partnerPct: number }) =>
  calculateAllocationEconomics({
    allocatedUsdt: alloc.usdt, merchantCostPerUsdt: sale.avgBuy, sellPrice: sale.sell, totalFee: sale.fee,
    totalUsdt: sale.quantity, family: 'profit_share', partnerSharePct: alloc.partnerPct,
  });

const sale = { quantity: 5000, sell: 3.82, avgBuy: 3.77, fee: 20 };

describe('profit split', () => {
  it.each([50, 60, 40, 25, 100, 0])('splits the net profit %i%% to the partner and the rest to the creator', (partnerPct) => {
    const e = economics(sale, { usdt: 5000, partnerPct });
    expect(e.net).toBe(230); // 5000 × (3.82 − 3.77) − 20
    expect(e.partnerAmount).toBeCloseTo(230 * partnerPct / 100, 2);
    expect(e.partnerAmount + e.merchantAmount).toBeCloseTo(e.net, 2);
    expect(e.partnerSharePct + e.merchantSharePct).toBe(100);
  });

  it('shares a loss the same way', () => {
    const e = economics({ ...sale, sell: 3.7 }, { usdt: 5000, partnerPct: 50 });
    expect(e.net).toBe(-370);
    expect(e.partnerAmount).toBe(-185);
    expect(e.merchantAmount).toBe(-185);
  });

  it('charges a partly shared deal only its share of the fee', () => {
    const e = economics(sale, { usdt: 3000, partnerPct: 50 });
    expect(e.feeShare).toBe(12);
    expect(e.net).toBe(138); // 3000 × 0.05 − 12
  });
});

describe('both merchants see the same deal', () => {
  it.each([
    ['whole sale 50/50', 5000, 50],
    ['whole sale 60/40', 5000, 60],
    ['part of the sale 50/50', 3000, 50],
    ['part of the sale 30/70', 1250, 30],
  ])('%s: creator (outgoing) and partner (incoming) shares add up and match the settlement records', (_label, usdt, partnerPct) => {
    const deal = createDeal(sale, { usdt, partnerPct });
    const e = economics(sale, { usdt, partnerPct });
    const out = buildDealRowModel({ deal, perspective: 'outgoing', locale: 'en' });
    const inc = buildDealRowModel({ deal, perspective: 'incoming', locale: 'en' });

    expect(out.fullNet).toBeCloseTo(e.net, 2);
    expect(inc.fullNet).toBeCloseTo(e.net, 2);
    expect(inc.myNet).toBeCloseTo(e.partnerAmount, 2);
    expect(out.myNet).toBeCloseTo(e.merchantAmount, 2);
    expect((inc.myNet ?? 0) + (out.myNet ?? 0)).toBeCloseTo(e.net, 2);
    expect(inc.myPct).toBe(partnerPct);
    expect(out.myPct).toBe(100 - partnerPct);
  });

  it('a 0% partner share stays 0%, it does not fall back to 50/50', () => {
    const inc = buildDealRowModel({ deal: createDeal(sale, { usdt: 5000, partnerPct: 0 }), perspective: 'incoming', locale: 'en' });
    expect(inc.myPct).toBe(0);
    expect(inc.myNet).toBe(0);
  });
});

describe('editing the sale behind a deal', () => {
  it('keeps the deal at its share of the sale instead of taking the whole sale', () => {
    // 3,000 of 5,000 shared; the sale is edited to 6,000 with a 24 fee.
    const leg = dealLegAfterSaleEdit({ saleQuantity: 5000, dealQuantity: 3000 }, { quantity: 6000, fee: 24, fifoCost: 22620 });
    expect(leg.quantity).toBe(3600);
    expect(leg.fee).toBe(14.4);
    expect(leg.fifoCost).toBe(13572);
  });

  it('a deal that covered the whole sale follows the whole edited sale', () => {
    expect(dealLegAfterSaleEdit({ saleQuantity: 5000, dealQuantity: 5000 }, { quantity: 4000, fee: 16, fifoCost: 15080 }))
      .toEqual({ quantity: 4000, fee: 16, fifoCost: 15080 });
  });
});
