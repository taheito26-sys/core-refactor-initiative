import type { ExchangeId } from '@/features/exchanges/types';
// ─── USDT borrow / lend movements between merchants ───
//
// A merchant regularly borrows USDT from another merchant to complete a
// trade, then buys real stock and sends the same amount back — and lends
// USDT out the same way, getting it back later. None of these are sales:
// there is no buyer, no revenue and no profit. Recording them as orders
// (the only option before) put fake revenue on the books, and leaving them
// out entirely left the FIFO stock overstated — the USDT sent back to the
// lender stayed in the batch it was bought in, so the next real sale was
// costed against it and showed a loss that never happened.
//
// These movements feed computeFIFO directly:
//  - borrow_repay / lend_out  — USDT leaves stock, consumed through FIFO
//    exactly like a sale's quantity, but with no revenue and no P&L.
//  - borrow_in / lend_return  — USDT enters stock as a layer at its own
//    timestamp, priced so the round trip is P&L-neutral:
//      lend_return is priced at the FIFO cost of the lent USDT it matches,
//      so the merchant's stock comes back at exactly the cost it left at.
//      borrow_in is priced at the FIFO cost of the repayment it matches —
//      the real USDT bought to pay the lender back is what the borrowed
//      USDT really cost, so a sale made with borrowed USDT carries that
//      cost. Until it is repaid, a borrow is priced at the reference price
//      entered on it, else the nearest real purchase price.

import type { Batch } from './tracker-helpers.ts';

export type UsdtTransferKind = 'borrow_in' | 'borrow_repay' | 'lend_out' | 'lend_return';

/**
 * The record a movement was tagged from, when it was not typed by hand.
 *
 * - batch: all or part of a stock batch was really borrowed / returned
 *   USDT. computeFIFO takes the tagged amount out of the batch's purchase
 *   layer (dropping the batch once all of it is tagged), so voiding the
 *   transfer restores it as a purchase. A tag covering the whole batch
 *   reuses the batch id, so per-batch lookups still find its stock.
 * - trade: all or part of an order was really a repayment / loan-out. A
 *   whole-order tag voids the trade (so it stops counting as a sale
 *   everywhere) and flags it with `usdtTransferKind`; a partial tag
 *   (`partial: true`) instead shrinks the order's amountUSDT by the tagged
 *   amount, and undo adds it back.
 * - exchange: a Binance/OKX Pay or on-chain transfer that was never
 *   imported as a batch or order; it is dismissed from the exchange inbox.
 * - exchange_order: all or part of a Binance/OKX P2P order that was never
 *   imported. The tagged amount is recorded as one of the order's split
 *   links (entity id = this transfer's id), so the exchange inbox counts it
 *   as allocated and only offers the rest for import.
 */
export type UsdtTransferSource =
  | { type: 'batch'; id: string }
  | { type: 'trade'; id: string; partial?: boolean }
  | {
      type: 'exchange';
      exchange: ExchangeId;
      transferIds: string[];
      reference?: string;
      /** Of transferIds, the ones already dismissed before tagging — left dismissed on undo. */
      preDismissedIds?: string[];
    }
  | { type: 'exchange_order'; exchange: ExchangeId; orderId: string; orderNumber: string; side: 'buy' | 'sell' };

/**
 * A merchant-to-merchant USDT exchange at cost: not a sale, not an order and
 * not a loan. Stock moves at the agreed price, and the same value leaves the
 * cash account that holds the other merchant's money.
 */
export interface MerchantTransferMeta {
  priceQAR: number;
  cashEntryId: string;
  merchantName: string;
}

