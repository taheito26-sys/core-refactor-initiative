const { PGlite } = await import(
  process.env.PGLITE_MODULE || "@electric-sql/pglite"
);
import fs from "node:fs";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import assert from "node:assert/strict";
const db = new PGlite();
const hash = (s) => createHash("sha256").update(s).digest("hex");
const uid = randomUUID(),
  other = randomUUID(),
  gw = randomBytes(32).toString("hex"),
  digest = hash(randomBytes(32));
await db.exec(`create role anon; create role authenticated; create schema auth;create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$select current_setting('request.sub')::uuid$$;
create table profiles(user_id uuid,status text);
create table customer_merchant_connections(merchant_id text,merchant_customer_id text,status text);
create table merchant_profiles(user_id uuid,merchant_id text,status text);
create table tracker_snapshots(user_id uuid primary key,state jsonb,updated_at timestamptz default now());
create table exchange_p2p_orders(id uuid primary key,user_id uuid,exchange text,order_number text,side text,asset text,fiat text, amount numeric,price numeric,total numeric,status text,counterparty text,order_time timestamptz,linked_entity_id text,linked_entity_type text,linked_at timestamptz,dismissed_at timestamptz);
create table exchange_p2p_order_links(order_id uuid,entity_type text,entity_id text,allocated_amount numeric,customer_label text);
create table watch_funding_books(user_id uuid);create table merchant_deals(created_by uuid,relationship_id uuid);
create table merchant_relationships(id uuid,merchant_a_id text,merchant_b_id text);
create table profit_share_agreements(relationship_id uuid);
insert into auth.users values('${uid}'),('${other}');insert into profiles values('${uid}','approved'),('${other}','approved');
insert into tracker_snapshots(user_id,state) values('${uid}','{"trades":[],"customerLoans":[]}'),('${other}','{"trades":[{"id":"foreign"}]}');`);
for (const file of [
  "20260425000000_tracker_snapshot_write_generation",
  "20261221100000_cosmo_orders",
])
  await db.exec(
    fs.readFileSync("supabase/migrations/" + file + ".sql", "utf8"),
  );
await db.query(
  "insert into raseed_agent.config(owner_id,gateway_hash) values($1,$2)",
  [uid, hash(gw)],
);
const set = (k, v) => db.query("select set_config($1,$2,false)", [k, v]);
const fn = (name) => async (p) =>
  (
    await db.query("select public.raseed_agent_" + name + "($1) as result", [
      JSON.stringify(p),
    ])
  ).rows[0].result;
const owner = fn("owner"),
  call = fn("call");
await set("request.sub", other);
await assert.rejects(owner({ op: "list" }));
await set("request.sub", uid);
await owner({ op: "rotate", digest });
const start = {
  op: "begin",
  digest,
  endpoint: "orders",
  scope: "orders:read",
  bucket: "0",
};
await assert.rejects(call(start));
await set("request.headers", JSON.stringify({ "x-raseed-gateway": gw }));
assert.equal((await call({ ...start, digest: null })).status, 401);
assert.equal((await call({ ...start, digest: hash("wrong") })).status, 401);
assert.equal((await call({ ...start, scope: "orders:write" })).status, 403);
const { ticket } = await call(start);
const data = await call({ op: "read", ticket, digest });
assert.deepEqual(data.state.trades, []);
await call({ op: "finish", ticket, digest, status: 200 });
assert.deepEqual(
  (await owner({ op: "list" })).audit.slice(0, 4).map((a) => a.status),
  [200, 403, 401, 401],
);
await owner({ op: "revoke" });
assert.equal((await call(start)).status, 401);
console.log("isolation, auth, scope, audit and revocation passed");
await db.exec("update raseed_agent.config set allow_writes=true");
const token = hash(randomBytes(32)),
  eid = randomUUID();
