-- Preserve the last recorded Rebirth retained-funds evidence and its source revision.
-- Existing imports have unknown coverage until the sender supplies the field.
ALTER TABLE crm_ext_booking_money ADD COLUMN retained_minor INTEGER CHECK (retained_minor IS NULL OR retained_minor >= 0);
ALTER TABLE crm_ext_booking_money ADD COLUMN retained_revision INTEGER CHECK (retained_revision IS NULL OR retained_revision > 0);
