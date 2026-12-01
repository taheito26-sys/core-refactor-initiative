import { buildBuyerStatements, groupPayments } from "../../../src/features/stock/utils/loanStatement.ts";
import { customerNameVariants } from "../../../src/lib/tracker-helpers.ts";
import { canonicalizeName } from "../../../src/lib/text-normalize.ts";

/**
 * Statement money is kept to the halala. Rounding every order and payment to
 * whole riyals separately made the rows add up to a different figure than the
 * unpaid total (rounded once), and the statement then showed a "Rounding" line
 * for the difference.
 */
const toCents = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;

/**
 * What a buyer reads next to an order on their statement: only the amount they
 * received in the order's own currency (e.g. "128,000 EGP"). The merchant's
 * auto note ("Loan from order — 2,886 USDT @ 3.83") carries the USDT quantity
 * and rate, which a buyer must never see, so it is never passed through.
 */
export function buyerOrderNote(
  loan: { tradeId?: string | null; note?: string | null },
  fiat: { fiat: string; fiatAmount: number } | undefined,
): string | null {
  if (fiat) return `${fiat.fiatAmount.toLocaleString("en-US")} ${fiat.fiat}`;
  if (loan.tradeId) return null;
  const note = (loan.note || "").trim();
  return !note || /usdt|loan from order|قرض من طلب/i.test(note) ? null : note;
}

// deno-lint-ignore no-explicit-any
type AnySupabaseClient = any;
// deno-lint-ignore no-explicit-any
type AnyTrade = any;

/** The parts of a merchant's tracker snapshot a buyer statement is built from. */
export interface StatementState {
  customers?: unknown;
  customerLoans?: unknown;
  trades?: AnyTrade[];
}

/**
 * Reads only the three parts of the snapshot a statement needs, not the whole row, and shares one read between
 * every link of the same merchant in a request.
 */
export function loadStatementState(
  supabase: AnySupabaseClient,
  merchantUserId: string,
  shared?: Map<string, Promise<StatementState | null>>,
): Promise<StatementState | null> {
  const existing = shared?.get(merchantUserId);
  if (existing) return existing;
  const read = (async () => {
    const { data, error } = await supabase
      .from("tracker_snapshots")
      .select("customers:state->customers, customerLoans:state->customerLoans, trades:state->trades")
      .eq("user_id", merchantUserId)
      .maybeSingle();
    if (error) throw error;
    return data ? (data as StatementState) : null;
  })();
  shared?.set(merchantUserId, read);
  return read;
}

export interface StatementLinkRow {
  user_id: string;
  customer_id: string;
  currency: string;
  /** The signed-in buyer this link is attached to, when there is one (a
   *  token-only public link may not have this set). Used to prefer the
   *  buyer's own account name over the merchant's ad-hoc tracker entry. */
  customer_user_id?: string | null;
}

/**
 * Every customer record that is really the same buyer as `customerId`.
 *
 * One buyer can end up spread across several customer records — a rename or a
 * near-miss name match on the order form starts a second one, and nothing
 * surfaces that as an error. The merchant's own order list already unions them
 * by canonical name (see customerIdsByCanonicalName in OrdersPage); anything
 * buyer-facing has to resolve the same group, or orders recorded under the
 * duplicate id go missing from the buyer's portal while the merchant plainly
 * sees them.
 */
export function resolveCustomerIdGroup(
  // deno-lint-ignore no-explicit-any
  customers: any[],
  customerId: string,
): Set<string> {
  const group = new Set<string>([customerId]);
  const linked = customers.find((c) => c && c.id === customerId);
  if (!linked) return group;
  const keys = new Set(customerNameVariants(linked).map(canonicalizeName).filter(Boolean));
  if (keys.size === 0) return group;
  for (const c of customers) {
    if (!c || !c.id) continue;
    if (customerNameVariants(c).some((v) => keys.has(canonicalizeName(v)))) group.add(c.id);
  }
  return group;
}