await owner({ op: "rotate", digest: token, write: true });
await db.query(
  "insert into exchange_p2p_orders(id,user_id,exchange,order_number,side,asset,fiat,amount,total,status,order_time) values($1,$2,'binance','11119472','sell','USDT','QAR',1605,6000,'COMPLETED','2026-12-20')",
  [eid, uid],
);
const write = {
  ...start,
  digest: token,
  scope: "orders:write",
  key: "unique-register",
  endpoint: "register",
};
const begin = await call(write);
const base = { digest: token, ticket: begin.ticket, fingerprint: hash("test") };
const stage = {
  ...base,
  op: "stage",
  version: data.version,
  preview: { order: { id: "sale" } },
  patch: {
    generation: 0,
    checksum: data.checksum,
    kind: "register",
    item: { id: "sale", amountUSDT: 1605, exchangeOrderNumber: "11119472" },
    exchangeId: eid,
    exchangeStatus: "COMPLETED",
    total: 6000,
    time: "2026-12-20",
  },
};
const proposed = await call(stage);
assert.equal(proposed.action, "pending");
assert.equal((await call(stage)).id, proposed.id);
assert.equal((await call({ ...stage, fingerprint: "other" })).status, 409);
await owner({ op: "apply", id: proposed.id });
await assert.rejects(owner({ op: "apply", id: proposed.id }));
assert.equal((await call(stage)).action, "applied");
assert.equal(
  (await db.query("select * from exchange_p2p_order_links")).rows.length,
  1,
);
const r = await call({ ...start, digest: token });
const obj = await call({ op: "read", ticket: r.ticket, digest: token });
assert.equal(obj.state.trades.length, 1);
const page = await call({
  op: "changes",
  ticket: r.ticket,
  digest: token,
  since: "2000-01-01",
  after: 0,
  take: 10,
});
assert.equal(page.items[0].kind, "registered");
console.log("idempotency, approval, atomic import and polling passed");
// Exercise the actual Vercel entry point with a disposable transport to PostgreSQL.
// Never read production settings, call a remote project, or print any credential.
const { default: handler } = await import("../api/agent.js");
process.env.RASEED_AGENT_GATEWAY = gw;
process.env.VITE_SUPABASE_URL = "https://test.invalid";
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = "fixture";
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  assert.equal(url.hostname, "test.invalid");
  await set("request.headers", JSON.stringify(options.headers));
  return Response.json(await call(JSON.parse(options.body).p));
};
const bearer = "rsd_" + randomBytes(32).toString("hex");
async function request(path, body, key, auth = bearer) {
  const h = { "content-type": "application/json", "idempotency-key": key };
  if (auth) h.authorization = "Bearer " + auth;
  let status, reply;
  await handler(
    {
      url: "/api/agent/" + path,
      method: body ? "POST" : "GET",
      headers: h,
      body,
    },
    {
      writeHead(s) {
        status = s;
      },
      end(s) {
        reply = JSON.parse(s);
      },
    },
  );
  return { status, ...reply };
}
const orderNumber = "98765432109472";
const admin = { op: "rotate", digest: hash(bearer) };
const reason = { reason: "approval fixture", requestedBy: "owner" };
const payload = { ...reason, buyerId: "buyer", orderNumber };
const date = "2026-12-20T12:00:00Z";
const sample = {
  orderNumberEnding: "9472",
  fiatAmount: 6000,
  fiatCurrency: "QAR",
  usdtQuantity: 1600,
  markedPaidAt: date,
};
const seed = {
  batches: [{ id: "stock", ts: 1000, buyPriceQAR: 3.5, initialUSDT: 5000 }],
  trades: [],
  customers: [{ id: "buyer", name: "Demo Buyer" }],
  customerLoans: [],
};
await db.query("update tracker_snapshots set state=$1 where user_id=$2", [
  JSON.stringify(seed),
  uid,
]);
await db.query(
  "update exchange_p2p_orders set order_number=$1,linked_entity_id=null,price=3.75 where id=$2",
  [orderNumber, eid],
);
await db.exec("delete from exchange_p2p_order_links");
await owner(admin);
assert.equal((await request("health", null, null, null)).status, 401);
assert.equal((await request("health")).status, 200);
assert.equal(
  (await request("orders/register", payload, "register-sample")).status,
  403,
);
assert.equal((await request("orders/foreign")).status, 404);
assert.equal((await request("orders/check", sample)).status, "missing");
const writer = "rsd_" + randomBytes(32).toString("hex");
await owner({ ...admin, digest: hash(writer), write: true });
assert.equal((await request("health")).status, 401);
const post = (path, data, k) => request(path, data, k, writer);
const submit = () => post("orders/register", payload, "register-sample");
const pending = await submit();
assert.equal(pending.status, "pending_owner_approval");
assert.equal((await submit()).requestId, pending.requestId);
await owner({ op: "apply", id: pending.requestId });
const sale = await submit();
assert.equal(sale.status, "applied");
assert.equal((await post("orders/check", sample)).status, "matched");
assert.equal(
  (await request("orders?search=9472", null, null, writer)).items.length,
  1,
);
const tradeId = sale.order.id;
const noOp = () => post("orders/register", payload, "second-register");
assert.equal((await noOp()).status, "already_registered");
const stale = await post(
  "orders/" + tradeId + "/void",
  reason,
  "stale-preview",
);

const loan = {
  tradeId,
  id: "loan",
  customerId: "buyer",
  principal: 500,
  currency: "QAR",
  ts: 1000,
  repayments: [],
};
await db.query(
  "update tracker_snapshots set state=jsonb_set(state,'{customerLoans}',$1) where user_id=$2",
  [JSON.stringify([loan]), uid],
);
const repay = () =>
  post(
    "orders/" + tradeId + "/repayment",
    {
      ...reason,
      amount: 100,
      currency: "QAR",
      paidAt: date,
      creditCash: false,
    },
    "payment-sample",
  );
await assert.rejects(owner({ op: "apply", id: stale.requestId }));
const payment = await repay();
await owner({ op: "apply", id: payment.requestId });
assert.equal((await repay()).order.loans[0].due, 400);
const cancel = () => post("orders/" + tradeId + "/void", reason, "void-sample");
assert.equal((await cancel()).status, 409);
await db.query(
  "update tracker_snapshots set state=jsonb_set(state,'{customerLoans}','[]') where user_id=$1",
  [uid],
);
await owner({ op: "apply", id: (await cancel()).requestId });
assert.equal((await cancel()).order.status, "voided");
assert.equal((await noOp()).status, "already_registered");
assert.equal(
  (
    await post(
      "orders/register",
      { ...payload, reason: "different" },
      "second-register",
    )
  ).status,
  409,
);

assert.equal((await post("orders/check", sample)).status, "voided");
const since = "2000-01-01T00:00:00Z";
let next = "",
  kinds = [];
do {
  const page = await request(
    "changes?since=" + since + "&limit=1" + next,
    null,
    null,
    writer,
  );
  kinds.push(...page.items.map((e) => e.kind));
  next = page.nextCursor ? "&cursor=" + page.nextCursor : "";
} while (next);
assert.ok(
  kinds.includes("registered") &&
    kinds.includes("voided") &&
    kinds.includes("repayment_changed"),
);
await db.exec(
  "update raseed_agent.buckets set hits=60,minute=floor(extract(epoch from clock_timestamp())/60)",
);
assert.equal((await request("health", null, null, writer)).status, 429);
globalThis.fetch = realFetch;
console.log(
  "HTTP entry point, read-only, review, replay, repayment, void, pagination and throttling passed",
);
await db.close();
