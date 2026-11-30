-- A correction request used to identify the original payment only by
-- (customer, currency, amount, date). That is not enough when one payment was
-- automatically split across several loans, or when two payments landed on
-- the same day: the merchant was shown individual loan repayments and asked
-- to reconstruct the payment by hand.
--
-- The buyer's statement now carries an opaque payment id (the shared batchId
-- for a split payment, otherwise the statement entry id). Store it on the
-- request so the merchant can find exactly those repayments. The column is
-- reused from the existing claim-acceptance flow: on a customer_claim it is
-- the batch the claim produced; on a merchant_payment correction row it is
-- the batch/repayment the request targets.
ALTER TABLE public.loan_payment_claims
  ADD COLUMN IF NOT EXISTS applied_batch_id text;

-- New trailing parameter only; existing callers keep working through the
-- defaults.
DROP FUNCTION IF EXISTS public.request_merchant_payment_correction(uuid, text, text, numeric, timestamptz, text, numeric, text, timestamptz);
CREATE OR REPLACE FUNCTION public.request_merchant_payment_correction(
  p_merchant_user_id uuid,
  p_customer_id text,
  p_currency text,
  p_amount numeric,
  p_paid_at timestamptz,
  p_kind text,
  p_change_amount numeric DEFAULT NULL,
  p_change_note text DEFAULT NULL,
  p_change_paid_at timestamptz DEFAULT NULL,
  p_batch_id text DEFAULT NULL
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  _id uuid;
BEGIN
  IF p_kind NOT IN ('edit', 'delete') THEN
    RAISE EXCEPTION 'Invalid change kind: %', p_kind;
  END IF;
  IF p_kind = 'edit' AND NOT (COALESCE(p_change_amount, 0) > 0) THEN
    RAISE EXCEPTION 'An edit request needs a positive amount';
  END IF;
  IF NOT (p_amount > 0) THEN
    RAISE EXCEPTION 'Invalid payment amount';
  END IF;
  -- Same authorization the customer's own loan statement and claims already
  -- require: a live buyer_statement_links row for this exact loan.
  IF NOT EXISTS (
    SELECT 1 FROM public.buyer_statement_links l
    WHERE l.customer_user_id = auth.uid()
      AND l.user_id = p_merchant_user_id
      AND l.customer_id = p_customer_id
      AND l.currency = p_currency
      AND l.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Not authorized for that loan';
  END IF;
  INSERT INTO public.loan_payment_claims (
    merchant_user_id, customer_user_id, customer_id, currency, amount, paid_at,
    applied_batch_id, status, source, change_request, change_amount, change_note, change_paid_at, change_requested_at
  )
  VALUES (
    p_merchant_user_id, auth.uid(), p_customer_id, p_currency, p_amount, p_paid_at,
    p_batch_id, 'accepted', 'merchant_payment', p_kind,
    CASE WHEN p_kind = 'edit' THEN p_change_amount END,
    CASE WHEN p_kind = 'edit' THEN p_change_note END,
    CASE WHEN p_kind = 'edit' THEN p_change_paid_at END,
    now()
  )
  ON CONFLICT (merchant_user_id, customer_user_id, customer_id, currency, amount, paid_at)
    WHERE source = 'merchant_payment'
  DO UPDATE SET
    change_request = EXCLUDED.change_request,
    change_amount = EXCLUDED.change_amount,
    change_note = EXCLUDED.change_note,
    change_paid_at = EXCLUDED.change_paid_at,
    change_requested_at = now(),
    applied_batch_id = COALESCE(EXCLUDED.applied_batch_id, loan_payment_claims.applied_batch_id)
  RETURNING id INTO _id;
  RETURN _id;
END;
$$;

-- A customer claim accepted before applied_batch_id existed has no exact
-- reference. The buyer's payment row still knows its batch, so accept it
-- here and backfill it without letting the customer change anything else.
DROP FUNCTION IF EXISTS public.request_loan_payment_claim_change(uuid, text, numeric, text, timestamptz);
CREATE OR REPLACE FUNCTION public.request_loan_payment_claim_change(
  p_claim_id uuid,
  p_kind text DEFAULT NULL,
  p_amount numeric DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_paid_at timestamptz DEFAULT NULL,
  p_batch_id text DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF p_kind IS NOT NULL AND p_kind NOT IN ('edit', 'delete') THEN
    RAISE EXCEPTION 'Invalid change kind: %', p_kind;
  END IF;
  IF p_kind = 'edit' AND NOT (COALESCE(p_amount, 0) > 0) THEN
    RAISE EXCEPTION 'An edit request needs a positive amount';
  END IF;
  UPDATE public.loan_payment_claims
     SET change_request      = p_kind,
         change_amount       = CASE WHEN p_kind = 'edit' THEN p_amount END,
         change_note         = CASE WHEN p_kind = 'edit' THEN p_note END,
         change_paid_at      = CASE WHEN p_kind = 'edit' THEN p_paid_at END,
         change_requested_at = CASE WHEN p_kind IS NULL THEN NULL ELSE now() END,
         applied_batch_id    = COALESCE(applied_batch_id, p_batch_id)
   WHERE id = p_claim_id
     AND customer_user_id = auth.uid()
     AND status = 'accepted';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No accepted payment of yours to change';
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.request_merchant_payment_correction(uuid, text, text, numeric, timestamptz, text, numeric, text, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_loan_payment_claim_change(uuid, text, numeric, text, timestamptz, text) TO authenticated;
NOTIFY pgrst, 'reload schema';
