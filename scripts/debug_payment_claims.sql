\pset pager off
\pset format aligned
BEGIN READ ONLY;

\echo '=== open change requests ==='
SELECT
  id,
  merchant_user_id,
  customer_user_id,
  customer_id,
  currency,
  amount,
  paid_at,
  status,
  source,
  applied_batch_id,
  change_request,
  change_amount,
  change_paid_at,
  change_requested_at,
  created_at,
  reviewed_at
FROM public.loan_payment_claims
WHERE change_request IS NOT NULL
ORDER BY change_requested_at DESC NULLS LAST, created_at DESC
LIMIT 50;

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
    OR c->>'id' = 'pr3xr5ce'
  )
LIMIT 20;

\echo '=== repayment rows tied to each open change request ==='
WITH claims AS (
  SELECT *
  FROM public.loan_payment_claims
  WHERE change_request IS NOT NULL
  ORDER BY change_requested_at DESC NULLS LAST, created_at DESC
  LIMIT 20
)
SELECT
  c.id AS claim_id,
  c.customer_id,
  c.currency,
  c.amount AS claim_amount,
  c.paid_at AS claim_paid_at,
  c.source,
  c.applied_batch_id,
  c.change_request,
  c.change_amount,
  l->>'id' AS loan_id,
  l->>'customerId' AS loan_customer_id,
  l->>'currency' AS loan_currency,
  r->>'id' AS repayment_id,
  r->>'batchId' AS repayment_batch_id,
  (r->>'amount')::numeric AS repayment_amount,
  to_timestamp(((r->>'ts')::bigint) / 1000.0) AS repayment_ts,
  r->>'note' AS repayment_note
FROM claims c
JOIN public.tracker_snapshots s ON s.user_id = c.merchant_user_id
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.state->'customerLoans', '[]'::jsonb)) l
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(l->'repayments', '[]'::jsonb)) r
WHERE (l->>'customerId') = c.customer_id
  AND (l->>'currency') = c.currency
  AND (
    c.applied_batch_id IS NULL
    OR r->>'batchId' = c.applied_batch_id
    OR r->>'id' = c.applied_batch_id
    OR ('payment:' || (r->>'id')) = c.applied_batch_id
  )
ORDER BY c.change_requested_at DESC NULLS LAST, c.id, repayment_ts;

\echo '=== all repayments for the same customer near each open request ==='
WITH claims AS (
  SELECT *
  FROM public.loan_payment_claims
  WHERE change_request IS NOT NULL
  ORDER BY change_requested_at DESC NULLS LAST, created_at DESC
  LIMIT 5
)
SELECT
  c.id AS claim_id,
  c.customer_id,
  c.currency,
  c.amount AS claim_amount,
  c.paid_at AS claim_paid_at,
  c.applied_batch_id,
  c.change_request,
  l->>'id' AS loan_id,
  r->>'id' AS repayment_id,
  r->>'batchId' AS repayment_batch_id,
  (r->>'amount')::numeric AS repayment_amount,
  to_timestamp(((r->>'ts')::bigint) / 1000.0) AS repayment_ts,
  r->>'note' AS repayment_note
FROM claims c
JOIN public.tracker_snapshots s ON s.user_id = c.merchant_user_id
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.state->'customerLoans', '[]'::jsonb)) l
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(l->'repayments', '[]'::jsonb)) r
WHERE (l->>'customerId') = c.customer_id
  AND (l->>'currency') = c.currency
  AND abs(extract(epoch FROM (to_timestamp(((r->>'ts')::bigint) / 1000.0) - c.paid_at))) <= 10 * 86400
ORDER BY c.change_requested_at DESC NULLS LAST, c.id, repayment_ts
LIMIT 200;

ROLLBACK;
