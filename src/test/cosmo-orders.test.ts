import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { book, check, prepare, type Data } from "../../server/raseed/orders";
import { dispatch } from "../../server/raseed/handler";
const paid = "2026-12-20T10:00:00Z";
const number = "800000009472";
const input = {
  orderNumberEnding: "9472",
  fiatAmount: 6000,
  fiatCurrency: "QAR",
  usdtQuantity: 1600,
  markedPaidAt: paid,
};
function fixture(): Data {
  return {
    version: paid,
    generation: 1,
    checksum: "sample",
    funded: false,
    state: {
      batches: [{ id: "b", ts: 1000, initialUSDT: 5000, buyPriceQAR: 3.5 }],
      trades: [],
      customers: [{ id: "buyer", name: "Demo Buyer" }],
      customerLoans: [],
    } as unknown as Data["state"],
    exchange: [
      {
        id: "source",
        order_number: number,
        amount: 1605,
        price: 3.75,
        total: 6000,
        fiat: "QAR",
        status: "COMPLETED",
        order_time: paid,
        counterparty: "Sample",
      },
    ],
  };
}
const register = {
  kind: "register",
  orderNumber: number,
  buyerId: "buyer",
} as const;
function sale() {
  const d = fixture();
  const preview = prepare(d, register);
  if (!preview.patch || !("amountUSDT" in preview.patch.item)) throw Error();
  d.state.trades.push(preview.patch.item);
  return d;
}
describe("Cosmo reconciliation", () => {
  it("does not mistake an exchange sync for a registered sale", () => {
    expect(check(fixture(), input).status).toBe("missing");
    expect(check(sale(), { ...input, orderNumberEnding: "1111" }).status).toBe(
      "missing",
    );
  });
  it.each([0, 3, 5, 8])("matches exact fiat and +%i USDT", (delta) => {
    expect(
      check(sale(), { ...input, usdtQuantity: 1605 - delta }),
    ).toMatchObject({
      status: "matched",
      differences: [],
      order: { fiatAmount: 6000, netQar: 382.5 },
    });
  });
  it("flags amount, currency and out-of-range quantity", () => {
    expect(
      check(sale(), {
        ...input,
        fiatAmount: 5900,
        fiatCurrency: "EGP",
        usdtQuantity: 1596,
      }).differences,
    ).toEqual(["fiatCurrency", "fiatAmount", "usdtQuantity"]);
  });
  it("checks actual tracker receipts even if Binance still matches", () => {
    const d = sale();
    d.state.trades[0].sellPriceQAR = 4;
    expect(check(d, input).status).toBe("mismatch");
  });
  it("reports voids, permits re-registration and ignores the old void", () => {
    const d = sale();
    d.state.trades[0].voided = true;
    expect(check(d, input).status).toBe("voided");
    expect(prepare(d, register).order?.fiatAmount).toBe(6000);
  });
  it("blocks ambiguous suffixes and conflicting times", () => {
    const d = sale();
    expect(() =>
      check(d, { ...input, markedPaidAt: "2025-12-20T10:00:00Z" }),
    ).toThrow("time_conflict");
    d.exchange!.push({
      ...d.exchange![0],
      id: "two",
      order_number: "900000009472",
    });
    expect(() => check(d, input)).toThrow("ambiguous_order");
  });
  it("aggregates split trades without inventing profit", () => {
    const d = sale(),
      t = d.state.trades[0];
    t.amountUSDT /= 2;
    d.state.trades.push({ ...t, id: "second" });
    expect(check(d, input).status).toBe("matched");
    expect(() => prepare(d, register)).toThrow("already_allocated");
  });
  it("does not duplicate an active order", () => {
    const d = sale();
    expect(prepare(d, register).existing?.id).toBe(d.state.trades[0].id);
    expect(d.state.trades).toHaveLength(1);
  });
  it("previews a loan payment and blocks a linked void", () => {
    const d = sale(),
      t = d.state.trades[0];
    d.state.customerLoans = [
      {
        id: "l",
        ts: t.ts,
        createdAt: t.ts,
        tradeId: t.id,
        customerId: t.customerId,
        principal: 100,
        currency: "QAR",
        status: "open",
        note: "",
      },
    ];
    const change = prepare(d, {
      kind: "repayment",
      id: t.id,
      amount: 40,
      currency: "QAR",
      paidAt: paid,
      creditCash: false,
    });
    expect(change.order?.loans[0]).toMatchObject({ due: 60, repaid: 40 });
    expect(book(d).rows[0].order.loans[0].due).toBe(100);
    t.approvalStatus = "approved";
    expect(() => prepare(d, { kind: "void", id: t.id })).toThrow(
      "requires_app",
    );
  });
});
it("uses only authenticated gateway data, records outcomes and rejects tenant selectors", async () => {
  const auth = "Bearer rsd_" + randomBytes(32).toString("hex");
  const calls: Record<string, unknown>[] = [];
  const rpc = async (p: Record<string, unknown>) => {
    calls.push(p);
    if (p.op === "begin")
      return p.digest ? { ticket: "ticket" } : { status: 401 };
    return p.op === "read" ? sale() : {};
  };
  const req = {
    method: "GET",
    path: "orders",
    query: {},
    auth,
    size: 0,
    json: true,
    read: async () => input,
  };
  expect((await dispatch({ ...req, auth: undefined }, rpc)).status).toBe(401);
  expect(
    (await dispatch({ ...req, query: { userId: "other" } }, rpc)).status,
  ).toBe(400);
  expect((await dispatch({ ...req, path: "orders/foreign" }, rpc)).status).toBe(
    404,
  );
  expect(
    (await dispatch({ ...req, method: "POST", path: "orders/check" }, rpc)).body
      .status,
  ).toBe("matched");
  expect(
    (await dispatch({ ...req, method: "POST", path: "orders/register" }, rpc))
      .status,
  ).toBe(400);
  expect((await dispatch({ ...req, size: 9000 }, rpc)).status).toBe(413);
  expect(calls.filter((p) => p.op === "finish").map((p) => p.status)).toEqual([
    400, 404, 200, 400, 413,
  ]);
  expect(JSON.stringify(calls)).not.toContain(auth.slice(7));
});
