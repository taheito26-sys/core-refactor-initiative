-- Per-account cash sharing between connected merchants.
-- One row = one account of the owner shared with one connected merchant. Nothing is shared
-- unless the owner creates the row, and a row stops being readable the moment the
-- relationship is no longer active.
CREATE TABLE IF NOT EXISTS public.cash_account_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_merchant_id text NOT NULL REFERENCES public.merchant_profiles(merchant_id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipient_merchant_id text NOT NULL REFERENCES public.merchant_profiles(merchant_id) ON DELETE CASCADE,
  account_id text NOT NULL,
  account_name text NOT NULL,
  account_type text NOT NULL DEFAULT 'hand',
  currency text NOT NULL,
  balance numeric(18,2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cash_account_shares_distinct_chk CHECK (owner_merchant_id <> recipient_merchant_id),
  CONSTRAINT cash_account_shares_unique UNIQUE (owner_merchant_id, account_id, recipient_merchant_id)
);

CREATE INDEX IF NOT EXISTS idx_cash_account_shares_owner ON public.cash_account_shares(owner_merchant_id);
CREATE INDEX IF NOT EXISTS idx_cash_account_shares_recipient ON public.cash_account_shares(recipient_merchant_id);

DROP TRIGGER IF EXISTS update_cash_account_shares_updated_at ON public.cash_account_shares;
CREATE TRIGGER update_cash_account_shares_updated_at
  BEFORE UPDATE ON public.cash_account_shares
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.cash_account_shares ENABLE ROW LEVEL SECURITY;

-- The owner sees everything they share. A recipient sees only rows addressed to them, and only
-- while the relationship with the owner is active.
DROP POLICY IF EXISTS cash_account_shares_select ON public.cash_account_shares;
CREATE POLICY cash_account_shares_select ON public.cash_account_shares
  FOR SELECT TO authenticated
  USING (
    owner_user_id = auth.uid()
    OR (
      recipient_merchant_id = public.current_merchant_id()
      AND public.has_relationship_with(public.current_merchant_id(), owner_merchant_id)
    )
  );

-- Only the owner writes, only as their own merchant, and only toward an active relationship.
DROP POLICY IF EXISTS cash_account_shares_insert ON public.cash_account_shares;
CREATE POLICY cash_account_shares_insert ON public.cash_account_shares
  FOR INSERT TO authenticated
  WITH CHECK (
    owner_user_id = auth.uid()
    AND owner_merchant_id = public.current_merchant_id()
    AND public.has_relationship_with(owner_merchant_id, recipient_merchant_id)
  );

DROP POLICY IF EXISTS cash_account_shares_update ON public.cash_account_shares;
CREATE POLICY cash_account_shares_update ON public.cash_account_shares
  FOR UPDATE TO authenticated
  USING (owner_user_id = auth.uid())
  WITH CHECK (
    owner_user_id = auth.uid()
    AND owner_merchant_id = public.current_merchant_id()
    AND public.has_relationship_with(owner_merchant_id, recipient_merchant_id)
  );

DROP POLICY IF EXISTS cash_account_shares_delete ON public.cash_account_shares;
CREATE POLICY cash_account_shares_delete ON public.cash_account_shares
  FOR DELETE TO authenticated
  USING (owner_user_id = auth.uid());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'cash_account_shares') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.cash_account_shares;
  END IF;
END $$;
