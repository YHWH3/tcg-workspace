-- P5A review closure (additive). Keeps verified financial information when a later source snapshot is incomplete,
-- and lets event-level changes (capacity, sales paused) arrive without a booking update. Server-only tables.

-- Revision of the booking update that last carried amounts. Lower than the booking's revision: amounts are kept
-- from an earlier update (a later one arrived without them) and are shown as such.
ALTER TABLE crm_ext_booking_money ADD COLUMN amounts_revision INTEGER;

-- Payments and refunds are append-only at the source. A row missing from the latest update is kept, not deleted,
-- and shown for review; the revision that last listed it is recorded here.
ALTER TABLE crm_ext_payments ADD COLUMN last_seen_revision INTEGER;
ALTER TABLE crm_ext_refunds ADD COLUMN last_seen_revision INTEGER;

-- Highest event-message revision received for this source event (event messages, contract v2 "type": "event").
ALTER TABLE crm_ext_event_map ADD COLUMN source_event_revision INTEGER;
