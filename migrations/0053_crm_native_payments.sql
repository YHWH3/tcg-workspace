-- P5B (crm-p5b-v1): native payment-provider links, verified provider events, provider payment and refund
-- evidence, and the reconciliation queue for CRM-native bookings and memberships.
-- Strictly additive (#53). Server-only D1 tables; never in shared/collections.ts. Imported Rebirth records
-- (crm_ext_*) never enter these tables or crm_ledger_entries (A-29).

-- Provider accounts. Credentials are Worker secret binding NAMES only; values never enter D1.
-- Every account starts disabled. Simulated accounts work only under WORKSPACE_ENV=local-test; Razorpay accounts
-- additionally need the explicit CRM_PAYMENT_TRANSPORT activation binding (fail closed).
CREATE TABLE crm_payment_accounts (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('razorpay', 'simulated')),
  label TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'disabled' CHECK (mode IN ('disabled', 'simulated', 'test', 'live')),
  provider_account_id TEXT NOT NULL CHECK (length(provider_account_id) BETWEEN 4 AND 64),
  key_secret_name TEXT CHECK (key_secret_name IS NULL OR key_secret_name GLOB '[A-Z0-9_]*'),
  webhook_secret_name TEXT CHECK (webhook_secret_name IS NULL OR webhook_secret_name GLOB '[A-Z0-9_]*'),
  previous_webhook_secret_name TEXT CHECK (previous_webhook_secret_name IS NULL OR previous_webhook_secret_name GLOB '[A-Z0-9_]*'),
  allow_partial INTEGER NOT NULL DEFAULT 0 CHECK (allow_partial IN (0, 1)),
  simulated_behavior TEXT,
  rev INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (provider <> 'simulated' OR mode IN ('simulated', 'disabled')),
  CHECK (provider <> 'razorpay' OR mode IN ('test', 'live', 'disabled')),
  UNIQUE (provider, provider_account_id, mode)
);

-- One row per provider link intent. `id` is also the provider reference (Razorpay reference_id, <= 40 chars,
-- unique per link). Each intent owns exactly one P4 payment request so the existing allocation and snapshot
-- fences account for it. The intent is committed BEFORE any provider call.
CREATE TABLE crm_payment_links (
  id TEXT PRIMARY KEY CHECK (length(id) <= 40),
  payment_request_id TEXT NOT NULL UNIQUE REFERENCES crm_payment_requests(id),
  -- 1 when the link created its payment request; 0 when it extends an existing open request (never closed by the link).
  owns_request INTEGER NOT NULL DEFAULT 1 CHECK (owns_request IN (0, 1)),
  account_id TEXT NOT NULL REFERENCES crm_payment_accounts(id),
  object_type TEXT NOT NULL CHECK (object_type IN ('booking', 'membership')),
  object_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
  accept_partial INTEGER NOT NULL DEFAULT 0 CHECK (accept_partial IN (0, 1)),
  first_min_partial_minor INTEGER CHECK (first_min_partial_minor IS NULL OR first_min_partial_minor > 0),
  state TEXT NOT NULL CHECK (
    state IN ('creating', 'issued', 'partially_paid', 'paid', 'cancelling', 'cancelled', 'expired', 'failed')
  ),
  provider_link_id TEXT UNIQUE,
  provider_order_id TEXT,
  short_url TEXT,
  expires_at INTEGER NOT NULL,
  -- Number of provider create/lookup/cancel attempts; non-zero means an earlier outcome may be unknown.
  attempts INTEGER NOT NULL DEFAULT 0,
  next_check_at INTEGER,
  lease_until INTEGER,
  last_error_class TEXT,
  replaces_link_id TEXT REFERENCES crm_payment_links(id),
  rev INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER
);
-- Never two independently payable links for the same obligation (split payments need reviewed rules).
CREATE UNIQUE INDEX crm_payment_links_one_open
  ON crm_payment_links(object_type, object_id, currency)
  WHERE state IN ('creating', 'issued', 'partially_paid', 'cancelling');
CREATE INDEX crm_payment_links_object ON crm_payment_links(object_type, object_id, created_at DESC);
CREATE INDEX crm_payment_links_recovery ON crm_payment_links(state, next_check_at);

