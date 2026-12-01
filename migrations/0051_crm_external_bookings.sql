-- P5A: externally managed bookings (Rebirth booking system first). Contract: docs/integrations/rebirth-bookings.md.
-- Server-only CRM tables: never in shared/collections.ts, never synced, searched, notified or sent to AI context.
-- The source system stays authoritative for capacity, bookings, prices, payments, refunds and settlements; these
-- rows are a read-only import keyed by (source_system, environment, external_id) plus team coordination.
-- Additive: no existing table changes.

-- Per source and environment: independent kill switch and last-contact bookkeeping.
CREATE TABLE crm_ext_sources (
  source_system TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('live', 'test')),
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'paused')),
  reason TEXT,
  changed_by TEXT,
  changed_at INTEGER,
  rev INTEGER NOT NULL DEFAULT 1,
  last_received_at INTEGER,
  last_applied_at INTEGER,
  last_outcome TEXT,
  PRIMARY KEY (source_system, environment)
);

-- Source event -> canonical Workspace Event record, plus the newest observed source capacity snapshot.
CREATE TABLE crm_ext_event_map (
  source_system TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('live', 'test')),
  source_event_id TEXT NOT NULL,
  event_record_id TEXT,
  programme_slug TEXT,
  mapped_by TEXT,
  mapped_at INTEGER,
  rev INTEGER NOT NULL DEFAULT 1,
  capacity INTEGER,
  used INTEGER,
  remaining INTEGER,
  sales_paused INTEGER CHECK (sales_paused IS NULL OR sales_paused IN (0, 1)),
  observed_at INTEGER,
  first_seen_at INTEGER NOT NULL,
  PRIMARY KEY (source_system, environment, source_event_id)
);
CREATE UNIQUE INDEX crm_ext_event_map_record ON crm_ext_event_map(event_record_id) WHERE event_record_id IS NOT NULL;

CREATE TABLE crm_ext_bookings (
  source_system TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('live', 'test')),
  external_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('shared_ground', 'hosted_payment_page')),
  source_event_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('held', 'confirmed', 'expired', 'cancelled', 'exception')),
  overdue INTEGER NOT NULL DEFAULT 0 CHECK (overdue IN (0, 1)),
  currency TEXT NOT NULL,
  exponent INTEGER NOT NULL CHECK (exponent IN (0, 2, 3)),
  plan TEXT,
  method TEXT,
  catalogue_version TEXT,
  places INTEGER NOT NULL CHECK (places >= 0),
  lead_name TEXT,
  lead_email TEXT,
  person_id TEXT,
  match_state TEXT NOT NULL CHECK (match_state IN ('matched', 'ambiguous', 'unmatched', 'manual', 'manual_unlinked')),
  match_detail TEXT,
  contract_version INTEGER NOT NULL CHECK (contract_version IN (1, 2)),
  revision INTEGER NOT NULL CHECK (revision > 0),
  payload_hash TEXT NOT NULL,
  src_created_at INTEGER,
  src_confirmed_at INTEGER,
  src_cancelled_at INTEGER,
  src_hold_expires_at INTEGER,
  src_updated_at INTEGER,
  exceptions_json TEXT NOT NULL DEFAULT '[]',
  quarantined_revision INTEGER,
  first_received_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (source_system, environment, external_id)
);
CREATE INDEX crm_ext_bookings_event ON crm_ext_bookings(source_system, environment, source_event_id, status);
CREATE INDEX crm_ext_bookings_person ON crm_ext_bookings(person_id);
CREATE INDEX crm_ext_bookings_email ON crm_ext_bookings(lead_email);

CREATE TABLE crm_ext_attendees (
  source_system TEXT NOT NULL,
  environment TEXT NOT NULL,
  external_id TEXT NOT NULL,
  attendee_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  name TEXT,
  rate TEXT NOT NULL CHECK (rate IN ('low', 'high', 'legacy_fixed')),
  rate_label TEXT,
  amount_minor INTEGER,
  status TEXT NOT NULL CHECK (status IN ('active', 'cancelled', 'transferred')),
  PRIMARY KEY (source_system, environment, external_id, attendee_id)
);

