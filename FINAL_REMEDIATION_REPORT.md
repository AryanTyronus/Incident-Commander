# Final Production Remediation Report

**Project:** Incident Commander (`v1.1.0`)  
**Scope:** Final production remediation addressing OpenCode audit findings (`F-01` through `F-15`), single-use WebSocket connection tickets, deterministic engine calibration, Firebase key hygiene documentation, and reproducible Agensi skill packaging.

---

## 1. Findings Resolution Matrix

| Finding | Severity | Status | Summary of Fix | Key Files |
| --- | :---: | :---: | --- | --- |
| **F-01** | HIGH | **FIXED** | Configured npm workspaces (`root` + `frontend`), aligned React/ReactDOM/Vitest versions, moved test/lint deps to `devDependencies`, regenerated `package-lock.json`, verified clean temp-dir `npm ci`. | `package.json`, `frontend/package.json`, `package-lock.json` |
| **F-02** | HIGH | **FIXED** | Implemented `startInvestigation()` with atomic owner-bound Redis lock (`inv:${orgId}:${incidentId}`), lease renewal (`ttlMs / 3`), safe Lua release, PG job insert before `202`, `23505` / `idx_investigation_jobs_active` -> `409` with lock release, Redis outage -> `503`, detached promise `.catch()`, and `drainActiveInvestigations()` on shutdown. | `server/db/redis.ts`, `server/agents.ts`, `server/mcp.ts`, `server.ts` |
| **F-03** | HIGH | **FIXED** | Hardened Redis client (`enableOfflineQueue: false`, `connectTimeout: 5_000`, `reconnectOnError`, `sub.on('ready')` resubscribe). Wrapped WS `upgrade` in `try/catch`, checked Redis before upgrade (`503`), guarded `wsConnectionsByOrg` with single-fire slot release, handled `.catch()` on replay/subscribe, and closed `1011` on subscribe failure. | `server/db/redis.ts`, `server.ts` |
| **F-04** | HIGH | **FIXED** | Upgraded `Dockerfile` to multi-stage `node:24-alpine` with workspace `npm ci`, pruned `prod-deps`, non-root `USER node`, `/ready` healthcheck, and native Node 24 startup. Hardened `docker-compose.yml` (`stop_grace_period: 20s`, `no-new-privileges:true`, no hardcoded prod secrets). | `Dockerfile`, `docker-compose.yml` |
| **F-05** | MEDIUM | **FIXED** | Extended `normalizeSentry()` to parse both `payload.stacktrace.frames` and `payload.exception.values[].stacktrace.frames` (type, value, filename/abs_path, lineno, colno, function), bounded & deduplicated. Persisted webhook stack traces as `STACK_TRACE` evidence records with `EVIDENCE_ADDED` events. | `server/webhooks.ts`, `server.ts` |
| **F-06** | MEDIUM | **FIXED** | Global error handler now returns HTTP `413 PAYLOAD_TOO_LARGE` for `entity.too.large` (> 2 MB JSON bodies) and preserves `400 INVALID_JSON` for malformed JSON. Verified live on port 3000. | `server.ts` |
| **F-07** | MEDIUM | **FIXED** | Added strict `isValidGitCommitHash()` (`/^[a-f0-9]{7,40}$/i`, trimmed) and enforced it in `runGitForensics()`, `generateProposals()` (prevents malicious `git revert` commands), `POST /api/incidents/:id/evidence`, and MCP `add_evidence` (`-32602`). | `server/security.ts`, `server/analysis.ts`, `server/agents.ts`, `server/mcp.ts`, `server.ts` |
| **F-08** | MEDIUM | **FIXED** | Declared `engines.node >=24.15.0` matching `@firebase/*` (`>=24.12.0`) and `jsdom` (`^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0`); aligned `Dockerfile`, CI, `README.md`, and docs. (Sandbox runs Node `v22.24.0`; documented honestly.) | `package.json`, `Dockerfile`, `.github/workflows/ci.yml`, `README.md`, `docs/*`, `skill/references/installation.md` |
| **F-09** | HIGH | **FIXED** | Single hoisted React/Vitest workspace resolution; all 123/123 frontend tests and 43/43 server/rules tests pass; added `.github/workflows/ci.yml` on Node 24 with live PostgreSQL 16 + Redis 7 integration tests and Docker verification. | `.github/workflows/ci.yml`, `server/__tests__/production.test.ts` |
| **F-10–F-15** | MEDIUM | **FIXED** | Reconciled stale references (`Node 22`, `8/9 tools`, `?token=` WS, CI note, retention/hosting docs) across `README.md`, `docs/ARCHITECTURE.md`, `docs/MARKETPLACE_LISTING.md`, `docs/USER_GUIDE.md`, `.env.example`, and `skill/references/installation.md`. | `README.md`, `docs/*`, `.env.example`, `skill/references/installation.md` |
| **Sec. 11** | — | **FIXED** | Added `POST /api/incidents/:incidentId/ws-ticket` issuing 60s single-use hashed tickets (`GETDEL` in Redis, parity expiry check in `LocalCoordinator`), keeping legacy `?token=` compatibility. Updated `useIncidentStream` and its tests. | `server.ts`, `server/db/redis.ts`, `frontend/src/hooks/useIncidentStream.ts`, `frontend/src/__tests__/useIncidentStream.test.ts` |
| **Sec. 12** | — | **FIXED** | Enforced `MIN_RUNBOOK_SIMILARITY = 0.08` cosine threshold in `server/agents.ts`. Excluded `RUNBOOK`/`POSTMORTEM` from temporal contradictions and deduplicated contradiction entries in `server/analysis.ts`. | `server/agents.ts`, `server/analysis.ts` |
| **Sec. 13** | — | **FIXED** | Preserved `VITE_FIREBASE_*` / `FIREBASE_PROJECT_ID` overrides and documented public Web API key restrictions (HTTP referrers & enabled APIs) and Firebase App Check guidance. | `README.md`, `.env.example`, `docs/ARCHITECTURE.md`, `docs/MARKETPLACE_LISTING.md` |
| **Sec. 14** | — | **FIXED** | Rebuilt clean `release/agensi/incident-commander/` and `release/agensi/incident-commander.zip` (8 allowlisted entries under single top-level `incident-commander/`, valid `SKILL.md`, 10 MCP tools, no secrets, customer-configured placeholder URL). | `scripts/build-agensi-package.py`, `release/agensi/*` |

