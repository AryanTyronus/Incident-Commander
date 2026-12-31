# Production Feedback Implementation Report

## 1. Implementation summary

The RCA and remediation workflow now provides evidence-linked hypotheses, deployment timelines, remediation strategy context, reversibility, snapshot availability, verification guidance, and proposal idempotency. Proposals remain display-only: the product has no remediation executor, and PostgreSQL continues to require `execution_enabled = FALSE`.

Every proposal requires human approval, including proposals classified as `REVERSIBLE`. This is enforced during proposal generation, in-memory and PostgreSQL storage, approval decision paths, and migration 005.

## 2. Retry and idempotency behavior

An RCA and its initially persisted proposal set form one review unit. PostgreSQL-backed analysis acquires an organization/incident-scoped advisory lock before reading the RCA and holds it through proposal and approval persistence. A second process therefore reads the first process's committed RCA and proposal set before deciding whether to generate anything. The lock uses a dedicated pool so it does not consume a connection needed by the locked workflow; unrelated incidents use different advisory keys.

When analysis retries and finds proposals associated with that RCA, it returns those stored proposals and their existing approval records. It does not regenerate proposals from a different evidence subset. Newly attached evidence does not silently replace a proposal or approval decision for an existing RCA.

Proposal keys are scoped to organization, incident, RCA, and proposal type. PostgreSQL enforces uniqueness on `(org_id, idempotency_key)`. The in-memory repository uses the same key. The persisted proposal set is the primary retry guard; the deterministic key is a storage-level duplicate guard. Process-level coalescing remains an optimization; PostgreSQL advisory locking provides cross-process serialization.

If an older RCA has no persisted proposal, the fallback derives its proposal from evidence linked to that RCA, not from evidence attached later. Approval records are created only when required and missing; existing approved or rejected records are returned unchanged.

## 3. Safety and preconditions

Proposals are never automatically executed. Every proposal requires human approval. The database rejects `execution_enabled = TRUE`, migration 005 requires `requires_approval = TRUE`, and both repository implementations reject proposals without approval enabled.

Preconditions are persisted and displayed as **operator review guidance**. The application does not evaluate them automatically. There is no execution engine.

Snapshot creation and verification are not implemented. Change proposals report unavailable snapshots rather than claiming a snapshot exists. Approval levels currently use the fixed `ENGINEER` value.

## 4. Database migrations

- Migration 003 adds idempotency and safety fields, backfills legacy keys, and retains its checks for reversibility, approval levels, and approval on non-reversible proposals.
- Migration 004 adds JSONB preconditions.
- Migration 005 requires approval for every proposal. It does not update or rewrite existing rows.

Before applying migrations to an existing database, identify rows that would fail the approval constraints:

```sql
SELECT id, org_id, requires_approval, status, title, created_at
FROM remediation_proposals
WHERE requires_approval IS FALSE
ORDER BY created_at, id;
```

Review and resolve matching rows before applying the migration. Migration files run transactionally through the migration runner; concurrent application startup is not serialized, so migrations should be run once during deployment.

## 5. Backward compatibility

PostgreSQL deserialization supplies defaults for legacy remediation rows. Legacy RCA JSON is normalized with empty ruled-out and timeline values, default confidence reasoning, and empty narrative text. Frontend RCA types keep added fields optional, and the RCA view renders records that predate those fields.

MCP inputs remain unchanged. RCA and remediation responses add fields while preserving existing fields.

## 6. Files changed

- Server: `server/types.ts`, `server/investigationSchema.ts`, `server/agents.ts`, `server/analysis.ts`, `server/store.ts`, `server/db/postgresStore.ts`, `server/db/migrate.ts`, `server/repository.ts`, `server/mcp.ts`
- Migrations: `db/migrations/003_remediation_safety_and_idempotency.sql`, `db/migrations/004_remediation_preconditions.sql`, `db/migrations/005_all_remediations_require_approval.sql`
- Tests: `server/__tests__/feedback.test.ts`, `server/__tests__/postgres-feedback.integration.test.ts`, `server/test-helpers/postgresAnalysisWorker.ts`, `frontend/src/__tests__/RCAView.test.tsx`
- Frontend: `frontend/src/types/rca.ts`, `frontend/src/types/remediation.ts`, `frontend/src/components/RCAView.tsx`, `frontend/src/pages/IncidentWorkspacePage.tsx`, `frontend/src/pages/RemediationCentrePage.tsx`, `frontend/src/pages/DocsPage.tsx`
- Documentation: `README.md`, `docs/ARCHITECTURE.md`, `docs/USER_GUIDE.md`, `skill/references/tools.md`, `skill/references/security.md`

Neither package lockfile was changed.

## 7. Tests and verification

The following checks were run in this workspace:

- `npm run test` with `IC_TEST_DATABASE_URL` and `IC_MIGRATION_ROLLBACK_DATABASE_URL` pointing to separate disposable local PostgreSQL databases: 53 server tests passed, including both PostgreSQL integration tests; 124 frontend tests passed.
- `npm run lint`: passed for frontend and server TypeScript checks.
- `npm run build`: passed. Vite emitted a large-chunk warning for the Firebase vendor bundle.
- PostgreSQL integration tests: passed against disposable local databases. Separate child processes ran concurrent analysis requests twice with divergent available evidence; the second waited on the per-incident advisory lock, reused the first persisted RCA/proposal/approval set, and did not snapshot or create a second proposal. An unrelated incident reached its evidence snapshot while the first incident remained locked. The tests also exercised retries, approved/rejected decision preservation, concurrent duplicate inserts, lock release after callback cancellation, all-proposal approval enforcement, legacy deserialization, and migration 005 rollback with an unchanged false-approval row and no migration tracking record.
- `git diff --check`: passed for tracked changes; the final review also checked newly added files for whitespace errors.

These tests did not exercise production PostgreSQL or Redis. Cross-process analysis serialization and PostgreSQL duplicate insertion behavior are claimed only for the disposable integration tests above.

## 8. Lockfile issue

The unchanged GitHub root lockfile fails `npm ci` on the available npm version because optional platform package entries are missing. The same failure occurs on the untouched GitHub baseline. This is a separate existing lockfile issue; neither lockfile was modified in this implementation. The available Node.js version is also below the package’s declared `>=24.15.0` engine.

## 9. Remaining limitations

- Deployment IDs, known-good revisions, and corrective-patch verification are supplied evidence metadata and are not independently verified by a live provider.
- Preconditions are not automatically evaluated; operators must review them.
- Snapshot creation, provider-backed deployment verification, remediation execution, dynamic approval tiers, and service-specific health checks are not implemented.
- Migration 005 requires preflight review for existing `requires_approval = false` rows and will fail rather than silently rewrite them.
- The migration runner does not serialize multiple application instances starting simultaneously.
