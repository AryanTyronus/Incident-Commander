# Agensi.io Submission Audit (Final Remediation Report) — Incident Commander MCP Agent Skill

| Field | Value |
| --- | --- |
| Remediation date | 2026-12-30 |
| Baseline audit | `AGENSI_SUBMISSION_AUDIT.md` — **44 / 100 — NOT READY — WAIT** |
| Release skill package | `release/agensi/incident-commander.zip` (`8` entries, single top-level `incident-commander/` folder, deterministic build via `npm run package:agensi`) |
| Test environment | Node `v22.24.0`, npm `10.9.9`, Bun `1.4.5`, Python `3`, `unzip` (no `psql`, `postgres`, `redis-server`, `docker`, `java`, or `skills-ref` installed) |
| **Final score** | **82 / 100** |
| **Verdict** | **WAIT** (code/package blockers remediated and verified in sandbox; live PG/Redis/Docker/Firebase Emulator/`skills-ref` external verification still required before commercial submission) |
| **Submit today?** | **WAIT** |

> **Honesty notice:** No live PostgreSQL 16, Redis 7, Docker Compose, Java-backed Firebase Emulator, third-party GitHub/Sentry/Slack/Stripe API, `@modelcontextprotocol/sdk` interoperability test, or `skills-ref` CLI run could be executed inside this sandbox. Those items are explicitly marked **`BLOCKED BY EXTERNAL DEPENDENCY`** and deducted fairly in the rubric below rather than claimed as passed.

---

## 1. Rubric Comparison (Original 100-Point Scale)

