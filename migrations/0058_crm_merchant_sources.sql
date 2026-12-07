-- Observation and association only. Neither table can post to a financial ledger.
CREATE TABLE crm_merchant_source_progress (
  mode TEXT NOT NULL CHECK (mode IN ('test', 'live')),
  kind TEXT NOT NULL CHECK (kind IN ('settlement_recon', 'payment_link')),
  lane TEXT NOT NULL CHECK (lane IN ('history', 'recent')),
  history_start INTEGER NOT NULL,
  complete_through INTEGER,
  window_start INTEGER,
  window_end INTEGER,
  cycle_end INTEGER,
  page_offset INTEGER NOT NULL DEFAULT 0,
  next_run_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  last_success_at INTEGER,
  last_error TEXT,
  failures INTEGER NOT NULL DEFAULT 0,
  last_queue_delay_ms INTEGER,
  PRIMARY KEY (mode, kind, lane)
);

CREATE TABLE crm_merchant_settlement_associations (
  mode TEXT NOT NULL CHECK (mode IN ('test', 'live')),
  kind TEXT NOT NULL CHECK (kind IN ('payment', 'refund')),
  id TEXT NOT NULL,
  settlement_id TEXT NOT NULL,
  payment_id TEXT,
  observed_at INTEGER NOT NULL,
  PRIMARY KEY (mode, kind, id, settlement_id)
);

CREATE TABLE crm_merchant_payment_links (
  mode TEXT NOT NULL CHECK (mode IN ('test', 'live')),
  id TEXT NOT NULL,
  status TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  amount_paid_minor INTEGER NOT NULL,
  accept_partial INTEGER NOT NULL CHECK (accept_partial IN (0, 1)),
  first_min_partial_minor INTEGER,
  native_reference TEXT,
  order_id TEXT,
  payment_ids TEXT NOT NULL CHECK (json_valid(payment_ids)),
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  observed_at INTEGER NOT NULL,
  PRIMARY KEY (mode, id)
);

CREATE INDEX crm_merchant_payment_link_recency
  ON crm_merchant_payment_links(mode, created_at DESC, id DESC);
CREATE TABLE crm_merchant_payment_link_associations (
  mode TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  link_id TEXT NOT NULL,
  PRIMARY KEY (mode, payment_id, link_id)
);
