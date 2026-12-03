-- Atomic merchant webhook receipt + observation application and conflicting-event-ID audit.
-- Stores only cryptographic hashes and event metadata; zero raw bodies, zero PII, zero ledger writes.
ALTER TABLE crm_merchant_webhook_events ADD COLUMN body_hash TEXT;
ALTER TABLE crm_merchant_webhook_events ADD COLUMN attempt_id TEXT;
ALTER TABLE crm_merchant_webhook_state ADD COLUMN conflict_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE crm_merchant_webhook_conflicts (
  mode TEXT NOT NULL CHECK (mode IN ('test', 'live')),
  event_key TEXT NOT NULL,
  existing_hash TEXT NOT NULL,
  conflicting_hash TEXT NOT NULL,
  event_name TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (mode, event_key, conflicting_hash)
);
