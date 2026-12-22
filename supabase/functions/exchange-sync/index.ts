import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { parseTrc20Transfers, tronAddressHex, USDT_TRC20_CONTRACT } from "../_shared/tron.ts";
// (touch: trigger CI redeploy)

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

type Exchange = "binance" | "okx" | "tronlink" | "trustwallet";
const isWallet = (exchange: Exchange) => exchange === "tronlink" || exchange === "trustwallet";
type SyncAction = "balances" | "p2p-orders" | "transfers" | "lookup" | "all";

/** USDT moving in/out by means other than a P2P order (Pay / on-chain). */
interface TransferRow {
  kind: "pay" | "network";
  direction: "in" | "out";
  asset: string;
  amount: number;
  status: string;
  reference: string;
  counterparty: string | null;
  network: string | null;
  transfer_time: string | null;
  raw: unknown;
}

const TRACKED_ASSET = "USDT";

interface Credentials {
  api_key: string;
  api_secret: string;
  passphrase: string | null;
}

// ── Signing helpers ──────────────────────────────────────────────────────

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Supabase/Postgrest errors are plain {message, code, details, hint} objects,
 * not Error instances, so naively stringifying with String(err) degrades
 * them to the useless "[object Object]" -- hiding the real DB failure
 * behind a message that can't be diagnosed from the UI.
 */
function errMsg(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.message === "string" && obj.message) {
      return [obj.message, obj.code ? `(${obj.code})` : null, obj.details, obj.hint]
        .filter(Boolean)
        .join(" ");
    }
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

