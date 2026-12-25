-- psql -X -v ON_ERROR_STOP=1 -d <empty disposable database> -f supabase/tests/settlement-decisions.sql
BEGIN;
\ir merchant-deal-rules/harness.sql
DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE PUBLICATION supabase_realtime;
CREATE FUNCTION public.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END;
$$;
ALTER TABLE public.merchant_profiles ADD COLUMN status text DEFAULT 'active';
ALTER TABLE public.merchant_relationships ADD COLUMN status text DEFAULT 'active';
CREATE TABLE public.merchant_settlements (
  id uuid PRIMARY KEY, deal_id uuid NOT NULL, relationship_id uuid, settled_by uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending'
);
ALTER TABLE public.merchant_settlements ENABLE ROW LEVEL SECURITY;
CREATE POLICY baseline_insert ON public.merchant_settlements FOR INSERT WITH CHECK (true);
\ir ../migrations/20260323084848_93e61299-8604-4b20-99d3-70e87d9668aa.sql
\ir ../migrations/20260405120000_capital_ledger_reversal_and_settlement_rpcs.sql
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.merchant_settlements TO authenticated;
GRANT INSERT ON public.deal_capital_ledger TO authenticated;
\ir ../migrations/20261225120000_secure_settlement_decisions.sql

INSERT INTO merchant_profiles(user_id, merchant_id) VALUES
  (md5('alice')::uuid, 'A'), (md5('bob')::uuid, 'B'), (md5('carol')::uuid, 'C');
INSERT INTO merchant_relationships(id, merchant_a_id, merchant_b_id, status) VALUES
  (md5('ab')::uuid, 'A', 'B', 'active'), (md5('ac')::uuid, 'A', 'C', 'ended');
INSERT INTO merchant_deals(id, relationship_id, created_by) VALUES
  (md5('deal')::uuid, md5('ab')::uuid, md5('alice')::uuid),
  (md5('old')::uuid, md5('ac')::uuid, md5('alice')::uuid);
INSERT INTO merchant_settlements(id, deal_id, relationship_id, settled_by) VALUES
  (md5('old')::uuid, md5('old')::uuid, md5('ac')::uuid, md5('alice')::uuid),
  (md5('wrong')::uuid, md5('old')::uuid, md5('ab')::uuid, md5('alice')::uuid),
  (md5('reverse')::uuid, md5('deal')::uuid, md5('ab')::uuid, md5('bob')::uuid);

DO $$ BEGIN
  ASSERT NOT has_function_privilege('anon','approve_settlement(uuid)','EXECUTE');
  ASSERT NOT has_function_privilege('anon','reject_settlement(uuid,uuid)','EXECUTE');
  ASSERT NOT has_function_privilege('authenticated','apply_settlement_decision(uuid,boolean)','EXECUTE');
  ASSERT NOT has_table_privilege('authenticated','merchant_settlements','UPDATE');
END $$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  alice uuid := md5('alice')::uuid;
  bob uuid := md5('bob')::uuid;
  carol uuid := md5('carol')::uuid;
  caller text;
  target uuid;
BEGIN
  PERFORM set_config('test.uid', alice::text, true);
  INSERT INTO merchant_settlements(id, deal_id, relationship_id, settled_by)
  SELECT md5(label)::uuid, md5('deal')::uuid, md5('ab')::uuid, alice
  FROM unnest(ARRAY['approve','reject','race']) AS label;
  BEGIN
    INSERT INTO merchant_settlements(id, deal_id, relationship_id, settled_by, status)
    VALUES (gen_random_uuid(), md5('deal')::uuid, md5('ab')::uuid, alice, 'approved');
    RAISE EXCEPTION 'Accepted a preapproved insert';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  FOREACH caller IN ARRAY ARRAY['',alice::text,carol::text] LOOP
    PERFORM set_config('test.uid', caller, true);
    BEGIN
      PERFORM approve_settlement(md5('approve')::uuid);
      RAISE EXCEPTION 'Unauthorized approval';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
      PERFORM reject_settlement(md5('reject')::uuid, bob);
      RAISE EXCEPTION 'Unauthorized rejection';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  FOREACH target IN ARRAY ARRAY[md5('wrong')::uuid,md5('old')::uuid] LOOP
    PERFORM set_config('test.uid', (CASE WHEN target = md5('old')::uuid THEN carol ELSE bob END)::text, true);
    BEGIN
      PERFORM approve_settlement(target);
      RAISE EXCEPTION 'Accepted inconsistent or ended relationship';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $$;
RESET ROLE;
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM merchant_settlements WHERE status <> 'pending' OR decided_by IS NOT NULL);
END $$;

INSERT INTO settlement_periods(id, deal_id, relationship_id, cadence, period_key, period_start,
                               period_end, settlement_id, status, settled_amount)
SELECT md5(label)::uuid, md5('deal')::uuid, md5('ab')::uuid, 'monthly', label, now(),
       now(), md5(label)::uuid, 'pending_settlement', 50
FROM unnest(ARRAY['approve','reject','race']) AS label;
INSERT INTO deal_capital_ledger(deal_id, relationship_id, type, amount, period_id, initiated_by, pool_balance_after)
SELECT deal_id, relationship_id, 'payout', 50, id, md5('alice')::uuid, 125 FROM settlement_periods;

SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM set_config('test.uid', md5('bob')::uuid::text, true);
  PERFORM approve_settlement(md5('approve')::uuid);
  PERFORM reject_settlement(md5('reject')::uuid, md5('carol')::uuid);
  BEGIN
    PERFORM reject_settlement(md5('reject')::uuid);
    RAISE EXCEPTION 'Accepted a duplicate decision';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('test.uid', md5('alice')::uuid::text, true);
  PERFORM reject_settlement(md5('reverse')::uuid);
END $$;
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT status = 'approved' AND decided_by = md5('bob')::uuid AND decided_at IS NOT NULL
          FROM merchant_settlements WHERE id = md5('approve')::uuid);
  ASSERT (SELECT status = 'settled' FROM settlement_periods WHERE period_key = 'approve');
  ASSERT (SELECT status = 'rejected' AND decided_by = md5('alice')::uuid
          FROM merchant_settlements WHERE id = md5('reverse')::uuid);
  ASSERT (SELECT status = 'due' AND settlement_id IS NULL AND settled_amount = 0
          FROM settlement_periods WHERE period_key = 'reject');
  ASSERT (SELECT count(*) = 1 FROM deal_capital_ledger WHERE type = 'reversal');
  ASSERT (SELECT initiated_by = md5('bob')::uuid AND pool_balance_after = 125
          AND original_entry_id IS NOT NULL AND amount = 50 FROM deal_capital_ledger WHERE type = 'reversal');
END $$;
ROLLBACK;