| Category | Weight | Before | After | Rationale |
| --- | ---: | ---: | ---: | --- |
| Package integrity | 10 | 2 | **9** | Clean single top-level `incident-commander/` folder inside `release/agensi/incident-commander.zip` (8 entries: `SKILL.md`, `README.md`, `LICENSE`, `assets/mcp-config.json`, `references/{installation,tools,security,troubleshooting}.md`). Zero dotfiles, zero monorepo files, zero tests, zero binaries, zero secrets. `unzip -t` OK. Placed outside Vite `dist/` so `npm run build` never wipes it. (-1: `skills-ref validate` CLI and Agensi upload dry-run are `BLOCKED BY EXTERNAL DEPENDENCY`.) |
| SKILL.md quality and validity | 15 | 6 | **14** | Valid YAML frontmatter: `name: incident-commander` matches folder, `compatibility` is a string (1–500 chars), `version: "1.1.0"` moved into `metadata`, `license: MIT`. Accurate 10-tool catalog, JSON-RPC error codes, safety rules, Ollama data-sharing disclosure, and progressive-disclosure `references/*.md` links. (-1: official `skills-ref` validator unavailable in sandbox.) |
| MCP functionality | 15 | 8 | **14** | All 9 original tools preserved plus **`add_evidence`** (10th tool). `create_incident` persists `stack_traces` as `STACK_TRACE` evidence returned by `get_evidence`. `git_forensics` correlates `GIT_COMMIT`/`GIT_DIFF` into `CANDIDATE_CHANGE` findings. Any valid JSON-RPC notification without `id` (including notification `ping`) returns HTTP `204` empty body. `initialize` negotiates `protocolVersion` (`2025-06-18`, `2025-03-26`, `2024-11-05`). Stateless POST-only Streamable HTTP is explicitly documented. (-1: live `@modelcontextprotocol/sdk` client test not run in sandbox.) |
| Security | 20 | 12 | **18** | Production fail-fast startup verified (`EXIT_CODE=1` when PG, Redis, or >=32-char secrets missing). `ENCRYPTION_KEY` and `APPROVAL_SIGNING_SECRET` unified to `>=32` chars with zero ephemeral fallback in production. Approval token consumption enforces strict actor binding (`403` for same-org Engineer B, other-org Engineer C, or empty actor), atomic `consumed_by_uid`, concurrent replay `409`, and Redis replay marker. API keys support optional `expires_at` (`401` on expired/revoked). Ollama remote HTTP blocked by default unless `OLLAMA_ALLOW_HTTP=true`. Remediation execution stays strictly disabled (`execution_enabled: false`, DB `CHECK`). (-2: live PostgreSQL + Redis multi-instance verification and Java Firebase Emulator rules execution are `BLOCKED BY EXTERNAL DEPENDENCY`, plus 1 moderate dev-dep advisory `minimatch@11.0.22`.) |
| Installation | 10 | 3 | **7** | Generated `package-lock.json` cleanly via `npm install --package-lock-only`. Aligned `frontend/package.json` versions and added `@tailwindcss/vite` + `tailwindcss`. Added root `test`, `package:agensi`, and `engines.node >=22.0.0`. Hardened `docker-compose.yml` + added multi-stage `Dockerfile` (no weak fallback password, healthcheck on `/ready`). Added `VITE_FIREBASE_*` and `FIREBASE_PROJECT_ID` env overrides. (-3: live `docker compose up` and Node `24.12+` clean install check are `BLOCKED BY EXTERNAL DEPENDENCY`; sandbox Node `v22.24.0` emits `EBADENGINE` for `@firebase/*`.) |
| End-to-end tests | 15 | 7 | **10** | Verified `32/32` backend + Firestore static rules tests (`node --test server/__tests__/*.test.ts firestore.rules.test.ts`), `123/123` frontend tests (`vitest`), `0` TS errors (`npm run lint`), `0` ESLint errors on `firestore.rules`, production Vite build OK, live HTTP smoke checks (`200`/`200`/`200`/`200`/`401`/`401`/`400`), production fail-fast exit `1`, and full in-process HTTP 500 payment-service workflow (`ping` `204`, `initialize` `2025-06-18`, `COMPLETED`, `confidence 0.661`, `CANDIDATE_CHANGE`, `ROLLBACK`+`PATCH`, `execution_enabled: false`, wrong actor `403`, valid actor `consumed_by_uid`, replay `409`). (-5: live PostgreSQL restart persistence E2E, live Redis replay E2E, real webhook provider delivery, and live Firebase Auth browser sign-in are `BLOCKED BY EXTERNAL DEPENDENCY`.) |
| Commercial listing readiness | 10 | 4 | **6** | Truthful `docs/MARKETPLACE_LISTING.md` (removed overstated "zero hardcoded credentials" and "all outbound HTTPS-only" claims; disclosed Ollama data transfer, self-hosting prerequisites, and unconfigured Stripe billing). (-4: live Stripe checkout not implemented, self-hosted backend prerequisite remains, and external production PG/Redis validation is pending.) |
| Documentation accuracy | 5 | 2 | **4** | Reconciled `README.md`, `docs/ARCHITECTURE.md`, `docs/USER_GUIDE.md`, `docs/MARKETPLACE_LISTING.md`, `skill/README.md`, `skill/SKILL.md`, `.env.example`, and `frontend/src/pages/DocsPage.tsx` (10 tools, `APPROVAL_SIGNING_SECRET`, `>=32` chars, `ALLOWED_ORIGINS` wired, `PostgresStore`/`dev-memory`, stateless POST-only MCP, Node `24.12+` note). (-1: screenshots/demo GIF placeholders remain.) |
| **Total** | **100** | **44** | **82** | **WAIT — ready for external staging verification before final Agensi upload.** |

---

## 2. Finding-by-Finding Status

