# Luxury Watches funding pilot

The migration 20261217140000_watch_funding.sql depends on the Phase 1 watch migrations. It leaves every business unenrolled. No live financial data is needed for the tests.

## One connected Luxury Watches customer login

The USDT merchant remains the funding owner. In Orders → Customers create a customer record for the owner, choose Create Portal Login and select Luxury Watches. Use a separate username and password controlled only by the owner. The default Standard USDT customer choice does not authorize watch operations. The same merchant cannot have two active watch logins.

Sign in with the new customer credentials. The customer home route opens /c/watches with Inventory, Trading and Shipping. There is no merchant-side watch dashboard. Ordinary buyers with linked sales or shared documents can see their own records under Watch receipts on their existing customer home page.

The login creator writes a private grant tied to the exact customer connection, customer key and merchant operator. The merchant's Customers list identifies the login and offers Disconnect. Blocking, deleting or reassigning that connection removes the grant. Reopening an ordinary connection cannot recreate it. The grant controls watch access. The independent funding pilot flag still controls financial posting. Resolve outstanding reservations before disconnecting or arrange recovery through a replacement watch login.

Apply the revised, previously undeployed watch migrations in timestamp order in an isolated database before deploying admin-create-customer-login and the UI. Do not replay these migration files over a previously enrolled database. If an older pilot schema exists, prepare a forward migration first.

## Scope and rollout

- Use a single-operator test merchant with an existing synced Tracker snapshot. Verify that every active non-custody fiat cash, bank and vault account belongs to the business. The customer wallet and merchant Cash use the same user-scoped cash tables. Do not enable this pilot for a login mixing personal and business accounts.
- Only a database administrator can set watch_workspaces.funding_pilot to true for an eligible merchant. Keep it false for all other businesses. Confirm that all clients have the new version and finish outstanding syncs first.
- In the connected Luxury Watches customer login, open Trading and expand Reconcile opening balances. Check the USDT figure against Stock and each currency against Cash. Confirm once. Enrolment briefly takes write locks on the membership, Tracker and cash tables with NOWAIT. If busy, retry later. Existing inventory remains unchanged and receives no retroactive charge. Historical costs remain unknown.
- The pilot includes FIFO stock and active non-custody fiat accounts at opening. A separate USDT cash row does not create additional stock. The journal requires nonnegative balances and exact opening amounts. Check for incomplete ledgers on older clients and reconcile any discrepancy before testing.
- Enrolment fixes the operator, enrolled account structure and existing cash amounts. Corrections require offsetting entries. Snapshot replacement, clear, old-client stock writes, ledger amount edits and deletions are blocked. Cash writes outside the normal combined Tracker commit remain individually guarded. New accounts are not enrolled automatically. A changed account set blocks new holds in the UI.
- Disable funding_pilot to pause new watch operations. Existing holds can still be released by an authorized dealer. The journal and write guards remain active. This is not an unenrolment switch. Full removal requires a reviewed migration after all holds have been resolved.

## Posting and recovery

The watch_fund RPC accepts a stable operation UUID and expected revision. It only reserves and releases funds after the Phase 3 migration. Use record_watch_deal to post a payment or receipt. A purchase can use an entire existing hold once. USDT receipts require a QAR price. Retry with the same operation ID and payload after an uncertain response. Read watch_funding_status before submitting another intent. No payment provider or exchange transfer is initiated.

The journal, stock snapshot RPC or cash ledger entry, and reservation change commit in one PostgreSQL transaction. For stock, watchFundingCursor is the latest projected journal revision. A full cloud reload restores movements by stable watch-prefixed ID. Cash entries use that same prefix. There is no separate queue to drain. The dashboard shows holds separately from on-hand stock. If totals diverge, pause new operations and compare the funding accounts, ordered events, snapshot and cash ledger. Never edit the snapshot JSON by hand.

## Phase 3 purchases and sales

Apply 20261217150000_watch_deals.sql after the funding migration. The same single-operator pilot controls financial posting. Add at least one inventory location. Under Purchases & sales, select Buy watch to register a new watch or use a registered item without a prior deal. Physical receipt can follow payment. Only received stock can be sold. Supply a verified opening cost in QAR when selling older inventory without a recorded purchase.

- Enter the agreed currency and its QAR rate. Each payment records its own rate and amount. QAR totals are rounded per leg. Fees are separate paid expenses. Record them at deal creation. The UI records transactions and does not initiate money transfers.
- A pending bank payment needs a reference. It stays unpaid until confirmed and does not reserve funds. Clear or void it from deal history. Other payments can be recorded as installments. A cleared payment cannot be voided in this version. References are unique within the watch ledger, independent of external bank and exchange imports.
- A confirmed sale prevents a second sale. Handover with an outstanding balance requires credit terms entered at sale creation. Realized margin is agreed QAR proceeds less acquisition cost and direct selling fees. It is recognized once at handover. FX differences and USDT FIFO costs are separate from watch margin.
- Choose an active portal connection for a private buyer receipt. Walk-in sales remain unlinked. Receipts exclude fees, profit, source accounts and custody details. Find the watch under Sold to share documents separately.
- For Phase 3 alone, an inventory item supports one purchase and one sale. The next migration adds exchanges and full returns.