/**
 * Builds the sanitized statement payload for one buyer_statement_links row.
 * Shared by the public token page and the authenticated customer-portal
 * page so both stay byte-for-byte identical in what they redact.
 */
export async function buildLoanStatementResponse(
  supabase: AnySupabaseClient,
  link: StatementLinkRow,
  clientSafe: boolean,
  // Opt-in, used only by the buyer's own orders page: also returns every
  // non-loan sale as `saleOrders`, and a zero-balance statement for a buyer
  // who has sales but no loans. Every other caller keeps the loan-only shape.
  options: { includeSaleOrders?: boolean; snapshots?: Map<string, Promise<StatementState | null>> } = {},
) {
  // The buyer's profile name is looked up while the (much larger) tracker snapshot loads, not after it.
  const profilePromise = link.customer_user_id
    ? Promise.resolve(supabase
      .from("customer_profiles")
      .select("display_name, display_name_ar")
      .eq("user_id", link.customer_user_id)
      .maybeSingle())
    : Promise.resolve({ data: null });

  const state = await loadStatementState(supabase, link.user_id, options.snapshots);
  if (!state) return null;
  // deno-lint-ignore no-explicit-any
  const customers = (state.customers ?? []) as any[];
  const customerIdGroup = resolveCustomerIdGroup(customers, link.customer_id);
  const statements = buildBuyerStatements({
    // deno-lint-ignore no-explicit-any
    loans: ((state.customerLoans ?? []) as any[]).filter(loan => customerIdGroup.has(loan.customerId) && loan.currency === link.currency),
    // deno-lint-ignore no-explicit-any
    customers: customers.filter(customer => customerIdGroup.has(customer.id)) as any,
    now: Date.now(),
  });

  const groupStatements = statements.filter(
    (s) => customerIdGroup.has(s.customerId) && s.currency === link.currency,
  );

  // Every sale of this buyer that is not a voided trade or a capital
  // transfer, in the buyer's own fiat when the trade came from an exchange.
  const saleTrades = options.includeSaleOrders
    ? (state.trades ?? []).filter(
      (tr) => tr && customerIdGroup.has(tr.customerId) && !tr.voided
        && tr.agreementFamily !== "capital_transfer" && (Number(tr.amountUSDT) || 0) > 0,
    )
    : [];
  if (groupStatements.length === 0 && saleTrades.length === 0) return null;
  const saleOnly = groupStatements.length === 0;

  // Merged into the single statement shape the rest of this function (and
  // every caller) already expects, re-sorted chronologically so a buyer split
  // across records reads exactly like one that was never split. Each
  // statement's per-entry running `balance` is left as-is — nothing
  // downstream reads it, only the loan rows and the payment entries.
  // The linked record stays the source of the buyer-facing name so a stray
  // duplicate's spelling can't override it.
  const primary = groupStatements.find((s) => s.customerId === link.customer_id) ?? groupStatements[0]
    ?? {
      customerId: link.customer_id,
      customerName: customers.find((c) => c && c.id === link.customer_id)?.name ?? "",
      currency: link.currency,
    };
  const statement = {
    customerName: primary.customerName,
    currency: primary.currency,
    totalLoaned: groupStatements.reduce((sum, s) => sum + s.totalLoaned, 0),
    totalRepaid: groupStatements.reduce((sum, s) => sum + s.totalRepaid, 0),
    outstanding: groupStatements.reduce((sum, s) => sum + s.outstanding, 0),
    loans: groupStatements.flatMap((s) => s.loans).sort((a, b) => a.loan.ts - b.loan.ts),
    entries: groupStatements.flatMap((s) => s.entries).sort((a, b) => a.ts - b.ts),
  };

  const buyerTrades = (state.trades ?? []).filter((tr) => tr && customerIdGroup.has(tr.customerId));

  type BinanceOrderRow = {
    tradeId: string;
    orderNumber: string;
    date: string | number | null;
    counterparty: string | null;
    exchange: string;
    fiat: string;
    fiatAmount: number;
    fiatPrice: number;
    usdtAmount: number;
    qarRate: number;
    qarAmount: number;
  };

  const binanceOrders: BinanceOrderRow[] = [];
  const tradesNeedingFallback: AnyTrade[] = [];

  for (const trade of buyerTrades) {
    if (trade.originalFiat && trade.originalFiatAmount != null) {
      const usdtAmount = Number(trade.amountUSDT) || 0;
      const qarRate = Number(trade.sellPriceQAR) || 0;
      binanceOrders.push({
        tradeId: trade.id,
        orderNumber: trade.exchangeOrderNumber ?? "",
        date: trade.ts ?? null,
        counterparty: trade.exchangeCounterparty ?? null,
        exchange: trade.importedFrom ?? "",
        fiat: trade.originalFiat,
        fiatAmount: Math.round(Number(trade.originalFiatAmount) || 0),
        fiatPrice: Number(trade.originalFiatPriceUSDT) || 0,
        usdtAmount,
        qarRate,
        qarAmount: Math.round(usdtAmount * qarRate),
      });
    } else if (trade.importedFrom) {
      tradesNeedingFallback.push(trade);
    }
  }

  // Both lookups of the exchange's own order data depend only on the trades read above, so they run together.
  const importedTradeIds = buyerTrades.filter((tr) => tr.importedFrom).map((tr) => tr.id);
  const [fallbackRes, placedRes] = await Promise.all([
    tradesNeedingFallback.length > 0
      ? supabase
        .from("exchange_p2p_orders")
        .select("exchange, order_number, price, total, fiat, counterparty, order_time, linked_entity_type, linked_entity_id")
        .eq("user_id", link.user_id)
        .eq("linked_entity_type", "trade")
      : Promise.resolve({ data: [] }),
    importedTradeIds.length > 0
      ? supabase
        .from("exchange_p2p_orders")
        .select("order_time, linked_entity_id")
        .eq("user_id", link.user_id)
        .eq("linked_entity_type", "trade")
        .in("linked_entity_id", importedTradeIds)
      : Promise.resolve({ data: [] }),
  ]);

  if (tradesNeedingFallback.length > 0) {
    const tradeById = new Map(tradesNeedingFallback.map((tr) => [tr.id, tr]));
    for (const o of fallbackRes.data ?? []) {
      const trade = tradeById.get(o.linked_entity_id);
      if (!trade) continue;
      const usdtAmount = Number(trade.amountUSDT) || 0;
      const qarRate = Number(trade.sellPriceQAR) || 0;
      binanceOrders.push({
        tradeId: trade.id,
        orderNumber: o.order_number,
        date: o.order_time ?? trade.ts ?? null,
        counterparty: o.counterparty,
        exchange: o.exchange,
        fiat: o.fiat,
        fiatAmount: Math.round(Number(o.total) || 0),
        fiatPrice: Number(o.price) || 0,
        usdtAmount,
        qarRate,
        qarAmount: Math.round(usdtAmount * qarRate),
      });
    }
  }

  // The exchange's own order time is when the order was really placed; the
  // trade's timestamp is the merchant's and moves whenever they edit the
  // order. Anchor every imported order to the exchange time when it is known,
  // so the buyer's sequence never depends on what the merchant touched last.
  if (importedTradeIds.length > 0) {
    const placedAt = new Map<string, number>();
    for (const row of placedRes.data ?? []) {
      const ms = new Date(row.order_time ?? 0).getTime();
      if (Number.isFinite(ms) && ms > 0) placedAt.set(row.linked_entity_id, ms);
    }
    for (const o of binanceOrders) {
      const ms = placedAt.get(o.tradeId);
      if (ms) o.date = ms;
    }
  }

  binanceOrders.sort((a, b) => new Date(a.date ?? 0).getTime() - new Date(b.date ?? 0).getTime());

  // Both spellings travel with the statement so the exporter can print the one
  // matching the reader's language. Resolving it here instead would bake the
  // server's idea of the language into a document rendered on the client.
  const linkedCustomer = customers.find((c) => c && c.id === link.customer_id)
    ?? customers.find((c) => c && customerIdGroup.has(c.id));

  // When this link is attached to a signed-in buyer, their own portal
  // account name (which they set themselves, and see correctly) takes
  // priority over the merchant's ad-hoc tracker entry for this customer —
  // that entry is often just whatever spelling the merchant typed once when
  // placing the first order, long before the buyer had a portal account,
  // and can be in the wrong language entirely.
  const { data: profile } = await profilePromise;
  const profileNameEn: string | null = profile?.display_name ?? null;
  const profileNameAr: string | null = profile?.display_name_ar ?? null;

  // The money the buyer actually received for each order (e.g. the EGP
  // total), exactly as the merchant's orders page shows it.
  const fiatByTrade = new Map(binanceOrders.filter((o) => o.fiat && o.fiatAmount > 0).map((o) => [o.tradeId, o]));

  return {
    customerName: statement.customerName,
    customerNameEn: profileNameEn ?? linkedCustomer?.nameEn ?? null,
    customerNameAr: profileNameAr ?? linkedCustomer?.nameAr ?? null,
    currency: statement.currency,
    totalLoaned: toCents(statement.totalLoaned),
    totalRepaid: toCents(statement.totalRepaid),
    outstanding: toCents(statement.outstanding),
    issueDate: new Date().toISOString().slice(0, 10),
    orders: statement.loans.map((row) => ({
      ref: row.ref,
      tradeId: row.loan.tradeId ?? null,
      date: row.loan.ts,
      amount: toCents(row.principal),
      paid: toCents(row.repaid),
      remaining: toCents(row.remaining),
      settled: row.settled,
      note: buyerOrderNote(row.loan, fiatByTrade.get(row.loan.tradeId ?? "")),
      fiatAmount: fiatByTrade.get(row.loan.tradeId ?? "")?.fiatAmount ?? null,
      fiatCurrency: fiatByTrade.get(row.loan.tradeId ?? "")?.fiat ?? null,
      emergency: row.loan.emergency === true,
    })),
    // One physical payment applied across several loans/orders (shared
    // batchId) is grouped into a single row here — a buyer sees "you paid
    // X on this date", never which specific orders it was split across.
    payments: groupPayments(statement.entries.filter((e) => e.kind === "payment")).map((g) => ({
      // Opaque id of this physical payment: the shared batchId when one
      // payment was split across loans, otherwise its statement entry id.
      // It lets a buyer target a correction at exactly this payment without
      // ever seeing which loans it settled.
      paymentId: g.id,
      date: g.ts,
      amount: toCents(g.credit),
      note: g.description || null,
      method: g.method ?? null,
      // Order references identify which specific orders a payment settled —
      // that breakdown is for the merchant's own internal view only.
      ref: clientSafe ? null : g.refs.join(", "),
    })),
    // usdtAmount and qarRate are the two figures a buyer must never see —
    // stripped here, server-side, rather than only hidden in the UI, so
    // they never reach a buyer-facing network response at all.
    binanceOrders: binanceOrders.map((o) => (
      clientSafe ? { ...o, usdtAmount: undefined, qarRate: undefined } : o
    )),
    ...(options.includeSaleOrders
      ? {
        saleOnly,
        saleOrders: saleTrades.map((tr) => {
          const usdtAmount = Number(tr.amountUSDT) || 0;
          const qarRate = Number(tr.sellPriceQAR) || 0;
          const fromExchange = !!tr.originalFiat && tr.originalFiatAmount != null;
          return {
            tradeId: tr.id,
            orderNumber: tr.exchangeOrderNumber ?? "",
            date: tr.ts ?? null,
            fiat: fromExchange ? tr.originalFiat : "QAR",
            fiatAmount: Math.round(fromExchange ? Number(tr.originalFiatAmount) || 0 : usdtAmount * qarRate),
            fiatPrice: fromExchange ? Number(tr.originalFiatPriceUSDT) || 0 : qarRate,
            usdtAmount: clientSafe ? undefined : usdtAmount,
            qarRate: clientSafe ? undefined : qarRate,
          };
        }),
      }
      : {}),
  };
}

