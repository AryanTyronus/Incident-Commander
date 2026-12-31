-- Human review is required for every remediation proposal, including actions
-- currently classified as reversible. Existing rows are not rewritten; any
-- legacy false values must be reviewed before this migration can apply.
ALTER TABLE remediation_proposals
  ADD CONSTRAINT remediation_requires_approval_check
    CHECK (requires_approval = TRUE);
