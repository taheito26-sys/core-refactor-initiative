-- Merchant deals: who may move a deal to which status, enforced in the database.
--
-- Until now set_merchant_deal_status and the UPDATE policy only checked that
-- the caller belonged to the relationship, so the merchant who created a deal
-- could approve it themselves, a rejected or cancelled deal could be set back
-- to approved, and any text could be stored as a status. The rules:
--
--   pending  -> approved | rejected     the OTHER merchant only (the counterparty)
--   pending | approved -> cancelled     the creating merchant only
--   approved | rejected -> pending      the creating merchant only (an edit sent for re-approval)
--   cancelled | voided                  final
--
-- The deal's terms (amount, notes, metadata, title, type) may be changed only
-- by the creating merchant, never on a final deal, and a change to an approved
-- deal must send it back to pending so the counterparty approves the new terms.
-- Admins and server-side jobs (no signed-in user) are not restricted.

CREATE OR REPLACE FUNCTION public.merchant_deal_creator_merchant(_created_by uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT merchant_id FROM public.merchant_profiles WHERE user_id = _created_by LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.enforce_merchant_deal_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_creator_merchant text;
  v_is_creator boolean;
  v_terms_changed boolean;
BEGIN
  IF v_uid IS NULL OR public.has_role(v_uid, 'admin') THEN
    RETURN NEW;
  END IF;

  v_creator_merchant := public.merchant_deal_creator_merchant(OLD.created_by);
  v_is_creator := v_uid = OLD.created_by
    OR (v_creator_merchant IS NOT NULL AND v_creator_merchant = public.current_merchant_id());

  IF NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.relationship_id IS DISTINCT FROM OLD.relationship_id THEN
    RAISE EXCEPTION 'A deal''s creator and relationship cannot be changed';
  END IF;

  v_terms_changed := NEW.amount IS DISTINCT FROM OLD.amount
    OR NEW.notes IS DISTINCT FROM OLD.notes
    OR NEW.metadata IS DISTINCT FROM OLD.metadata
    OR NEW.title IS DISTINCT FROM OLD.title
    OR NEW.deal_type IS DISTINCT FROM OLD.deal_type
    OR NEW.currency IS DISTINCT FROM OLD.currency;

  IF v_terms_changed THEN
    IF NOT v_is_creator THEN
      RAISE EXCEPTION 'Only the merchant who created this deal can change its terms';
    END IF;
    IF OLD.status IN ('cancelled', 'voided') THEN
      RAISE EXCEPTION 'A % deal cannot be changed', OLD.status;
    END IF;
    IF OLD.status <> 'pending' AND NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'Changing an approved or rejected deal sends it back to pending for the other merchant to approve';
    END IF;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status IN ('approved', 'rejected') THEN
      IF v_is_creator THEN
        RAISE EXCEPTION 'The other merchant must approve or reject this deal';
      END IF;
      IF OLD.status <> 'pending' THEN
        RAISE EXCEPTION 'Only a pending deal can be approved or rejected (this one is %)', OLD.status;
      END IF;
    ELSIF NEW.status IN ('cancelled', 'voided') THEN
      IF NOT v_is_creator THEN
        RAISE EXCEPTION 'Only the merchant who created this deal can cancel it';
      END IF;
      IF OLD.status NOT IN ('pending', 'approved') THEN
        RAISE EXCEPTION 'A % deal cannot be cancelled', OLD.status;
      END IF;
    ELSIF NEW.status = 'pending' THEN
      IF NOT v_is_creator THEN
        RAISE EXCEPTION 'Only the merchant who created this deal can send it back for approval';
      END IF;
      IF OLD.status NOT IN ('approved', 'rejected') THEN
        RAISE EXCEPTION 'A % deal cannot be reopened', OLD.status;
      END IF;
    ELSE
      RAISE EXCEPTION 'Unknown deal status: %', NEW.status;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_merchant_deal_rules ON public.merchant_deals;
CREATE TRIGGER trg_enforce_merchant_deal_rules
  BEFORE UPDATE ON public.merchant_deals
  FOR EACH ROW EXECUTE FUNCTION public.enforce_merchant_deal_rules();

-- The RPC keeps its signature and membership check; the trigger now decides
-- whether this caller may make this change. A deal that does not exist (or
-- is not visible) still reports access denied.
CREATE OR REPLACE FUNCTION public.set_merchant_deal_status(_deal_id uuid, _status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.merchant_deals d
    WHERE d.id = _deal_id
      AND public.is_relationship_member(d.relationship_id)
  ) THEN
    RAISE EXCEPTION 'Access denied: not a member of this deal relationship';
  END IF;

  UPDATE public.merchant_deals
  SET status = _status, updated_at = now()
  WHERE id = _deal_id AND status IS DISTINCT FROM _status;
END;
$$;
GRANT EXECUTE ON FUNCTION public.set_merchant_deal_status(uuid, text) TO authenticated;
