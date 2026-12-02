import { describe, expect, it } from 'vitest';
import { myNetOfSale } from '@/features/orders/utils/saleShare';
import { buildDealRowModel } from '@/features/orders/utils/dealRowModel';

// The real deal from 2 Dec: 50,000 USDT sold at 3.785, cost 3.76, shared 50/50 with zack.
const deal = {
  deal_type: 'profit_share', status: 'approved', title: 'Profit share · Al Bayhas · 50/50',
  notes: 'template: profit_share_family | customer: Al Bayhas | local_trade: la9hhbyj | quantity: 50000 | sell_price: 3.785 | fifo_cost: 188000 | avg_buy: 3.76 | fee: 0 | merchant_cost: 3.76 | partner_ratio: 50, merchant_ratio: 50',
  metadata: { quantity: 50000, sell_price: 3.785, avg_buy: 3.76, fee: 0, partner_ratio: 50, merchant_ratio: 50 },
};
const partnerNet = (d: typeof deal) => {
  const row = buildDealRowModel({ deal: d, perspective: 'outgoing', locale: 'en' });
  return (row.fullNet ?? 0) - (row.myNet ?? 0);
};

describe('my profit on a shared sale', () => {
  it('a 50/50 deal on the whole sale leaves me 625 of 1,250 (what the outgoing card and dashboard show)', () => {
    const outgoing = buildDealRowModel({ deal, perspective: 'outgoing', locale: 'en' });
    expect(outgoing.myNet).toBe(625);
    expect(myNetOfSale({ saleNet: 1250, linked: true, partnerNets: [partnerNet(deal)] })).toBe(625);
  });

  it('a partly shared sale keeps the unshared part whole', () => {
    // 50,000 sold for 1,250 net; 20,000 of it shared 50/50 (deal net 500, partner 250).
    expect(myNetOfSale({ saleNet: 1250, linked: true, partnerNets: [250] })).toBe(1000);
  });

  it('a sale shared with two partners gives each their part', () => {
    expect(myNetOfSale({ saleNet: 1000, linked: true, partnerNets: [300, 200] })).toBe(500);
  });

  it('an older shared sale with only its own percentage still uses it', () => {
    expect(myNetOfSale({ saleNet: 1000, linked: true, merchantPct: 60, partnerNets: [] })).toBe(600);
  });

  it('an unshared sale keeps its full profit, and an unknown profit stays unknown', () => {
    expect(myNetOfSale({ saleNet: 248, linked: false, partnerNets: [] })).toBe(248);
    expect(myNetOfSale({ saleNet: NaN, linked: true, partnerNets: [100] })).toBeNaN();
  });
});
