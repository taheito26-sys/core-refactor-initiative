# Raseed API v1 and Cosmo

Cosmo initiates calls. No inbound WhatsApp webhook, Meta login, Google session, exchange credentials or trading capability is needed. Production base after approval is `https://qtrp2ptracker.vercel.app/api/v1`. For a preview replace the origin with the specific preview URL and use an isolated Supabase project with synthetic data. Never use production secrets on previews. The same routes are available under `/api/agent`.

## Contract

Send `Authorization: Bearer <TOKEN_FROM_SECURE_VAULT>` only over HTTPS. Never pass tokens in URLs. Use application/json for POST. A dedicated token is bound to one configured owner. No user or merchant identifier is accepted. Limit lists with `limit` (1–100, default 25) and use the returned opaque `nextCursor` as `cursor`. Refresh from page one for a current view.

| Method and path | Permission | Meaning |
|---|---|---|
| GET /health | Any valid token | Connection and granted permissions |
| GET /orders?search=9472 | orders:read | Registered sales, including voids. Search by exact number or suffix, at least four digits |
| GET /orders/{id} | orders:read | Tracker sale ID, counterparty, exchange reference, fiat, rate, quantity, net profit and repayment |
| POST /orders/check | orders:read | Reconcile Binance USDT sales |
| GET /exchange/orders | exchange:read | Locally synchronized exchange orders, no live trading |
| GET /dashboard | dashboard:read | Current month owner sales and FIFO stock |
| GET /stock | stock:read | Remaining quantities and batch costs |
| GET /cash | cash:read | Account balances by currency |
| GET /customers | customers:read | Customer directory |
| GET /loans | loans:read | Principal, repaid and due by loan |
| GET /merchants | merchants:read | Deals created by this user |
| GET /watches, /watches/deals, /watches/contacts, /watches/shipments | watches:read | Single-owner inventory, trades, CRM and logistics |
| GET /shipments | shipments:read | Shipments owned by this login |
| GET /reports | reports:read | Monthly sales totals, export as JSON |
| GET /events | events:read | Poll for changes to registered sales and loan balances |
| POST /orders/register, /orders/{id}/void, /orders/{id}/repayment | orders:write plus orders:read | Request owner review only |

## Confirmation boundary

Write permission is disabled initially. A token cannot execute a financial mutation. An enabled token may submit a review request only after you ask Cosmo. An API acknowledgement never means that stock, cash or a sale changed. Use Raseed's existing authenticated screens for final execution. This preserves partner approvals, split allocations, tombstones, FIFO, funded tracker generation checks and repayment ledger entries. An email, a model assertion or the requestedBy field cannot prove owner approval.