-- Financial summary of one booking, in the booking currency. Readable only with crm.finance.read.
CREATE TABLE crm_ext_booking_money (
  source_system TEXT NOT NULL,
  environment TEXT NOT NULL,
  external_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  exponent INTEGER NOT NULL,
  amounts_available INTEGER NOT NULL CHECK (amounts_available IN (0, 1)),
  agreed_minor INTEGER,
  charges_minor INTEGER,
  adjustments_minor INTEGER,
  captured_minor INTEGER,
  refunded_minor INTEGER,
  credit_minor INTEGER,
  owed_minor INTEGER,
  balance_state TEXT NOT NULL CHECK (balance_state IN ('tracked', 'untracked', 'unavailable')),
  display_json TEXT,
  PRIMARY KEY (source_system, environment, external_id)
);

-- Payment references are unique per source and environment: one underlying payment is imported once.
CREATE TABLE crm_ext_payments (
  source_system TEXT NOT NULL,
  environment TEXT NOT NULL,
  payment_ref TEXT NOT NULL,
  external_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('online', 'bank_transfer', 'payment_page')),
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  captured_at INTEGER,
  fee_inr_paise INTEGER,
  tax_inr_paise INTEGER,
  base_inr_paise INTEGER,
  settlement_id TEXT,
  settled_inr_paise INTEGER,
  PRIMARY KEY (source_system, environment, payment_ref)
);
CREATE INDEX crm_ext_payments_booking ON crm_ext_payments(source_system, environment, external_id);

CREATE TABLE crm_ext_refunds (
  source_system TEXT NOT NULL,
  environment TEXT NOT NULL,
  refund_ref TEXT NOT NULL,
  external_id TEXT NOT NULL,
  payment_ref TEXT,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  PRIMARY KEY (source_system, environment, refund_ref)
);
CREATE INDEX crm_ext_refunds_booking ON crm_ext_refunds(source_system, environment, external_id);

CREATE TABLE crm_ext_transfers (
  source_system TEXT NOT NULL,
  environment TEXT NOT NULL,
  external_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  expected_minor INTEGER,
  currency TEXT NOT NULL,
  received_minor INTEGER,
  received_currency TEXT,
  deductions_minor INTEGER,
  verified INTEGER NOT NULL CHECK (verified IN (0, 1)),
  PRIMARY KEY (source_system, environment, external_id, position)
);

-- Every revision ever received with its body hash: durable idempotency and same-revision conflict detection.
CREATE TABLE crm_ext_revisions (
  source_system TEXT NOT NULL,
  environment TEXT NOT NULL,
  external_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  payload_hash TEXT NOT NULL,
  contract_version INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('applied', 'ignored_older', 'quarantined')),
  received_at INTEGER NOT NULL,
  PRIMARY KEY (source_system, environment, external_id, revision)
);
CREATE TRIGGER crm_ext_revisions_no_update BEFORE UPDATE ON crm_ext_revisions
BEGIN SELECT RAISE(ABORT, 'crm_ext_revisions is append-only'); END;
CREATE TRIGGER crm_ext_revisions_no_delete BEFORE DELETE ON crm_ext_revisions
BEGIN SELECT RAISE(ABORT, 'crm_ext_revisions is append-only'); END;

-- Conflicting or unappliable payloads held for a person. Payload is bounded and finance-gated on read.
CREATE TABLE crm_ext_quarantine (
  id TEXT PRIMARY KEY,
  source_system TEXT NOT NULL,
  environment TEXT NOT NULL,
  external_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  payload_hash TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('revision_conflict', 'payment_reference_conflict', 'refund_reference_conflict')),
  payload TEXT,
  received_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'resolved')),
  resolved_by TEXT,
  resolved_at INTEGER,
  resolution TEXT,
  UNIQUE (source_system, environment, external_id, revision, payload_hash)
);
CREATE INDEX crm_ext_quarantine_state ON crm_ext_quarantine(state, received_at);

-- Team coordination: editable in Workspace/CRM, never written back to the source.
CREATE TABLE crm_ext_coordination (
  source_system TEXT NOT NULL,
  environment TEXT NOT NULL,
  external_id TEXT NOT NULL,
  assignee_id TEXT,
  arrival TEXT NOT NULL DEFAULT 'not_checked' CHECK (arrival IN ('not_checked', 'expected', 'arrived', 'no_show')),
  follow_up_on TEXT,
  team_note TEXT,
  rev INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at INTEGER,
  PRIMARY KEY (source_system, environment, external_id)
);
