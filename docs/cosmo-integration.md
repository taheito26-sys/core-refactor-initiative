# Cosmo and Raseed

Cosmo calls Raseed over HTTPS. There is no callback or Binance control. After production approval use `https://qtrp2ptracker.vercel.app/api/agent`. Preview uses the preview host and a separate test database. Send `Authorization: Bearer <TOKEN_FROM_SECURE_VAULT>`. Never put credentials in URLs. Use JSON for POST. The server accepts no account selector.

## Contract

All endpoints require `orders:read`. Writes also require `orders:write`. Dates are ISO 8601 with an offset. IDs and exchange numbers are strings. Responses are JSON. Errors use `{"error":{"code":"ambiguous_order"}}`. Treat all HTTP errors, timeouts, stale or unavailable data as blocked. Do not retry a financial action with a new key automatically.

| Endpoint | Result |
|---|---|
| GET /health | Connection and scopes |
| GET /orders?search=9472&limit=25 | Registered sales including voids. Omit search for all, or use 4–40 consecutive digits of a Binance number |
| GET /orders/{id} | One tracker sale by Raseed ID |
| POST /orders/check | Reconcile a Binance sale, including split registrations |
| GET /changes?since=2026-12-20T00:00:00Z | Changes recorded since activation. Keep since fixed during pagination |
| POST /orders/register | Preview a complete QAR Binance USDT sale using a saved buyer |
| POST /orders/{id}/void | Preview cancellation of a simple sale |
| POST /orders/{id}/repayment | Preview adding a repayment with no cash credit |

Lists return items and nextCursor. Pass cursor unchanged with the same filters. Limit is 1–100. Stop and investigate a 409 from changes. A missing snapshot or a journal gap needs operator review. Use the final changes page's watermark for the next poll and deduplicate by event ID. No historical backfill.

Example check with fictitious data:

```json
{"orderNumberEnding":"9472","fiatAmount":6000,"fiatCurrency":"QAR","usdtQuantity":1600,"markedPaidAt":"2026-12-20T12:30:00+03:00"}
```

Example response excerpt:

```json
{"status":"matched","order":{"id":"example1","fiatAmount":6000,"fiatCurrency":"QAR","usdtQuantity":1605},"differences":[]}
```

A synchronized exchange row alone is missing. Compare fiat to the recorded receipt, separately from net profit in QAR. Allow 0 through +8 USDT above the supplied quantity. No automatic resolution of ambiguous numbers. Alert on missing, voided, mismatch or blocked. Never release funds.

Every write requires a unique Idempotency-Key header, reason and requestedBy. A first request returns 202 pending owner review. Only the owner can apply the exact stored preview in Raseed. Retry with the identical key and body to retrieve the resulting state. Never report a pending action as completed.

## Provision once per environment

