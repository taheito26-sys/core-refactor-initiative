/**
 * The EGP leg recorded on a manual sale to a multi-currency buyer. It is
 * shaped exactly like the fiat leg of an imported P2P EGP order
 * (`originalFiat` / `originalFiatAmount` / `originalFiatPriceUSDT`), so the
 * orders table, buyer statements and customer portal treat both the same way.
 */
export interface EgpFiatLeg {
  fiat: 'EGP';
  amount: number;
  price: number;
}

/** EGP total = USDT quantity × the EGP price per USDT the buyer paid. */
export function buildEgpFiatLeg(amountUSDT: number, egpPerUsdt: number): EgpFiatLeg | null {
  const qty = Number(amountUSDT);
  const price = Number(egpPerUsdt);
  if (!Number.isFinite(qty) || !Number.isFinite(price) || !(qty > 0) || !(price > 0)) return null;
  return { fiat: 'EGP', amount: Math.round(qty * price * 100) / 100, price };
}
