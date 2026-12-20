import { randomUUID } from "node:crypto";
import {
  computeFIFO,
  getLoanRemaining,
  getLoanRepaid,
  withoutDeletedRepayments,
  type TrackerState,
  type Trade,
} from "@/lib/tracker-helpers";
import { exchangeRegistration } from "@/lib/exchange-registration";
import {
  buildImportNote,
  qarImportPrice,
} from "@/features/exchanges/tracker-import";
import { deriveSaleDraft } from "@/features/orders/utils/sale-draft";
import { hasSavedOrderBuyer } from "@/features/orders/utils/order-buyer";
import {
  buildDealRowModel,
  parseDealMeta,
} from "@/features/orders/utils/dealRowModel";
import { myNetOfSale } from "@/features/orders/utils/saleShare";
import { withDerivedStatus } from "@/features/stock/utils/loanRepayments";

export class Failure extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}
function requireState(ok: unknown, code = "requires_app"): asserts ok {
  if (!ok) throw new Failure(409, code);
}
type Exchange = {
  id: string;
  order_number: string;
  price: number;
  total: number;
  amount: number;
  fiat: string;
  status: string;
  order_time: string;
  dismissed_at?: string;
  counterparty: string;
  links?: string[];
  linked_entity_id?: string;
};
export type Data = {
  state: TrackerState;
  exchange?: Exchange[];
  deals?: Parameters<typeof buildDealRowModel>[0]["deal"][];
  agreements?: Parameters<typeof buildDealRowModel>[0]["agreements"];
  merchant?: string;
  funded: boolean;
  version: string;
  generation: number;
  checksum: string;
};
const cents = (n: number) => Math.round(n * 100);
const round = (n: number) => cents(n) / 100;
const inactive = (t: Trade) =>
  t.voided || ["cancelled", "rejected"].includes(t.approvalStatus ?? "");