| ID | Severity | Status | Evidence / Notes |
| --- | :---: | --- | --- |
| **C-1** | CRITICAL | **`FIXED AND VERIFIED`** (in sandbox; `skills-ref` / Agensi portal dry-run blocked) | Clean archive built at `release/agensi/incident-commander.zip` by `npm run package:agensi` (`scripts/build-agensi-package.py`). `unzip -t` OK; `unzip -Z1` confirms exactly 8 entries under single top-level `incident-commander/`, zero dotfiles/binaries/monorepo files/secrets. Validated by automated test in `server/__tests__/agensi.test.ts`. |
| **C-2** | CRITICAL | **`FIXED AND VERIFIED`** (in sandbox; `skills-ref` CLI blocked) | `skill/SKILL.md` (mirrored to `release/agensi/incident-commander/SKILL.md`) has `name: incident-commander` matching folder name, string `compatibility`, `metadata.version: "1.1.0"`, `license: MIT`, 10-tool table, error codes, safety rules, and `references/*.md` links. |
| **C-3** | CRITICAL | **`PARTIALLY FIXED`** (`PostgresStore` wired & contract-verified; live PG restart E2E **`BLOCKED BY EXTERNAL DEPENDENCY`**) | Created `server/repository.ts` (`IncidentRepository`), rewrote `server/db/postgresStore.ts` to implement every method with parameterized SQL and `FOR UPDATE` row locks, and refactored `server.ts`, `server/auth.ts`, `server/demo.ts`, `server/analysis.ts`, `server/agents.ts`, and `server/mcp.ts` to zero direct `store` references. `PostgresStore` method parity and SQL assertions pass in `agensi.test.ts`. Production fail-fast verified (`EXIT_CODE=1`). Live PostgreSQL restart persistence test cannot run because `postgres`/`psql` are not installed in this sandbox. |
| **H-1** | HIGH | **`FIXED AND VERIFIED`** | `create_incident` persists each non-empty `stack_traces` item as `SourceType.STACK_TRACE` evidence returned by `get_evidence`. Added 10th MCP tool **`add_evidence`** (`LOG`, `STACK_TRACE`, `GIT_COMMIT`, `GIT_DIFF`, `RUNBOOK`, `POSTMORTEM`, auto-populating `metadata.commit_hash` for 7–40 hex SHAs, RBAC `ENGINEER+`, dedup, audit `evidence.added_via_mcp`). Verified `git_forensics` produces `CANDIDATE_CHANGE` finding via pure-MCP test + E2E simulation. |
| **H-2** | HIGH | **`FIXED AND VERIFIED`** (in-memory + SQL contract; live multi-instance PG/Redis test **`BLOCKED BY EXTERNAL DEPENDENCY`**) | `verifyApprovalToken()`, `store.consumeStoredApprovalToken()`, `PostgresStore.consumeApprovalToken()`, and `POST /api/remediations/:remediationId/consume-token` all require and strictly bind `actorUid` (`403` for wrong/missing actor). Records `consumed_by_uid`; concurrent consumption allows exactly 1 winner and 4 `409` conflicts; Redis replay marker (`ic:approval:<jti>`) added best-effort after DB commit. Migration `002_actor_binding_and_api_key_expiry.sql` adds `consumed_by_uid`. |
| **H-3** | HIGH | **`FIXED AND VERIFIED`** (in sandbox; live PG/Redis tests blocked) | `MIN_SECRET_LENGTH = 32` unified across `server/security.ts`, `server/db/crypto.ts`, `/ready`, and startup. Production startup aborts nonzero when `DATABASE_URL`/`SQL_HOST`, `REDIS_URL`, `ENCRYPTION_KEY`, or `APPROVAL_SIGNING_SECRET` are missing or `<32` chars. Verified live via `NODE_ENV=production node server.ts` (`EXIT_CODE=1`). API keys support optional `expires_at` (`expires_in_days`), enforced in both `MemoryRepository` and `PostgresStore` (`UPDATE api_keys ... WHERE (expires_at IS NULL OR expires_at > NOW())`). |
| **H-4** | HIGH | **`PARTIALLY FIXED`** (lockfile & version alignment fixed; clean Docker/Node 24.12+ run **`BLOCKED BY EXTERNAL DEPENDENCY`**) | Generated `package-lock.json`, aligned `frontend/package.json` with root versions, added `@tailwindcss/vite` + `tailwindcss`, added root `test` / `package:agensi` / `engines.node >=22.0.0`, added production `Dockerfile`, and hardened `docker-compose.yml` to fail on missing `POSTGRES_PASSWORD`/`ENCRYPTION_KEY`/`APPROVAL_SIGNING_SECRET`. Note: `@firebase/*` packages declare `engines.node >=24.12.0` while sandbox runs `v22.24.0` (`EBADENGINE` warnings). |
| **M-1** | MEDIUM | **`FIXED AND VERIFIED`** | Any valid JSON-RPC 2.0 request omitting `id` (including `ping` notification and `notifications/initialized`) returns HTTP `204` empty body. `ping` with `id` returns HTTP `200 {}`. `initialize` negotiates `protocolVersion` against `2025-06-18`, `2025-03-26`, and `2024-11-05` with fallback `2025-03-26`. Stateless POST-only Streamable HTTP is explicitly documented. |
| **M-2** | MEDIUM | **`FIXED AND VERIFIED`** | Reconciled `docs/MARKETPLACE_LISTING.md`, `README.md`, `skill/README.md`, `docs/ARCHITECTURE.md`, `docs/USER_GUIDE.md`, and `frontend/src/pages/DocsPage.tsx`. Removed overstated "zero hardcoded credentials" and "all outbound HTTPS-only" claims; disclosed Ollama behavior and hosting prerequisites. |
| **M-3** | MEDIUM | **`FIXED AND VERIFIED`** | `frontend/src/lib/firebase.ts` now prefers `VITE_FIREBASE_*` environment variables with fallback to `firebase-applet-config.json`; `server/auth.ts` prefers `FIREBASE_PROJECT_ID`. Public client config note added to security/listing docs. |
| **M-4** | MEDIUM | **`FIXED AND VERIFIED`** | Fixed `APPROVAL_TOKEN_SECRET` → `APPROVAL_SIGNING_SECRET`, unified `32+` char secret requirements, corrected `ALLOWED_ORIGINS` status to Implemented, updated MCP tool counts to `10` across all docs and `DocsPage.tsx`, and aligned test commands with `npm test`. |
| **L-2** | LOW | **`FIXED AND VERIFIED`** | `tryOllamaSynthesisSummary()` in `server/analysis.ts` defaults to HTTPS for remote hosts. Plain HTTP is allowed only for loopback (`localhost`, `127.0.0.1`, `::1`) or explicit `OLLAMA_ALLOW_HTTP=true`; private IP targets require `OLLAMA_ALLOW_PRIVATE=true`. |

