ALTER TABLE remediation_proposals
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS reversibility_class TEXT NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS snapshot_requirements JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS strategy_assessment JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS verification JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS required_approval_level TEXT NOT NULL DEFAULT 'ENGINEER';

UPDATE remediation_proposals
SET idempotency_key = 'legacy_' || id
WHERE idempotency_key IS NULL;

ALTER TABLE remediation_proposals
  ALTER COLUMN idempotency_key SET NOT NULL;

ALTER TABLE remediation_proposals
  ADD CONSTRAINT remediation_reversibility_class_check
    CHECK (reversibility_class IN ('REVERSIBLE', 'IRREVERSIBLE', 'UNKNOWN')),
  ADD CONSTRAINT remediation_approval_level_check
    CHECK (required_approval_level IN ('ENGINEER', 'ADMIN', 'OWNER')),
  ADD CONSTRAINT remediation_nonreversible_requires_approval_check
    CHECK (reversibility_class = 'REVERSIBLE' OR requires_approval = TRUE);

CREATE UNIQUE INDEX IF NOT EXISTS idx_remediation_org_idempotency
  ON remediation_proposals(org_id, idempotency_key);