---

## 2. Verified Checks Executed in This Environment

Environment: Linux sandbox, Node `v22.24.0`, npm `10.9.9`, Python 3, `unzip`.

| Check | Command | Result |
| --- | --- | --- |
| TypeScript check (frontend + server) | `npm run lint` | **PASS** (exit `0`) |
| Firestore rules ESLint | `npx eslint firestore.rules` | **PASS** (exit `0`) |
| Server + Firestore rules contract tests | `node --test server/__tests__/*.test.ts firestore.rules.test.ts` | **PASS** (**43/43** passed, 0 failed — includes 11 new production regression tests) |
| Frontend unit & a11y tests | `npx vitest run --config frontend/vite.config.ts` | **PASS** (**14/14** files, **123/123** tests passed) |
| Production frontend build | `npm run build` | **PASS** (built cleanly in `3.61s`) |
| Clean temp-dir reproducible install | `npm ci --ignore-scripts --no-audit --no-fund` in fresh `mktemp -d` without `node_modules` | **PASS** (`CLEAN_NPM_CI_OK`, added 527 packages in 53s; expected `EBADENGINE` warnings only because sandbox runs Node `v22.24.0` vs declared `>=24.15.0`) |
| Dependency security audit | `npm audit --audit-level=high` | **PASS** (exit `0`; 0 high/critical; 1 moderate transitive dev dep: `minimatch@11.0.0–11.0.24`) |
| Agensi skill package integrity | `npm run package:agensi && unzip -t release/agensi/incident-commander.zip` | **PASS** (8 allowlisted entries, single top-level `incident-commander/`, zero archive errors) |
| Live HTTP & WS smoke tests (port 3000) | `fetch` / `http.request` after `restart_dev_server` | **PASS** (`/health` `200`, `/ready` `200`, 2.2 MB JSON `413 PAYLOAD_TOO_LARGE`, malformed JSON `400 INVALID_JSON`, unauth `/api/incidents` `401`, unauth `/ws-ticket` `401`, unauth WS upgrade `401`) |

> **Bug Caught & Fixed During Verification:** The new `Section 11` regression test caught a parity bug where `LocalCoordinator.consumeWsTicket()` checked only the map TTL (`Math.max(1000, ttlMs)`) and did not check `payload.expiresAt` like `RealRedisCoordinator.consumeWsTicket()` did. Fixed in `server/db/redis.ts` and re-verified (`43/43` pass).

---

## 3. Checks Blocked by External Dependencies (Not Executed Here)

To remain strictly honest and transparent, the following checks could **not** be executed inside this sandbox because the required runtimes/services are not installed or reachable here:

1. **Docker image build & Docker Compose multi-service stack** (`docker` daemon unavailable in sandbox) — configured in `Dockerfile`, `docker-compose.yml`, and `.github/workflows/ci.yml` (`docker` job).
2. **Live multi-instance PostgreSQL 16 + Redis 7 verification** (`psql`/`postgres`/`redis-server` unavailable in sandbox) — automated in `.github/workflows/ci.yml` (`integration-services` job) with real `PostgresStore`, `RealRedisCoordinator`, concurrent `startInvestigation()`, atomic Lua locks, and `GETDEL` WS tickets.
3. **Native Node.js `>=24.15.0` runtime execution** (sandbox runs Node `v22.24.0`, producing `EBADENGINE` warnings) — automated on Node `24` in `.github/workflows/ci.yml`.
4. **Java-backed Firebase Auth/Firestore Emulator tests** (Java unavailable in sandbox).
5. **`skills-ref` CLI validation & Agensi portal upload scan** (`skills-ref` unavailable in sandbox).
6. **Live third-party integrations** (GitHub/GitLab/Sentry/PagerDuty/Slack/Ollama/Stripe real credentials).
7. **Live `@modelcontextprotocol/sdk` external client run** (not installed in workspace deps; protocol tested directly via `handleMcpRequest`).

---

## 4. Agensi.io Distribution Package Summary

- **Directory:** `release/agensi/incident-commander/`
- **Archive:** `release/agensi/incident-commander.zip`
- **Entries (8):**
  - `incident-commander/LICENSE`
  - `incident-commander/README.md`
  - `incident-commander/SKILL.md`
  - `incident-commander/assets/mcp-config.json`
  - `incident-commander/references/installation.md`
  - `incident-commander/references/security.md`
  - `incident-commander/references/tools.md`
  - `incident-commander/references/troubleshooting.md`
- **Safety invariants verified:** No hardcoded secrets, placeholder server URL (`https://your-incident-commander-instance.example.com/api/mcp`), all 10 MCP tools documented, `execution_enabled: false` with DB `CHECK` and mandatory human confirmation before any remediation decision.
