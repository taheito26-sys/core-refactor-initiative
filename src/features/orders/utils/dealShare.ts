/**
 * A merchant deal can cover only part of a sale (e.g. 3,000 of 5,000 USDT
 * allocated to a partner). Its fee and FIFO cost must be that part's share,
 * or the partner's profit is cut by the whole sale's fee.
 */
export interface DealLeg {
  quantity: number;
  fee: number;
  fifoCost: number;
}

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits;

/** The deal's quantity, fee and FIFO cost for its share of a sale. */
export function dealLegOfSale(sale: { quantity: number; fee: number; fifoCost: number }, dealQuantity: number): DealLeg {
  const share = sale.quantity > 0 ? Math.min(1, Math.max(0, dealQuantity / sale.quantity)) : 1;
  return {
    quantity: round(dealQuantity, 8),
    fee: round(sale.fee * share, 2),
    fifoCost: round(sale.fifoCost * share, 2),
  };
}

/**
 * The same deal after its sale was edited: it keeps the share of the sale it
 * had before (3,000 of 5,000 stays 60% of the new quantity) instead of taking
 * the whole sale.
 */
export function dealLegAfterSaleEdit(
  before: { saleQuantity: number; dealQuantity: number },
  after: { quantity: number; fee: number; fifoCost: number },
): DealLeg {
  const share = before.saleQuantity > 0 && before.dealQuantity > 0
    ? Math.min(1, before.dealQuantity / before.saleQuantity)
    : 1;
  return dealLegOfSale(after, after.quantity * share);
}
