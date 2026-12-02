/**
 * The creator's own profit on a sale shared with partner merchants: the sale's
 * full net minus what every live deal on it gives the partner. A sale shared
 * through the allocation flow keeps no percentage on the trade itself, so
 * scaling by trade.merchantPct alone left the whole profit on the card
 * (+1,250 instead of +625 on a 50/50 deal). Unshared sales keep their net.
 */
export function myNetOfSale(input: {
  saleNet: number;
  linked: boolean;
  merchantPct?: number;
  /** Partner's share of each live (not cancelled/rejected) deal made from this sale. */
  partnerNets: number[];
}): number {
  const { saleNet, linked, merchantPct, partnerNets } = input;
  if (!Number.isFinite(saleNet)) return saleNet;
  if (partnerNets.length > 0) return saleNet - partnerNets.reduce((s, n) => s + (Number.isFinite(n) ? n : 0), 0);
  if (linked && merchantPct) return saleNet * (merchantPct / 100);
  return saleNet;
}
