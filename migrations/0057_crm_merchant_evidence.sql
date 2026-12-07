-- Provider observations only. This migration cannot create CRM obligations,
-- receipts, refunds, allocations, bank evidence, or any workspace records.
CREATE TABLE crm_merchant_evidence (
  mode TEXT NOT NULL CHECK (mode IN ('test', 'live')),
  kind TEXT NOT NULL CHECK (kind IN ('payment', 'refund', 'settlement', 'dispute')),
  id TEXT NOT NULL,
  payment_id TEXT,
  status TEXT,
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  payment_captured INTEGER CHECK (payment_captured IN (0,1)),
  payment_refunded_minor INTEGER CHECK (payment_refunded_minor >= 0),
  fee_minor INTEGER,
  tax_minor INTEGER,
  fee_currency TEXT,
  base_amount_minor INTEGER,
  base_currency TEXT,
  reference TEXT,
  created_at INTEGER NOT NULL,
  observed_at INTEGER NOT NULL,
  next_watch_at INTEGER NOT NULL DEFAULT 0,
  watch_token TEXT,
  PRIMARY KEY (mode, kind, id)
);

CREATE INDEX crm_merchant_evidence_recent ON crm_merchant_evidence(mode, created_at DESC, kind DESC, id DESC);
CREATE INDEX crm_merchant_evidence_currency ON crm_merchant_evidence(mode, currency, created_at DESC, kind DESC, id DESC);

CREATE INDEX crm_merchant_evidence_watch ON crm_merchant_evidence(mode, next_watch_at, observed_at)
  WHERE status IN ('created', 'authorized', 'pending', 'open', 'under_review', 'action_required', 'in_progress');

CREATE TABLE crm_merchant_evidence_source (
  mode TEXT PRIMARY KEY CHECK (mode IN ('test', 'live')),
  credential_fingerprint TEXT NOT NULL
);

CREATE TABLE crm_merchant_evidence_progress (
  mode TEXT NOT NULL CHECK (mode IN ('test', 'live')),
  kind TEXT NOT NULL CHECK (kind IN ('payment', 'refund', 'settlement', 'dispute')),
  lane TEXT NOT NULL CHECK (lane IN ('history', 'recent')),
  history_start INTEGER NOT NULL,
  window_start INTEGER,
  window_end INTEGER,
  cycle_end INTEGER,
  page_offset INTEGER NOT NULL DEFAULT 0,
  complete_through INTEGER,
  last_success_at INTEGER,
  last_error TEXT,
  failures INTEGER NOT NULL DEFAULT 0,
  next_run_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  PRIMARY KEY (mode, kind, lane)
);
