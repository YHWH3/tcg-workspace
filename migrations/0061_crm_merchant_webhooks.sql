-- Observation-only merchant webhook delivery log and coverage state.
-- Stores zero raw webhook bodies, zero customer PII, and never posts to crm_ledger_entries.
CREATE TABLE crm_merchant_webhook_events (
  mode TEXT NOT NULL CHECK (mode IN ('test', 'live')),
  event_key TEXT NOT NULL,
  event_name TEXT NOT NULL,
  account_id TEXT NOT NULL,
  entity_kind TEXT,
  entity_id TEXT,
  event_created_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('applied', 'ignored', 'account_mismatch', 'malformed')),
  PRIMARY KEY (mode, event_key)
);

CREATE INDEX crm_merchant_webhook_events_recent
  ON crm_merchant_webhook_events(mode, received_at DESC, event_key DESC);

CREATE TABLE crm_merchant_webhook_state (
  mode TEXT PRIMARY KEY CHECK (mode IN ('test', 'live')),
  account_id TEXT NOT NULL,
  enabled_since INTEGER NOT NULL,
  last_received_at INTEGER,
  last_applied_at INTEGER,
  last_event_name TEXT,
  applied_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  ignored_count INTEGER NOT NULL DEFAULT 0,
  mismatch_count INTEGER NOT NULL DEFAULT 0
);
