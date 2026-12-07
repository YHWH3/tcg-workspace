ALTER TABLE crm_ext_quarantine ADD COLUMN payload_purged_at INTEGER;

CREATE INDEX crm_ext_quarantine_purge_due ON crm_ext_quarantine(resolved_at, id)
  WHERE source_system = 'rebirth-booking' AND state = 'resolved' AND payload_purged_at IS NULL
    AND (payload IS NOT NULL OR resolution IS NOT NULL);