export interface MonthlyBinanceRow {
  orderNumber: string;
  date: string | number | null;
  counterparty: string | null;
  fiat: string;
  fiatAmount: number;
  fiatPrice: number;
}

export interface MonthlyStatementResponse {
  customerName: string;
  /**
   * Per-language spellings of the buyer's name, when the merchant recorded
   * them. The exporter prints whichever matches the reader's UI language and
   * falls back to customerName.
   */
  customerNameEn: string | null;
  customerNameAr: string | null;
  currency: string;
  totalLoaned: number;
  totalRepaid: number;
  outstanding: number;
  /**
   * Whatever was still unpaid from before this month started — every order
   * placed and payment received prior to the 1st of this month, netted
   * out. A buyer who owed money going into the month must see that debt
   * carried forward, not just this month's own new orders.
   */
  previousBalance: number;
  /**
   * Lifetime totals — every order and payment ever recorded for this buyer,
   * not scoped to this month. The settlement percentage must be computed
   * against these (matching the tracker's own "المسدد إجمالي" figure), not
   * against this month's own totalLoaned/totalRepaid, which cover only a
   * few weeks of activity and produce a very different, misleading ratio.
   */
  totalLoanedAllTime: number;
  totalRepaidAllTime: number;
  issueDate: string;
  month: string;
  payments: Array<{ date: number; amount: number; note: string | null; ref: string | null; method?: 'cash' | 'bank' | null }>;
  /**
   * This buyer's own EGP sell transactions in the selected month — the
   * FX-sourcing trail behind their settlements, scoped the same way the
   * tracker itself scopes a buyer's order count. Deliberately never carries
   * usdtAmount or a QAR conversion rate — a buyer only ever sees the EGP
   * amount and the EGP/USDT price, same as every other buyer-facing
   * statement in this app.
   */
  binanceOrders: MonthlyBinanceRow[];
}

