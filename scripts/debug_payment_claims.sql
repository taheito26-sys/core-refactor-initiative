\pset pager off
\pset format aligned
BEGIN READ ONLY;

\echo '=== open change requests ==='
SELECT
  id, merchant_user_id, customer_user_id, customer_id, currency, amount, paid_at,
  status, source, applied_batch_id, change_request, change_amount, change_paid_at,
  change_requested_at, created_at, reviewed_at
FROM public.loan_payment_claims
WHERE change_request IS NOT NULL
ORDER BY change_requested_at DESC NULLS LAST, created_at DESC
LIMIT 50;

\echo '=== customer user email ==='
SELECT u.id, u.email
FROM auth.users u
WHERE u.id = '666cbab3-3177-4d1e-a06b-8d32cbf8323a';

\echo '=== live tracker snapshot shape ==='
SELECT user_id, jsonb_object_keys(state) AS state_key
FROM public.tracker_snapshots
WHERE user_id = 'c0c85f54-ad64-4baf-9247-6c81d131d9d9'
ORDER BY state_key;

\echo '=== customer ids matching Damrawy ==='
SELECT DISTINCT
  s.user_id AS merchant_user_id,
  c->>'id' AS customer_id,
  c->>'name' AS name,
  c->>'nameEn' AS name_en,
  c->>'nameAr' AS name_ar
FROM public.tracker_snapshots s
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.state->'customers', '[]'::jsonb)) c
WHERE s.user_id = 'c0c85f54-ad64-4baf-9247-6c81d131d9d9'
  AND (
    COALESCE(c->>'name', '') ILIKE '%damrawy%'
    OR COALESCE(c->>'nameEn', '') ILIKE '%damrawy%'
    OR COALESCE(c->>'nameAr', '') ILIKE '%دمراوي%'
    OR c->>'id' IN ('pr3xr5ce', '666cbab3-3177-4d1e-a06b-8d32cbf8323a', '0v5kx787')
  )
LIMIT 20;

\echo '=== loans for the Damrawy aliases ==='
SELECT
  l->>'id' AS loan_id,
  l->>'customerId' AS customer_id,
  l->>'currency' AS currency,
  (l->>'principal')::numeric AS principal,
  (l->>'ts')::bigint AS loan_ts,
  l->>'note' AS note,
  jsonb_array_length(COALESCE(l->'repayments', '[]'::jsonb)) AS repayment_count
FROM public.tracker_snapshots s
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.state->'customerLoans', '[]'::jsonb)) l
WHERE s.user_id = 'c0c85f54-ad64-4baf-9247-6c81d131d9d9'
  AND l->>'customerId' IN ('pr3xr5ce', '666cbab3-3177-4d1e-a06b-8d32cbf8323a', '0v5kx787')
ORDER BY (l->>'ts')::bigint DESC
LIMIT 80;

\echo '=== repayments for the Damrawy aliases around the two requests ==='
SELECT
  l->>'customerId' AS customer_id,
  l->>'id' AS loan_id,
  r->>'id' AS repayment_id,
  r->>'batchId' AS repayment_batch_id,
  (r->>'amount')::numeric AS repayment_amount,
  to_timestamp(((r->>'ts')::bigint) / 1000.0) AS repayment_ts,
  r->>'note' AS repayment_note
FROM public.tracker_snapshots s
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.state->'customerLoans', '[]'::jsonb)) l
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(l->'repayments', '[]'::jsonb)) r
WHERE s.user_id = 'c0c85f54-ad64-4baf-9247-6c81d131d9d9'
  AND l->>'customerId' IN ('pr3xr5ce', '666cbab3-3177-4d1e-a06b-8d32cbf8323a', '0v5kx787')
  AND (
    (r->>'amount')::numeric IN (10000, 50000)
    OR to_timestamp(((r->>'ts')::bigint) / 1000.0) >= '2026-11-20'::timestamptz
  )
ORDER BY (r->>'ts')::bigint DESC
LIMIT 200;

\echo '=== deleted repayment and batch ids on the live snapshot ==='
SELECT
  user_id,
  jsonb_array_length(COALESCE(state->'deletedRepaymentIds', '[]'::jsonb)) AS deleted_repayment_count,
  jsonb_array_length(COALESCE(state->'deletedBatchIds', '[]'::jsonb)) AS deleted_batch_count,
  COALESCE(state->'deletedRepaymentIds', '[]'::jsonb) AS deleted_repayment_ids,
  COALESCE(state->'deletedBatchIds', '[]'::jsonb) AS deleted_batch_ids
FROM public.tracker_snapshots
WHERE user_id = 'c0c85f54-ad64-4baf-9247-6c81d131d9d9';

\echo '=== all claims for this customer user ==='
SELECT
  id, customer_id, currency, amount, paid_at, status, source, applied_batch_id,
  change_request, change_amount, change_paid_at, change_requested_at, created_at, reviewed_at
FROM public.loan_payment_claims
WHERE customer_user_id = '666cbab3-3177-4d1e-a06b-8d32cbf8323a'
ORDER BY created_at DESC
LIMIT 80;

\echo '=== buyer statement links ==='
SELECT customer_user_id, user_id AS merchant_user_id, customer_id, currency, revoked_at
FROM public.buyer_statement_links
WHERE customer_user_id = '666cbab3-3177-4d1e-a06b-8d32cbf8323a'
ORDER BY currency;

ROLLBACK;