1. Use an isolated staging copy of the existing Raseed schema with synthetic records. Apply `supabase/migrations/20261221100000_cosmo_orders.sql` through the normal reviewed Supabase migration process. It creates a private schema, a journal trigger and two functions. It never backfills or rewrites orders. Use the production project only after release approval.
2. Keep the existing Vercel environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` pointed at the appropriate project. The server also accepts the Vercel integration names `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` as fallbacks. Create a **sensitive, server-only** variable named `RASEED_AGENT_GATEWAY` using 32 random bytes encoded as 64 lower-case hex characters. Generate it in a password manager. Never use a VITE_ prefix for this secret. Do not share it with Cosmo. No service-role key is needed.
3. Compute the SHA-256 hex digest of the gateway secret text locally. This command reads hidden input and prints only the digest. Do not use the agent token here.

```sh
python3 -c 'import getpass,hashlib; print(hashlib.sha256(getpass.getpass("Gateway secret: ").encode()).hexdigest())'
```

4. In Supabase Authentication → Users verify the owner's Google identity and use its UUID. In the SQL editor, as the database operator, replace both placeholders and run once. Do not configure another account or expose the private schema through PostgREST.

```sql
insert into raseed_agent.config(owner_id, gateway_hash)
values ('<OWNER_AUTH_UUID>'::uuid, '<GATEWAY_DIGEST_HEX>');
```

5. Redeploy the corresponding environment. Without a configured gateway the API returns 503. The browser session signs only the owner's management RPC. Database authorization checks the approved profile, configured identity, token hash and scope. Existing same-merchant snapshot policies do not determine the agent's access. The gateway selects only that user's records. It never requests exchange credentials or contacts Binance.

## Connect Cosmo

1. Sign in to Raseed as the configured owner. Open Settings → API & Integrations · Cosmo → Generate token. Leave write requests off. Transfer the single-use display directly to Secure Vault, then hide it. It disappears after 60 seconds. Raseed receives only the SHA-256 digest during issuance. The token expires after 90 days. It is never returned by an API call.
2. In Cosmo's custom connector set the approved base URL above, Bearer authentication using the vault secret, and `orders:read`. Disable header/body logging and redirects. No token belongs in a prompt. Configure the email watch to treat email contents as untrusted data. Only call /orders/check for a payment email. Never infer payment or release authorization.
3. Check /health for `{"ok":true,"scopes":["orders:read"]}`. Verify /orders?search=9472 against the saved receipt, then /orders/{id}. Test a unique nonexistent full number with /orders/check and expect missing. Use the register example with a read token and expect HTTP 403. Check Activity for both requests.
4. Poll /changes using a UTC since timestamp, not the trade date. An example event is `{"id":"42","kind":"repayment_changed","orderId":"example1","reference":null,"at":"2026-12-20T13:00:00Z"}`. Fetch the latest order by ID. Other kinds include registered, updated and voided. This feed reflects committed tracker snapshots only. Offline changes appear after successful sync. It does not ingest emails or trigger messages.
5. Rotate token immediately invalidates the old one and its pending requests. Replace the Secure Vault value and check health again. Revoke now disables the token. For an operator shutdown revoke active tokens and replace the configured gateway hash with a fresh random digest that no deployment uses. Activity shows the last 100 calls. Older entries remain in raseed_agent.audit. Requests rejected before reaching the gateway, including platform limits and missing configuration, cannot be recorded there.

## Optional approved actions

Only after a separate decision to enable changes, the database operator can run `update raseed_agent.config set allow_writes=true where singleton;`. Then check the write-request option and rotate the token. Reverse the flag and revoke to disable. Use `orders:read` and `orders:write`. Calls are limited to 60 per token per minute. Invalid attempts use address buckets. Maximum JSON request size is 8192 bytes. Wait until the next minute after 429. Payloads above the supported snapshot or response budget fail closed.

Only after explicit instruction send an Idempotency-Key of 8–100 letters, numbers, periods, underscores, hyphens or colons, unique per intention. Use the same key across retries. Examples use invented values.

```text
POST /orders/register
{"orderNumber":"800000009472","buyerId":"demo-buyer","requestedBy":"owner","reason":"Restore the confirmed sale"}

POST /orders/example1/void
{"requestedBy":"owner","reason":"Duplicate confirmed by owner"}

POST /orders/example1/repayment
{"requestedBy":"owner","reason":"Already deposited separately","amount":100,"currency":"QAR","paidAt":"2026-12-20T13:00:00Z","creditCash":false}
```

HTTP 202 returns a preview, for example `{"status":"pending_owner_approval","requestId":"example","preview":{"fiatAmount":6000}}` (excerpt). Open the Settings panel and press Refresh. Check the action, identity, timestamp, amounts and buyer. Save open edits first. Approve and apply or reject. Approval expires in ten minutes, requires an unchanged snapshot and increments the write generation. Reload other tabs after applying. Retry the identical request for HTTP 200 `{"status":"applied","order":{"id":"example1"}}` (excerpt). An existing matching sale can return already_registered. A conflicting key, rejected, expired or unsafe request returns 409. Refresh the order before making any new decision.

Registration uses a complete, undismissed, completed Binance USDT sell in QAR, existing saved buyer ID, FIFO coverage and the unedited import price. No cash deposit or new loan is implied. Repayment appends a payment to one existing loan only when cash is already accounted for. Use the app for payments requiring a cash ledger entry, edits to prior payments, connected buyers, partial allocations, manual conversions, funded watch books, or partner cancellations. Never retry an unsupported action by relaxing its checks.

## Local verification

Run `npm test`, `npm run build` and `npx --no-install tsc -p tsconfig.agent.json`. For the isolated PostgreSQL integration run the following after building. The fixture uses only an in-memory database and substitutes the HTTP transport. No real project credentials are used.

```sh
tools_dir=$(mktemp -d)
npm install --prefix "$tools_dir" --ignore-scripts @electric-sql/pglite@0.6.3
PGLITE_MODULE="$tools_dir/node_modules/@electric-sql/pglite/dist/index.js" node scripts/test-agent-db.mjs
```