-- Durable acceptance of signature-verified provider events. Only bounded normalised facts are kept, never the raw
-- payload. The same event key with a different body hash is a conflicting replay.
CREATE TABLE crm_payment_events (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES crm_payment_accounts(id),
  event_key TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  event_type TEXT NOT NULL,
  provider_created_at INTEGER,
  facts_json TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'received' CHECK (state IN ('received', 'applied', 'ignored', 'review')),
  outcome TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  lease_until INTEGER,
  received_at INTEGER NOT NULL,
  processed_at INTEGER,
  UNIQUE (account_id, event_key)
);
CREATE INDEX crm_payment_events_pending ON crm_payment_events(state, next_attempt_at);

-- Transaction-level identity of verified captured payments. A payment identifier is recorded once per provider;
-- the ledger receipt it produces is unique (ledger idempotency key `provider:<provider>:<payment id>`).
CREATE TABLE crm_provider_payments (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES crm_payment_accounts(id),
  provider_payment_id TEXT NOT NULL,
  link_id TEXT REFERENCES crm_payment_links(id),
  object_type TEXT CHECK (object_type IS NULL OR object_type IN ('booking', 'membership')),
  object_id TEXT,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
  method TEXT,
  international INTEGER CHECK (international IS NULL OR international IN (0, 1)),
  fee_minor INTEGER,
  tax_minor INTEGER,
  captured_at INTEGER,
  disposition TEXT NOT NULL CHECK (disposition IN ('ledger', 'review')),
  ledger_entry_id TEXT UNIQUE REFERENCES crm_ledger_entries(id),
  first_event_id TEXT,
  recorded_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1,
  UNIQUE (provider, provider_payment_id)
);
CREATE INDEX crm_provider_payments_link ON crm_provider_payments(link_id);
CREATE INDEX crm_provider_payments_object ON crm_provider_payments(object_type, object_id);

-- Provider refund evidence. A refund never changes attendance or cancellation. The ledger refund entry is written
-- only by the human, dual-controlled `refund.issue` citing a processed provider refund (once: ledger_entry_id UNIQUE).
CREATE TABLE crm_provider_refunds (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES crm_payment_accounts(id),
  provider_refund_id TEXT NOT NULL,
  provider_payment_id TEXT NOT NULL,
  object_type TEXT CHECK (object_type IS NULL OR object_type IN ('booking', 'membership')),
  object_id TEXT,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
  status TEXT NOT NULL CHECK (status IN ('created', 'pending', 'processed', 'failed')),
  refund_request_id TEXT UNIQUE REFERENCES crm_refund_requests(id),
  ledger_entry_id TEXT UNIQUE REFERENCES crm_ledger_entries(id),
  first_seen_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1,
  UNIQUE (provider, provider_refund_id)
);
CREATE INDEX crm_provider_refunds_payment ON crm_provider_refunds(provider, provider_payment_id);
CREATE INDEX crm_provider_refunds_object ON crm_provider_refunds(object_type, object_id);

-- Reconciliation and exception queue. One open item per dedupe key; resolution is human and capability-protected.
CREATE TABLE crm_payment_reviews (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN (
    'unmatched_payment', 'amount_mismatch', 'currency_mismatch', 'residency_unverified', 'late_payment',
    'overpayment', 'multiple_payments', 'payment_identity_conflict', 'conflicting_event',
    'refund_pending', 'refund_failed', 'refund_unlinked', 'refund_terminal_conflict',
    'link_outcome_unknown', 'link_cancel_conflict', 'stale_link', 'settlement_discrepancy'
  )),
  dedupe_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  account_id TEXT,
  object_type TEXT CHECK (object_type IS NULL OR object_type IN ('booking', 'membership')),
  object_id TEXT,
  link_id TEXT,
  provider_payment_id TEXT,
  provider_refund_id TEXT,
  amount_minor INTEGER,
  currency TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}',
  opened_at INTEGER NOT NULL,
  resolved_by TEXT,
  resolved_at INTEGER,
  resolution_note TEXT,
  rev INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
CREATE INDEX crm_payment_reviews_status ON crm_payment_reviews(status, opened_at DESC);
CREATE INDEX crm_payment_reviews_object ON crm_payment_reviews(object_type, object_id);
