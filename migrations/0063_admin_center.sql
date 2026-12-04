-- Admin Center foundation: password lifecycle, groups/teams, authentication policy,
-- optional TOTP MFA (Web Crypto, zero external dependencies), and admin re-authentication.
-- Strictly additive; preserves all existing users, sessions, records, and grants.

ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN temp_password_expires_at INTEGER;
ALTER TABLE users ADD COLUMN password_changed_at INTEGER;
ALTER TABLE users ADD COLUMN last_login_at INTEGER;
ALTER TABLE users ADD COLUMN deleted_at INTEGER;

CREATE TABLE IF NOT EXISTS admin_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'team' CHECK(kind IN ('team','programme','governance')),
  programme_slug TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_group_members (
  group_id TEXT NOT NULL REFERENCES admin_groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('lead','member')),
  added_by TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_admin_group_members_user ON admin_group_members(user_id);

CREATE TABLE IF NOT EXISTS auth_policy (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  min_password_length INTEGER NOT NULL DEFAULT 12,
  require_mixed_case INTEGER NOT NULL DEFAULT 1,
  require_number INTEGER NOT NULL DEFAULT 1,
  require_symbol INTEGER NOT NULL DEFAULT 0,
  temp_password_ttl_hours INTEGER NOT NULL DEFAULT 24,
  max_failed_attempts INTEGER NOT NULL DEFAULT 5,
  lockout_minutes INTEGER NOT NULL DEFAULT 15,
  reauth_window_minutes INTEGER NOT NULL DEFAULT 15,
  mfa_mode TEXT NOT NULL DEFAULT 'optional' CHECK(mfa_mode IN ('optional','recommended')),
  updated_by TEXT,
  updated_at INTEGER
);

INSERT OR IGNORE INTO auth_policy (id) VALUES (1);

CREATE TABLE IF NOT EXISTS user_mfa (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  totp_secret TEXT,
  pending_secret TEXT,
  enabled_at INTEGER,
  recovery_codes_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_reauth (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verified_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_reauth_user ON admin_reauth(user_id, expires_at);
