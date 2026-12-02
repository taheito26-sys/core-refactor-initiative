\set ON_ERROR_STOP off
\set QUIET on
-- users: A1, A2 = merchant MA (creator side); B = merchant MB (partner); C = outsider MC; ADM = admin
INSERT INTO merchant_profiles VALUES ('00000000-0000-0000-0000-0000000000a1','MA'),('00000000-0000-0000-0000-0000000000a2','MA'),('00000000-0000-0000-0000-0000000000b1','MB'),('00000000-0000-0000-0000-0000000000c1','MC');
INSERT INTO user_roles VALUES ('00000000-0000-0000-0000-00000000ad01','admin');
INSERT INTO merchant_relationships VALUES ('11111111-1111-1111-1111-111111111111','MA','MB');
INSERT INTO merchant_deals (id, relationship_id, created_by, amount, notes, metadata) VALUES
 ('d0000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000a1',15000,'quantity: 3934 | sell_price: 3.82 | partner_ratio: 50, merchant_ratio: 50','{"partner_ratio":50}'),
 ('d0000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000a1',8000,'quantity: 2000 | sell_price: 4 | partner_ratio: 40, merchant_ratio: 60','{"partner_ratio":40}');

CREATE FUNCTION pg_temp.try(label text, who text, stmt text, expect_ok boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE ok boolean := true; msg text := '';
BEGIN
  PERFORM set_config('test.uid', who, false);
  BEGIN EXECUTE stmt; EXCEPTION WHEN others THEN ok := false; msg := SQLERRM; END;
  RAISE NOTICE '% | % | expected %, got % %', CASE WHEN ok = expect_ok THEN 'PASS' ELSE 'FAIL' END, label, CASE WHEN expect_ok THEN 'allowed' ELSE 'blocked' END, CASE WHEN ok THEN 'allowed' ELSE 'blocked:' END, msg;
END $$;

\set D1 '''d0000000-0000-0000-0000-000000000001'''
\set D2 '''d0000000-0000-0000-0000-000000000002'''
\set A1 '00000000-0000-0000-0000-0000000000a1'
\set A2 '00000000-0000-0000-0000-0000000000a2'
\set B1 '00000000-0000-0000-0000-0000000000b1'
\set C1 '00000000-0000-0000-0000-0000000000c1'
\set ADM '00000000-0000-0000-0000-00000000ad01'

SELECT pg_temp.try('01 creator approves own pending deal (out)', :'A1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000001','approved')$$, false);
SELECT pg_temp.try('02 creator teammate approves it', :'A2', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000001','approved')$$, false);
SELECT pg_temp.try('03 outsider approves', :'C1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000001','approved')$$, false);
SELECT pg_temp.try('04 partner changes the terms (in)', :'B1', $$UPDATE merchant_deals SET amount = 1 WHERE id='d0000000-0000-0000-0000-000000000001'$$, false);
SELECT pg_temp.try('05 partner approves pending deal (in)', :'B1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000001','approved')$$, true);
SELECT pg_temp.try('06 partner approves again (no change)', :'B1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000001','approved')$$, true);
SELECT pg_temp.try('07 partner rejects after approving', :'B1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000001','rejected')$$, false);
SELECT pg_temp.try('08 partner cancels creator deal', :'B1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000001','cancelled')$$, false);
SELECT pg_temp.try('09 creator edits approved deal keeping it approved', :'A1', $$UPDATE merchant_deals SET amount = 15100 WHERE id='d0000000-0000-0000-0000-000000000001'$$, false);
SELECT pg_temp.try('10 creator edits approved deal and resubmits (out)', :'A1', $$UPDATE merchant_deals SET amount = 15100, notes = 'quantity: 3934 | sell_price: 3.84', status = 'pending' WHERE id='d0000000-0000-0000-0000-000000000001'$$, true);
SELECT pg_temp.try('11 partner approves the edit (in)', :'B1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000001','approved')$$, true);
SELECT pg_temp.try('12 creator cancels approved deal (out)', :'A1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000001','cancelled')$$, true);
SELECT pg_temp.try('13 partner approves cancelled deal', :'B1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000001','approved')$$, false);
SELECT pg_temp.try('14 creator reopens cancelled deal', :'A1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000001','pending')$$, false);
SELECT pg_temp.try('15 creator edits cancelled deal', :'A1', $$UPDATE merchant_deals SET amount = 1, status = 'pending' WHERE id='d0000000-0000-0000-0000-000000000001'$$, false);
SELECT pg_temp.try('16 partner rejects 60/40 deal (in)', :'B1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000002','rejected')$$, true);
SELECT pg_temp.try('17 partner approves rejected deal', :'B1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000002','approved')$$, false);
SELECT pg_temp.try('18 creator teammate fixes and resubmits (out)', :'A2', $$UPDATE merchant_deals SET notes = 'quantity: 2000 | sell_price: 4 | partner_ratio: 50, merchant_ratio: 50', status = 'pending' WHERE id='d0000000-0000-0000-0000-000000000002'$$, true);
SELECT pg_temp.try('19 partner approves resubmitted deal (in)', :'B1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000002','approved')$$, true);
SELECT pg_temp.try('20 unknown status word', :'A1', $$SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000002','active')$$, false);
SELECT pg_temp.try('21 partner moves deal to another relationship', :'B1', $$UPDATE merchant_deals SET relationship_id = gen_random_uuid() WHERE id='d0000000-0000-0000-0000-000000000002'$$, false);
SELECT pg_temp.try('22 partner records realized profit (settlement field)', :'B1', $$UPDATE merchant_deals SET realized_pnl = 120 WHERE id='d0000000-0000-0000-0000-000000000002'$$, true);
SELECT pg_temp.try('23 admin corrects any deal', :'ADM', $$UPDATE merchant_deals SET status = 'pending', amount = 7999 WHERE id='d0000000-0000-0000-0000-000000000001'$$, true);
SELECT pg_temp.try('24 server job (no user) updates', '', $$UPDATE merchant_deals SET status = 'approved' WHERE id='d0000000-0000-0000-0000-000000000001'$$, true);
SELECT pg_temp.try('25 creator cancels pending deal (out)', :'A1', $$UPDATE merchant_deals SET status='pending' WHERE false; SELECT set_merchant_deal_status('d0000000-0000-0000-0000-000000000002','cancelled')$$, true);
SELECT id, status, amount FROM merchant_deals ORDER BY id;
