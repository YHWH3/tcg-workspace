const QUARANTINE_RETENTION_MS = 30 * 86_400_000;
const QUARANTINE_PURGE_BATCH = 25;

// Resolved case identity, review actor/time, hash and revision survive. The raw
// envelope and free-text resolution may both contain sensitive information.
export function purgeResolvedRebirthQuarantine(db: D1Database, now: number) {
  return db.prepare(`UPDATE crm_ext_quarantine
    SET payload = NULL, resolution = NULL, payload_purged_at = ?1
    WHERE id IN (
      SELECT id FROM crm_ext_quarantine
      WHERE source_system = 'rebirth-booking' AND state = 'resolved' AND payload_purged_at IS NULL
        AND (payload IS NOT NULL OR resolution IS NOT NULL) AND resolved_at <= ?2
      ORDER BY resolved_at, id LIMIT ?3
    )`).bind(now, now - QUARANTINE_RETENTION_MS, QUARANTINE_PURGE_BATCH).run();
}
