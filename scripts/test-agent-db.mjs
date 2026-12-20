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
await db.close();