export interface UsdtTransfer {
  id: string;
  ts: number;
  kind: UsdtTransferKind | 'watch_in' | 'watch_out';
  watchId?: string;
  amountUSDT: number;
  /** Counterparty merchant display name — also the matching key when no relationship is linked. */
  counterpartyName: string;
  /** Linked merchant relationship, when the counterparty is a connected merchant. */
  relationshipId?: string;
  /**
   * Optional reference price (QAR per USDT) for a borrow_in, used as its
   * cost basis only until a repayment settles it. Ignored for other kinds.
   */
  refPriceQAR?: number;
  note?: string;
  /** Where this movement was tagged from; absent for a hand-typed one. */
  source?: UsdtTransferSource;
  /** Set on a merchant transfer at cost; such a row never counts as a loan balance. */
  merchantTransfer?: MerchantTransferMeta;
  /**
   * Shared by the parts of one merchant-loan entry that crossed zero (e.g.
   * sending 8k while owing 5k = 5k repayment + 3k lent), so they are shown
   * and undone together.
   */
  groupId?: string;
  /**
   * Set on a lend_out that is really USDT sent to another merchant to sell
   * for me (a consignment). `soldUSDT` is the part already reported sold; it
   * is no longer owed back as USDT, and no return is ever matched against it.
   */
  consignment?: { profitSharePct: number; soldUSDT: number; remoteId?: string; /** Unaccounted USDT both merchants agreed on. */ shortUSDT?: number };
  /** An outgoing move takes from this batch first, then the rest by FIFO — for choosing which cost leaves stock. */
  fromBatchId?: string;
  /** Set on a lend_return that settles an open consignment (an unsold return). */
  consignmentId?: string;
  /** The shared report this return was made from, so its confirmation is not booked a second time. */
  remoteEventId?: string;
  /** Id of the shared loan movement this copy was proposed as, for a connected merchant. */
  remoteLoanId?: string;
  /**
   * Hidden from the Loans page only. The movement still counts everywhere
   * else exactly as before — stock, FIFO costs and profit are untouched — so
   * an old loan can be tidied away without moving any figure.
   */
  hiddenFromLoans?: boolean;
  voided?: boolean;
  createdAt: number;
  /** Bumped on every edit/void so cross-device merges keep the latest copy. */
  updatedAt?: number;
}

export function isWatchTransfer(t: Pick<UsdtTransfer, 'kind'>): t is UsdtTransfer & { kind: 'watch_in' | 'watch_out' } {
  return t.kind === 'watch_in' || t.kind === 'watch_out';
}

export function isTransferIn(t: Pick<UsdtTransfer, 'kind'>): boolean {
  return t.kind === 'watch_in' || t.kind === 'borrow_in' || t.kind === 'lend_return';
}

export function isTransferActive(t: UsdtTransfer | null | undefined): t is UsdtTransfer {
  return !!t && !t.voided && Number(t.amountUSDT) > 0 && Number.isFinite(Number(t.ts));
}

export function isMerchantTransfer(t: Pick<UsdtTransfer, 'merchantTransfer'> | null | undefined): boolean {
  return !!t?.merchantTransfer && Number(t.merchantTransfer.priceQAR) > 0;
}

/** USDT tagged out of each batch (or trade) by active transfers, keyed by source id. */
export function taggedAmountBySource(transfers: UsdtTransfer[] | undefined, type: 'batch' | 'trade'): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of transfers || []) {
    if (isTransferActive(t) && t.source?.type === type) {
      out.set(t.source.id, (out.get(t.source.id) || 0) + Number(t.amountUSDT));
    }
  }
  return out;
}

/** Exchange transfer ids already tagged by an active transfer. */
export function taggedExchangeTransferIds(transfers: UsdtTransfer[] | undefined): Set<string> {
  const ids = new Set<string>();
  for (const t of transfers || []) {
    if (isTransferActive(t) && t.source?.type === 'exchange') for (const id of t.source.transferIds) ids.add(id);
  }
  return ids;
}

/** Matching key for pairing a borrow with its repayment (or a loan-out with its return). */
export function transferCounterpartyKey(t: Pick<UsdtTransfer, 'relationshipId' | 'counterpartyName'>): string {
  if (t.relationshipId) return `rel:${t.relationshipId}`;
  return `name:${String(t.counterpartyName || '').trim().toLowerCase()}`;
}

/**
 * Merge two usdtTransfers arrays by id, keeping whichever side's copy of a
 * shared id has the later `updatedAt` — same rationale as
 * mergeLoansByRecency: a stale device must not undo a newer edit or void
 * just because it happens to save next.
 */
