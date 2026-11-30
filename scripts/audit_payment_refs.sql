-- Rollback-only audit of the 20261130120000 payment-reference migration.
-- Run as the postgres role. Every change is rolled back at the end.
\set ON_ERROR_STOP on
\pset pager off

BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

CREATE TEMP TABLE audit_results (
  seq bigserial PRIMARY KEY,
  check_name text NOT NULL,
  passed boolean NOT NULL,
  detail text
) ON COMMIT DROP;

CREATE FUNCTION pg_temp.audit(check_name text, passed boolean, detail text DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO pg_temp.audit_results (check_name, passed, detail)
  VALUES (check_name, passed, detail);
$$;

CREATE FUNCTION pg_temp.expect_error(p_label text, p_sql text, p_pattern text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
    INSERT INTO pg_temp.audit_results (check_name, passed, detail)
    VALUES (p_label, false, 'no exception raised');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO pg_temp.audit_results (check_name, passed, detail)
    VALUES (p_label, SQLERRM ILIKE p_pattern, SQLERRM);
  END;
END;
$$;

-- ── Migration history ────────────────────────────────────────────────
SELECT pg_temp.audit(
  'migration 20261130120000 recorded',
  EXISTS (
    SELECT 1 FROM supabase_migrations.schema_migrations
    WHERE version = '20261130120000'
  ),
  COALESCE((
    SELECT name FROM supabase_migrations.schema_migrations
    WHERE version = '20261130120000'
  ), 'not found')
);

SELECT pg_temp.audit(
  'migration 20261130130000 recorded',
  EXISTS (
    SELECT 1 FROM supabase_migrations.schema_migrations
    WHERE version = '20261130130000'
  ),
  COALESCE((
    SELECT name FROM supabase_migrations.schema_migrations
    WHERE version = '20261130130000'
  ), 'not found')
);

-- ── Schema ───────────────────────────────────────────────────────────
SELECT pg_temp.audit(
  'loan_payment_claims.applied_batch_id exists as text',
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'loan_payment_claims'
      AND column_name = 'applied_batch_id'
      AND data_type = 'text'
  ),
  COALESCE((
    SELECT data_type FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'loan_payment_claims'
      AND column_name = 'applied_batch_id'
  ), 'missing')
);

SELECT pg_temp.audit(
  'merchant correction RPC has 10 args and 4 defaults',
  COALESCE((
    SELECT p.pronargs = 10
       AND p.pronargdefaults = 4
       AND pg_get_function_arguments(p.oid) LIKE '%p_batch_id text DEFAULT NULL%'
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'request_merchant_payment_correction'
  ), false),
  COALESCE((
    SELECT format('args=%s defaults=%s signature=%s',
      p.pronargs, p.pronargdefaults, pg_get_function_arguments(p.oid))
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'request_merchant_payment_correction'
  ), 'function missing')
);

SELECT pg_temp.audit(
  'claim change RPC has 6 args and 5 defaults',
  COALESCE((
    SELECT p.pronargs = 6
       AND p.pronargdefaults = 5
       AND pg_get_function_arguments(p.oid) LIKE '%p_batch_id text DEFAULT NULL%'
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'request_loan_payment_claim_change'
  ), false),
  COALESCE((
    SELECT format('args=%s defaults=%s signature=%s',
      p.pronargs, p.pronargdefaults, pg_get_function_arguments(p.oid))
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'request_loan_payment_claim_change'
  ), 'function missing')
);

SELECT pg_temp.audit(
  'merchant correction RPC rejects NULL kind explicitly',
  COALESCE((
    SELECT pg_get_functiondef(p.oid) LIKE '%p_kind IS NULL OR p_kind NOT IN%'
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'request_merchant_payment_correction'
  ), false),
  'checked function definition'
);

SELECT pg_temp.audit(
  'both correction RPCs are SECURITY DEFINER with fixed search_path',
  COALESCE((
    SELECT bool_and(p.prosecdef AND p.proconfig @> ARRAY['search_path=public'])
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('request_merchant_payment_correction', 'request_loan_payment_claim_change')
  ), false),
  COALESCE((
    SELECT string_agg(format('%s:%s', p.proname, p.proconfig::text), ', ')
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('request_merchant_payment_correction', 'request_loan_payment_claim_change')
  ), 'functions missing')
);

SELECT pg_temp.audit(
  'authenticated can execute both correction RPCs',
  COALESCE((
    SELECT bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE'))
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('request_merchant_payment_correction', 'request_loan_payment_claim_change')
  ), false),
  COALESCE((
    SELECT string_agg(format('%s:%s', p.proname,
      has_function_privilege('authenticated', p.oid, 'EXECUTE')), ', ')
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('request_merchant_payment_correction', 'request_loan_payment_claim_change')
  ), 'functions missing')
);

SELECT pg_temp.audit(
  'anon cannot execute correction RPCs',
  NOT COALESCE((
    SELECT bool_or(has_function_privilege('anon', p.oid, 'EXECUTE'))
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('request_merchant_payment_correction', 'request_loan_payment_claim_change')
  ), false),
  COALESCE((
    SELECT string_agg(format('%s:%s', p.proname,
      has_function_privilege('anon', p.oid, 'EXECUTE')), ', ')
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('request_merchant_payment_correction', 'request_loan_payment_claim_change')
  ), 'functions missing')
);

SELECT pg_temp.audit(
  'merchant-payment unique index covers exact identity',
  COALESCE((
    SELECT indexdef LIKE 'CREATE UNIQUE INDEX%'
       AND indexdef LIKE '%(merchant_user_id, customer_user_id, customer_id, currency, amount, paid_at)%'
       AND indexdef LIKE '%WHERE (source = ''merchant_payment''::text)%'
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'loan_payment_claims_merchant_payment_uidx'
  ), false),
  COALESCE((
    SELECT indexdef FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'loan_payment_claims_merchant_payment_uidx'
  ), 'index missing')
);

-- ── Existing data profile ────────────────────────────────────────────
WITH counts AS (
  SELECT
    count(*) FILTER (WHERE status = 'accepted' AND source = 'customer_claim') AS accepted_customer,
    count(*) FILTER (WHERE status = 'accepted' AND source = 'customer_claim' AND applied_batch_id IS NULL) AS accepted_customer_missing,
    count(*) FILTER (WHERE status = 'accepted' AND source = 'merchant_payment') AS accepted_merchant,
    count(*) FILTER (WHERE status = 'accepted' AND source = 'merchant_payment' AND applied_batch_id IS NULL) AS accepted_merchant_missing,
    count(*) FILTER (WHERE change_request IS NOT NULL) AS open_requests,
    count(*) FILTER (WHERE change_request IS NOT NULL AND applied_batch_id IS NULL) AS open_requests_missing
  FROM public.loan_payment_claims
)
SELECT pg_temp.audit(
  'note: existing claims/requests batch coverage',
  true,
  format('accepted_customer=%s missing=%s accepted_merchant=%s missing=%s open_requests=%s open_missing=%s',
    accepted_customer, accepted_customer_missing, accepted_merchant, accepted_merchant_missing,
    open_requests, open_requests_missing)
)
FROM counts;

-- ── Transactional RPC behaviour ──────────────────────────────────────
SELECT l.user_id AS audit_merchant_id,
       l.customer_user_id AS audit_customer_id,
       l.customer_id AS audit_tracker_customer_id,
       l.currency AS audit_currency
FROM public.buyer_statement_links l
WHERE l.customer_user_id IS NOT NULL
  AND l.revoked_at IS NULL
LIMIT 1
\gset

\if :{?audit_merchant_id}
SELECT set_config('request.jwt.claim.sub', :'audit_customer_id', true),
       set_config('request.jwt.claims',
         jsonb_build_object('sub', :'audit_customer_id', 'role', 'authenticated')::text, true);

-- Merchant-entered payment: insert, conflict/coalesce, replace, cancel.
SELECT public.request_merchant_payment_correction(
  :'audit_merchant_id'::uuid,
  :'audit_tracker_customer_id',
  :'audit_currency',
  987654.32,
  '2099-01-01 12:00:00+00'::timestamptz,
  'edit',
  900000,
  'audit note',
  '2099-01-02 12:00:00+00'::timestamptz,
  'audit-batch-1'
) AS audit_mp_claim_id
\gset

SELECT pg_temp.audit(
  'merchant correction insert stores exact batch',
  c.id IS NOT NULL
    AND c.applied_batch_id = 'audit-batch-1'
    AND c.source = 'merchant_payment'
    AND c.status = 'accepted'
    AND c.change_request = 'edit'
    AND c.change_amount = 900000,
  format('found=%s batch=%s source=%s status=%s kind=%s amount=%s',
    c.id IS NOT NULL, c.applied_batch_id, c.source, c.status, c.change_request, c.change_amount)
)
FROM (SELECT :'audit_mp_claim_id'::uuid AS id) x
LEFT JOIN public.loan_payment_claims c ON c.id = x.id;

SELECT public.request_merchant_payment_correction(
  :'audit_merchant_id'::uuid,
  :'audit_tracker_customer_id',
  :'audit_currency',
  987654.32,
  '2099-01-01 12:00:00+00'::timestamptz,
  'delete',
  NULL, NULL, NULL, NULL
) AS audit_mp_claim_id2
\gset

SELECT pg_temp.audit(
  'merchant correction conflict keeps batch when new ref is NULL',
  c.id IS NOT NULL
    AND c.id = :'audit_mp_claim_id'::uuid
    AND c.applied_batch_id = 'audit-batch-1'
    AND c.change_request = 'delete'
    AND c.change_amount IS NULL
    AND c.change_paid_at IS NULL
    AND (
      SELECT count(*) FROM public.loan_payment_claims c2
      WHERE c2.merchant_user_id = :'audit_merchant_id'::uuid
        AND c2.customer_user_id = :'audit_customer_id'::uuid
        AND c2.customer_id = :'audit_tracker_customer_id'
        AND c2.currency = :'audit_currency'
        AND c2.amount = 987654.32
        AND c2.paid_at = '2099-01-01 12:00:00+00'::timestamptz
        AND c2.source = 'merchant_payment'
    ) = 1,
  format('same_id=%s batch=%s kind=%s',
    c.id = :'audit_mp_claim_id'::uuid, c.applied_batch_id, c.change_request)
)
FROM (SELECT :'audit_mp_claim_id2'::uuid AS id) x
LEFT JOIN public.loan_payment_claims c ON c.id = x.id;

SELECT public.request_merchant_payment_correction(
  :'audit_merchant_id'::uuid,
  :'audit_tracker_customer_id',
  :'audit_currency',
  987654.32,
  '2099-01-01 12:00:00+00'::timestamptz,
  'edit',
  850000,
  'audit note 2',
  '2099-01-03 12:00:00+00'::timestamptz,
  'audit-batch-2'
) AS audit_mp_claim_id3
\gset

SELECT pg_temp.audit(
  'merchant correction conflict accepts a newer exact batch',
  c.id IS NOT NULL
    AND c.applied_batch_id = 'audit-batch-2'
    AND c.change_request = 'edit'
    AND c.change_amount = 850000
    AND c.change_paid_at = '2099-01-03 12:00:00+00'::timestamptz,
  format('batch=%s kind=%s amount=%s',
    c.applied_batch_id, c.change_request, c.change_amount)
)
FROM (SELECT :'audit_mp_claim_id3'::uuid AS id) x
LEFT JOIN public.loan_payment_claims c ON c.id = x.id;

SELECT public.cancel_merchant_payment_correction(:'audit_mp_claim_id'::uuid);

SELECT pg_temp.audit(
  'merchant correction cancel deletes the staging row',
  NOT EXISTS (SELECT 1 FROM public.loan_payment_claims WHERE id = :'audit_mp_claim_id'::uuid),
  'staging row removed'
);

-- Accepted customer claim with no batch: backfill, cancel, resolve.
INSERT INTO public.loan_payment_claims (
  merchant_user_id, customer_user_id, customer_id, currency, amount, note,
  status, source, applied_batch_id
) VALUES (
  :'audit_merchant_id'::uuid,
  :'audit_customer_id'::uuid,
  :'audit_tracker_customer_id',
  :'audit_currency',
  987654.33,
  'audit legacy claim',
  'accepted',
  'customer_claim',
  NULL
)
RETURNING id AS audit_legacy_claim_id
\gset

SELECT public.request_loan_payment_claim_change(
  :'audit_legacy_claim_id'::uuid,
  'edit',
  900000,
  'audit change',
  '2099-01-04 12:00:00+00'::timestamptz,
  'audit-claim-batch-1'
);

SELECT pg_temp.audit(
  'legacy accepted claim backfills batch on change request',
  c.applied_batch_id = 'audit-claim-batch-1'
    AND c.change_request = 'edit'
    AND c.change_amount = 900000
    AND c.change_paid_at = '2099-01-04 12:00:00+00'::timestamptz
    AND c.change_requested_at IS NOT NULL,
  format('batch=%s kind=%s amount=%s',
    c.applied_batch_id, c.change_request, c.change_amount)
)
FROM public.loan_payment_claims c
WHERE c.id = :'audit_legacy_claim_id'::uuid;

SELECT public.request_loan_payment_claim_change(
  :'audit_legacy_claim_id'::uuid,
  NULL, NULL, NULL, NULL,
  'audit-claim-batch-2'
);

SELECT pg_temp.audit(
  'claim change cancel keeps the first exact batch',
  c.applied_batch_id = 'audit-claim-batch-1'
    AND c.change_request IS NULL
    AND c.change_requested_at IS NULL,
  format('batch=%s kind=%s requested_at=%s',
    c.applied_batch_id, c.change_request, c.change_requested_at)
)
FROM public.loan_payment_claims c
WHERE c.id = :'audit_legacy_claim_id'::uuid;

SELECT public.request_loan_payment_claim_change(
  :'audit_legacy_claim_id'::uuid,
  'delete', NULL, NULL, NULL,
  'audit-claim-batch-3'
);

SELECT pg_temp.audit(
  'claim change delete does not replace an existing batch',
  c.applied_batch_id = 'audit-claim-batch-1'
    AND c.change_request = 'delete',
  format('batch=%s kind=%s', c.applied_batch_id, c.change_request)
)
FROM public.loan_payment_claims c
WHERE c.id = :'audit_legacy_claim_id'::uuid;

SELECT set_config('request.jwt.claim.sub', :'audit_merchant_id', true),
       set_config('request.jwt.claims',
         jsonb_build_object('sub', :'audit_merchant_id', 'role', 'authenticated')::text, true);

SELECT public.resolve_loan_payment_claim_change(:'audit_legacy_claim_id'::uuid, 'declined');

SELECT pg_temp.audit(
  'decline clears the request but keeps the batch',
  c.applied_batch_id = 'audit-claim-batch-1'
    AND c.change_request IS NULL
    AND c.amount = 987654.33
    AND c.status = 'accepted',
  format('batch=%s kind=%s amount=%s status=%s',
    c.applied_batch_id, c.change_request, c.amount, c.status)
)
FROM public.loan_payment_claims c
WHERE c.id = :'audit_legacy_claim_id'::uuid;

SELECT set_config('request.jwt.claim.sub', :'audit_customer_id', true),
       set_config('request.jwt.claims',
         jsonb_build_object('sub', :'audit_customer_id', 'role', 'authenticated')::text, true);

SELECT public.request_loan_payment_claim_change(
  :'audit_legacy_claim_id'::uuid,
  'edit',
  888888,
  'audit applied change',
  '2099-01-05 12:00:00+00'::timestamptz,
  'audit-claim-batch-4'
);

SELECT set_config('request.jwt.claim.sub', :'audit_merchant_id', true),
       set_config('request.jwt.claims',
         jsonb_build_object('sub', :'audit_merchant_id', 'role', 'authenticated')::text, true);

SELECT public.resolve_loan_payment_claim_change(:'audit_legacy_claim_id'::uuid, 'applied');

SELECT pg_temp.audit(
  'apply updates amount/date and keeps the batch',
  c.applied_batch_id = 'audit-claim-batch-1'
    AND c.change_request IS NULL
    AND c.amount = 888888
    AND c.paid_at = '2099-01-05 12:00:00+00'::timestamptz
    AND c.status = 'accepted',
  format('batch=%s kind=%s amount=%s paid_at=%s status=%s',
    c.applied_batch_id, c.change_request, c.amount, c.paid_at, c.status)
)
FROM public.loan_payment_claims c
WHERE c.id = :'audit_legacy_claim_id'::uuid;

-- Old positional signatures must still resolve through the new defaults.
SELECT set_config('request.jwt.claim.sub', :'audit_customer_id', true),
       set_config('request.jwt.claims',
         jsonb_build_object('sub', :'audit_customer_id', 'role', 'authenticated')::text, true);

SELECT public.request_merchant_payment_correction(
  :'audit_merchant_id'::uuid,
  :'audit_tracker_customer_id',
  :'audit_currency',
  987654.34,
  '2099-02-01 12:00:00+00'::timestamptz,
  'edit',
  800000,
  'audit old signature',
  '2099-02-02 12:00:00+00'::timestamptz
) AS audit_old_mp_id
\gset

SELECT pg_temp.audit(
  'old 9-arg merchant call still works',
  c.id IS NOT NULL
    AND c.applied_batch_id IS NULL
    AND c.change_request = 'edit'
    AND c.change_amount = 800000,
  format('found=%s batch=%s kind=%s amount=%s',
    c.id IS NOT NULL, c.applied_batch_id, c.change_request, c.change_amount)
)
FROM (SELECT :'audit_old_mp_id'::uuid AS id) x
LEFT JOIN public.loan_payment_claims c ON c.id = x.id;

SELECT public.request_merchant_payment_correction(
  :'audit_merchant_id'::uuid,
  :'audit_tracker_customer_id',
  :'audit_currency',
  987654.34,
  '2099-02-01 12:00:00+00'::timestamptz,
  'delete'
) AS audit_old_mp_id2
\gset

SELECT pg_temp.audit(
  'old 6-arg merchant call still updates the same request',
  c.id = :'audit_old_mp_id'::uuid
    AND c.applied_batch_id IS NULL
    AND c.change_request = 'delete',
  format('same_id=%s batch=%s kind=%s',
    c.id = :'audit_old_mp_id'::uuid, c.applied_batch_id, c.change_request)
)
FROM (SELECT :'audit_old_mp_id2'::uuid AS id) x
LEFT JOIN public.loan_payment_claims c ON c.id = x.id;

SELECT public.cancel_merchant_payment_correction(:'audit_old_mp_id'::uuid);

INSERT INTO public.loan_payment_claims (
  merchant_user_id, customer_user_id, customer_id, currency, amount, note,
  status, source, applied_batch_id
) VALUES (
  :'audit_merchant_id'::uuid,
  :'audit_customer_id'::uuid,
  :'audit_tracker_customer_id',
  :'audit_currency',
  987654.35,
  'audit old claim signature',
  'accepted',
  'customer_claim',
  NULL
)
RETURNING id AS audit_legacy_claim_id2
\gset

SELECT public.request_loan_payment_claim_change(
  :'audit_legacy_claim_id2'::uuid,
  'edit',
  700000,
  'audit old claim signature',
  '2099-02-03 12:00:00+00'::timestamptz
);

SELECT pg_temp.audit(
  'old 5-arg claim call still works',
  c.applied_batch_id IS NULL
    AND c.change_request = 'edit'
    AND c.change_amount = 700000,
  format('batch=%s kind=%s amount=%s',
    c.applied_batch_id, c.change_request, c.change_amount)
)
FROM public.loan_payment_claims c
WHERE c.id = :'audit_legacy_claim_id2'::uuid;

SELECT public.request_loan_payment_claim_change(:'audit_legacy_claim_id2'::uuid);

SELECT pg_temp.audit(
  'old 1-arg claim cancel still works',
  c.applied_batch_id IS NULL
    AND c.change_request IS NULL,
  format('batch=%s kind=%s', c.applied_batch_id, c.change_request)
)
FROM public.loan_payment_claims c
WHERE c.id = :'audit_legacy_claim_id2'::uuid;

-- Validation edge cases: these must raise before inserting.
SELECT set_config('request.jwt.claim.sub', :'audit_customer_id', true),
       set_config('request.jwt.claims',
         jsonb_build_object('sub', :'audit_customer_id', 'role', 'authenticated')::text, true);

SELECT pg_temp.expect_error(
  'merchant correction rejects an unknown kind',
  format(
    'SELECT public.request_merchant_payment_correction(%L::uuid, %L, %L, %s, %L::timestamptz, %L, NULL, NULL, NULL, %L)',
    :'audit_merchant_id', :'audit_tracker_customer_id', :'audit_currency',
    987654.36, '2099-03-01 12:00:00+00', 'bogus', 'audit-batch-x'
  ),
  '%Invalid change kind%'
);

SELECT pg_temp.expect_error(
  'merchant correction rejects a NULL kind',
  format(
    'SELECT public.request_merchant_payment_correction(%L::uuid, %L, %L, %s, %L::timestamptz, NULL, NULL, NULL, NULL, %L)',
    :'audit_merchant_id', :'audit_tracker_customer_id', :'audit_currency',
    987654.37, '2099-03-02 12:00:00+00', 'audit-batch-y'
  ),
  '%Invalid change kind%'
);

SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true),
       set_config('request.jwt.claims',
         jsonb_build_object('sub', '00000000-0000-0000-0000-000000000000', 'role', 'authenticated')::text, true);

SELECT pg_temp.expect_error(
  'merchant correction rejects an unauthorized customer',
  format(
    'SELECT public.request_merchant_payment_correction(%L::uuid, %L, %L, %s, %L::timestamptz, %L, 1, NULL, NULL, %L)',
    :'audit_merchant_id', :'audit_tracker_customer_id', :'audit_currency',
    987654.38, '2099-03-03 12:00:00+00', 'edit', 'audit-batch-z'
  ),
  '%Not authorized for that loan%'
);
\else
SELECT pg_temp.audit(
  'dynamic transaction tests',
  false,
  'no live buyer_statement_links row with a customer_user_id'
);
\endif

SELECT seq,
       check_name,
       CASE WHEN passed THEN 'PASS' ELSE 'FAIL' END AS result,
       detail
FROM audit_results
ORDER BY seq;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_temp.audit_results WHERE NOT passed) THEN
    RAISE EXCEPTION 'payment reference audit failed';
  END IF;
END;
$$;

ROLLBACK;