async function hmacSha256Base64(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

// ── Binance ───────────────────────────────────────────────────────────────

const BINANCE_BASE = "https://api.binance.com";

async function binanceSignedRequest(
  creds: Credentials,
  path: string,
  params: Record<string, string | number> = {},
  method = "GET",
) {
  const query = new URLSearchParams({ ...params, timestamp: String(Date.now()), recvWindow: "10000" });
  const signature = await hmacSha256Hex(creds.api_secret, query.toString());
  query.set("signature", signature);

  const res = await fetch(`${BINANCE_BASE}${path}?${query.toString()}`, {
    method,
    headers: { "X-MBX-APIKEY": creds.api_key },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Binance ${path} failed: ${res.status} ${JSON.stringify(json)}`);
  }
  return json;
}

async function fetchBinanceBalances(creds: Credentials) {
  const results: { account_type: "spot" | "funding"; asset: string; free: number; locked: number }[] = [];

  const spot = await binanceSignedRequest(creds, "/api/v3/account");
  for (const b of spot.balances ?? []) {
    if (b.asset !== "USDT") continue;
    const free = parseFloat(b.free);
    const locked = parseFloat(b.locked);
    if (free > 0 || locked > 0) {
      results.push({ account_type: "spot", asset: b.asset, free, locked });
    }
  }

  const funding = await binanceSignedRequest(creds, "/sapi/v1/asset/get-funding-asset", {}, "POST");
  for (const b of Array.isArray(funding) ? funding : []) {
    const free = parseFloat(b.free ?? "0");
    const locked = parseFloat(b.locked ?? "0") + parseFloat(b.freeze ?? "0");
    if (free > 0 || locked > 0) {
      results.push({ account_type: "funding", asset: b.asset, free, locked });
    }
  }

  return results;
}

async function fetchBinanceP2POrders(creds: Credentials, range?: { startTimestamp: number; endTimestamp: number }) {
  const orders: {
    order_number: string;
    side: "buy" | "sell";
    asset: string;
    fiat: string;
    amount: number;
    price: number;
    total: number;
    status: string;
    counterparty: string | null;
    order_time: string | null;
    raw: unknown;
  }[] = [];

  // Binance's C2C order history is unreliable about its "recent N days" default
  // when no explicit window is given -- pin an explicit range and paginate so
  // multiple same-day orders don't silently get dropped. Default to the
  // trailing 90 days (the auto-sync's rolling window); a caller asking for a
  // specific month (older than 90 days) passes its own start/end instead.
  const endTimestamp = range?.endTimestamp ?? Date.now();
  const startTimestamp = range?.startTimestamp ?? endTimestamp - 90 * 24 * 60 * 60 * 1000;

  for (const tradeType of ["BUY", "SELL"] as const) {
    for (let page = 1; page <= 5; page++) {
      const json = await binanceSignedRequest(creds, "/sapi/v1/c2c/orderMatch/listUserOrderHistory", {
        tradeType,
        page,
        rows: 100,
        startTimestamp,
        endTimestamp,
      });
      const rows = json.data ?? [];
      for (const o of rows) {
        const grossAmount = parseFloat(o.amount ?? "0");
        const total = parseFloat(o.totalPrice ?? o.total ?? "0");
        const commission = parseFloat(o.commission ?? "0");
        // A BUY lands amount - commission in the wallet, so the cost basis is
        // taken against that net amount. A SELL debits amount + commission from
        // the wallet (Binance's "Total Quantity"). The customer bears that fee, so
        // the sale is recorded at the listed price on the full quantity taken from
        // the merchant, and the stock leaves the tracker exactly as it leaves Binance.
        const listedPrice = parseFloat(o.unitPrice ?? o.price ?? "0");
        const netAmount = tradeType === "BUY" ? grossAmount - commission : grossAmount + commission;
        const unitPrice = tradeType === "SELL"
          ? (listedPrice > 0 ? listedPrice : grossAmount > 0 ? total / grossAmount : 0)
          : netAmount > 0 ? total / netAmount : listedPrice;
        orders.push({
          order_number: String(o.orderNumber),
          side: tradeType === "BUY" ? "buy" : "sell",
          asset: o.asset,
          fiat: o.fiat,
          amount: netAmount,
          price: unitPrice,
          total,
          status: String(o.orderStatus ?? o.status ?? "UNKNOWN"),
          counterparty: o.counterPartNickName ?? null,
          order_time: o.createTime ? new Date(Number(o.createTime)).toISOString() : null,
          raw: o,
        });
      }
      if (rows.length < 100) break;
    }
  }
  return orders;
}

/**
 * Binance Pay transactions plus on-chain deposits/withdrawals.
 * Each source is tried independently so one unavailable permission scope
 * doesn't wipe out the others.
 */
async function fetchBinanceTransfers(creds: Credentials): Promise<{ rows: TransferRow[]; failures: string[] }> {
  const rows: TransferRow[] = [];
  const failures: string[] = [];

  // Pin an explicit window rather than trusting each endpoint's undocumented
  // default lookback -- same issue as P2P order history dropping older rows.
  const endTime = Date.now();
  const startTime = endTime - 90 * 24 * 60 * 60 * 1000;

  try {
    for (let page = 1; page <= 5; page++) {
      const pay = await binanceSignedRequest(creds, "/sapi/v1/pay/transactions", {
        startTimestamp: startTime,
        endTimestamp: endTime,
        limit: 100,
      });
      const payRows = pay.data ?? [];
      for (const p of payRows) {
        if (p.currency !== TRACKED_ASSET) continue;
        const amount = parseFloat(p.amount ?? "0");
        rows.push({
          kind: "pay",
          // Binance reports the signed amount: negative means funds left the account.
          direction: amount < 0 ? "out" : "in",
          asset: p.currency,
          amount: Math.abs(amount),
          status: String(p.orderStatus ?? "SUCCESS"),
          reference: String(p.transactionId ?? p.orderId),
          counterparty: p.payerInfo?.name ?? p.receiverInfo?.name ?? null,
          network: null,
          transfer_time: p.transactionTime ? new Date(Number(p.transactionTime)).toISOString() : null,
          raw: p,
        });
      }
      if (payRows.length < 100) break;
    }
  } catch (err) {
    failures.push(`pay: ${errMsg(err)}`);
  }

  const onChain: { path: string; direction: "in" | "out"; timeKey: string }[] = [
    { path: "/sapi/v1/capital/deposit/hisrec", direction: "in", timeKey: "insertTime" },
    { path: "/sapi/v1/capital/withdraw/history", direction: "out", timeKey: "applyTime" },
  ];
  for (const src of onChain) {
    try {
      const list = await binanceSignedRequest(creds, src.path, { startTime, endTime, limit: 100 });
      for (const d of Array.isArray(list) ? list : []) {
        if (d.coin !== TRACKED_ASSET) continue;
        const raw = d[src.timeKey];
        const ms = typeof raw === "number" ? raw : Date.parse(raw ?? "");
        rows.push({
          kind: "network",
          direction: src.direction,
          asset: d.coin,
          amount: networkAmount(src.direction, d.amount, d.transactionFee),
          status: String(d.status ?? ""),
          // Same "" vs null pitfall as OKX below: a still-confirming Binance
          // deposit can report txId as "" rather than omitting it.
          reference: String(d.txId || d.id),
          counterparty: d.address ?? null,
          network: d.network ?? null,
          transfer_time: Number.isFinite(ms) ? new Date(ms).toISOString() : null,
          raw: d,
        });
      }
    } catch (err) {
      failures.push(`${src.direction === "in" ? "deposits" : "withdrawals"}: ${errMsg(err)}`);
    }
  }

  return { rows, failures };
}

// ── OKX ───────────────────────────────────────────────────────────────────

const OKX_BASE = "https://www.okx.com";

async function okxSignedRequest(creds: Credentials, path: string, method = "GET") {
  const timestamp = new Date().toISOString();
  const prehash = `${timestamp}${method}${path}`;
  const signature = await hmacSha256Base64(creds.api_secret, prehash);

  const res = await fetch(`${OKX_BASE}${path}`, {
    method,
    headers: {
      "OK-ACCESS-KEY": creds.api_key,
      "OK-ACCESS-SIGN": signature,
      "OK-ACCESS-TIMESTAMP": timestamp,
      "OK-ACCESS-PASSPHRASE": creds.passphrase ?? "",
      "Content-Type": "application/json",
    },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.code !== "0") {
    throw new Error(`OKX ${path} failed: ${res.status} ${JSON.stringify(json)}`);
  }
  return json;
}

async function fetchOkxBalances(creds: Credentials) {
  const results: { account_type: "spot" | "funding"; asset: string; free: number; locked: number }[] = [];

  const trading = await okxSignedRequest(creds, "/api/v5/account/balance");
  for (const acc of trading.data ?? []) {
    for (const d of acc.details ?? []) {
      if (d.ccy !== "USDT") continue;
      const free = parseFloat(d.availBal ?? "0");
      const locked = parseFloat(d.frozenBal ?? "0");
      if (free > 0 || locked > 0) {
        results.push({ account_type: "spot", asset: d.ccy, free, locked });
      }
    }
  }

  const funding = await okxSignedRequest(creds, "/api/v5/asset/balances");
  for (const d of funding.data ?? []) {
    const free = parseFloat(d.availBal ?? "0");
    const locked = parseFloat(d.frozenBal ?? "0");
    if (free > 0 || locked > 0) {
      results.push({ account_type: "funding", asset: d.ccy, free, locked });
    }
  }

  return results;
}

/**
 * OKX deposits/withdrawals, plus internal ledger movements.
 *
 * deposit-history/withdrawal-history only ever report genuine on-chain
 * (external) movement -- neither endpoint has any concept of an internal
 * account-to-account transfer, contrary to what this function used to
 * assume. Funds moved into the Funding wallet from a sub-account or from
 * the Trading account ("Received from sub-account" / "Received from
 * trading account" in OKX's own History screen) never appear there at all
 * and need the separate funding-account bills/ledger endpoint.
 */
async function fetchOkxTransfers(creds: Credentials): Promise<{ rows: TransferRow[]; failures: string[] }> {
  const rows: TransferRow[] = [];
  const failures: string[] = [];

  const sources: { path: string; direction: "in" | "out" }[] = [
    { path: "/api/v5/asset/deposit-history?limit=100", direction: "in" },
    { path: "/api/v5/asset/withdrawal-history?limit=100", direction: "out" },
  ];

  for (const src of sources) {
    try {
      const json = await okxSignedRequest(creds, src.path);
      for (const d of json.data ?? []) {
        if (d.ccy !== TRACKED_ASSET) continue;
        rows.push({
          kind: "network",
          direction: src.direction,
          asset: d.ccy,
          amount: networkAmount(src.direction, d.amt, d.fee),
          status: String(d.state ?? ""),
          // OKX reliably sends "" (not null/undefined) for txId on a deposit
          // that's still confirming -- `??` does not fall through on "", so
          // it must be `||` here or such a deposit loses its reference and
          // gets silently dropped below.
          reference: String(d.txId || d.wdId || d.depId || ""),
          counterparty: (src.direction === "in" ? d.from : d.to) ?? null,
          network: d.chain ?? null,
          transfer_time: d.ts ? new Date(Number(d.ts)).toISOString() : null,
          raw: d,
        });
      }
    } catch (err) {
      failures.push(`${src.direction === "in" ? "deposits" : "withdrawals"}: ${errMsg(err)}`);
    }
  }

  // Funding-account ledger: bill type "1"/"2" are the same deposit/withdrawal
  // events already fetched above (excluded here so the same movement isn't
  // recorded under two different references) -- everything else is an
  // internal account-to-account move (sub-account <-> Funding, Trading <->
  // Funding), OKX's nearest equivalent to Binance Pay, with the balance
  // change's sign giving direction.
  try {
    const bills = await okxSignedRequest(creds, `/api/v5/asset/bills?ccy=${TRACKED_ASSET}&limit=100`);
    for (const b of bills.data ?? []) {
      if (b.ccy !== TRACKED_ASSET) continue;
      if (b.type === "1" || b.type === "2") continue;
      const balChg = parseFloat(b.balChg ?? "0");
      if (balChg === 0) continue;
      rows.push({
        kind: "pay",
        direction: balChg > 0 ? "in" : "out",
        asset: b.ccy,
        amount: Math.abs(balChg),
        status: "completed",
        reference: String(b.billId || ""),
        counterparty: null,
        network: null,
        transfer_time: b.ts ? new Date(Number(b.ts)).toISOString() : null,
        raw: b,
      });
    }
  } catch (err) {
    failures.push(`internal transfers: ${errMsg(err)}`);
  }

  return { rows: rows.filter((r) => r.reference), failures };
}

/**
 * What an on-chain transfer moved out of (or into) the wallet. Both exchanges
 * report a withdrawal's `amount`/`amt` without the network fee that was
 * charged on top of it (`transactionFee` on Binance, `fee` on OKX), so a
 * 50,000 USDT send would otherwise be recorded as 49,999. Outgoing transfers
 * are recorded at the full amount that left the wallet, fee included.
 */
function networkAmount(direction: "in" | "out", amount: unknown, fee: unknown): number {
  const base = parseFloat(String(amount ?? "0")) || 0;
  if (direction !== "out") return base;
  const charged = Math.abs(parseFloat(String(fee ?? "0")) || 0);
  return base + charged;
}

// ── Looking up one transfer by its hash ───────────────────────────────────
//
// The rolling sync only reaches back 90 days and only the first page of each
// history, so a transaction the merchant is chasing may simply not have been
// pulled yet. This asks the exchange for that one reference directly,
// scanning back a year in 90-day windows where the API has no hash filter.

const LOOKUP_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;
const LOOKUP_WINDOWS = 4;

// Compared without case, but the original case is what is sent to the exchange: some chains (Solana) have case-sensitive hashes.
const sameRef = (a: unknown, b: string) => String(a ?? "").trim().toLowerCase() === b.toLowerCase();

async function lookupBinanceTransfer(creds: Credentials, ref: string): Promise<{ rows: TransferRow[]; failures: string[] }> {
  const rows: TransferRow[] = [];
  const failures: string[] = [];
  const now = Date.now();

  const onChain: { path: string; direction: "in" | "out"; timeKey: string; useTxId: boolean }[] = [
    { path: "/sapi/v1/capital/deposit/hisrec", direction: "in", timeKey: "insertTime", useTxId: true },
    { path: "/sapi/v1/capital/withdraw/history", direction: "out", timeKey: "applyTime", useTxId: false },
  ];
  for (const src of onChain) {
    try {
      for (let w = 0; w < LOOKUP_WINDOWS && !rows.some((r) => r.direction === src.direction); w++) {
        const endTime = now - w * LOOKUP_WINDOW_MS;
        const params: Record<string, string | number> = { startTime: endTime - LOOKUP_WINDOW_MS, endTime, limit: 1000 };
        if (src.useTxId) params.txId = ref;
        const list = await binanceSignedRequest(creds, src.path, params);
        for (const d of Array.isArray(list) ? list : []) {
          if (!sameRef(d.txId, ref) && !sameRef(d.id, ref)) continue;
          if (d.coin !== TRACKED_ASSET) continue;
          const raw = d[src.timeKey];
          const ms = typeof raw === "number" ? raw : Date.parse(raw ?? "");
          rows.push({
            kind: "network", direction: src.direction, asset: d.coin, amount: networkAmount(src.direction, d.amount, d.transactionFee),
            status: String(d.status ?? ""), reference: String(d.txId || d.id), counterparty: d.address ?? null,
            network: d.network ?? null, transfer_time: Number.isFinite(ms) ? new Date(ms).toISOString() : null, raw: d,
          });
        }
      }
    } catch (err) {
      failures.push(`${src.direction === "in" ? "deposits" : "withdrawals"}: ${errMsg(err)}`);
    }
  }

  try {
    for (let w = 0; w < LOOKUP_WINDOWS && !rows.some((r) => r.kind === "pay"); w++) {
      const endTimestamp = now - w * LOOKUP_WINDOW_MS;
      const pay = await binanceSignedRequest(creds, "/sapi/v1/pay/transactions", {
        startTimestamp: endTimestamp - LOOKUP_WINDOW_MS, endTimestamp, limit: 100,
      });
      for (const p of pay.data ?? []) {
        if (p.currency !== TRACKED_ASSET) continue;
        if (!sameRef(p.transactionId, ref) && !sameRef(p.orderId, ref)) continue;
        const amount = parseFloat(p.amount ?? "0");
        rows.push({
          kind: "pay", direction: amount < 0 ? "out" : "in", asset: p.currency, amount: Math.abs(amount),
          status: String(p.orderStatus ?? "SUCCESS"), reference: String(p.transactionId ?? p.orderId),
          counterparty: p.payerInfo?.name ?? p.receiverInfo?.name ?? null, network: null,
          transfer_time: p.transactionTime ? new Date(Number(p.transactionTime)).toISOString() : null, raw: p,
        });
      }
    }
  } catch (err) {
    failures.push(`pay: ${errMsg(err)}`);
  }
  return { rows, failures };
}

async function lookupOkxTransfer(creds: Credentials, ref: string): Promise<{ rows: TransferRow[]; failures: string[] }> {
  const rows: TransferRow[] = [];
  const failures: string[] = [];
  const sources: { path: string; direction: "in" | "out" }[] = [
    { path: `/api/v5/asset/deposit-history?txId=${encodeURIComponent(ref)}&limit=100`, direction: "in" },
    { path: `/api/v5/asset/withdrawal-history?txId=${encodeURIComponent(ref)}&limit=100`, direction: "out" },
  ];
  for (const src of sources) {
    try {
      const json = await okxSignedRequest(creds, src.path);
      for (const d of json.data ?? []) {
        if (d.ccy !== TRACKED_ASSET) continue;
        rows.push({
          kind: "network", direction: src.direction, asset: d.ccy, amount: networkAmount(src.direction, d.amt, d.fee), status: String(d.state ?? ""),
          reference: String(d.txId || d.wdId || d.depId || ""), counterparty: (src.direction === "in" ? d.from : d.to) ?? null,
          network: d.chain ?? null, transfer_time: d.ts ? new Date(Number(d.ts)).toISOString() : null, raw: d,
        });
      }
    } catch (err) {
      failures.push(`${src.direction === "in" ? "deposits" : "withdrawals"}: ${errMsg(err)}`);
    }
  }
  try {
    const bills = await okxSignedRequest(creds, `/api/v5/asset/bills?ccy=${TRACKED_ASSET}&limit=100`);
    for (const b of bills.data ?? []) {
      if (b.type === "1" || b.type === "2" || !sameRef(b.billId, ref)) continue;
      const balChg = parseFloat(b.balChg ?? "0");
      if (balChg === 0) continue;
      rows.push({
        kind: "pay", direction: balChg > 0 ? "in" : "out", asset: b.ccy, amount: Math.abs(balChg), status: "completed",
        reference: String(b.billId), counterparty: null, network: null,
        transfer_time: b.ts ? new Date(Number(b.ts)).toISOString() : null, raw: b,
      });
    }
  } catch (err) {
    failures.push(`internal transfers: ${errMsg(err)}`);
  }
  return { rows: rows.filter((r) => r.reference), failures };
}

async function upsertTransferRows(
  // deno-lint-ignore no-explicit-any
  admin: any,
  userId: string,
  exchange: Exchange,
  rawTransfers: TransferRow[],
): Promise<number> {
  // Postgres rejects an upsert batch that hits the same conflict target
  // (user_id, exchange, kind, direction, reference) twice in one command,
  // so dedupe on that key first.
  const transferByKey = new Map<string, TransferRow>();
  for (const tr of rawTransfers) transferByKey.set(`${tr.kind}|${tr.direction}|${tr.reference}`, tr);
  const transfers = Array.from(transferByKey.values());
  if (transfers.length === 0) return 0;
  const { error } = await admin.from("exchange_transfers").upsert(
    transfers.map((tr) => ({
      user_id: userId, exchange, kind: tr.kind, direction: tr.direction, asset: tr.asset, amount: tr.amount,
      status: tr.status, reference: tr.reference, counterparty: tr.counterparty, network: tr.network,
      transfer_time: tr.transfer_time, raw: tr.raw,
    })),
    { onConflict: "user_id,exchange,kind,direction,reference", ignoreDuplicates: false },
  );
  if (error) throw error;
  return transfers.length;
}


const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Keep the merchant's shared exchange balance in step with the real wallet.
 * Sharing used to mirror whatever the owner's phone last saw; this makes the
 * server write it on every sync (and on a partner's refresh), so a merchant
 * who is not on the phone still shows the right number to his partners.
 */
async function updateExchangeShare(
  // deno-lint-ignore no-explicit-any
  admin: any,
  ownerUserId: string,
  exchange: Exchange,
  totalUsdt: number,
): Promise<number | null> {
  const { data: profile, error: profileErr } = await admin
    .from("merchant_profiles")
    .select("merchant_id")
    .eq("user_id", ownerUserId)
    .maybeSingle();
  if (profileErr) throw profileErr;
  const merchantId = profile?.merchant_id as string | undefined;
  if (!merchantId) return null;
  const accountId = `exchange:${exchange}`;
  const { data: shares, error: shareErr } = await admin
    .from("cash_account_shares")
    .select("id")
    .eq("owner_merchant_id", merchantId)
    .eq("account_id", accountId);
  if (shareErr) throw shareErr;
  if (!shares || shares.length === 0) return null;
  const balance = round2(totalUsdt);
  const { error } = await admin
    .from("cash_account_shares")
    .update({ balance, updated_at: new Date().toISOString() })
    .eq("owner_merchant_id", merchantId)
    .eq("account_id", accountId);
  if (error) throw error;
  return balance;
}

function totalUsdt(balances: { asset: string; free: number; locked: number }[]): number {
  return balances
    .filter((b) => b.asset === TRACKED_ASSET)
    .reduce((sum, b) => sum + Number(b.free || 0) + Number(b.locked || 0), 0);
}

/**
 * A connected partner may ask for the owner's balance to be refreshed when the
 * owner's own app has gone quiet. Only balances can be refreshed this way, and
 * only when an active relationship and an exchange share both exist. The
 * owner's last_synced_at throttles it so a partner cannot hammer the exchange.
 */
async function resolvePartnerRefresh(
  // deno-lint-ignore no-explicit-any
  admin: any,
  callerUserId: string,
  ownerMerchantId: string,
): Promise<{ ownerUserId: string } | { error: string; status: number }> {
  const { data: me } = await admin
    .from("merchant_profiles")
    .select("merchant_id")
    .eq("user_id", callerUserId)
    .maybeSingle();
  const myMerchantId = me?.merchant_id as string | undefined;
  if (!myMerchantId) return { error: "No merchant profile", status: 403 };
  if (myMerchantId === ownerMerchantId) {
    return { ownerUserId: callerUserId };
  }
  const { data: rels } = await admin
    .from("merchant_relationships")
    .select("id, merchant_a_id, merchant_b_id, status")
    .or(`merchant_a_id.eq.${myMerchantId},merchant_b_id.eq.${myMerchantId}`);
  const linked = ((rels || []) as { merchant_a_id: string; merchant_b_id: string; status: string }[])
    .some((r) => r.status === "active" && (r.merchant_a_id === ownerMerchantId || r.merchant_b_id === ownerMerchantId));
  if (!linked) return { error: "Not connected to this merchant", status: 403 };
  const { data: share } = await admin
    .from("cash_account_shares")
    .select("id")
    .eq("owner_merchant_id", ownerMerchantId)
    .eq("recipient_merchant_id", myMerchantId)
    .like("account_id", "exchange:%")
    .limit(1);
  if (!share || share.length === 0) return { error: "This merchant does not share an exchange balance", status: 403 };
  const { data: owner } = await admin
    .from("merchant_profiles")
    .select("user_id")
    .eq("merchant_id", ownerMerchantId)
    .maybeSingle();
  const ownerUserId = owner?.user_id as string | undefined;
  if (!ownerUserId) return { error: "Merchant not found", status: 404 };
  return { ownerUserId };
}

async function fetchOkxP2POrders(creds: Credentials) {
  const orders: {
    order_number: string;
    side: "buy" | "sell";
    asset: string;
    fiat: string;
    amount: number;
    price: number;
    total: number;
    status: string;
    counterparty: string | null;
    order_time: string | null;
    raw: unknown;
  }[] = [];

  let json;
  try {
    json = await okxSignedRequest(creds, "/api/v5/c2c/order-mgmt/orders-list?limit=100");
  } catch (err) {
    const msg = errMsg(err);
    if (msg.includes(" 404 ")) {
      throw new Error(
        "OKX does not expose personal P2P order history on this API endpoint/account tier. " +
          "Balances still sync normally; P2P order import isn't available for OKX yet.",
      );
    }
    throw err;
  }
  for (const o of json.data ?? []) {
    const side = String(o.side ?? "").toLowerCase() === "sell" ? "sell" : "buy";
    orders.push({
      order_number: String(o.orderId ?? o.id),
      side,
      asset: o.baseCcy ?? o.currency ?? "USDT",
      fiat: o.quoteCcy ?? o.fiatCurrency ?? "",
      amount: parseFloat(o.baseAmt ?? o.amount ?? "0"),
      price: parseFloat(o.price ?? "0"),
      total: parseFloat(o.quoteAmt ?? o.total ?? "0"),
      status: String(o.state ?? o.status ?? "UNKNOWN"),
      counterparty: o.counterpartyName ?? null,
      order_time: o.createTime ? new Date(Number(o.createTime)).toISOString() : null,
      raw: o,
    });
  }
  return orders;
}

// ── Watch-only Tron wallets (TronLink, Trust Wallet) ──────────────────────
//
// The stored "api_key" is the public address. Nothing here can sign or move funds.

const TRONGRID = "https://api.trongrid.io";

async function tronGrid(path: string, body?: unknown) {
  const key = Deno.env.get("TRONGRID_API_KEY");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (key) headers["TRON-PRO-API-KEY"] = key;
  const request = () => fetch(`${TRONGRID}${path}`, body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
  let res = await request();
  // Without an API key TronGrid allows only a few calls a second.
  for (let attempt = 1; res.status === 429 && attempt <= 3; attempt++) {
    await new Promise((done) => setTimeout(done, attempt * 1500));
    res = await request();
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) throw new Error(`Tron network request failed (${res.status})`);
  return json;
}

async function walletAddress(creds: Credentials): Promise<{ address: string; hex: string }> {
  const address = creds.api_key.trim();
  const hex = await tronAddressHex(address);
  if (!hex) throw new Error("That is not a valid Tron (TRC20) address");
  return { address, hex };
}

async function fetchTronBalances(creds: Credentials) {
  const { address, hex } = await walletAddress(creds);
  // Asked of the USDT contract itself: an address that only ever received USDT has no account record.
  const call = await tronGrid("/wallet/triggerconstantcontract", {
    owner_address: address,
    contract_address: USDT_TRC20_CONTRACT,
    function_selector: "balanceOf(address)",
    parameter: hex.padStart(64, "0"),
    visible: true,
  });
  const word = call.constant_result?.[0];
  if (!word) throw new Error("Could not read the USDT balance");
  const account = await tronGrid(`/v1/accounts/${address}`);
  const rows = [
    { asset: "USDT", free: Number(BigInt(`0x${word}`)) / 1e6 },
    // TRX pays the network fee of every USDT send.
    { asset: "TRX", free: Number(account.data?.[0]?.balance ?? 0) / 1e6 },
  ];
  return rows.map((r) => ({ ...r, account_type: "spot" as const, locked: 0 }));
}

async function fetchTronTransfers(creds: Credentials, sinceMs: number | null): Promise<{ rows: TransferRow[]; failures: string[] }> {
  const { address } = await walletAddress(creds);
  const records: unknown[] = [];
  let fingerprint = "";
  for (let page = 0; page < 10; page++) {
    const query = new URLSearchParams({ limit: "200", only_confirmed: "true", contract_address: USDT_TRC20_CONTRACT });
    if (sinceMs) query.set("min_timestamp", String(sinceMs));
    if (fingerprint) query.set("fingerprint", fingerprint);
    const json = await tronGrid(`/v1/accounts/${address}/transactions/trc20?${query}`);
    records.push(...(json.data ?? []));
    fingerprint = json.meta?.fingerprint ?? "";
    if (!fingerprint) break;
  }
  return { rows: parseTrc20Transfers(records, address), failures: [] };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing Authorization header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

    // Identify the calling user from their JWT.
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ error: "Invalid session" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const userId = userData.user.id;

    const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    const exchange = body.exchange as Exchange;
    const action = (body.action as SyncAction) ?? "all";
    // Optional explicit window for a single month's P2P history -- see
    // fetchBinanceP2POrders's doc for why this exists (older-than-90-days months).
    const startTimestamp = typeof body.startTimestamp === "number" ? body.startTimestamp : undefined;
    const endTimestamp = typeof body.endTimestamp === "number" ? body.endTimestamp : undefined;
    const p2pRange = startTimestamp != null && endTimestamp != null ? { startTimestamp, endTimestamp } : undefined;

    if (!["binance", "okx", "tronlink", "trustwallet"].includes(exchange)) {
      return new Response(JSON.stringify({ error: `Unknown exchange: ${exchange}` }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Service-role client for reading credentials and writing results (RLS-safe,
    // scoped manually to the owner below).
    const admin = createClient(supabaseUrl, serviceRoleKey);

    // A connected partner can ask for the owner's balances to be refreshed
    // (only balances, never orders or transfers).
    const forMerchantId = typeof body.forMerchantId === "string" ? body.forMerchantId.trim() : "";
    let syncUserId = userId;
    if (forMerchantId && action !== "balances") {
      return new Response(JSON.stringify({ error: "Partner refresh only supports balances" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (forMerchantId) {
      const resolved = await resolvePartnerRefresh(admin, userId, forMerchantId);
      if ("error" in resolved) {
        return new Response(JSON.stringify({ error: resolved.error }), {
          status: resolved.status,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      syncUserId = resolved.ownerUserId;
    }

    const { data: credRow, error: credErr } = await admin
      .from("exchange_credentials")
      .select("api_key, api_secret, passphrase, last_synced_at")
      .eq("user_id", syncUserId)
      .eq("exchange", exchange)
      .maybeSingle();

    if (credErr || !credRow) {
      return new Response(JSON.stringify({ error: `No ${exchange} credentials connected` }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const creds: Credentials = {
      api_key: credRow.api_key,
      api_secret: credRow.api_secret,
      passphrase: credRow.passphrase,
    };

    if (action === "lookup") {
      const reference = String(body.reference ?? "").trim();
      if (reference.length < 6) {
        return new Response(JSON.stringify({ error: "Reference is too short" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { rows, failures } = isWallet(exchange)
        ? await fetchTronTransfers(creds, null).then((r) => ({ ...r, rows: r.rows.filter((row) => sameRef(row.reference, reference)) }))
        : exchange === "binance"
        ? await lookupBinanceTransfer(creds, reference)
        : await lookupOkxTransfer(creds, reference);
      const found = await upsertTransferRows(admin, userId, exchange, rows);
      return new Response(JSON.stringify({ ok: true, found, errors: failures.length ? failures : undefined }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const summary: Record<string, number> = {};
    const errors: Record<string, string> = {};
    let skippedSync = false;

    if (action === "balances" || action === "all") {
      // A partner refresh is throttled by the owner's last sync so a partner
      // tapping "refresh" cannot hammer the exchange on the owner's key.
      const lastSync = credRow.last_synced_at ? new Date(credRow.last_synced_at).getTime() : 0;
      const partnerThrottled = !!forMerchantId && lastSync > 0 && Date.now() - lastSync < 60_000;
      if (!partnerThrottled) {
        try {
          const balances = isWallet(exchange)
            ? await fetchTronBalances(creds)
            : exchange === "binance"
            ? await fetchBinanceBalances(creds)
            : await fetchOkxBalances(creds);

          // Replace this exchange's balance snapshot for the owner.
          await admin.from("exchange_balances").delete().eq("user_id", syncUserId).eq("exchange", exchange);
          if (balances.length > 0) {
            const { error } = await admin.from("exchange_balances").insert(
              balances.map((b) => ({
                user_id: syncUserId,
                exchange,
                account_type: b.account_type,
                asset: b.asset,
                free: b.free,
                locked: b.locked,
              })),
            );
            if (error) throw error;
          }
          summary.balances = balances.length;
          const shared = await updateExchangeShare(admin, syncUserId, exchange, totalUsdt(balances));
          if (shared != null) summary.sharedBalance = shared;
        } catch (err) {
          errors.balances = errMsg(err);
        }
      } else {
        skippedSync = true;
        // Too soon: return the stored balance and the shared row as they are.
        const { data: stored } = await admin
          .from("exchange_balances")
          .select("free, locked, asset")
          .eq("user_id", syncUserId)
          .eq("exchange", exchange);
        summary.balances = (stored || []).length;
        summary.throttled = 1;
      }
    }

    if ((action === "p2p-orders" || action === "all") && !isWallet(exchange)) {
      try {
        const orders = exchange === "binance"
          ? await fetchBinanceP2POrders(creds, p2pRange)
          : await fetchOkxP2POrders(creds);

        // One row per Binance order number: a page returned twice, or an order listed
        // under both trade types, must never be written (or counted) twice.
        const uniqueOrders = [...new Map(orders.map((o) => [o.order_number, o])).values()];
        if (uniqueOrders.length > 0) {
          const { error } = await admin.from("exchange_p2p_orders").upsert(
            uniqueOrders.map((o) => ({
              user_id: userId,
              exchange,
              order_number: o.order_number,
              side: o.side,
              asset: o.asset,
              fiat: o.fiat,
              amount: o.amount,
              price: o.price,
              total: o.total,
              status: o.status,
              counterparty: o.counterparty,
              order_time: o.order_time,
              raw: o.raw,
            })),
            { onConflict: "user_id,exchange,order_number", ignoreDuplicates: false },
          );
          if (error) throw error;
        }
        summary.p2pOrders = uniqueOrders.length;
      } catch (err) {
        errors.p2pOrders = errMsg(err);
      }
    }

    if (action === "transfers" || action === "all") {
      try {
        const { rows: rawTransfers, failures } = isWallet(exchange)
          ? await fetchTronTransfers(creds, Date.now() - LOOKUP_WINDOW_MS)
          : exchange === "binance"
          ? await fetchBinanceTransfers(creds)
          : await fetchOkxTransfers(creds);

        // Postgres rejects an upsert batch that hits the same conflict target
        // (user_id, exchange, kind, direction, reference) twice in one
        // command ("ON CONFLICT DO UPDATE command cannot affect row a second
        // time") -- OKX's deposit/withdrawal history can legitimately repeat
        // the same reference (e.g. a resubmitted/duplicated ledger entry), so
        // dedupe on that same key before upserting.
        const transferByKey = new Map<string, TransferRow>();
        for (const tr of rawTransfers) {
          transferByKey.set(`${tr.kind}|${tr.direction}|${tr.reference}`, tr);
        }
        const transfers = Array.from(transferByKey.values());

        if (transfers.length > 0) {
          const { error } = await admin.from("exchange_transfers").upsert(
            transfers.map((tr) => ({
              user_id: userId,
              exchange,
              kind: tr.kind,
              direction: tr.direction,
              asset: tr.asset,
              amount: tr.amount,
              status: tr.status,
              reference: tr.reference,
              counterparty: tr.counterparty,
              network: tr.network,
              transfer_time: tr.transfer_time,
              raw: tr.raw,
            })),
            { onConflict: "user_id,exchange,kind,direction,reference", ignoreDuplicates: false },
          );
          if (error) throw error;
        }
        summary.transfers = transfers.length;
        if (failures.length > 0) {
          errors.transfers = failures.join("; ");
        }
      } catch (err) {
        errors.transfers = errMsg(err);
      }
    }

    const combinedError = Object.entries(errors)
      .map(([section, msg]) => `${section}: ${msg}`)
      .join(" | ") || null;

    if (!skippedSync) {
      await admin
        .from("exchange_credentials")
        .update({ last_synced_at: new Date().toISOString(), last_sync_error: combinedError })
        .eq("user_id", syncUserId)
        .eq("exchange", exchange);
    }

    // Only fail the whole request if every requested section failed outright
    // (a section that returned partial data alongside a warning still counts as succeeded).
    const requestedSections = action === "all" ? (isWallet(exchange) ? 2 : 3) : 1;
    const hardFailures = Object.keys(errors).filter((section) => !(section in summary));
    if (hardFailures.length >= requestedSections) {
      return new Response(JSON.stringify({ error: combinedError }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ ok: true, ...summary, errors: Object.keys(errors).length ? errors : undefined }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: errMsg(err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