export function mergeTransfersByRecency(
  base: UsdtTransfer[] | undefined,
  incoming: UsdtTransfer[] | undefined,
): UsdtTransfer[] {
  const out = new Map<string, UsdtTransfer>();
  for (const t of Array.isArray(base) ? base : []) if (t && t.id) out.set(t.id, t);
  for (const t of Array.isArray(incoming) ? incoming : []) {
    if (!t || !t.id) continue;
    const existing = out.get(t.id);
    if (!existing || (t.updatedAt || 0) >= (existing.updatedAt || 0)) out.set(t.id, t);
  }
  return Array.from(out.values());
}

export interface UsdtTransferBalance {
  key: string;
  counterpartyName: string;
  relationshipId?: string;
  /** Borrowed from them and not yet repaid (USDT I owe them). */
  owedToThem: number;
  /** Lent to them and not yet returned (USDT they owe me). */
  owedToMe: number;
  lastTs: number;
}

/** Outstanding borrow/lend balance per counterparty, active transfers only. */
export function getUsdtTransferBalances(transfers: UsdtTransfer[] | undefined): UsdtTransferBalance[] {
  const map = new Map<string, UsdtTransferBalance>();
  for (const t of transfers || []) {
    if (!isTransferActive(t)) continue;
    if (isWatchTransfer(t) || isMerchantTransfer(t)) continue;
    const key = transferCounterpartyKey(t);
    const row = map.get(key) || {
      key,
      counterpartyName: t.counterpartyName,
      relationshipId: t.relationshipId,
      owedToThem: 0,
      owedToMe: 0,
      lastTs: 0,
    };
    const qty = Number(t.amountUSDT);
    if (t.kind === 'borrow_in') row.owedToThem += qty;
    else if (t.kind === 'borrow_repay') row.owedToThem -= qty;
    else if (t.kind === 'lend_out') row.owedToMe += qty - Math.min(qty, (Number(t.consignment?.soldUSDT) || 0) + (Number(t.consignment?.shortUSDT) || 0));
    else if (t.kind === 'lend_return') row.owedToMe -= qty;
    if (t.ts >= row.lastTs) {
      row.lastTs = t.ts;
      if (t.counterpartyName) row.counterpartyName = t.counterpartyName;
    }
    map.set(key, row);
  }
  return Array.from(map.values())
    .map(r => ({
      ...r,
      owedToThem: Math.round(r.owedToThem * 1e6) / 1e6,
      owedToMe: Math.round(r.owedToMe * 1e6) / 1e6,
    }))
    .sort((a, b) => b.lastTs - a.lastTs);
}

/** Nearest real purchase price: latest batch at/before ts, else the earliest one after it. */
export function nearestBatchPrice(batches: Batch[], ts: number): number {
  let before: Batch | null = null;
  let after: Batch | null = null;
  for (const b of batches) {
    if (!(Number(b.buyPriceQAR) > 0)) continue;
    if (b.ts <= ts) {
      if (!before || b.ts >= before.ts) before = b;
    } else if (!after || b.ts < after.ts) {
      after = b;
    }
  }
  return (before || after)?.buyPriceQAR ?? 0;
}

/** Price of the most recent real purchase — the best estimate of what repaying borrowed USDT will cost. */
export function latestBatchPrice(batches: Batch[]): number {
  let latest: Batch | null = null;
  for (const b of batches) {
    if (!(Number(b.buyPriceQAR) > 0) || !(Number(b.initialUSDT) > 0)) continue;
    if (!latest || b.ts >= latest.ts) latest = b;
  }
  return latest?.buyPriceQAR ?? 0;
}

/**
 * Fallback cost basis for an inbound transfer that no outbound one settles
 * yet. Borrowed USDT not repaid yet is estimated at the latest purchase
 * price (shown as "estimated until repaid") unless a reference price was
 * entered on it; returned USDT uses the purchase price nearest its date.
 */
export function provisionalTransferPrice(t: UsdtTransfer, batches: Batch[]): number {
  if (isWatchTransfer(t)) return Number(t.refPriceQAR);
  if (isMerchantTransfer(t)) return Number(t.merchantTransfer?.priceQAR) || 0;
  if (t.kind === 'borrow_in') {
    if (Number(t.refPriceQAR) > 0) return Number(t.refPriceQAR);
    return latestBatchPrice(batches);
  }
  return nearestBatchPrice(batches, t.ts);
}

