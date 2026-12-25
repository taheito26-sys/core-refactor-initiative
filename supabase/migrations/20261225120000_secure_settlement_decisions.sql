-- Only the other merchant may decide a pending settlement. Leave historical
-- decision metadata null rather than infer an actor from the submitter.
ALTER TABLE public.merchant_settlements
  ADD COLUMN decided_by uuid,
  ADD COLUMN decided_at timestamptz;

REVOKE UPDATE, DELETE ON public.merchant_settlements FROM PUBLIC, anon, authenticated;

-- Restrictive policies also constrain any other permissive insert policies.
CREATE POLICY "Submit only pending settlements for the correct deal"
ON public.merchant_settlements AS RESTRICTIVE FOR INSERT TO PUBLIC
WITH CHECK (
  status = 'pending' AND settled_by = auth.uid()
  AND decided_by IS NULL AND decided_at IS NULL
  AND EXISTS (
    SELECT 1 FROM public.merchant_deals d
    JOIN public.merchant_relationships r ON r.id = d.relationship_id
    WHERE d.id = merchant_settlements.deal_id
      AND r.id = merchant_settlements.relationship_id
      AND r.status = 'active'
      AND public.current_merchant_id() IN (r.merchant_a_id, r.merchant_b_id)
  )
);

CREATE POLICY "Only settlement decisions can reverse payouts"
ON public.deal_capital_ledger AS RESTRICTIVE FOR INSERT TO PUBLIC
WITH CHECK (type <> 'reversal' AND original_entry_id IS NULL);

-- The payout path already uses pending_settlement while waiting for a decision.
CREATE OR REPLACE FUNCTION public.validate_settlement_period_status()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status NOT IN ('pending', 'due', 'overdue', 'pending_settlement', 'settled', 'disputed') THEN
    RAISE EXCEPTION 'Invalid settlement period status: %', NEW.status;
  END IF;
  RETURN NEW;
END;
$$;

-- Internal, invoker-rights implementation. Only the two existing RPCs below
-- execute it with the table owner's privileges.
CREATE FUNCTION public.apply_settlement_decision(_settlement_id uuid, _approve boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor constant uuid := auth.uid();
  decision public.merchant_settlements%ROWTYPE;
  period public.settlement_periods%ROWTYPE;
  payout public.deal_capital_ledger%ROWTYPE;
BEGIN
  -- Lock the pending row before any side effects. A competing decision must
  -- recheck pending status after waiting for this transaction to finish.
  SELECT s.* INTO decision
  FROM public.merchant_settlements s
  JOIN public.merchant_deals d ON d.id = s.deal_id AND d.relationship_id = s.relationship_id
  JOIN public.merchant_relationships r ON r.id = d.relationship_id
  JOIN public.merchant_profiles sender ON sender.user_id = s.settled_by
  JOIN public.merchant_profiles partner ON partner.user_id = actor
  WHERE s.id = _settlement_id AND s.status = 'pending'
    AND r.status = 'active' AND partner.status = 'active'
    AND s.settled_by <> actor
    AND ((sender.merchant_id = r.merchant_a_id AND partner.merchant_id = r.merchant_b_id)
      OR (sender.merchant_id = r.merchant_b_id AND partner.merchant_id = r.merchant_a_id))
  FOR UPDATE OF s FOR SHARE OF d, r, sender, partner;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement unavailable for decision' USING ERRCODE = '42501';
  END IF;

  UPDATE public.merchant_settlements
  SET status = CASE WHEN _approve THEN 'approved' ELSE 'rejected' END,
      decided_by = actor, decided_at = now()
  WHERE id = decision.id;

  -- Standalone settlements have no linked period. Never apply a decision
  -- across deals or relationships, even when an invalid link already exists.
  FOR period IN SELECT * FROM public.settlement_periods
                WHERE settlement_id = decision.id AND status = 'pending_settlement'
                FOR UPDATE
  LOOP
    IF period.deal_id <> decision.deal_id OR period.relationship_id <> decision.relationship_id THEN
      RAISE EXCEPTION 'Inconsistent settlement period';
    END IF;
    IF _approve THEN
      UPDATE public.settlement_periods SET status = 'settled' WHERE id = period.id;
      CONTINUE;
    END IF;

    UPDATE public.settlement_periods
    SET status = 'due', resolution = NULL, resolved_by = NULL,
        resolved_at = NULL, settled_amount = 0, settlement_id = NULL
    WHERE id = period.id;

    SELECT * INTO payout FROM public.deal_capital_ledger
    WHERE period_id = period.id AND type = 'payout' FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;
    IF payout.deal_id <> decision.deal_id OR payout.relationship_id <> decision.relationship_id THEN
      RAISE EXCEPTION 'Inconsistent settlement payout';
    END IF;

    INSERT INTO public.deal_capital_ledger (
      deal_id, relationship_id, type, amount, currency, period_id, initiated_by,
      pool_balance_after, original_entry_id, note
    )
    SELECT payout.deal_id, payout.relationship_id, 'reversal', payout.amount, payout.currency,
           period.id, actor, public.deal_reinvested_pool(payout.deal_id), payout.id,
           'Reversal: payout rejected for settlement ' || decision.id
    WHERE NOT EXISTS (
      SELECT 1 FROM public.deal_capital_ledger
      WHERE original_entry_id = payout.id AND type = 'reversal'
    );
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_settlement_decision(uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.approve_settlement(_settlement_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.apply_settlement_decision(_settlement_id, true);
$$;

-- Keep the old named argument for installed clients, but never use it.
CREATE OR REPLACE FUNCTION public.reject_settlement(_settlement_id uuid, _actor_id uuid DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.apply_settlement_decision(_settlement_id, false);
$$;

REVOKE ALL ON FUNCTION public.approve_settlement(uuid), public.reject_settlement(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.approve_settlement(uuid), public.reject_settlement(uuid, uuid)
  TO authenticated;
