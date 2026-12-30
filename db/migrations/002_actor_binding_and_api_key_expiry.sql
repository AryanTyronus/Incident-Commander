-- Incident Commander PostgreSQL Schema Migration 002
-- Adds actor audit column for single-use approval token consumption (H-2)
-- and optional API key expiration timestamps (H-3).

ALTER TABLE approval_tokens
  ADD COLUMN IF NOT EXISTS consumed_by_uid TEXT;

ALTER TABLE api_keys
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_api_keys_expires_at
  ON api_keys(expires_at)
  WHERE expires_at IS NOT NULL;