export function book(data: Data) {
  const s = data.state;
  requireState(
    Array.isArray(s?.trades) && Array.isArray(s.batches),
    "snapshot_unavailable",
  );
  const trades = s.trades.filter((t) => !s.deletedTradeIds?.includes(t.id));
  requireState(
    new Set(trades.map((t) => t.id)).size === trades.length,
    "duplicate_trade_ids",
  );
  const loans = withoutDeletedRepayments(
    s.customerLoans,
    s.deletedRepaymentIds,
  ).filter((l) => !s.deletedLoanIds?.includes(l.id));
  const customers = (s.customers ?? []).filter(
    (c) => !s.deletedCustomerIds?.includes(c.id),
  );
  const fifo = computeFIFO(s.batches, trades, s.usdtTransfers);
  const exchange = data.exchange ?? [];
  const linked = new Map<string, Exchange>();
  for (const e of exchange)
    for (const id of [...(e.links ?? []), e.linked_entity_id]) {
      if (!id) continue;
      requireState(
        !linked.has(id) || linked.get(id)?.id === e.id,
        "conflicting_links",
      );
      linked.set(id, e);
    }
  const buyerById = new Map(customers.map((c) => [c.id, c]));
  const dealsById = new Map((data.deals ?? []).map((d) => [d.id, d]));
  const partners = new Map<string, NonNullable<Data["deals"]>>();
  for (const d of data.deals ?? []) {
    const tradeId = parseDealMeta(d.notes).local_trade;
    if (tradeId) partners.set(tradeId, [...(partners.get(tradeId) ?? []), d]);
  }
  const rows = trades
    .filter((t) => !t.transferFeeOf)
    .map((t) => {
      const reg = exchangeRegistration(t);
      const link = linked.get(t.id);
      if (link && reg)
        requireState(
          reg.reference === link.order_number && reg.exchange !== "okx",
          "conflicting_links",
        );
      const number =
        reg?.exchange === "okx"
          ? null
          : (reg?.reference ?? link?.order_number ?? null);
      const buyer = buyerById.get(t.customerId);
      const credits = loans.filter((l) => l.tradeId === t.id);
      const deals = [...(partners.get(t.id) ?? [])];
      const direct = t.linkedDealId && dealsById.get(t.linkedDealId);
      if (direct && !deals.includes(direct)) deals.push(direct);
      const cancelled =
        inactive(t) ||
        deals.some((d) =>
          ["cancelled", "voided", "rejected"].includes(d.status),
        );
      const calc = fifo.tradeCalc.get(t.id);
      const partner = deals.map((d) =>
        buildDealRowModel({
          deal: d,
          perspective: "outgoing",
          locale: "en",
          myMerchantId: data.merchant,
          agreements: data.agreements ?? [],
          resolveAvgBuy: (_, m) =>
            Number(m.avg_buy) ||
            fifo.tradeCalc.get(m.local_trade)?.avgBuyQAR ||
            t.manualBuyPrice ||
            0,
        }),
      );
      const saleNet = calc?.ok
        ? calc.netQAR
        : t.manualBuyPrice
          ? t.amountUSDT * (t.sellPriceQAR - t.manualBuyPrice) - t.feeQAR
          : partner[0]?.fullNet;
      const shared = !!(
        t.linkedDealId ||
        t.linkedRelId ||
        t.agreementFamily ||
        deals.length
      );
      const net =
        cancelled ||
        saleNet == null ||
        !Number.isFinite(saleNet) ||
        partner.some((d) => d.fullNet == null || d.myNet == null) ||
        (shared && !partner.length && !t.merchantPct)
          ? null
          : round(
              myNetOfSale({
                saleNet,
                linked: shared,
                merchantPct: t.merchantPct,
                partnerNets: partner.map((d) => d.fullNet! - d.myNet!),
              }),
            );
      const fiat = t.originalFiat || "QAR";
      const amount = t.originalFiat
        ? t.originalFiatAmount
        : t.amountUSDT * t.sellPriceQAR;
      const order = {
        id: t.id,
        orderNumber: number,
        createdAt: new Date(t.ts).toISOString(),
        buyerId: t.customerId,
        buyer: buyer?.name ?? null,
        counterparty:
          t.exchangeCounterparty ?? link?.counterparty ?? buyer?.name ?? null,
        fiatAmount: amount == null ? null : round(amount),
        fiatCurrency: fiat,
        usdtQuantity: t.amountUSDT,
        rate: t.originalFiat
          ? (t.originalFiatPriceUSDT ?? null)
          : t.sellPriceQAR,
        netQar: net,
        feeQar: t.feeQAR,
        status: cancelled
          ? "voided"
          : t.approvalStatus === "pending_approval" ||
              t.approvalStatus === "cancellation_pending"
            ? "pending"
            : credits.length
              ? credits.some((l) => getLoanRemaining(l) > 0)
                ? "due"
                : "repaid"
              : "cash",
        loans: credits.map((l) => ({
          id: l.id,
          currency: l.currency,
          principal: l.principal,
          due: getLoanRemaining(l),
          repaid: getLoanRepaid(l),
          repayments: (l.repayments ?? []).map((r) => ({
            amount: r.amount,
            at: new Date(r.ts).toISOString(),
          })),
        })),
      };
      return { t, order, shared, credits, cancelled };
    });
  return { rows, customers, exchange, fifo };
}
type Check = {
  orderNumberEnding: string;
  fiatAmount: number;
  fiatCurrency: string;
  usdtQuantity: number;
  markedPaidAt: string;
};
export function check(data: Data, input: Check) {
  const { rows, exchange } = book(data);
  const suffix = input.orderNumberEnding;
  const numbers = new Set(
    [
      ...exchange.map((e) => e.order_number),
      ...rows.map((r) => r.order.orderNumber),
    ].filter((n): n is string => !!n && n.endsWith(suffix)),
  );
  const number = numbers.has(suffix)
    ? suffix
    : numbers.size === 1
      ? [...numbers][0]
      : undefined;
  if (!number) {
    requireState(!numbers.size, "ambiguous_order");
    return { status: "missing", differences: [] };
  }
  const related = rows.filter((r) => r.order.orderNumber === number);
  const source = exchange.find((e) => e.order_number === number);
  const live = related.filter((r) => !r.cancelled).map((r) => r.order);
  if (!live.length)
    return {
      status: related.length ? "voided" : "missing",
      order: related[0]?.order,
      differences: [],
    };
  requireState(
    !live.some((r) => r.status === "pending" || r.fiatAmount == null),
    "incomplete_order",
  );
  requireState(
    !source?.order_time ||
      Date.parse(source.order_time) <= Date.parse(input.markedPaidAt),
    "time_conflict",
  );
  const differences: string[] = [];
  // Never offset an incorrect receipt with a matching exchange sync.

  if (
    live.some((r) => r.fiatCurrency !== input.fiatCurrency) ||
    (source && source.fiat !== input.fiatCurrency)
  )
    differences.push("fiatCurrency");
  const fiat = live.reduce((n, r) => n + cents(r.fiatAmount!), 0);
  if (
    fiat !== cents(input.fiatAmount) ||
    (source && cents(source.total) !== cents(input.fiatAmount))
  )
    differences.push("fiatAmount");
  const qty = live.reduce((n, r) => n + r.usdtQuantity, 0);
  const delta = Math.round((qty - input.usdtQuantity) * 1e8);
  if (!Number.isFinite(delta) || delta < 0 || delta > 8e8)
    differences.push("usdtQuantity");
  return {
    status: differences.length ? "mismatch" : "matched",
    order: live[0],
    orders: live,
    differences,
  };
}

export type Action =
  | { kind: "register"; orderNumber: string; buyerId: string }
  | { kind: "void"; id: string }
  | {
      kind: "repayment";
      id: string;
      amount: number;
      currency: string;
      paidAt: string;
      creditCash: false;
    };
