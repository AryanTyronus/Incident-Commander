# Remediation Changelog — Agensi.io Readiness Pass

Date: 2026-12-30

## Backend Persistence, Security & Protocol
- **`db/migrations/002_actor_binding_and_api_key_expiry.sql`** (new) — Added `approval_tokens.consumed_by_uid`, `api_keys.expires_at`, and `idx_api_keys_expires_at`.
- **`server/repository.ts`** (new) — Defined async `IncidentRepository` interface and `MemoryRepository` adapter with `getRepository()` / `setRepository()`.
- **`server/db/postgresStore.ts`** (rewritten) — Implemented full `IncidentRepository` contract with parameterized SQL, `FOR UPDATE` row locks, AES-256-GCM encryption at rest, expiry checks in `lookupApiKey()` (`UPDATE api_keys ... RETURNING *`), and atomic actor-bound `consumeApprovalToken()` (`actor_uid = $6`, `consumed_by_uid = $6`, `expires_at > NOW()`).
- **`server/db/crypto.ts`** — Enforced `ENCRYPTION_KEY >= 32` chars in production with no ephemeral fallback; added `resetEncryptionKeyCacheForTests()`.
- **`server/security.ts`** — Unified `MIN_SECRET_LENGTH = 32`, added `getApprovalSigningSecret()` and `validateProductionSecrets()`, enforced strict `actorUid` & `incidentId` binding in `verifyApprovalToken()`.
- **`server/db/redis.ts`** — Added `claimApprovalReplay(jti, ttlMs)`, `retryStrategy`, and `.on('error')` listeners.
- **`server/store.ts`** — Added `updateMemberRole()`, enforced `expires_at` in `lookupApiKey()`, made `actorUid` mandatory in `consumeStoredApprovalToken()`, recorded `consumed_by_uid`.
- **`server/types.ts`** — Added `expires_at` on `ApiKeyRecord` and `consumed_by_uid` on `ApprovalTokenRecord`.
- **`server/auth.ts`** — Switched to `getRepository()`; added `FIREBASE_PROJECT_ID` env override before bundled `firebase-applet-config.json`.
- **`server/demo.ts`** — Made `createDemoIncident()` async using `getRepository()`.
- **`server/analysis.ts`** — Switched to `getRepository()`; defaulted `tryOllamaSynthesisSummary()` to HTTPS for remote hosts (`OLLAMA_ALLOW_HTTP=true` required for non-loopback HTTP).
- **`server/agents.ts`** — Switched to `getRepository()` across investigation runner and agents.
- **`server/mcp.ts`** (rewritten) — Switched to `getRepository()`, persisted `create_incident.stack_traces` as `STACK_TRACE` evidence, added 10th tool **`add_evidence`**, returned HTTP `204` empty body for all valid JSON-RPC notifications (including `ping`), negotiated `protocolVersion` (`2025-06-18`, `2025-03-26`, `2024-11-05`), rejected investigations on `RESOLVED`/`CLOSED` incidents, and used atomic `repo.decideApproval()`.
- **`server.ts`** (rewritten) — Removed all direct `store` references; enforced fail-fast production startup checks (`DATABASE_URL`/`SQL_HOST`, `REDIS_URL`, `ENCRYPTION_KEY >= 32`, `APPROVAL_SIGNING_SECRET >= 32`, PG/Redis pings); wired PostgreSQL migrations `001` & `002` and periodic retention cleanup; strictly enforced `actorUid: auth.uid` on `/api/remediations/:remediationId/consume-token` with audit logging and Redis replay markers; added optional `expires_in_days` on `/api/api-keys`.

## Frontend & Configuration
- **`frontend/src/lib/firebase.ts`** — Preferred `VITE_FIREBASE_*` env vars with fallback to `firebase-applet-config.json`.
- **`frontend/src/pages/DocsPage.tsx`** — Added `add_evidence` (10 MCP tools), updated transport & actor-bound token descriptions (Resend UI preserved).
- **`package.json` & `package-lock.json`** — Added `engines.node >=22.0.0`, `test`, and `package:agensi` scripts; generated `package-lock.json`.
- **`frontend/package.json`** — Added `@tailwindcss/vite` and `tailwindcss`; aligned `vitest`, `jsdom`, `@testing-library/*`, and `@types/node` versions with root `package.json`.
- **`Dockerfile`** (new) & **`docker-compose.yml`** — Added production multi-stage Dockerfile, removed weak fallback database password, required real secrets, and added `/ready` healthcheck.
- **`.env.example`** — Documented `STORAGE_MODE=dev-memory`, `FIREBASE_PROJECT_ID`, `VITE_FIREBASE_*`, `OLLAMA_ALLOW_HTTP`, `OLLAMA_ALLOW_PRIVATE`, `OLLAMA_REDACT_INCIDENT_DATA`, and `ALLOWED_ORIGINS`.

## Agensi.io Skill Package & Documentation
- **`skill/SKILL.md` & `skill/README.md`** — Fixed YAML frontmatter (`compatibility` string, `metadata.version`), documented all 10 tools, error codes, safety rules, and full folder installation.
- **`skill/references/{installation,tools,security,troubleshooting}.md` & `skill/assets/mcp-config.json`** (new) — Added progressive-disclosure references and zero-secret placeholder config.
- **`scripts/build-agensi-package.py`** (new) — Deterministic package builder outputting **`release/agensi/incident-commander/`** and **`release/agensi/incident-commander.zip`** outside Vite `dist/`.
- **`README.md`, `docs/ARCHITECTURE.md`, `docs/USER_GUIDE.md`, `docs/MARKETPLACE_LISTING.md`** — Reconciled secret names/lengths, `ALLOWED_ORIGINS`, storage modes, 10 MCP tools, Node `24.12+` engine note, HTTPS-default Ollama disclosure, and honest billing/verification notes.

## Tests & Reports
- **`server/__tests__/remediation.test.ts`** — Passed mandatory `actorUid` to `consumeStoredApprovalToken` and updated MCP tool assertions from 9 to 10.
- **`server/__tests__/agensi.test.ts`** (new) — Added regression tests for actor binding, concurrent replay, production secret fail-fast, API key expiry, `PostgresStore` SQL/contract parity, MCP notification `204` + version negotiation + `stack_traces` evidence + `add_evidence` + `git_forensics` correlation, Ollama HTTPS default, and ZIP/SKILL.md validation.
- **`AGENSI_SUBMISSION_AUDIT_FINAL.md`** (new) — Final scored report (`82 / 100 — WAIT`).