/**
 * One buyer's statement, re-scoped to a calendar month: the same cumulative
 * totals and full payment history as {@link buildLoanStatementResponse} (the
 * "up to issue date" figures a buyer expects to always see), plus that same
 * buyer's month-scoped EGP sell ledger as a second section — the trail of
 * their own trades that funded that month's settlements. Scoped to this one
 * buyer so the order count here always matches what the tracker shows for
 * them; it must never silently include another buyer's trades.
 */
export async function buildMonthlyStatementResponse(
  // deno-lint-ignore no-explicit-any
  supabase: AnySupabaseClient,
  link: StatementLinkRow,
  month: string,
): Promise<MonthlyStatementResponse | null> {
  const base = await buildLoanStatementResponse(supabase, link, false);
  if (!base) return null;

  const { data: snapshot, error: snapshotError } = await supabase
    .from("tracker_snapshots")
    .select("state")
    .eq("user_id", link.user_id)
    .maybeSingle();
  if (snapshotError) throw snapshotError;

  const state = (snapshot?.state ?? {}) as { trades?: AnyTrade[]; customers?: AnyTrade[] };
  const allTrades = state.trades ?? [];
  const customerIdGroup = resolveCustomerIdGroup(state.customers ?? [], link.customer_id);

  const [y, m] = month.split("-").map((n: string) => parseInt(n, 10));
  const monthStart = new Date(y, m - 1, 1).getTime();
  const monthEnd = new Date(y, m, 1).getTime();
  const inMonth = (ts: number) => ts >= monthStart && ts < monthEnd;

  const rows: MonthlyBinanceRow[] = [];
  const tradesNeedingFallback: AnyTrade[] = [];

  for (const trade of allTrades) {
    if (trade.voided) continue;
    if (!customerIdGroup.has(trade.customerId)) continue;
    if (trade.originalFiat === "EGP" && trade.originalFiatAmount != null) {
      if (!inMonth(Number(trade.ts) || 0)) continue;
      rows.push({
        orderNumber: trade.exchangeOrderNumber ?? "",
        date: trade.ts ?? null,
        counterparty: trade.exchangeCounterparty ?? null,
        fiat: trade.originalFiat,
        fiatAmount: Math.round(Number(trade.originalFiatAmount) || 0),
        fiatPrice: Number(trade.originalFiatPriceUSDT) || 0,
      });
    } else if (trade.importedFrom && inMonth(Number(trade.ts) || 0)) {
      tradesNeedingFallback.push(trade);
    }
  }

  if (tradesNeedingFallback.length > 0) {
    const tradeById = new Map(tradesNeedingFallback.map((tr) => [tr.id, tr]));
    const { data: exchangeOrders } = await supabase
      .from("exchange_p2p_orders")
      .select("order_number, price, total, fiat, counterparty, order_time, linked_entity_type, linked_entity_id")
      .eq("user_id", link.user_id)
      .eq("linked_entity_type", "trade")
      .eq("fiat", "EGP");

    for (const o of exchangeOrders ?? []) {
      const trade = tradeById.get(o.linked_entity_id);
      if (!trade) continue;
      rows.push({
        orderNumber: o.order_number,
        date: o.order_time ?? trade.ts ?? null,
        counterparty: o.counterparty,
        fiat: o.fiat,
        fiatAmount: Math.round(Number(o.total) || 0),
        fiatPrice: Number(o.price) || 0,
      });
    }
  }

  rows.sort((a, b) => new Date(a.date ?? 0).getTime() - new Date(b.date ?? 0).getTime());

  // Strictly month-scoped, per the buyer's expectation of "September's
  // statement" — only orders placed and payments received in that calendar
  // month, not the cumulative to-date figures. base.orders/base.payments are
  // both timestamped, so this filters and re-sums rather than reusing the
  // running totals from buildLoanStatementResponse.
  const monthPayments = base.payments.filter((p) => inMonth(Number(p.date) || 0));
  const monthOrders = base.orders.filter((o) => inMonth(Number(o.date) || 0));
  const totalLoaned = toCents(monthOrders.reduce((sum, o) => sum + o.amount, 0));
  const totalRepaid = toCents(monthPayments.reduce((sum, p) => sum + p.amount, 0));

  // Derived from the same all-time outstanding balance the tracker itself
  // shows (base.outstanding), not by re-filtering individual orders/payments
  // by date: a loan or payment with a missing/malformed timestamp would
  // silently drop out of both the "this month" and "prior" buckets under a
  // per-row filter, understating (or zeroing) the carried-forward balance
  // without ever throwing an error. Defining it algebraically instead —
  // whatever is left after backing out this month's own net movement —
  // guarantees outstanding always reconciles to base.outstanding exactly,
  // the same number the merchant's tracker displays for this buyer.
  const previousBalance = toCents(base.outstanding - totalLoaned + totalRepaid);

  return {
    customerName: base.customerName,
    customerNameEn: base.customerNameEn,
    customerNameAr: base.customerNameAr,
    currency: base.currency,
    totalLoaned,
    totalRepaid,
    outstanding: base.outstanding,
    previousBalance,
    totalLoanedAllTime: base.totalLoaned,
    totalRepaidAllTime: base.totalRepaid,
    issueDate: base.issueDate,
    month,
    payments: monthPayments,
    binanceOrders: rows,
  };
}
