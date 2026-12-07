-- Protected dashboard export observations for Payment Page attribution only.
-- Stores zero customer contact, card, notes, or custom form responses, and never posts to crm_ledger_entries.
CREATE TABLE crm_merchant_payment_page_associations (
  mode TEXT NOT NULL CHECK (mode IN ('test', 'live')),
  payment_id TEXT NOT NULL,
  payment_page_id TEXT NOT NULL,
  order_id TEXT,
  page_title TEXT,
  item_name TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  item_amount_minor INTEGER,
  total_amount_minor INTEGER,
  payment_status TEXT,
  export_sha256 TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  PRIMARY KEY (mode, payment_id, payment_page_id, item_name)
);

CREATE INDEX crm_merchant_payment_page_by_payment
  ON crm_merchant_payment_page_associations(mode, payment_id, payment_page_id);
