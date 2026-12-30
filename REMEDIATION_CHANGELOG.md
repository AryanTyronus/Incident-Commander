# Remediation Changelog

## Final Production Remediation Pass (v1.1.0) — OpenCode 72/100 → Production-Hardened

### Distributed Locking & Concurrency (`F-02`)
- **`server/db/redis.ts`**:
  - Added `renewJobLock(jobKey, ownerId, ttlMs)` using atomic Lua (`GET == ownerId` -> `PEXPIRE`).
  - Hardened `releaseJobLock(jobKey, ownerId)` to handle Redis disconnects gracefully without throwing.
  - Added `enableOfflineQueue: false`, `connectTimeout: 5_000`, `reconnectOnError`, `sub.on('ready')` automatic channel resubscription, and shared singleton wiring (`setCoordinator` / `getCoordinator`).
  - Added `storeWsTicket` / `consumeWsTicket` with atomic Lua `GETDEL` in Redis and parity expiry enforcement (`payload.expiresAt`) in `LocalCoordinator`.
- **`server/agents.ts`**:
  - Added `startInvestigation(incidentId, orgId, options?)` acquiring an owner-bound distributed Redis lock (`inv:${orgId}:${incidentId}`), renewing the lease every `ttlMs / 3`, aborting cleanly if `lockLost`, persisting the PostgreSQL job **before** returning `202`, converting PostgreSQL `23505` / `idx_investigation_jobs_active` violations into HTTP `409` while releasing the lock, returning `503` on Redis/storage outage without orphan DB jobs, tracking active promises for `drainActiveInvestigations()`, and attaching `.catch()` so background errors never emit `unhandledRejection`.
- **`server.ts` & `server/mcp.ts`**:
  - Switched `POST /api/incidents/:incidentId/investigate` and MCP `start_investigation` to `await startInvestigation(...)`.
  - Wired `setCoordinator(coordinator)` immediately after coordinator creation.
  - Added `await drainActiveInvestigations(10_000)` to `SIGTERM`/`SIGINT` graceful shutdown.

### Redis Outage & WebSocket Security (`F-03`, Section 11)
- **`server.ts`**:
  - Wrapped the entire WebSocket `upgrade` handler in `try/catch`, attached `socket.on('error', ...)`, verified Redis reachability before upgrade when enabled (`503 Service Unavailable` if down), and guarded `wsConnectionsByOrg` with a single-fire slot release helper across upgrade failures, `error`, and `close`.
  - Handled `.catch()` on `repo.listEvents()` and `coordinator.subscribeIncidentEvents()`, cleaned up late subscriptions when sockets close early, and closed cleanly with code `1011` on subscribe failures.
  - Added `POST /api/incidents/:incidentId/ws-ticket` issuing 60-second single-use opaque tickets (`wst_...`, stored SHA-256-hashed) scoped to the authenticated user's org and exact `incidentId`. Legacy `?token=` remains supported for backward compatibility.
- **`frontend/src/hooks/useIncidentStream.ts` & `frontend/src/__tests__/useIncidentStream.test.ts`**:
  - Switched live stream authentication from `?token=<bearer>` to short-lived single-use `?ticket=<wst>`.

### Webhook Stack Traces, Payload Limits & Input Validation (`F-05`, `F-06`, `F-07`)
- **`server/webhooks.ts`**: Updated `normalizeSentry()` to parse both `payload.stacktrace.frames` and `payload.exception.values[].stacktrace.frames` (including exception `type`, `value`, `filename`/`abs_path`, `lineno`, `colno`, `function`), bounded and deduplicated.
- **`server.ts`**: Persisted normalized webhook `stack_traces` as deduplicated `SourceType.STACK_TRACE` evidence records with `EVIDENCE_ADDED` events.
- **`server.ts`**: Added HTTP `413 PAYLOAD_TOO_LARGE` handling for `entity.too.large` (> 2 MB JSON bodies) in the global error handler while keeping `400 INVALID_JSON` for malformed JSON.
- **`server/security.ts`, `server/analysis.ts`, `server/agents.ts`, `server/mcp.ts`, `server.ts`**: Added strict `isValidGitCommitHash()` validation (`/^[a-f0-9]{7,40}$/i`, trimmed, no whitespace/shell chars) before rollback command construction in `generateProposals()`, in `runGitForensics()`, and on evidence ingestion (`POST /api/incidents/:incidentId/evidence` and MCP `add_evidence`).

### Deterministic Engine Calibration (Section 12)
- **`server/agents.ts`**: Applied `MIN_RUNBOOK_SIMILARITY = 0.08` cosine threshold so weak runbook matches are excluded.
- **`server/analysis.ts`**: Excluded reference documents (`RUNBOOK`, `POSTMORTEM`) from temporal contradiction penalties and deduplicated contradiction entries.

### Workspaces, Node Engine, Containers & CI (`F-01`, `F-04`, `F-08`, `F-09`)
- **`package.json` & `frontend/package.json` & `package-lock.json`**:
  - Configured npm workspaces (`"workspaces": ["frontend"]`), aligned single React/ReactDOM/Vitest versions, moved test/lint packages (`vitest`, `jsdom`, `@testing-library/*`, `axe-core`, `eslint`, `@firebase/eslint-plugin-security-rules`, `@types/pg`) to `devDependencies`, and regenerated `package-lock.json`.
  - Aligned `engines.node` to `>=24.15.0` to match actual dependency requirements (`@firebase/* >=24.12.0`, `jsdom ^22.22.2 || ^24.15.0 || >=26.0.0`).
- **`Dockerfile` & `docker-compose.yml`**:
  - Upgraded `Dockerfile` to multi-stage `node:24-alpine` with workspace-aware `npm ci`, pruned production deps (`npm ci --omit=dev`), non-root `USER node`, `/ready` healthcheck, and native `node server/db/migrate.ts && node server.ts` startup.
  - Hardened `docker-compose.yml` with `stop_grace_period: 20s` and `security_opt: ["no-new-privileges:true"]` (no hardcoded prod credentials).
- **`.github/workflows/ci.yml`**: Added CI workflow on Node `24` running `npm ci`, `npm run lint`, `npm run lint:rules`, `npm run test:server`, `npm run test:frontend`, `npm run build`, Agensi ZIP verification, `npm audit --audit-level=high`, live PostgreSQL 16 + Redis 7 integration tests, and Docker build verification.

### Tests, Docs & Agensi Release Package (`F-10`–`F-15`, Sections 13–14)
- **`server/__tests__/production.test.ts`**: Added 11 regression tests covering distributed locking, lock ownership/TTL expiry, Redis outage `503`, PG `23505` -> `409` + lock release, detached rejection safety, WS ticket single-use/expiry, Sentry exception stack traces, strict git SHA rejection, malicious commit hash rollback suppression, MCP `-32602` rejection, and reference-doc temporal contradiction exclusion.
- **Docs reconciled**: Updated `README.md`, `docs/ARCHITECTURE.md`, `docs/MARKETPLACE_LISTING.md`, `docs/USER_GUIDE.md`, `.env.example`, and `skill/references/installation.md` (Node `>=24.15.0`, 10 MCP tools, single-use WS tickets, Redis distributed locking, 413 payload limit, CI workflow, Firebase public Web API key restrictions & App Check guidance).
- **Agensi package rebuilt**: Regenerated `release/agensi/incident-commander/` and `release/agensi/incident-commander.zip` (`8` allowlisted files under single top-level `incident-commander/`, `unzip -t` OK).
