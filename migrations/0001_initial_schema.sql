-- Mazari Link Zone - Cloudflare D1 Schema Migration
-- Preserves all 4 core tables, constraints, and indexes + D1-backed rate limiting

CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_uuid TEXT NOT NULL UNIQUE,
  last_ip_hash TEXT NOT NULL,
  fingerprint_hash TEXT,
  is_blocked INTEGER NOT NULL DEFAULT 0,
  block_reason TEXT,
  last_submitted_at TEXT,
  cooldown_reset_at TEXT,
  total_submissions INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT 'Owner',
  token_version INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference_code TEXT NOT NULL UNIQUE,
  device_id INTEGER NOT NULL REFERENCES devices(id),
  device_uuid_snapshot TEXT NOT NULL,
  raw_url TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  invite_code TEXT NOT NULL,
  group_name TEXT,
  category TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'copied', 'deleted')),
  rejection_reason TEXT,
  spam_score INTEGER NOT NULL DEFAULT 0,
  submitted_ip_hash TEXT NOT NULL,
  user_agent TEXT,
  submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  reviewed_by_admin_id INTEGER REFERENCES admins(id),
  reviewed_at TEXT,
  copied_at TEXT,
  copied_by_admin_id INTEGER REFERENCES admins(id),
  deleted_at TEXT,
  deleted_by_admin_id INTEGER REFERENCES admins(id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id INTEGER,
  reference_code TEXT,
  action TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_identifier TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_unique_active_invite
  ON submissions (invite_code)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_submissions_submitted_at
  ON submissions (submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_submissions_status_submitted_at
  ON submissions (status, submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_submissions_copied_at
  ON submissions (copied_at DESC);

CREATE INDEX IF NOT EXISTS idx_submissions_device_submitted_at
  ON submissions (device_id, submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_devices_ip_last_submitted
  ON devices (last_ip_hash, last_submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
  ON audit_logs (created_at DESC);