## Phase 4 exchanges, shipments and returns

Apply 20261217160000_watch_exchanges.sql after the deals migration. It preserves prior deals and payments. The financial pilot remains off by default. Stock custody can be tracked without enabling financial posting.

1. In Purchases & sales, choose Swap watches. Select an outgoing watch, enter the incoming watch and choose both locations. Enter both agreed values in the same currency and the agreed QAR rate. The smaller value becomes trade-in credit on both sides. Only the difference can be paid. Add cleared payments now or use Add payment later for installments and pending bank transfers.
2. For unrelated parties choose Separate buyer and supplier. The linked deals retain their full balances. No automatic netting or money movement occurs. Use the agreement number in history to isolate both records.
3. Confirm delivery and receipt separately in either order. The outgoing margin is realized at handover. A missed handover leaves the other side and the payments intact. Record the failure, then retry handover or review the return. A failed handover does not itself initiate a refund.
4. In Shipments, choose Dispatch watch for an in-stock item with a current custodian. Record destination, courier, tracking number and local dispatch time. Blank dates use server time. A shipment removes the watch from available stock until confirmed received or physically returned to origin. Returning a parcel does not reverse a trade. Optional paid shipping charges are separate journal expenses and are excluded from watch margin.
5. Use Return or Cancel deal to review compensation. A same-party exchange reverses both sides together. Separate linked agreements can be corrected independently. Resolve pending transfers, outstanding purchase holds, active shipments and downstream sales first. Confirm where each delivered watch was physically returned and check each original account. A full return uses new compensating entries at the original payment amounts. It does not rewrite historical FIFO allocations. Returned USDT creates a new layer at its recorded rate. Refunded USDT leaves at current FIFO cost. Prior fees and shipping expenses are not automatically refunded. No external money is sent.
6. The buyer sees the correction on the original receipt. Returned sales can be resold, and supplier returns close the acquisition. Partial returns, automatic courier tracking and automated buybacks are outside this pilot.

The Dubai–Doha test uses an illustrative rate of 3.65 QAR per USDT. A dealer buys a watch for 10,000 USDT in Dubai, then trades it at 12,000 USDT for a 14,000 USDT watch in Doha. Only 2,000 USDT leaves stock. At outgoing handover the realized margin is 7,300 QAR. Receiving the incoming watch makes its 51,100 QAR cost visible in inventory.

## Repeatable isolated tests

Run from the worktree root. The login test uses simulated auth and database responses and never contacts a merchant account. The example uses a temporary directory to keep test dependencies outside the app. For the two-session run, install PostgreSQL binaries with initdb and pg_ctl on PATH. The test starts a disposable localhost cluster on port 59472, uses a generated password, and shuts it down. It leaves the test data directory under the system temporary directory for inspection.

~~~powershell
deno run --no-lock --allow-env --allow-read scripts/watch-connected-login-test.mjs
$test = Join-Path $env:TEMP 'watch-funding-tests'
npm install --prefix $test @electric-sql/pglite pg
Copy-Item scripts/watch-funding-*.mjs $test
node "$test/watch-funding-test.mjs"
node "$test/watch-funding-test.mjs" --race
~~~

The fixtures create a minimal auth and storage schema, then load the repository cash, snapshot and watch migrations. They do not simulate the full hosted Supabase installation. Verify the full migration chain in staging before any production rollout.

## Phase 5 buyer history and daily pilot checks

Apply 20261217170000_watch_reporting.sql after the exchange migration in staging. Use one enrolled test merchant and two separate approved buyer logins. Leave other merchants disabled.

1. Link a sale to the first buyer. On the buyer’s /c/home page, expand Watch receipts and verify the merchant selector, search, original currency, credit, payment reference and handover in both languages at phone width. Compare the monthly PDF and Excel closing balance with the next opening. Check a late payment and a later return. The second buyer should see none of this sale or its files.
2. Share a certificate and an appraisal. Check that internal notes stay private. Disconnect the buyer and verify that receipts, document listings and new signed downloads disappear. Reconnect, revoke one share and verify that the receipt remains. Existing signed links expire after five minutes. Previously downloaded files cannot be recalled. Explicit legacy shares remain available to prior order customers without a connection record or a watch sale for that item.
3. At the same time each day, refresh Reconciliation in Purchases & sales. Record the merchant, check time and revision, each native balance and hold, journal values, independent Stock and Cash figures, open shipments, missing locations and realized QAR margin. Compare physical serials and courier confirmations with custody history. Export the monthly margin report and check the change since the previous close against that day's deliveries and returns. Keep the record outside the app. The panel is a current check and does not retain daily snapshots.
4. Refresh once after pending syncs finish. If any discrepancy persists, pause trading, disable funding_pilot, preserve the revision and affected IDs and investigate the source records. Alerts do not repair entries or impose a new database lock. Resume only after the operator reconciles the difference. Review results before enrolling anyone else.

Statements use QAR and Qatar calendar days (UTC+3). Purchases and trade credit use agreement dates. Payments use clearance timestamps. Returns reverse consideration and reflect refunded payments on the return date. The dealer report uses the original sale city and recognizes margin at handover with an offset on return. It follows the deal book's margin definition. Separate shipment expenses, unrecovered fees on reversed deals and FIFO gains are outside this measure.
