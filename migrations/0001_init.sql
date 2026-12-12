-- VOX Darja Studio — Cloudflare D1 Initial Schema
-- Supports users, subscriptions, audit logs, 72-hour audio retention, visits, alerts, and anti-fraud.

CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  total_credit_tts INTEGER NOT NULL DEFAULT 2,
  used_credit_tts INTEGER NOT NULL DEFAULT 0,
  sub_months REAL NOT NULL DEFAULT 0,
  sub_started_at TEXT,
  sub_expires_at TEXT,
  sub_paused INTEGER NOT NULL DEFAULT 0,
  sub_paused_remaining_ms INTEGER,
  sub_terminated INTEGER NOT NULL DEFAULT 0,
  banned INTEGER NOT NULL DEFAULT 0,
  ban_reason TEXT NOT NULL DEFAULT '',
  banned_at TEXT,
  fraud INTEGER NOT NULL DEFAULT 0,
  ip TEXT NOT NULL DEFAULT '',
  browser_fingerprint TEXT NOT NULL DEFAULT '',
  session_revoked_at TEXT,
  last_welcome_shown_date TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_active_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_fingerprint ON users(browser_fingerprint);
CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL,
  admin TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_user_ts ON audit_logs(user_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS generations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  filename TEXT NOT NULL DEFAULT '',
  r2_key TEXT NOT NULL DEFAULT '',
  voice_name TEXT NOT NULL DEFAULT '',
  dialect TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT '',
  text_preview TEXT NOT NULL DEFAULT '',
  char_count INTEGER NOT NULL DEFAULT 0,
  credits_deducted INTEGER NOT NULL DEFAULT 0,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
  error_message TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  delete_attempts INTEGER NOT NULL DEFAULT 0,
  last_delete_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_generations_user_created ON generations(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_generations_expiry_cleanup ON generations(is_deleted, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_generations_user_file ON generations(user_id, filename);

CREATE TABLE IF NOT EXISTS visits (
  date TEXT PRIMARY KEY,
  total_visits INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS visit_unique_visitors (
  date TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  PRIMARY KEY (date, visitor_id)
);

CREATE TABLE IF NOT EXISTS visit_sources (
  date TEXT NOT NULL,
  source TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, source)
);

CREATE TABLE IF NOT EXISTS visit_pages (
  date TEXT NOT NULL,
  page TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, page)
);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('expiry', 'high_usage', 'ban', 'error', 'info')),
  message TEXT NOT NULL,
  user_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alerts_created_at ON alerts(created_at DESC);

CREATE TABLE IF NOT EXISTS antifraud_fp (
  fingerprint TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (fingerprint, user_id)
);

CREATE TABLE IF NOT EXISTS antifraud_cookie (
  cookie_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (cookie_id, user_id)
);