---

## 3. Executed Verification Summary

| Command / Check | Result |
| --- | --- |
| `node --test server/__tests__/*.test.ts firestore.rules.test.ts` | **32 passed, 0 failed** |
| `npx vitest run --config frontend/vite.config.ts` | **14 files, 123 passed, 0 failed** |
| `npx eslint firestore.rules` | **Exit 0** (0 errors, 0 warnings) |
| `npm run lint` (`tsc --noEmit` frontend + server) | **Exit 0** (0 errors) |
| `npm run build` (`vite build`) | **Build succeeded** |
| `npm run package:agensi && unzip -t release/agensi/incident-commander.zip` | **8 entries, 0 errors** |
| `NODE_ENV=production node server.ts` (missing PG/Redis/secrets) | **EXIT_CODE=1** (fail-closed) |
| Live HTTP smoke (`http://127.0.0.1:3000`) | `/health` `200`, `/ready` `200` (`dev-memory`), `/api/plans` `200`, `/api/billing/status` `200` (`configured: false`), `/api/incidents` `401`, `/api/nonexistent-route` `401`, `/api/mcp` `401`, `/api/webhooks/pagerduty?org_id=org_missing` `400` |
| In-process payment-service HTTP 500 E2E simulation | `ping` notif `204`, `initialize` `2025-06-18`, `stage: COMPLETED`, `confidence: 0.661 (MEDIUM)`, `ROLLBACK` + `PATCH` (`execution_enabled: false`), wrong actor `403`, valid actor `consumed_by_uid: e2e_eng1`, replay `409` |
| `bun audit` | **1 moderate** transitive advisory: `minimatch@11.0.22` via `eslint` / `@firebase/eslint-plugin-security-rules` (dev tooling only; `GHSA-p9q2-3w37-w9wr`) |

---

## 4. Items `BLOCKED BY EXTERNAL DEPENDENCY` (Required Before Submission Flip to `SUBMIT`)

1. **Live PostgreSQL 16 restart persistence E2E:** Start PG 16, apply migrations `001` & `002`, run with `NODE_ENV=production STORAGE_MODE=postgres`, create incident + evidence + audit + approval token, restart process, verify data survives and concurrent `consume-token` yields 1 × `200` + N × `409`.
2. **Live Redis 7 distributed verification:** Run two app instances sharing Redis 7 to verify cross-instance rate limits, webhook replay defense, and `ic:approval:<jti>` replay markers.
3. **Docker Compose clean boot:** Run `docker compose up --build` with real `.env` secrets and verify `/ready` returns `200`.
4. **Firebase Emulator rules test:** Run `firestore.rules` against the live emulator in an environment with Java (`java`).
5. **`skills-ref` CLI & Agensi portal upload dry-run:** Validate `release/agensi/incident-commander.zip` against the official validator and portal scanner.
6. **Live `@modelcontextprotocol/sdk` interoperability test & Node `24.12+` check:** Verify clean `npm ci` without `EBADENGINE` warnings and run an official MCP SDK client session against `POST /api/mcp`.
7. **Live third-party integrations:** Real GitHub, Sentry, Slack, PagerDuty, Ollama HTTPS, and Stripe credentials.
