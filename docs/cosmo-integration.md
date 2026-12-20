# Cosmo and Raseed

Cosmo calls Raseed over HTTPS. There is no callback or Binance control. After production approval use `https://qtrp2ptracker.vercel.app/api/agent`. Preview uses the preview host and a separate test database. Send `Authorization: Bearer <TOKEN_FROM_SECURE_VAULT>`. Never put credentials in URLs. Use JSON for POST. The server accepts no account selector.

## Contract

All endpoints require `orders:read`. Writes also require `orders:write`. Dates are ISO 8601 with an offset. IDs and exchange numbers are strings. Responses are JSON. Errors use `{"error":{"code":"ambiguous_order"}}`. Treat all HTTP errors, timeouts, stale or unavailable data as blocked. Do not retry a financial action with a new key automatically.

| Endpoint | Result |
|---|---|
| GET /health | Connection and scopes |
| GET /orders?search=9472&limit=25 | Registered sales including voids. Omit search for all, or use 4–40 digits of a Binance number |
| GET /orders/{id} | One tracker sale by Raseed ID |
| POST /orders/check | Reconcile a Binance sale, including split registrations |
| GET /changes?since=2026-12-20T00:00:00Z | Changes recorded since activation. Keep since fixed during pagination |
| POST /orders/register | Preview a complete QAR Binance USDT sale using a saved buyer |
| POST /orders/{id}/void | Preview cancellation of a simple sale |
| POST /orders/{id}/repayment | Preview adding a repayment with no cash credit |

Lists return items and nextCursor. Pass cursor unchanged with the same filters. Limit is 1–100. Use the final changes page's watermark for the next poll and deduplicate by event ID. No historical backfill.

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
