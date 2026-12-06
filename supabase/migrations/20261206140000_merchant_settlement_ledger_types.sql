-- Merchant transfers and settlements already use their own ledger types on
-- the client (merchant_settlement_in/out, merchant_adjustment, ...), but the
-- database only accepted the generic transfer_in/out values, so cash-sync had
-- to coerce them. That lost the merchant label every time the entry came back
-- from the cloud. Allow the client's full ledger vocabulary and the linked
-- entity types it already records.

alter table public.cash_ledger
  drop constraint if exists cash_ledger_type_check;

alter table public.cash_ledger
  add constraint cash_ledger_type_check check (type = any (array[
    'opening', 'deposit', 'withdrawal',
    'transfer_in', 'transfer_out',
    'stock_purchase', 'stock_refund', 'stock_edit_adjust',
    'reconcile', 'order_receipt',
    'sale_deposit',
    'merchant_funding_out', 'merchant_funding_return', 'merchant_sale_proceeds',
    'merchant_settlement_in', 'merchant_settlement_out', 'merchant_fee', 'merchant_adjustment',
    'loan_disbursement', 'loan_repayment'
  ]::text[]));

alter table public.cash_ledger
  drop constraint if exists cash_ledger_linked_entity_type_check;

alter table public.cash_ledger
  add constraint cash_ledger_linked_entity_type_check check (linked_entity_type = any (array[
    'batch', 'trade', 'customer_order', 'relationship', 'settlement', 'loan'
  ]::text[]));