/** FIFO cost of one outbound transfer, as computed by computeFIFO. */
export interface TransferOutCost {
  coveredQty: number;
  totalCost: number;
}

/**
 * Price every inbound transfer from the outbound transfers it pairs with.
 *
 * Per counterparty, inbound and outbound quantities are matched in time
 * order (first borrowed is first repaid; first lent is first returned).
 * borrow_in pairs with borrow_repay, lend_return pairs with lend_out. The
 * matched part takes the outbound side's FIFO unit cost; any unmatched part
 * takes the provisional price.
 */
export function resolveTransferInPrices(
  transfers: UsdtTransfer[],
  outCosts: Map<string, TransferOutCost>,
  provisional: (t: UsdtTransfer) => number,
): Map<string, number> {
  const prices = new Map<string, number>();
  const groups = new Map<string, { ins: UsdtTransfer[]; outs: UsdtTransfer[] }>();
  for (const t of transfers) {
    if (isWatchTransfer(t)) {
      if (isTransferIn(t)) prices.set(t.id, provisional(t));
      continue;
    }
    if (isMerchantTransfer(t)) continue;
    const pair = t.kind === 'borrow_in' || t.kind === 'borrow_repay' ? 'borrow' : 'lend';
    const key = `${pair}|${transferCounterpartyKey(t)}`;
    const g = groups.get(key) || { ins: [], outs: [] };
    if (isTransferIn(t)) g.ins.push(t);
    else g.outs.push(t);
    groups.set(key, g);
  }

  const byTs = (a: UsdtTransfer, b: UsdtTransfer) => a.ts - b.ts || a.createdAt - b.createdAt;
  for (const { ins, outs } of groups.values()) {
    ins.sort(byTs);
    outs.sort(byTs);
    const unitOf = (o: UsdtTransfer) => {
      const c = outCosts.get(o.id);
      return c && c.coveredQty > 0 ? c.totalCost / c.coveredQty : null;
    };
    const outById = new Map(outs.map(o => [o.id, o]));
    const capacity = new Map(outs.map(o => [
      o.id,
      Math.max(0, Number(o.amountUSDT) - Math.min(Number(o.amountUSDT), (Number(o.consignment?.soldUSDT) || 0) + (Number(o.consignment?.shortUSDT) || 0))),
    ]));

    // A consignment return carries the id of the lend_out it settles. Match
    // that exact loan first and reserve its capacity, so a return from one
    // consignment can never be priced at an older consignment's (or an older
    // plain loan's) cost. Only untagged returns use the counterparty FIFO.
    for (const inT of ins) {
      if (!inT.consignmentId) continue;
      const total = Number(inT.amountUSDT);
      const out = outById.get(inT.consignmentId);
      const available = out ? capacity.get(out.id) || 0 : 0;
      const take = Math.min(total, available);
      const unit = out ? unitOf(out) : null;
      if (out) capacity.set(out.id, Math.max(0, available - take));
      const matchedQty = unit !== null ? take : 0;
      const matchedCost = matchedQty * (unit || 0);
      const restQty = Math.max(0, total - matchedQty);
      const price = total > 0
        ? (matchedCost + restQty * provisional(inT)) / total
        : provisional(inT);
      prices.set(inT.id, price);
    }

    const queue = outs.map(o => ({ left: capacity.get(o.id) || 0, unit: unitOf(o) }));
    let qi = 0;
    for (const inT of ins) {
      // Tagged returns were priced against their exact loan above; they must
      // not also consume the generic queue.
      if (inT.consignmentId) continue;
      let need = Number(inT.amountUSDT);
      let matchedQty = 0;
      let matchedCost = 0;
      while (need > 1e-9 && qi < queue.length) {
        const q = queue[qi];
        const take = Math.min(need, q.left);
        if (q.unit !== null) {
          matchedQty += take;
          matchedCost += take * q.unit;
        }
        q.left -= take;
        need -= take;
        if (q.left <= 1e-9) qi += 1;
      }
      const total = Number(inT.amountUSDT);
      const restQty = total - matchedQty;
      const price = total > 0
        ? (matchedCost + restQty * provisional(inT)) / total
        : provisional(inT);
      prices.set(inT.id, price);
    }
  }
  return prices;
}
