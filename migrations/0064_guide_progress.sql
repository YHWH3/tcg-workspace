-- Guided course progress (server-only; never a synced collection).
-- One bounded JSON document per account, merged with shared/guide.ts rules.
-- Holds chapter/step ids and timestamps only: no workspace content, no authority.
CREATE TABLE IF NOT EXISTS guide_progress (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 state TEXT NOT NULL CHECK (length(state) <= 49152 AND json_valid(state)),
 version INTEGER NOT NULL DEFAULT 1,
 updated_at INTEGER NOT NULL
);
