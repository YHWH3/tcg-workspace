-- Exact Patron attribution for merchant evidence. This is neither a ledger
-- nor refund evidence. It never enters a synced collection or public receipt.
CREATE TABLE crm_patron_payment_identities (
  environment TEXT NOT NULL CHECK (environment IN ('test','live')),
  payment_id TEXT NOT NULL,
  record_id TEXT NOT NULL,
  event_id TEXT NOT NULL REFERENCES website_ingest(event_id),
  event_kind TEXT NOT NULL CHECK (event_kind IN ('patron.paid','patron.refund_needed')),
  occurred_at INTEGER NOT NULL,
  PRIMARY KEY (environment,payment_id),
  UNIQUE (environment,record_id)
);
