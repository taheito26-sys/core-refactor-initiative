// See docs/watch-funding-pilot.md. Both modes create disposable databases.
import { createTestDatabase } from './watch-funding-db.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const { db, pg, config } = await createTestDatabase();
const operator = '40000000-0000-0000-0000-000000000004';
const a = '10000000-0000-0000-0000-000000000001',
  b = '20000000-0000-0000-0000-000000000002';
const exec = (s) => db.exec(s);
const one = async (s) => Object.values((await db.query(s)).rows[0])[0];
try {
  await exec(`create publication supabase_realtime; create role service_role bypassrls; create role authenticated; create role anon; create schema auth; create schema storage;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$ select current_setting('test.uid')::uuid $$;
create function storage.foldername(text) returns text[] language sql as $$ select string_to_array($1,'/') $$;
create table storage.objects(name text,bucket_id text);
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table profiles(user_id uuid,status text,role text);
create table merchant_profiles(user_id uuid,merchant_id text,status text);
create table customer_merchant_connections(merchant_id text,customer_user_id uuid,status text,merchant_customer_id text,id uuid primary key default gen_random_uuid());
create table customer_profiles(user_id uuid,display_name text,region text);
create table customer_orders(customer_user_id uuid,merchant_id text);
create function current_merchant_id() returns text language sql as $$ select merchant_id from merchant_profiles where user_id=auth.uid() $$;
create function update_updated_at_column() returns trigger language plpgsql as $$ begin return NEW; end $$;
insert into auth.users values ('${a}'),('${b}');
insert into profiles values ('${a}','approved','customer'),('${b}','approved','customer');
insert into merchant_profiles values ('${a}','A','active');
insert into customer_orders values ('${b}','A');
grant usage on schema auth, storage to authenticated;
`);
  const migration = async (prefix) => {
    const file = fs.readdirSync('supabase/migrations').find((f) => f.startsWith(prefix));
    await exec(fs.readFileSync('supabase/migrations/' + file, 'utf8'));
  };
  await exec(
    'create table tracker_snapshots(user_id uuid primary key, state jsonb, updated_at timestamptz default now())',
  );
  await migration('20260325180532');
  await migration('20260425000000');
  await exec(
    'alter table cash_accounts add column is_merchant_account boolean default false; alter table cash_ledger add column batch_id text',
  );
  for (const file of fs
    .readdirSync('supabase/migrations')
    .filter(
      (f) =>
        /^20261217.*watch/.test(f) &&
        !f.includes('watch_deals') &&
        !f.includes('watch_exchanges') &&
        !f.includes('watch_reporting'),
    )
    .sort())
    await migration(file);
  await exec(`set test.uid='${a}';
insert into tracker_snapshots(user_id,state) values(auth.uid(),'{"batches":[{"id":"lot","initialUSDT":100}],"trades":[]}');
insert into cash_accounts(id,user_id,name,type,currency,created_at) values('bank',auth.uid(),'Main','bank','QAR',1);
insert into cash_ledger(id,user_id,account_id,ts,type,direction,amount,currency) values('first',auth.uid(),'bank',1,'opening','in',500,'QAR');
insert into cash_accounts(id,user_id,name,type,currency,created_at) values('till',auth.uid(),'Register','hand','QAR',2);
insert into cash_ledger(id,user_id,account_id,ts,type,direction,amount,currency) values('cash',auth.uid(),'till',2,'opening','in',100,'QAR');
grant select on merchant_profiles,tracker_snapshots,cash_ledger to authenticated;
grant insert,update,delete on cash_ledger to authenticated;
set role authenticated;`);
  const item = await one("select create_watch_item('Brand','Test')");
  const status = () => one('select watch_funding_status()');
  const open = 'select open_watch_funding(0,\'{"stock":100,"cash:bank":500,"cash:till":100}\')';
  await assert.rejects(exec(open), /Pilot disabled/);
  await exec("reset role; insert into watch_workspaces values('A',true,true); set role authenticated");
  await assert.rejects(exec(open.replace('500', '501')), /Opening balances/);
  assert.equal((await status()).revision, null);
  // A customer login can use the owner's accounts only with the private grant.
  await exec(`reset role;insert into auth.users values ('${operator}');
  insert into profiles values ('${operator}','approved','customer');
  insert into customer_merchant_connections values ('A','${operator}','active','OP');
  set role authenticated;set test.uid='${operator}'`);
  assert.equal(await one('select watch_portal_merchant()'), null);
  await assert.rejects(one('select watch_shared_balances()'), /login required/);
  await assert.rejects(exec('insert into watch_portal_logins default values'), /permission denied/);
  const bind = `reset role;insert into watch_portal_logins(customer_user_id,connection_id,merchant_id,owner_id,customer_key)
     select customer_user_id,id,merchant_id,'${a}',merchant_customer_id from customer_merchant_connections
     where customer_user_id='${operator}';set role authenticated;set test.uid='${operator}'`;
  await exec(bind);
  const shared = () => one('select watch_shared_balances()');
  assert.equal(await one('select watch_portal_merchant()'), 'A');
  assert.equal((await shared()).usdt, 100);
  assert.equal((await shared()).qar, 600);
  assert.equal(await one(open), 3);
  await exec(`set test.uid='${a}'`);
  assert.equal(await one(open), 3);
  const id = (n) => '30000000-0000-0000-0000-' + String(n).padStart(12, '0');
  const fund = (n, v, kind, amount, hold = null, src = 'stock', price = null) =>
    one(
      `select watch_fund('${id(n)}',${v},'${kind}','${item}','${src}',${amount},${hold ? "'" + id(hold) + "'" : 'null'},${price})`,
    );
  const stock = () =>
    one('select watch_stock_quantity(state)::int from tracker_snapshots where user_id=auth.uid()');
  const trade = (amount) =>
    one(`select save_funded_tracker(state||'{"trades":[{"id":"order","amountUSDT":${amount},"usesStock":true}]}'::jsonb,
  write_generation,write_generation,${100 - amount},updated_at) from tracker_snapshots where user_id=auth.uid()`);
  await assert.rejects(
    exec("select save_tracker_snapshot_if_newer(auth.uid(),'{}',now(),100,false)"),
    /current client/,
  );
  assert.equal(await fund(1, 3, 'reserve', 70), 4);
  await assert.rejects(trade(40), /Insufficient/);
  assert.equal(await stock(), 100);
  const mixed = (qty, amount) =>
    one(`select save_funded_tracker(state||'{"trades":[{"id":"order","amountUSDT":${qty},"usesStock":true}]}'::jsonb,
 write_generation,write_generation,${100 - qty},updated_at,
 '[{"id":"mixed","account_id":"bank","amount":${amount},"currency":"QAR","type":"withdrawal","direction":"out","ts":1}]')
 from tracker_snapshots where user_id=auth.uid()`);
  await assert.rejects(mixed(40, 10), /Insufficient/);
  await assert.rejects(mixed(20, 600), /Insufficient/);
  assert.equal(await one("select count(*) from cash_ledger where id='mixed'"), 0);
  assert.equal(await stock(), 100);
  assert.equal(await trade(20), true);
  await assert.rejects(fund(2, 4, 'post', 70, 1), /Funding changed/);
  assert.equal(await fund(2, 5, 'post', 70, 1), 6);
  assert.equal(await fund(2, 5, 'post', 70, 1), 6);
  await assert.rejects(fund(2, 6, 'post', 71, 1), /reused/);
  await assert.rejects(fund(3, 6, 'release', 70, 1), /unavailable/);
  assert.equal(await stock(), 10);
  await assert.rejects(fund(4, 6, 'reserve', 11), /Insufficient/);
  assert.equal(await fund(5, 6, 'receive', 10, null, 'stock', 3.65), 7);
  assert.equal(await stock(), 20);
  assert.equal(await fund(6, 7, 'reserve', 400, null, 'cash:bank'), 8);
  const debit = (amount) =>
    exec(`insert into cash_ledger(id,user_id,account_id,ts,type,direction,amount,currency)
 values('debit',auth.uid(),'bank',1,'withdrawal','out',${amount},'QAR')`);
  await assert.rejects(debit(110), /Insufficient/);
  await debit(100);
  assert.equal(await fund(7, 9, 'release', 400, 6, 'cash:bank'), 10);
  assert.equal(await fund(8, 10, 'reserve', 390, null, 'cash:bank'), 11);
  assert.equal(await fund(9, 11, 'post', 390, 8, 'cash:bank'), 12);
  assert.equal(await one("select count(*) from cash_ledger where id like 'watch:%'"), 1);
  await assert.rejects(exec("delete from cash_ledger where id like 'watch:%'"), /compensating/);
  await assert.rejects(fund(10, 12, 'reserve', 11, null, 'cash:bank'), /Insufficient/);
  assert.equal(await fund(11, 12, 'receive', 50, null, 'cash:bank'), 13);
  assert.equal((await status()).accounts.find((a) => a.source === 'cash:bank').balance, 60);
  if (pg) {
    const second = new pg.Client(config);
    await second.connect();
    try {
      await second.query(`set role authenticated;set test.uid='${a}';set statement_timeout='6s';`);
      await exec('begin');
      await fund(15, 13, 'reserve', 15);
      const order = second
        .query(
          `select save_funded_tracker(state||'{"trades":[{"id":"order","amountUSDT":30,"usesStock":true}]}'::jsonb,
 write_generation,write_generation,10,updated_at) from tracker_snapshots where user_id=auth.uid()`,
        )
        .then(
          () => 'accepted',
          (e) => e.message,
        );
      await new Promise((resolve) => setTimeout(resolve, 160));
      assert.equal(await one(`select cardinality(pg_blocking_pids(${second.processID}))`), 1);
      await exec('commit');
      assert.match(await order, /Insufficient/);
      assert.equal(await stock(), 20);
      await exec('begin');
      await fund(16, 14, 'reserve', 50, null, 'cash:bank');
      const cash = second
        .query(
          `insert into cash_ledger(id,user_id,account_id,ts,type,direction,amount,currency)
 values('simultaneous',auth.uid(),'bank',1,'withdrawal','out',20,'QAR')`,
        )
        .then(
          () => 'accepted',
          (e) => e.message,
        );
      await new Promise((resolve) => setTimeout(resolve, 160));
      await exec('commit');
      assert.match(await cash, /Insufficient/);
      console.log('Two-session stock and cash races passed');
    } finally {
      await exec('rollback');
      await second.end();
    }
  }
  await exec(`set test.uid='${b}'`);
  await assert.rejects(status(), /Watch access/);
  await assert.rejects(fund(12, 13, 'reserve', 1));
  console.log('Funding checks passed');
  await exec('reset role');
  await migration('20261217150000');
  await migration('20261217160000');
  await migration('20261217170000');
  await migration('20261218120000');
  await exec(`insert into customer_merchant_connections values ('A','${b}','active','CUS-0001');
    insert into customer_profiles values ('${b}','Client','QA');
    set test.uid='${a}'; set role authenticated;`);
  const site = await one("select create_watch_location('Store','Dubai')");
  const deal = async (n, payload, rev) => {
    const result = await db.query('select record_watch_deal($1,$2,$3) id', [
      id(n),
      rev ?? (await status()).revision,
      JSON.stringify(payload),
    ]);
    return result.rows[0].id;
  };
  const book = () => one('select watch_deal_book()');
  const history = async (id) => (await book()).deals.find((d) => d.id === id);
  const buy = {
    action: 'buy',
    brand: 'Rolex',
    model: 'Test',
    party: 'Supplier',
    date: '2026-01-01',
    location: site,
    price: 20,
    currency: 'QAR',
    rate: 1,
    legs: [
      { source: 'stock', amount: 2, rate: 4 },
      { source: 'cash:bank', amount: 2, rate: 1, reference: 'wire01' },
      { source: 'stock', fee: true, amount: 0.25, rate: 4 },
    ],
  };
  await assert.rejects(
    fund(60, (await status()).revision, 'receive', 10, null, 'stock', 3.65),
    /Post through/,
  );
  const opening = (await status()).revision;
  await assert.rejects(
    deal(21, { ...buy, legs: [...buy.legs, { source: 'stock', amount: 1000, rate: 4, fee: true }] }),
    /Insufficient/,
  );
  assert.equal((await status()).revision, opening);
  assert.equal((await book()).deals.length, 0);
  const dir = () => one('select watch_directory()');
  const saveContact = async (entry) =>
    (await db.query('select save_watch_directory($1) id', [JSON.stringify(entry)])).rows[0].id;
  const supplier = await saveContact({ name: 'Supplier', kind: 'supplier', phone: '123' });
  const customer = await saveContact({ name: 'Client', kind: 'customer' });
  const location = await saveContact({
    name: 'Test office',
    city: 'Doha',
    location_type: 'store',
    kind: 'location',
  });
  const office = (await dir()).locations.find((l) => l.id === location);
  await saveContact({ ...office, kind: 'location', active: false });
  await assert.rejects(saveContact({ ...office, kind: 'location' }), /changed/);
  await assert.rejects(deal(22, { ...buy, contactId: customer }), /Contact changed/);
  assert.equal((await book()).deals.length, 0);
  assert.equal((await status()).revision, opening);
  buy.contactId = supplier;
  const purchase = await deal(22, buy);
  assert.equal((await dir()).links[purchase], supplier);
  const saved = (await dir()).contacts.find((c) => c.id === supplier);
  await saveContact({ ...saved, name: 'Renamed supplier' });
  await assert.rejects(saveContact(saved), /changed/);
  assert.equal((await dir()).links[purchase], supplier);
  delete buy.contactId;
  assert.equal(await deal(22, { ...buy, contactId: supplier }, opening), purchase);
  const bought = await history(purchase);
  assert.equal(bought.paid_qar, 10);
  assert.equal(bought.fee_qar, 1);
  const sale = {
    action: 'sell',
    watchId: bought.watch_id,
    party: 'Client',
    buyer: b,
    date: '2026-01-02',
    location: site,
    price: 8,
    currency: 'USDT',
    rate: 4,
    legs: [
      { source: 'cash:bank', amount: 12, rate: 1, reference: 'bank02', pending: true },
      { source: 'stock', amount: 1, rate: 4 },
    ],
  };
  await assert.rejects(deal(23, sale), /unavailable/);
  await deal(24, { action: 'deliver', dealId: purchase, version: bought.version, deliveryLocation: site });
  const sold = await deal(25, sale);
  const link = (contact) => db.query('select link_watch_contact($1,$2)', [sold, contact]);
  await assert.rejects(link(supplier), /Invalid deal/);
  await link(customer);
  assert.equal((await dir()).links[sold], customer);
  await assert.rejects(link(customer), /duplicate/);
  await assert.rejects(
    saveContact({ ...(await dir()).locations.find((l) => l.id === site), kind: 'location', active: false }),
    /still in use/,
  );
  await assert.rejects(deal(26, sale), /unavailable/);
  const initial = await history(sold);
  assert.equal(initial.paid_qar, 4);
  assert.equal(initial.profit_qar, null);
  const deliver = { action: 'deliver', dealId: sold, version: initial.version, deliveryLocation: site };
  await assert.rejects(deal(27, deliver), /Credit terms/);
  const pending = initial.payments.find((p) => p.status === 'pending');
  await deal(28, { action: 'clear', dealId: sold, version: 1, payment: pending.id });
  assert.equal((await history(sold)).paid_qar, 16);
  await assert.rejects(
    deal(29, {
      action: 'pay',
      dealId: sold,
      version: 2,
      legs: [{ amount: 2, source: 'cash:bank', rate: 1, reference: 'BANK02' }],
    }),
    /unique/,
  );
  await deal(30, {
    action: 'pay',
    dealId: sold,
    version: 2,
    legs: [{ amount: 4, source: 'stock', rate: 4 }],
  });
  await deal(31, { ...deliver, version: 3 });
  assert.equal((await history(sold)).profit_qar, 11);
  await deal(32, {
    action: 'pay',
    dealId: purchase,
    version: 2,
    legs: [{ amount: 2.5, source: 'stock', rate: 4 }],
  });
  assert.equal((await history(purchase)).paid_qar, 20);
  await exec(`set test.uid='${b}'`);
  await assert.rejects(dir(), /access/);
  await assert.rejects(saveContact({ name: 'No', kind: 'customer' }), /access/);
  const receipts = await one('select my_watch_receipts()');
  assert.equal(receipts[0].paid, 32);
  assert.equal(receipts[0].receipts.length, 3);
  assert.equal(receipts[0].cost_qar, undefined);
  assert.equal(receipts[0].fee_qar, undefined);
  assert.equal(receipts[0].profit_qar, undefined);
  assert.equal(receipts[0].receipts[0].source, undefined);
  await assert.rejects(book(), /access/);
  await assert.rejects(deal(33, buy, 0));
  await exec(`reset role;update customer_merchant_connections set status='inactive';set role authenticated;`);
  assert.deepEqual(await one('select my_watch_receipts()'), []);
  await exec(`set test.uid='${a}'`);
  const cashWatch = await one("select create_watch_item('Cash','Watch')");
  const cashHold = id(40);
  await one(
    `select watch_fund('${cashHold}',${(await status()).revision},'reserve','${cashWatch}','cash:till',50)`,
  );
  const cashBefore = await stock();
  const cashBuy = await deal(41, {
    ...buy,
    watchId: cashWatch,
    price: 50,
    delivered: true,
    deliveryLocation: site,
    legs: [{ source: 'cash:till', amount: 50, rate: 1, hold: cashHold }],
  });
  assert.equal((await history(cashBuy)).paid_qar, 50);
  assert.equal(await stock(), cashBefore);
  assert.equal((await status()).accounts.find((a) => a.source === 'cash:till').balance, 50);
  const creditSale = await deal(42, {
    ...sale,
    watchId: cashWatch,
    buyer: null,
    party: 'Walk-in',
    credit: 'Due in 7 days',
    currency: 'QAR',
    price: 80,
    rate: 1,
    delivered: true,
    deliveryLocation: site,
    legs: [
      { source: 'cash:till', amount: 5, rate: 1, fee: true },
      { source: 'cash:bank', amount: 80, rate: 1, pending: true, reference: 'wire-credit' },
    ],
  });
  assert.equal((await history(creditSale)).profit_qar, 25);
  const creditPending = (await history(creditSale)).payments.find((p) => p.status === 'pending');
  await deal(43, { action: 'cancel', payment: creditPending.id, dealId: creditSale, version: 1 });
  await deal(44, {
    action: 'pay',
    dealId: creditSale,
    version: 2,
    legs: [{ source: 'cash:till', amount: 80, rate: 1 }],
  });
  assert.equal((await history(creditSale)).paid_qar, 80);
  assert.equal((await history(creditSale)).profit_qar, 25);
  assert.equal((await status()).accounts.find((a) => a.source === 'cash:till').balance, 125);
  await assert.rejects(one(`select transfer_watch_custody('${cashWatch}','${site}')`), /outside inventory/);
  if (pg) {
    const second = new pg.Client(config);
    await second.connect();
    try {
      await second.query(`set role authenticated;set test.uid='${a}';set statement_timeout='6s';`);
      const another = await one("select create_watch_item('Race','Test')");
      const offer = { ...sale, watchId: another, buyer: null, party: 'One', openingCost: 15, legs: [] };
      const revision = (await status()).revision;
      await exec('begin');
      await deal(52, offer, revision);
      const competing = second
        .query('select record_watch_deal($1,$2,$3)', [
          id(53),
          revision,
          JSON.stringify({ ...offer, party: 'Two' }),
        ])
        .then(
          () => 'accepted',
          (e) => e.message,
        );
      await new Promise((resolve) => setTimeout(resolve, 160));
      assert.equal(await one(`select cardinality(pg_blocking_pids(${second.processID}))`), 1);
      await exec('commit');
      assert.match(await competing, /unavailable/);
      assert.equal((await book()).deals.filter((d) => d.watch_id === another).length, 1);
      console.log('Two-session double sale rejected');
    } finally {
      await exec('rollback');
      await second.end();
    }
  }
  console.log('Watch deals passed');
  const agreement = async (n, payload, rev) =>
    (
      await db.query('select watch_agreement($1,$2,$3) id', [
        id(n),
        rev ?? (await status()).revision,
        JSON.stringify(payload),
      ])
    ).rows[0].id;
  const ship = async (n, payload) =>
    (await db.query('select watch_ship($1,$2) id', [id(n), JSON.stringify(payload)])).rows[0].id;
  const doha = await one("select create_watch_location('Doha vault','Doha')");
  const hk = await one("select create_watch_location('Hong Kong vault','Hong Kong')");
  const register = () => one(`select create_watch_item('Outgoing','Model',p_location_id=>'${site}')`);
  const outgoing = await register();
  const terms = {
    action: 'swap',
    outgoing: {
      ...sale,
      buyer: null,
      watchId: outgoing,
      openingCost: 10000,
      price: 12000,
      rate: 1,
      currency: 'QAR',
    },
    incoming: { ...buy, date: sale.date, location: doha, price: 14000, model: 'New' },
    legs: [],
  };
  const before = (await status()).revision;
  await assert.rejects(
    agreement(68, { ...terms, incoming: { ...terms.incoming, date: buy.date } }),
    /dates must match/,
  );
  const soldSide = await agreement(70, terms);
  const peer = async (saleId) =>
    (await book()).deals.find((d) => d.exchange_id === saleId && d.side === 'buy');
  const incoming = await peer(id(70));
  assert.equal((await history(soldSide)).paid_qar, 12000);
  assert.equal(incoming.total_qar - incoming.paid_qar, 2000);
  assert.equal((await status()).revision, before);
  assert.equal(await agreement(70, terms), soldSide);
  await assert.rejects(
    deal(71, {
      action: 'pay',
      dealId: incoming.id,
      version: 1,
      legs: [{ source: 'cash:till', amount: 2001, rate: 1 }],
    }),
    /exceed/,
  );
  await deal(72, { action: 'deliver', dealId: soldSide, version: 1, deliveryLocation: site });
  assert.equal((await history(soldSide)).profit_qar, 2000);
  await agreement(73, { action: 'fail', dealId: incoming.id, version: 1, reason: 'Courier missed pickup' });
  assert.equal((await history(incoming.id)).delivered_at, null);
  assert.equal((await history(incoming.id)).failure_reason, 'Courier missed pickup');
  await deal(74, { action: 'deliver', dealId: incoming.id, version: 2, deliveryLocation: doha });
  const dispatch = {
    action: 'dispatch',
    watchId: incoming.watch_id,
    origin: doha,
    destination: hk,
    courier: 'Courier',
    tracking: 'DOH-HKG',
  };
  const trip = await ship(75, dispatch);
  assert.equal(await ship(75, dispatch), trip);
  await assert.rejects(ship(76, dispatch), /custody/);
  await assert.rejects(
    one(`select transfer_watch_custody('${incoming.watch_id}','${site}')`),
    /outside inventory/,
  );
  await assert.rejects(
    deal(77, { ...sale, buyer: null, watchId: incoming.watch_id, legs: [] }),
    /unavailable/,
  );
  const unwind = {
    action: 'return',
    reviewed: true,
    dealId: soldSide,
    version: 2,
    peerVersion: 3,
    reason: 'Agreed return',
    locations: { [soldSide]: site, [incoming.id]: hk },
  };
  await assert.rejects(agreement(78, unwind), /shipment/);
  await ship(79, { action: 'received', shipmentId: trip, watchId: incoming.watch_id });
  assert.equal((await status()).revision, before);
  await agreement(80, unwind);
  assert.equal((await history(soldSide)).profit_qar, null);
  assert.ok((await history(incoming.id)).reversed_at);
  await assert.rejects(agreement(81, unwind), /Review/);
  const equal = { ...terms, incoming: { ...terms.incoming, price: 12000 } };
  const equalSale = await agreement(82, equal);
  assert.equal((await peer(id(82))).paid_qar, 12000);
  assert.equal((await status()).revision, before);
  await agreement(83, { ...unwind, dealId: equalSale, version: 1, peerVersion: 1 });
  const money = async (src) => (await status()).accounts.find((a) => a.source === src).balance;
  const cashStart = await money('cash:till'),
    stockStart = await money('stock');
  const cashIn = await agreement(84, {
    ...terms,
    incoming: { ...terms.incoming, price: 11950 },
    legs: [{ source: 'cash:till', amount: 50, rate: 1 }],
  });
  assert.equal(await money('cash:till'), cashStart + 50);
  await agreement(85, { ...unwind, dealId: cashIn, version: 2, peerVersion: 1 });
  assert.equal(await money('cash:till'), cashStart);
  const mixedSwap = {
    ...terms,
    incoming: { ...terms.incoming, price: 12010 },
    legs: [
      { source: 'stock', amount: 1, rate: 4 },
      { source: 'cash:till', amount: 6, rate: 1 },
    ],
  };
  const mixedSale = await agreement(86, mixedSwap);
  assert.equal(await money('cash:till'), cashStart - 6);
  assert.equal(await money('stock'), stockStart - 1);
  assert.equal((await peer(id(86))).paid_qar, 12010);
  await deal(87, { action: 'deliver', dealId: mixedSale, version: 1, deliveryLocation: site });
  await agreement(88, {
    action: 'fail',
    dealId: (await peer(id(86))).id,
    version: 2,
    reason: 'Not received',
  });
  await agreement(89, {
    ...unwind,
    dealId: mixedSale,
    version: 2,
    peerVersion: 3,
    locations: { [mixedSale]: site },
  });
  assert.equal(await money('cash:till'), cashStart);
  assert.equal(await money('stock'), stockStart);
  const linkedSale = await agreement(90, { ...terms, action: 'linked' });
  assert.equal((await history(linkedSale)).paid_qar, 0);
  assert.equal((await peer(id(90))).paid_qar, 0);
  const trip2 = await ship(91, {
    ...dispatch,
    origin: site,
    watchId: outgoing,
    fee: 2,
    source: 'cash:till',
    rate: 1,
    revision: (await status()).revision,
  });
  await ship(92, { watchId: outgoing, shipmentId: trip2, action: 'returned', note: 'Recipient unavailable' });
  assert.equal(await money('cash:till'), cashStart - 2);
  await agreement(93, { ...unwind, dealId: linkedSale, version: 1 });
  assert.equal((await peer(id(90))).reversed_at, null);
  await exec(`set test.uid='${b}'`);
  await assert.rejects(ship(94, dispatch), /access/);
  await assert.rejects(agreement(95, terms, 1));
  await exec(`set test.uid='${a}'`);
  // A previously settled sale cannot refund funds reserved elsewhere.
  const refundSale = {
    action: 'return',
    reviewed: true,
    dealId: creditSale,
    version: 3,
    reason: 'Customer returned watch',
    locations: { [creditSale]: site },
  };
  await one(
    `select watch_fund('${id(100)}',${(await status()).revision},'reserve','${outgoing}','cash:till',90)`,
  );
  await assert.rejects(agreement(101, refundSale), /Insufficient/);
  assert.equal((await history(creditSale)).reversed_at, null);
  assert.equal((await history(creditSale)).profit_qar, 25);
  await assert.rejects(one(`select transfer_watch_custody('${cashWatch}','${doha}')`), /outside inventory/);
  await one(
    `select watch_fund('${id(102)}',${(await status()).revision},'release','${outgoing}','cash:till',90,'${id(100)}')`,
  );
  await agreement(103, refundSale);
  assert.equal(await agreement(103, refundSale), creditSale);
  assert.equal(await money('cash:till'), cashStart - 82);
  await one(`select transfer_watch_custody('${cashWatch}','${doha}')`);
  const resale = await deal(104, { ...sale, buyer: null, watchId: cashWatch, legs: [] });
  assert.equal((await history(resale)).cost_qar, 50);
  await assert.rejects(agreement(105, { ...refundSale, dealId: cashBuy, version: 1 }), /subsequent sale/);
  // The Dubai/Doha example at an illustrative 3.65 QAR per USDT.
  const start = await money('stock');
  await one(`select save_funded_tracker(jsonb_set(state,'{batches}',(state->'batches')||'[{"id":"extra","initialUSDT":20000,"buyPriceQAR":3.65}]'::jsonb),
    write_generation,write_generation,watch_stock_quantity(state)+20000,updated_at) from tracker_snapshots where user_id=auth.uid()`);
  const aDeal = await deal(110, {
    ...buy,
    brand: 'A',
    currency: 'USDT',
    price: 10000,
    rate: 3.65,
    delivered: true,
    deliveryLocation: site,
    legs: [{ source: 'stock', amount: 10000, rate: 3.65 }],
  });
  const example = {
    action: 'swap',
    outgoing: {
      ...terms.outgoing,
      watchId: (await history(aDeal)).watch_id,
      currency: 'USDT',
      price: 12000,
      rate: 3.65,
    },
    incoming: { ...terms.incoming, brand: 'B', price: 14000, currency: 'USDT', rate: 3.65 },
    legs: [{ source: 'stock', amount: 2000, rate: 3.65 }],
  };
  const aSale = await agreement(111, example);
  assert.equal(await money('stock'), start + 8000);
  const bDeal = await peer(id(111));
  assert.equal(bDeal.paid_qar, 51100);
  assert.equal(bDeal.trade_in_qar, 43800);
  assert.equal((await history(aSale)).profit_qar, null);
  await deal(112, { action: 'deliver', dealId: bDeal.id, version: bDeal.version, deliveryLocation: doha });
  await deal(113, { action: 'deliver', dealId: aSale, version: 1, deliveryLocation: site });
  assert.equal((await history(aSale)).profit_qar, 7300);
  assert.equal(await money('stock'), start + 8000);
  console.log('Dubai/Doha and refund rollback passed');
  const check = () => one('select watch_reconciliation()');
  const report = await check();
  assert.deepEqual(report.custody, []);
  assert.deepEqual(report.deals, []);
  assert.equal(report.journalGap, false);
  assert.ok(
    report.accounts.every((r) => r.journal === r.balance && r.balance === r.tracker && r.held === r.reserved),
  );
  assert.equal(
    report.margin,
    (await book()).deals.reduce((sum, d) => sum + (d.profit_qar ?? 0), 0),
  );
  await exec(
    "reset role; begin; update watch_funding_accounts set balance=balance+1 where source='stock';set role authenticated",
  );
  assert.ok((await check()).accounts.some((a) => a.balance !== a.tracker));
  await exec(
    "rollback;reset role;update customer_merchant_connections set status='active';set role authenticated",
  );
  const path = a + '/' + bought.watch_id + '/proof.pdf';
  const doc = await one(
    `select create_watch_document('${bought.watch_id}','appraisal','Proof','Issuer',null,'${path}','proof.pdf','application/pdf',1,'internal')`,
  );
  const share = await one(`select grant_watch_document_share('${doc}','${b}')`);
  const other = id(888);
  await exec(`reset role;
insert into auth.users values ('${other}');
insert into profiles values ('${other}','approved','customer');
insert into customer_merchant_connections values ('A','${other}','active','other');
insert into storage.objects values ('${path}','watch-documents');
alter table storage.objects enable row level security;
grant select on storage.objects, watch_documents to authenticated;
set role authenticated;set test.uid='${other}'`);
  const access = () => one(`select exists(select from storage.objects where name='${path}')`);
  const docs = () => one('select count(*) from list_shared_watch_documents()');
  assert.equal(await docs(), 0);
  assert.equal(await access(), false);
  assert.deepEqual(await one('select my_watch_receipts()'), []);
  await exec(`set test.uid='${b}'`);
  await assert.rejects(check(), /Dealer access/);
  assert.equal(await docs(), 1);
  assert.equal(await one('select count(*) from watch_documents'), 0);
  assert.equal(await one('select notes from list_shared_watch_documents()'), null);
  assert.equal(await access(), true);
  await exec("reset role;update customer_merchant_connections set status='inactive';set role authenticated");
  assert.equal(await docs(), 0);
  assert.equal(await access(), false);
  await exec(
    `reset role;update customer_merchant_connections set status='active';set role authenticated;set test.uid='${a}';select revoke_watch_document_share('${share}');set test.uid='${b}'`,
  );
  assert.equal(await docs(), 0);
  assert.equal(await access(), false);
  assert.equal((await one('select my_watch_receipts()')).length, 1);
  console.log('Reconciliation and document access passed');
  // USDT received in Tracker appears on the connected login before the watch order.
  await exec(`set test.uid='${a}'`);
  await one(`select save_funded_tracker(jsonb_set(state,'{batches}',(state->'batches')||
    jsonb_build_array(jsonb_build_object('id','portal-opening','initialUSDT',70000-watch_stock_quantity(state),'buyPriceQAR',3.65))),
    write_generation,write_generation,70000,updated_at) from tracker_snapshots where user_id=auth.uid()`);
  await exec(bind);
  const startBalances = await shared();
  assert.equal(startBalances.usdt, await money('stock'));
  assert.ok((await book()).bankSources.includes('cash:bank'));
  const purchaseFor = (n, source, qty, rate = 1) =>
    deal(n, {
      ...buy,
      model: 'Portal ' + n,
      price: qty * rate,
      legs: [{ source, amount: qty, rate, reference: 'portal' + n }],
    });
  assert.equal(startBalances.usdt, 70000);
  const operatorBuy = await purchaseFor(901, 'stock', 40000, 3.65);
  assert.equal((await shared()).usdt, 30000);
  assert.equal((await shared()).qar, startBalances.qar);
  await purchaseFor(902, 'cash:till', 1);
  await purchaseFor(903, 'cash:bank', 2);
  const endBalances = await shared();
  assert.equal(endBalances.usdt, 30000);
  for (const [account, delta] of [
    ['bank', 2],
    ['till', 1],
  ]) {
    const bal = (x) => x.accounts.find((row) => row.id === account).amount;
    assert.equal(bal(endBalances), bal(startBalances) - delta);
  }
  assert.deepEqual((await check()).deals, []);
  await exec(`set test.uid='${a}'`);
  assert.equal(await money('stock'), endBalances.usdt);
  assert.equal(await money('cash:bank'), endBalances.accounts.find((a) => a.id === 'bank').amount);
  assert.equal(await money('cash:till'), endBalances.accounts.find((a) => a.id === 'till').amount);
  await exec('reset role');
  assert.equal(
    await one("select actor from watch_funding_events where merchant_id='A' order by revision desc limit 1"),
    operator,
  );
  await exec('set role authenticated');
  assert.equal(
    Number(await one('select watch_stock_quantity(state) from tracker_snapshots where user_id=auth.uid()')),
    endBalances.usdt,
  );
  assert.equal(await one('select my_watch_login()'), operator);
  await exec(`set test.uid='${operator}'`);
  assert.equal((await dir()).links[sold], customer);
  const targetWatch = await history(operatorBuy);
  await deal(905, {
    action: 'deliver',
    dealId: operatorBuy,
    version: targetWatch.version,
    deliveryLocation: site,
  });
  const saleId = await deal(906, {
    ...sale,
    watchId: targetWatch.watch_id,
    price: 42000,
    rate: 3.65,
    credit: 'Balance on bank clearance',
    delivered: true,
    deliveryLocation: site,
    legs: [
      { source: 'stock', amount: 40000, rate: 3.65 },
      { source: 'cash:till', amount: 300, rate: 1 },
      { source: 'cash:bank', amount: 7000, rate: 1, reference: 'watch-sale-transfer', pending: true },
    ],
  });
  const saleRecord = await history(saleId);
  assert.equal(saleRecord.profit_qar, 7300);
  assert.equal((await shared()).usdt, 70000);
  assert.equal((await shared()).qar, endBalances.qar + 300);
  await deal(907, {
    action: 'clear',
    dealId: saleId,
    version: saleRecord.version,
    payment: saleRecord.payments.find((p) => p.status === 'pending').id,
  });
  const cleared = await shared();
  assert.equal(cleared.qar, endBalances.qar + 7300);
  assert.equal(cleared.usdt, 70000);
  assert.deepEqual((await check()).deals, []);
  await exec(`set test.uid='${a}'`);
  assert.equal(await money('stock'), 70000);
  assert.equal(await money('cash:bank'), cleared.accounts.find((row) => row.id === 'bank').amount);
  assert.equal(await money('cash:till'), cleared.accounts.find((row) => row.id === 'till').amount);
  console.log('Connected 70,000 to 30,000 stock, resale and bank clearance passed');
  await exec(`set test.uid='${operator}'`);
  await assert.rejects(one(`select revoke_watch_login('${operator}')`), /unavailable/);
  await exec(`set test.uid='${a}';select revoke_watch_login('${operator}');reset role;
    update customer_merchant_connections set status='active' where customer_user_id='${operator}';
    set role authenticated;set test.uid='${operator}'`);
  await assert.rejects(shared(), /login required/);
  await assert.rejects(status(), /Watch access/);
  await assert.rejects(deal(904, buy, 0));
  await assert.rejects(dir(), /access/);
  console.log('Connected operator opening, USDT, cash, bank and revocation passed');
  console.log('Trade-ins, returns and custody passed');
} finally {
  await db.close();
}