export function prepare(data: Data, action: Action) {
  const { rows, customers, exchange, fifo } = book(data);
  const s = data.state;
  const common = {
    generation: data.generation,
    checksum: data.checksum,
    kind: action.kind,
  };
  const result = (state: TrackerState, id: string) =>
    book({ ...data, state }).rows.find((r) => r.t.id === id)!.order;
  if (action.kind === "register") {
    const matching = rows.filter(
      (r) => r.order.orderNumber === action.orderNumber,
    );
    const live = matching.filter((r) => !r.cancelled);
    const e = exchange.find((x) => x.order_number === action.orderNumber);
    if (live.length) {
      requireState(
        live.length === 1 &&
          live[0].order.buyerId === action.buyerId &&
          e &&
          Math.abs(live[0].order.usdtQuantity - e.amount) < 1e-8 &&
          cents(live[0].order.fiatAmount!) === cents(e.total),
        "already_allocated",
      );
      return { existing: live[0].order };
    }
    requireState(
      !data.funded &&
        !matching.some((r) => r.t.usdtTransferKind || r.credits.length),
    );
    requireState(
      e &&
        e.status.toUpperCase() === "COMPLETED" &&
        !e.dismissed_at &&
        e.fiat === "QAR" &&
        e.order_time &&
        e.amount > 0 &&
        e.total > 0,
      "no_safe_preview",
    );
    const buyer = customers.find((c) => c.id === action.buyerId);
    requireState(
      buyer && hasSavedOrderBuyer(customers, buyer.id) && !buyer.portalUserId,
      "buyer_requires_app",
    );
    const rate = qarImportPrice({ ...e, side: "sell" });
    const draft = deriveSaleDraft({
      saleMode: "USDT",
      saleEntryMode: "qty_price",
      saleUsdtQty: String(e.amount),
      saleSell: String(rate),
      saleAmount: "",
      saleFee: "",
    });
    requireState(
      rate > 0 && cents(draft.revenueQar) === cents(e.total),
      "invalid_preview",
    );
    const ts = Date.parse(e.order_time);
    const item: Trade = {
      id: randomUUID(),
      ts,
      inputMode: "USDT",
      amountUSDT: draft.quantityUsdt,
      sellPriceQAR: draft.sellPriceQar,
      feeQAR: draft.feeQar,
      importedFrom: "binance",
      exchangeOrderNumber: e.order_number,
      exchangeCounterparty: e.counterparty ?? undefined,
      voided: false,
      usesStock: true,
      revisions: [],
      customerId: buyer.id,
      note: buildImportNote({
        exchange: "binance",
        orderNumber: e.order_number,
        ts,
        assigneeName: e.counterparty,
        side: "sold",
        quoteFiat: "QAR",
        priceFiat: rate,
        amountUSDT: e.amount,
      }),
    };
    const next = { ...s, trades: [...s.trades, item] };
    const after = computeFIFO(next.batches, next.trades, next.usdtTransfers);
    requireState(
      after.tradeCalc.get(item.id)?.ok &&
        [...fifo.tradeCalc].every(
          ([id, c]) => !c.ok || after.tradeCalc.get(id)?.ok,
        ) &&
        [...after.transferCalc!.values()].every((c) => !c.shortfallQty),
      "insufficient_stock",
    );
    return {
      patch: {
        ...common,
        item,
        exchangeId: e.id,
        total: e.total,
        time: e.order_time,
        exchangeStatus: e.status,
      },
      order: result(next, item.id),
    };
  }
  const row = rows.find((r) => r.t.id === action.id);
  if (!row) throw new Failure(404, "not_found");
  const { t, credits } = row;
  requireState(
    !data.funded &&
      !row.shared &&
      !row.cancelled &&
      !t.connectedCustomerId &&
      !customers.find((c) => c.id === t.customerId)?.portalUserId &&
      !t.approvalStatus &&
      !t.usdtTransferKind &&
      !t.consignment &&
      credits.length <= 1,
  );
  const loan = credits[0];
  if (action.kind === "void") {
    requireState(!loan || getLoanRepaid(loan) === 0, "repayment_requires_app");
    const next = {
      ...s,
      trades: s.trades.map((x) => (x.id === t.id ? { ...x, voided: true } : x)),
      customerLoans: s.customerLoans?.filter((l) => l.id !== loan?.id),
    };
    return {
      patch: { ...common, item: { id: t.id }, loanId: loan?.id },
      order: result(next, t.id),
    };
  }
  requireState(
    loan &&
      loan.currency === action.currency &&
      action.amount <= getLoanRemaining(loan) &&
      Date.parse(action.paidAt) >= loan.ts,
    "invalid_repayment",
  );
  const payment = {
    id: randomUUID(),
    ts: Date.parse(action.paidAt),
    amount: action.amount,
  };
  const item = withDerivedStatus({
    ...loan,
    repayments: [...(loan.repayments ?? []), payment],
  });
  return {
    patch: { ...common, item },
    order: result(
      {
        ...s,
        customerLoans: (s.customerLoans ?? []).map((l) =>
          l.id === item.id ? item : l,
        ),
      },
      t.id,
    ),
  };
}
