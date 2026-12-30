# Agensi.io Submission Audit — Incident Commander MCP Agent Skill

| Field | Value |
| --- | --- |
| Audit date | 2026-12-30 |
| Audited artifact | `/Users/aryandas/Downloads/incident-commander.zip` (SHA-256 `975250ee316dde324974f28c4bc986fbfaf00c02ffc8775cc222d0e68569c9f6`) and the matching repo copy |
| ZIP contents | 131 files, 26 directories, 1,087,094 bytes; `unzip -t` OK |
| Audit type | Independent, read-only product / security / packaging / commercial-readiness audit |
| Standards used | Agensi skill packaging and security-scan requirements, Agent Skills specification, JSON-RPC 2.0 / MCP behavior, repository's own documented claims |
| **Final score** | **44 / 100** |
| **Verdict** | **NOT READY** |
| **Submit today?** | **NO — WAIT** |

> **Binary recommendation:** **Do not submit this ZIP to Agensi today.** It fails Agensi's mandatory ZIP/SKILL.md structure rules and its production PostgreSQL persistence claim fails an independently reproduced end-to-end test. The MCP engine itself is functional in the in-memory development configuration, but the submission is the whole application repository rather than a valid skill package. Close the P0 blockers in Sections 12–13 and re-run verification before listing.

---

## 1. Executive Summary

Incident Commander is an ambitious, well-structured self-hosted incident investigation platform. Its MCP surface implements nine tools, authenticates callers with organization-scoped API keys, enforces role-based access, scopes every operation to the authenticated tenant, performs deterministic RCA with confidence and contradiction scoring, and gates remediation proposals behind explicit approval tokens while never executing commands. Independent execution confirmed the core numerical claims: **123/123 frontend tests**, **25/25 backend/security/Firestore tests** (7 security + 11 remediation + 7 Firestore rules), **0 TypeScript errors**, **0 Firestore lint errors**, **0 npm audit vulnerabilities** in root and frontend, and a successful connection from the official `@modelcontextprotocol/sdk` client. The full in-memory MCP flow passed 37 of 39 automated E2E checks.

However, the package is **not ready for commercial Agensi submission**:

1. **CRITICAL — Invalid Agensi package structure.** The ZIP has no single top-level skill folder and no root `SKILL.md`; it is an unzipped monorepo with `skill/SKILL.md` nested one level down, application source, tests, docs, fixtures, and a binary image (`frontend/src/assets/hero.png`).
2. **CRITICAL — `SKILL.md` violates the Agent Skills contract.** `name: incident-commander` does not match its parent folder `skill`; `compatibility` is a YAML list instead of the required 1–500 character string; `version` is a non-spec top-level field; and the file sits inside a folder rather than the skill root.
3. **CRITICAL — Production persistence claim is false in practice.** With `NODE_ENV=production`, `STORAGE_MODE=postgres`, a migrated PostgreSQL database, and a valid `DATABASE_URL`, MCP-created incidents and audit logs were written only to the in-memory store: PostgreSQL row counts stayed at zero and a server restart returned `[]` (`total=0`). `PostgresStore` is instantiated only for the `/ready` ping.
4. **HIGH — The skill's promised evidence workflow cannot be completed through MCP alone.** `create_incident` stores `stack_traces` on the incident but never adds them to `get_evidence`; there is no MCP tool to submit `GIT_DIFF` or `GIT_COMMIT` evidence, so `git_forensics` reported "0 commit(s) and 0 diff(s)" during a pure-MCP run, contradicting the SKILL.md promise that `get_evidence` returns logs, stack traces, diffs, and matched runbooks.
5. **HIGH — Approval token consumption is not bound to the approving actor.** A second `ENGINEER` in the same organization successfully consumed an approval token issued to a different engineer (HTTP 200). Single-use, expiry, org/incident/remediation binding, tamper rejection, and no-execution all held, but separation of duties is incomplete.
6. **HIGH — Self-host/install reproducibility is broken.** There is no `package-lock.json` (only `bun.lock`), so `npm ci` fails at root and in `frontend/`; a clean `frontend/npm install && npm test` fails because `@tailwindcss/vite` is declared only in root `package.json`; Node 24.7.0 triggers `EBADENGINE` warnings for Firebase packages requiring Node >=24.12.0; live Docker/Redis/Firebase tests were BLOCKED.

The MCP implementation is a credible foundation and the non-execution safety posture is real, but packaging, persistence, workflow completeness, and documentation accuracy must be fixed before submission.

---

## 2. Final Score — 44 / 100

| Category | Weight | Score | Rationale |
| --- | ---: | ---: | --- |
| Package integrity | 10 | **2** | ZIP passes integrity (`unzip -t`, no symlinks, no executables, MIT LICENSE present) but is the entire repository, not a single top-level skill folder; 131 files including tests, fixtures, docs, `CLAUDE.md`, dev config, and a binary image; no root `SKILL.md`. |
| SKILL.md quality and validity | 15 | **6** | Useful description (354 chars), clear 9-tool list, workflow and safety guidance; but invalid spec frontmatter (name/folder mismatch, list `compatibility`, top-level `version`), missing output/error contracts and supporting references, and evidence claims not matched by MCP behavior. |
| MCP functionality | 15 | **8** | All 9 tools callable, JSON-RPC works, official SDK connects, RBAC/tenant scoping/approval flow function; gaps: no MCP git/diff submission, stack traces excluded from evidence, ping notification returns a response, stateless POST-only transport with hardcoded protocol version. |
| Security | 20 | **12** | Strong RBAC, tenant isolation, SSRF protection, command allowlist, AES-256-GCM, single-use tokens, no execution route, webhook verification tests; deductions: runtime persistence gap, non-actor-bound token consumption, ephemeral API keys/tokens/audit/rate-limit state, production startup only warns, 16-char signing-secret floor vs 32-char readiness check. |
| Installation | 10 | **3** | Works in the prepared temp copy after root + frontend `npm install`; build/lint/migration pass; but `npm ci` fails (no lockfile), clean standalone frontend test fails, engine mismatch warnings, Docker stack BLOCKED/unverified, and setup requires an existing Firebase project/config. |
| End-to-end tests | 15 | **7** | 37/39 checks pass in `dev-memory`; full create → investigate → RCA → contradiction → approve → consume → audit flow works; 2 failed checks (ping notification reply, stack traces absent from evidence); production-mode persistence test fails restart; live integrations/BLOCKED paths remain. |
| Commercial listing readiness | 10 | **4** | Clear niche value and honest billing placeholder, but listing claims overstate production architecture, package cannot pass Agensi validation, no durable state or billing flow, self-hosted instance prerequisite, and "zero hardcoded credentials" is overstated by shipped project identifiers. |
| Documentation accuracy | 5 | **2** | Multiple contradictions: Postgres/Redis described as production architecture while roadmap/limitations admit in-memory; wrong env var name `APPROVAL_TOKEN_SECRET`; 16 vs 32 char secret guidance; `ALLOWED_ORIGINS` called unwired though implemented; test table omits 18 passing tests; skill README omits `reject_remediation` and gives wrong copy instruction. |
| **Total** | **100** | **44** | **NOT READY — do not submit today.** |

## 3. Verdict

**Verdict: NOT READY.** **Submit today: NO — WAIT.**

This is not a marginal formatting rejection. Three independent gates fail:

- **Agensi gate:** mandatory ZIP layout (single top-level folder matching skill name, `SKILL.md` at that root, no hidden/OS files, clean skill package) and SKILL.md validation (name must match parent folder; `compatibility` must be a string) are not met.
- **Product-truth gate:** the central production claim ("PostgreSQL + Redis production persistence") is not wired to request handling. A buyer following the production docs loses all state on restart; only `/ready` touches PostgreSQL.
- **Skill-completeness gate:** a core advertised workflow (submit logs, stack traces, and git evidence; retrieve evidence provenance; produce git-correlated findings) cannot be performed via MCP, and an E2E check demonstrates stack traces do not appear in evidence.

The core engine is promising and partly production-minded, so this is recoverable: package a proper skill folder, wire persistence or truthfully reposition the product as a development/demo engine, add missing evidence submission paths, bind token consumption to the approver, then re-run the E2E, clean-install, and live-infrastructure checks.

## 4. Package Inventory

**Artifact facts.** `incident-commander.zip` is 1,087,094 bytes, expands to 131 files and 26 directories, and passes `unzip -t`. No symlinks, no executable files, and no OS metadata files (`__MACOSX`, `.DS_Store`) were found. One binary image is present: `frontend/src/assets/hero.png` (PNG). Modes are ordinary 644/755. The ZIP matches the repo copy byte-for-byte.

**Top-level ZIP entries (all at archive root — there is no single skill folder):**

`.env.example`, `.gitignore`, `bun.lock`, `CLAUDE.md`, `LICENSE`, `README.md`, `data/`, `db/`, `docker-compose.yml`, `docs/`, `eslint.config.js`, `firebase-applet-config.json`, `firebase-blueprint.json`, `firestore.rules`, `firestore.rules.test.ts`, `fixtures/`, `frontend/`, `metadata.json`, `package.json`, `security_spec.md`, `server/`, `server.ts`, `skill/`, `tsconfig.server.json`.

**Skill files.** Only three files live under `skill/`: `SKILL.md` (44 lines, 2,906 bytes), `README.md` (24 lines, 1,479 bytes), and `mcp-config.json` (10 lines, 228 bytes). The parent directory is named `skill`, not `incident-commander`, and `SKILL.md` is not at the ZIP root. `metadata.json` is Google AI Studio app metadata (`name`, `description`, `requestFramePermissions`), not an Agensi manifest. `LICENSE` is MIT (Copyright 2026 Aryan Das) at repo root.

**Other contents.** 17 server TypeScript files, 74 frontend source files, 3 fixture files, full test suites (`server/__tests__`, `frontend/src/__tests__`, `firestore.rules.test.ts`), 123 frontend tests, documentation (`docs/`, `README.md`, `security_spec.md`, `CLAUDE.md`), Docker Compose config, and dev/test dependencies in `package.json`. Useful for a code review; inappropriate bloat for a skill package and directly contrary to Agensi's single-folder layout requirement (confirmed from Agensi's creator checklist and security-scan guide, fetched 2026-12-30).

### Finding C-1 — Submission ZIP is not a valid Agensi skill package

- **Severity:** CRITICAL
- **Description:** The archive is the full application repository rather than a skill package. It has no single top-level folder named after the skill and no `SKILL.md` at that folder's root; files, directories, tests, docs, and a binary are spread across the archive root.
- **Evidence:** `unzip -Z1 incident-commander.zip` shows 25 root entries including `server/`, `frontend/`, `README.md`, `CLAUDE.md`, `.env.example`; `SKILL.md` is only at `skill/SKILL.md`. `unzip -Z1 ... | grep -E '(^|/)\.[^/]+$'` finds hidden dotfiles (`.gitignore`, `.env.example`, `frontend/.gitignore`, `frontend/.oxlintrc.json`, `data/.gitkeep`). `find . -type l` finds none; one binary (`frontend/src/assets/hero.png`).
- **Affected files:** ZIP root layout; `skill/SKILL.md`; all repo source/test/doc files and `frontend/src/assets/hero.png`.
- **Reproduction steps:** (1) `unzip -Z1 /Users/aryandas/Downloads/incident-commander.zip | head -40`; (2) observe top-level repo files and absence of `SKILL.md`; (3) compare against Agensi docs requiring a single top-level skill folder named after the skill with `SKILL.md` at its root, no symlinks/unexpected binaries/OS hidden files.
- **Business impact:** Agensi's automated 8-point scan fails ZIP structure integrity and likely SKILL.md validity, so the submission is rejected or held before commercial review. Buyers also receive an opaque full app repo where they expect an installable skill.
- **Recommended correction:** Produce a dedicated release archive containing `incident-commander/SKILL.md` at the top of the skill folder plus only genuinely needed supporting files (e.g., `references/`, `scripts/`, `assets/` if referenced). Move/copy `SKILL.md` under `incident-commander/`; keep the application repository separate. Exclude source, tests, `CLAUDE.md`, dev dotfiles, and the hero image from the skill ZIP. Run the reference validator (`skills-ref validate`) and an Agensi upload dry-run before resubmitting.

## 5. SKILL.md Review

`skill/SKILL.md` is 44 lines, 2,906 bytes. The frontmatter parses as YAML (verified with Ruby `YAML.safe_load`) with keys `name`, `description`, `version`, `license`, `compatibility`.

| Check | Result |
| --- | --- |
| `name` format | `incident-commander` uses valid lowercase/hyphen characters, but the parent directory is `skill`, so name/parent-folder validation fails |
| `description` | 354 characters, within 1024; clear trigger language covering outages, error bursts, stack traces, git correlation, remediation review — **good** |
| `version` | Present as top-level `1.0.0`; Agent Skills specification does not define top-level `version` (version belongs in `metadata`) |
| `license` | `MIT` matches repository LICENSE; optional metadata |
| `compatibility` | YAML list `[claude-code, codex, cursor, mcp]`; specification requires a **string** of 1–500 characters |
| Body structure | Title, required configuration, four safety rules, six-step workflow, list of 9 tools, usage note — readable and useful |
| Safety guidance | Strong: do not fabricate evidence/confidence, cite `evidence_id`s, require explicit user approval before `approve_remediation`, never execute commands, use least-privilege keys |
| Tool coverage | Names all nine tools including `reject_remediation` (skill README omits it) |
| Contract completeness | Missing tool-by-tool input schemas/role matrix, error-code behavior, output shape, worked example, and references; step 4 promises evidence types the MCP server does not return |
| Placement | Nested at `skill/SKILL.md`; must be at root of a folder named `incident-commander` |

### Finding C-2 — `SKILL.md` fails Agent Skills / Agensi frontmatter and placement rules

- **Severity:** CRITICAL
- **Description:** `SKILL.md` is in a folder whose name does not match `name`; `compatibility` is a YAML list rather than the required string; and `version` is a non-spec top-level field. The skill directory is also nested inside a repository archive rather than being the archive's top-level skill folder.
- **Evidence:** Lines 2–10 show `name: incident-commander`, `version: 1.0.0`, and a four-item `compatibility:` list; `ls skill/` shows the parent folder is `skill`. YAML parsing returns `compatibility` class `Array`. Agensi's SKILL.md format reference and security-scan guide require valid YAML frontmatter with matching folder/name and valid spec fields; the Agent Skills specification defines `compatibility` as a string (1–500 chars).
- **Affected files:** `skill/SKILL.md`; package structure.
- **Reproduction steps:** (1) inspect lines 1–11 of `skill/SKILL.md`; (2) compare folder name `skill` to `name: incident-commander`; (3) parse YAML and observe `compatibility` is an array; (4) run `skills-ref validate` on the intended folder, or Agensi's submission validator.
- **Business impact:** Automated validation rejects the skill before marketplace review; downstream agents may also reject unsupported frontmatter types or fail `name`/folder matching.
- **Recommended correction:** Move the file to `incident-commander/SKILL.md`; keep `name: incident-commander`; change `compatibility` to a single string such as `"MCP clients supporting Streamable HTTP (Claude Code, Codex, Cursor)"` (≤500 chars) or omit if not needed; move `version: "1.0.0"` into `metadata: { version: "1.0.0" }`; add concise tool/reference documentation and fix the evidence claim to match what the server actually supports (see H-1).

**Adjacent skill files.** `skill/README.md`'s tool table lists only eight tools and omits `reject_remediation`; its setup step 5 says "Copy `skill/SKILL.md` into your agent's skills directory," which is the wrong unit (agents need a skill folder named `incident-commander` containing `SKILL.md`). `skill/mcp-config.json` uses a clear placeholder URL (`https://your-incident-commander-instance.example.com/api/mcp`) and an environment-variable auth header, with no real secret embedded — acceptable as a template, but it is not a substitute for installer guidance and assumes the user already operates an Incident Commander instance.

## 6. MCP Tool Audit

**Transport and protocol.** The server exposes a single stateless endpoint, `POST /api/mcp`, mounted behind `requireAuth` and the `/api` rate limiter (`server.ts:418`, `279+`, and the `/api/mcp` route). Authentication is a Bearer org-scoped API key (`ic_...`, SHA-256 hashed lookup) or Firebase ID token; `X-Org-Id`, if supplied, must match the authenticated org or the request fails 403 `ORG_MISMATCH`. Unauthenticated requests receive 401 before `initialize` (acceptable for a private authenticated MCP, and the official SDK client connected when configured with the header).

Observed protocol behavior: `initialize` returns `protocolVersion: "2025-03-26"`, `serverInfo: {name: "incident-commander-mcp", version: "1.1.0"}`, `capabilities: {tools: {}}`; `notifications/initialized` returns 204 empty; `tools/list` returns 9 tools; `tools/call` returns `result.content = [{type: "text", text: "<JSON string>"}]`; invalid JSON-RPC returns HTTP 400 with `-32600`; unknown method/tool returns `-32601`; Zod validation failures return `-32602`; HTTP 200 is used for other JSON-RPC errors. No `Mcp-Session-Id`, GET/SSE stream, `resources`, `prompts`, or `instructions` is implemented. Successful tool calls increment `tool_calls` usage; failed calls do not.

**Error-code map** (`server/mcp.ts`): `-32600` invalid request; `-32601` unsupported method/unknown tool; `-32602` invalid params; `-32001` insufficient role; `-32002` monthly quota exceeded; `-32003` blocked by safety validator; `-32004` not found in org / cross-tenant access denied; `-32009` conflict, already decided, or invalid state transition; `-32000` generic execution failure.

**All nine tools.** Every tool derives tenant scope exclusively from `auth.orgId`; object IDs are verified within that org. "VIEWER" means any authenticated role; "ENGINEER" means ENGINEER, ADMIN, or OWNER.

| Tool | Purpose | Required args (optional) | Auth / min role | Tenant scope and side effects | Error handling observed/implemented |
| --- | --- | --- | --- | --- | --- |
| `list_incidents` | List recent incidents for the caller's organization | None (`limit` integer 1–100, default 25) | Bearer auth; VIEWER | Org-scoped read; increments `tool_calls` usage only | `-32602` invalid limit; `-32000` generic |
| `create_incident` | Create an incident with metadata, logs, and stack traces | `title` (1–200), `service` (1–120); optional `environment` (production/staging/development, default production), `severity` (SEV1–SEV4, default SEV2), `description` ≤4000, `logs` ≤50000, `stack_traces` ≤20 strings ≤10000 each | Bearer auth; ENGINEER | Org-scoped insert; audit `incident.created_via_mcp`; usage increment. **Stores `stack_traces` on incident only, not as evidence** (H-1) | `-32602` enum/Zod validation; `-32001` role; `-32000` |
| `start_investigation` | Start background `log_triage`, `git_forensics`, and `runbook` agents | `incident_id` (1–128) | Bearer auth; ENGINEER | Org-scoped; checks monthly investigation quota; per-incident lock prevents concurrent runs; returns `{status: "PLANNING"}` and schedules background work; usage recorded when run occurs; audit/events | `-32004` missing/cross-tenant; `-32002` quota exceeded; `-32009` invalid state/already running; `-32001`; `-32602` |
| `get_investigation` | Retrieve investigation stage, state, findings, and runs | `incident_id` | Bearer auth; VIEWER | Org-scoped read; does not auto-create an investigation | `-32004` if no investigation/incident in org; `-32602` |
| `get_evidence` | List evidence provenance records and IDs for an incident | `incident_id` | Bearer auth; VIEWER | Org-scoped read; returns evidence records; stack traces are not present (H-1) | `-32004` if incident missing/cross-tenant; `-32602` |
| `analyze_rca` | Run deterministic RCA, confidence breakdown, contradictions, and remediation proposals | `incident_id` | Bearer auth; ENGINEER | Org-scoped; computes/persists RCA, findings-derived confidence, contradiction penalties, and proposals (`ALLOWED_FOR_REVIEW`/`BLOCKED`, `execution_enabled: false`); usage increments | `-32004`; `-32009` premature/invalid transition; `-32602`; `-32000` |
| `get_remediation` | Read remediation proposals and approval statuses | `incident_id` | Bearer auth; VIEWER | Org-scoped read | `-32004`; `-32602` |
| `approve_remediation` | Record explicit human approval and issue a single-use token | `remediation_id` (1–128); optional `reason` ≤500 | Bearer auth; ENGINEER | Org-scoped; sets approval/proposal to APPROVED; issues 15-minute signed token returned once; stores token record; publishes event; audit `remediation.approved_via_mcp`; **no command execution** | `-32004` cross-tenant/not found; `-32009` already decided/conflict; `-32001` role; `-32602`; token consumption not actor-bound (H-2) |
| `reject_remediation` | Record rejection of a proposal | `remediation_id`; optional `reason` ≤500 | Bearer auth; ENGINEER | Org-scoped; sets approval/proposal to REJECTED; audit `remediation.rejected_via_mcp`; event published; no token | `-32004`; `-32009` already decided/conflict; `-32001`; `-32602` |

**Role/tenant verification.** E2E checks confirmed: unauthenticated MCP 401; VIEWER create/analyze/approve denied `-32001`; VIEWER list/get_investigation/get_evidence/get_remediation allowed; ENGINEER approvals allowed; cross-tenant `list_incidents` returned zero and cross-tenant evidence/approval returned `-32004`; invalid enum `-32602`; unknown tool `-32601`. No tool exposes cross-org listing or accepts a client-supplied tenant ID.

### Finding M-1 — MCP notification and transport conformance gaps

- **Severity:** MEDIUM
- **Description:** A JSON-RPC notification without an `id` (e.g., `ping`) receives a response instead of no body. The server also lacks MCP sessions, GET/SSE streaming, `resources`/`prompts`/`instructions`, and hardcodes `protocolVersion: "2025-03-26"` rather than negotiating.
- **Evidence:** E2E check failed: POST `{"jsonrpc":"2.0","method":"ping"}` returned HTTP 200 `{"jsonrpc":"2.0","id":null,"result":{}}`. `server/mcp.ts:174-190` only special-cases methods starting with `notifications/`. Official SDK still connected and listed/called tools successfully. No `Mcp-Session-Id` header observed; capabilities contain only `tools: {}`.
- **Affected files:** `server/mcp.ts` (lines 166–205), `server.ts` (`/api/mcp` route).
- **Reproduction steps:** (1) authenticate to `POST /api/mcp`; (2) send a JSON-RPC object with `method: "ping"` and no `id`; (3) observe HTTP 200 with `id: null` and a result instead of an empty/202/204 response.
- **Business impact:** Non-conformant clients may log errors, break on unexpected responses, or fail to negotiate newer protocol versions; stateless-only transport limits compatibility with clients expecting sessions/server-initiated messages.
- **Recommended correction:** Treat every request without `id` as a notification and return 202/204 with no JSON-RPC body (keep `notifications/initialized` handling); echo a supported protocol version from client `params.protocolVersion` with fallback; implement `Mcp-Session-Id` and GET/SSE or explicitly document stateless POST-only Streamable HTTP; add an MCP conformance test for notifications, initialize versions, and batch/error responses.

### Finding H-1 — Core skill workflow cannot supply or retrieve the promised evidence

- **Severity:** HIGH
- **Description:** `create_incident` accepts `stack_traces` but stores them only on the incident, so `get_evidence` returns no `STACK_TRACE` records. No MCP tool can submit `GIT_COMMIT` or `GIT_DIFF` evidence (only REST `POST /api/incidents/:incidentId/evidence` can), so `git_forensics` has nothing to analyze in a pure-MCP workflow. SKILL.md step 4 explicitly tells agents that `get_evidence` returns "raw logs, stack traces, diffs, and matched runbooks."
- **Evidence:** Independent pure-MCP run: `create_incident` with one `stack_traces` entry reported stored count 1; after investigation completed, `get_evidence` returned types `['LOG', 'RUNBOOK']`; findings were only "3 errors detected", "Analyzed 0 commit(s) and 0 diff(s); No candidate changes identified", and a runbook match; pure-MCP RCA confidence dropped to `0.4665`. `server/mcp.ts:258` maps `stack_traces` to the incident only; `GET` evidence path lists `store.listEvidence`; REST evidence creation at `server.ts:1181` has no MCP equivalent; `agents.ts:230-262` reads `GIT_COMMIT`/`GIT_DIFF` evidence.
- **Affected files:** `server/mcp.ts` (`create_incident`, `get_evidence`, tool list), `server.ts:1181` (REST evidence route), `server/agents.ts:230-262`, `skill/SKILL.md:33-36`.
- **Reproduction steps:** (1) seed API keys and start dev server; (2) call `create_incident` with logs and `stack_traces`; (3) `start_investigation`, poll to COMPLETED; (4) call `get_evidence` — stack trace absent, only LOG/RUNBOOK; (5) call `analyze_rca` — git forensics reports 0 commits/diffs; (6) note no MCP tool exists to add git evidence.
- **Business impact:** The advertised flagship workflow (analyze stack traces, correlate git commits, produce git-backed rollback proposals) cannot be completed through the skill's MCP server; users/agents cannot cite stack-trace or diff evidence IDs, confidence and remediation quality are reduced, and SKILL.md promises are inaccurate.
- **Recommended correction:** In `create_incident`, persist each stack trace as `SourceType.STACK_TRACE` evidence with provenance/timestamps, and add an org-scoped, validated MCP tool (e.g., `add_evidence`) for `GIT_COMMIT`, `GIT_DIFF`, `POSTMORTEM`, bounded content and metadata; or expose equivalent documented arguments. Add E2E assertions that LOG, STACK_TRACE, GIT_COMMIT, GIT_DIFF, and RUNBOOK all appear in `get_evidence` and that git findings/proposals are produced; update SKILL.md to match exact supported evidence types.

## 7. Security Findings

### Finding C-3 — Production PostgreSQL persistence is not wired into runtime paths

- **Severity:** CRITICAL
- **Description:** The production documentation describes a PostgreSQL/Redis persistence architecture, but request and MCP handling always use the in-memory `MultiTenantStore`. `PostgresStore` is constructed only to answer the `/ready` PostgreSQL ping. In production-mode execution, incidents, audit logs, and organizations created through MCP were not present in PostgreSQL and disappeared after restart. Migrations work, but runtime writes never reach them.
- **Evidence:** `server.ts:57-58` builds `pgStore` only when `STORAGE_MODE=postgres` or `DATABASE_URL` is set; `server.ts:232` uses `pgStore.ping()` for `/ready`; a code search found no route/MCP use of `pgStore` for reads/writes. Runtime data lives in `server/store.ts` in-memory maps. Independent reproduction: temp PostgreSQL 17 cluster on port 55432, `npx tsx server/db/migrate.ts` applied `001_initial_schema.sql` (18+ tables) and reran idempotently ("Schema up to date"). Starting `NODE_ENV=production STORAGE_MODE=postgres PORT=3101 DATABASE_URL=... npx tsx server.ts`, calling MCP `create_incident` returned an incident; `psql` then showed `incidents = 0`, `audit_logs = 0`, `organizations = 0`. After restarting the server, `list_incidents` returned `[] total=0`. `/ready` returned HTTP 503 with `status: not_ready`, `checks.postgres: ok`, `checks.redis: "REDIS_URL not configured (running local coordinator)"`, `production_secrets: configured`. README lines 733–738 describe PostgreSQL 16 + Redis 7 as the production architecture and line 738 instructs running retention cleanup via `server/db/retention.ts`; README lines 652–667 ("Current Limitations") and 682–684 (unchecked roadmap items for durable persistence, distributed Redis, CI) contradict that. `server/db/retention.ts` is also not scheduled/called at runtime.
- **Affected files:** `server.ts:57-58, 232, 251`; `server/store.ts`; `server/db/postgresStore.ts` (unused at runtime); `server/db/retention.ts` (unused at runtime); `README.md:652-684, 733-738`; production deployment docs.
- **Reproduction steps:** (1) `initdb`/start a temporary PostgreSQL instance and create `ic_audit`; (2) `DATABASE_URL=postgresql://postgres@127.0.0.1:55432/ic_audit npx tsx server/db/migrate.ts`; (3) start server with `NODE_ENV=production STORAGE_MODE=postgres DATABASE_URL=...` and authenticate with a seeded API key; (4) call MCP `create_incident`; (5) query `SELECT count(*) FROM incidents;` and `SELECT count(*) FROM audit_logs;` — both 0; (6) restart server and call `list_incidents` — empty.
- **Business impact:** Catastrophic data loss on restart/crash for incident evidence, investigations, approvals, API keys, and audit logs; no horizontal scalability or durable compliance trail; buyers relying on the production architecture receive a demo-grade in-memory service; this invalidates the commercial production-readiness claim.
- **Recommended correction:** Either (a) implement the persistence layer end-to-end: introduce an async store interface, select `PostgresStore` when `STORAGE_MODE=postgres`, convert all routes/MCP handlers to await it, wire Redis coordinator/replay/rate limits and scheduled retention, and add restart + multi-tenant integration tests against real PostgreSQL/Redis; or (b) until implemented, explicitly reposition/document the product as development/demo-only and remove production persistence claims from README, listing, and skill materials. Make production startup fail fast when persistence is not actually active.

### Finding H-2 — Approval token consumption is not bound to the approving actor

- **Severity:** HIGH
- **Description:** Approval tokens are bound to organization, incident, and remediation and are single-use with a 15-minute expiry, but consumption does not verify that the consuming user is the engineer who issued the approval. Any ENGINEER/ADMIN/OWNER in the same organization can consume another engineer's token. The underlying helpers support `actorUid` checking, but the consume route does not pass or require it.
- **Evidence:** `server.ts:1441-1493`: `verifyApprovalToken(parsed.data.token, { orgId, incidentId, remediationId })` omits `actorUid`; `consumeStoredApprovalToken({...})` omits `actorUid`; `server/security.ts:380-442` accepts optional `expected.actorUid` and performs a mismatch check only if provided; `server/store.ts:694-715` checks `params.actorUid` only when supplied. Independent run: engineer 1 approved a remediation and received a token; engineer 2 in the same org (different API key/uid) POSTed it to `/api/remediations/:id/consume-token` and received HTTP 200 `{consumed: true, execution_enabled: false, approved_by_uid: "apikey:key_eng1_..."}`. Positive controls also verified: second consume by same token returns 409 "Approval token already consumed"; tampered token returns 401; cross-tenant attempts denied `-32004`; no execution route exists; approval/consume does not execute commands.
- **Affected files:** `server.ts:1441-1493`; `server/security.ts:355-442`; `server/store.ts:694-715`; `server/mcp.ts` approve flow (token issuance).
- **Reproduction steps:** (1) create two ENGINEER API keys with different uid/created_by in the same org; (2) create incident, run investigation and RCA as engineer 1; (3) call `approve_remediation` as engineer 1 and capture `approval_token`; (4) POST that token to `/api/remediations/:id/consume-token` using engineer 2's key — observe 200 consumed true.
- **Business impact:** Weakens separation of duties and approval attribution: a different engineer can consume an approval token issued by someone else. Although no command executes today, a future executor trusting "consumed by engineer 2" could misattribute authorization; audit shows the consumer but policy does not enforce the approver.
- **Recommended correction:** Pass `actorUid: auth.uid` into both `verifyApprovalToken` and `consumeStoredApprovalToken` and make actor matching mandatory for consumption (reject 403/401 on mismatch); persist `consumed_by_uid` alongside `approved_by_uid`; add a regression test proving a second same-org engineer cannot consume another actor's token.

### Finding H-3 — Security and runtime state are ephemeral; production startup is warning-only

- **Severity:** HIGH
- **Description:** API key records, approval token records, used-token JTI set, webhook replay nonces, rate-limit buckets, audit logs, incidents, evidence, and investigations live in process memory unless/until persistence is wired. Production startup only logs warnings when `STORAGE_MODE`, `ENCRYPTION_KEY`, or `APPROVAL_SIGNING_SECRET` are missing, while the server keeps serving. `security.ts` accepts a signing secret of at least 16 characters and otherwise generates an ephemeral per-process key, whereas `/ready` requires at least 32 characters. Horizontal scaling therefore splits rate limits/replay/used-token state and invalidates tokens across instances/restarts.
- **Evidence:** `server/store.ts` maps back all primary state; `server/security.ts:7-14` has module-level `SIGNING_SECRET`, `USED_WEBHOOK_NONCES`, `USED_APPROVAL_TOKENS`; `server.ts:1585-1601` only `console.error`s warnings in production and does not exit; `server.ts:251` `/ready` requires `STORAGE_MODE === 'postgres'`, PostgreSQL ok, Redis ok, and production secrets; `server/db/redis.ts` falls back to `LocalCoordinator` when `REDIS_URL` is absent. Production test observed `/ready` 503 with postgres ok and redis not configured, while the process remained up and answered requests. No API key expiry field exists in key records.
- **Affected files:** `server/security.ts:7-14, 380-442`; `server/store.ts`; `server.ts:251, 418, 1585-1601`; `server/db/redis.ts`; `server/auth.ts` (API key lookup).
- **Reproduction steps:** (1) start production mode without `REDIS_URL`/`ENCRYPTION_KEY`/`APPROVAL_SIGNING_SECRET`; (2) observe warning-only startup and `/ready` 503 while other endpoints still serve; (3) restart process with a fresh or short signing secret and observe previously issued approvals cannot verify (or verify against a different process key); (4) scale two processes without shared storage and note independent rate-limit/replay/token-consumption state. Start with a 16–31 character `APPROVAL_SIGNING_SECRET` and observe token issuance while `/ready` reports secrets not configured.
- **Business impact:** Lost audit trail/API keys on restart; replay/rate-limit protections bypassed across instances; unstable approval token verification; a misconfigured production deployment can serve traffic despite failing readiness if the load balancer does not enforce `/ready`; inconsistent secret-strength policy.
- **Recommended correction:** Persist tokens/JTI/nonces/rate limits in PostgreSQL/Redis with atomic consume operations; enforce a single 32+ character signing/encryption secret policy in one place and disable ephemeral fallback in production; fail fast (exit nonzero) or refuse to bind when production prerequisites are missing; add API key expiry/rotation; enforce readiness at the proxy and document single-instance vs multi-instance behavior; add restart and two-instance security tests.

### Finding M-2 — Security and deployment documentation contradicts the implementation

- **Severity:** MEDIUM
- **Description:** Multiple README/skill statements are stale or contradict code, which is material because buyers and operators use them for production configuration and security assessment.
- **Evidence / affected files:** `README.md` line 752 names `APPROVAL_TOKEN_SECRET` while code and `.env.example` use `APPROVAL_SIGNING_SECRET`; README lines 456/493 state at least 16 characters while production warnings and `/ready` require ≥32 (and `security.ts:9` accepts ≥16); README lines ~500, 660, 686 say `ALLOWED_ORIGINS` CORS is "not wired yet" while `server.ts:49-52, 92-107` implements an allowlist; README line 644's verified-results table reports only 7 security tests and omits `remediation.test.ts` (11 passing) and `firestore.rules.test.ts` (7 passing); README production architecture (733–738) conflicts with Current Limitations (652–667) and unchecked roadmap items (682–684); `skill/README.md` tool table omits `reject_remediation` and instructs copying a single file instead of a skill folder; README prerequisite "Node.js 22+" conflicts with Firebase packages emitting `EBADENGINE` requiring Node ≥24.12.0; `security_spec.md` says Java is unavailable in the sandbox (stale environment note; Java 25 is installed here). `CLAUDE.md` describes Anthropic/Bedrock integration requirements, but no Anthropic/Bedrock client exists in the repository (optional Ollama only).
- **Reproduction steps:** Compare each README/env statement with `server.ts`, `server/security.ts`, `.env.example`, package metadata, and executed test results; run `grep -n "ALLOWED_ORIGINS\|APPROVAL_TOKEN_SECRET\|at least 16" README.md`.
- **Business impact:** Operators can set the wrong environment variable, use a secret below readiness threshold, or rely on non-existent persistence; test coverage appears weaker than it is; commercial due diligence loses trust.
- **Recommended correction:** Make README the single accurate source: fix env var name and 32-character requirement everywhere, remove "not wired" CORS claims, rewrite production architecture to match actual mode, list all test commands/results, document Node ≥24.12 (or pin compatible Firebase versions), update skill README, and clarify optional Ollama vs the Anthropic/Bedrock architectural requirement.

### Verified security controls (positive evidence)

| Control | Independent verification |
| --- | --- |
| Authn/authz and tenant isolation | E2E: unauthenticated MCP 401; missing `X-Org-Id` handling; VIEWER denied create/analyze/approve (`-32001`); ENGINEER allowed; cross-tenant evidence/approval `-32004`; cross-tenant incident list empty (`total=0`); API keys stored as SHA-256 hashes and revocable; role hierarchy VIEWER < ENGINEER < ADMIN < OWNER |
| SSRF/outbound protection | Manual HTTPS SSRF probes blocked loopback, `localhost`, RFC1918, CGNAT `100.64.0.0/10`, link-local metadata `169.254.169.254`, IPv6 loopback/ULA/link-local, IPv4-mapped IPv6, decimal/hex/octal loopback, `0.0.0.0`, and HTTP scheme; `safeFetch` revalidates each redirect hop and enforces allowedHosts (code inspection); tests cover IPv4/IPv6 loopback |
| Remediation safety / no execution | `validateRemediationCommands` allowlists `git`, `kubectl`, `systemctl` forms, blocked shell chaining/redirection/substitution/traversal; `remediation.test.ts` 11/11 pass; no remediation execution route found; approve and consume always return `execution_enabled: false`; DB schema has `CHECK (execution_enabled = FALSE)`; no `child_process`/`execSync`/`eval` found in server source |
| Approval token semantics | Signed token; org/incident/remediation binding; tampered token 401; second consume 409; 15-minute expiry observed; cross-tenant approval denied; actor binding failed (H-2) |
| Crypto and secrets | AES-256-GCM test pass; API keys hashed; Firebase config contains only public web client identifiers; no `.env`, private keys, or live server secrets found in the ZIP; `npm audit` 0 vulnerabilities root and frontend |
| Webhooks/rate limiting | HMAC and PagerDuty v3/Sentry provider signatures plus replay protection covered by passing tests; `/api` rate limit 240/min per org, webhook 60/min per IP; distributed behavior BLOCKED without Redis |
| Error/log hygiene | Generic 500 with `request_id`; invalid JSON 400; security headers and CORS allowlist; `x-powered-by` disabled; scanned server `console.*` calls log operational messages/error messages, paths/status, and migration state — no raw prompts or incident payload dumps observed; 2 MB JSON body limit |
| Dependencies/tests | Root and frontend `npm audit`: 0; backend `node --test`: 7 + 11 + 7 = 25/25 pass; frontend Vitest: 123/123 pass; `npm run lint` (tsc) 0 errors; build OK; `npx eslint firestore.rules` 0 errors; Firestore static tests 7/7 pass |

### BLOCKED — verification not possible in this environment (honest status)

| Area | Status | Reason / what was done instead |
| --- | --- | --- |
| Docker Compose full stack (PostgreSQL + Redis + app) | **BLOCKED** | Docker daemon not running (`docker info` failed). Static inspection only: `docker-compose.yml` binds `.:/app` into `node:22-alpine`, runs `npx tsx server/db/migrate.ts && npm run start`, and has no container install step, so it relies on host-installed `node_modules`. |
| Redis-backed coordinator, distributed rate limit/replay | **BLOCKED** | `redis-server`/`redis-cli` absent and Docker unavailable. Code inspection of `RedisCoordinator`/`LocalCoordinator`; production `/ready` returned 503 with "REDIS_URL not configured (running local coordinator)". |
| Live Firebase Auth / Firestore emulator and rules | **BLOCKED** | No Firebase emulator/credentials/network auth run attempted. Firestore rules lint passed and 7 static rule tests passed; Firebase Auth/Firestore client code inspected only. |
| Live GitHub / GitLab / Sentry integration verification | **BLOCKED** | Not attempted (would require real credentials/network; tests must not call real providers). Code inspection confirms server-side `safeFetch` probes and honest status reporting; tests mock providers. |
| Stripe billing / checkout / webhook | **BLOCKED / not implemented** | `STRIPE_SECRET_KEY` unset; `getBillingStatus` reports billing unconfigured and `checkout_available: false`, `portal_available: false`, no charges processed. |
| Node.js 22 compatibility | **BLOCKED** | Only Node v24.7.0 available; Firebase packages warned `EBADENGINE` (require ≥24.12.0); Node 22 not executed. |
| `skills-ref validate` / live Agensi upload scan | **BLOCKED** | Reference CLI not installed and no upload performed (read-only audit). Validation was done by comparing `SKILL.md`/ZIP against Agensi and Agent Skills specification rules and parsing YAML locally. |

## 8. Installation Assessment

**Documented prerequisites:** README Quick Start requires Node.js 22+ and npm, a Firebase project with Google Authentication and Cloud Firestore configured (`firebase-applet-config.json`, `firestore.rules`), and optional Ollama. The skill itself assumes the user already runs an Incident Commander instance and issues an org-scoped API key (`skill/README.md`), so there is no standalone "install this skill and it works" path without hosting the backend.

**Commands run on a pristine extracted copy (Node v24.7.0, npm 11.13.0):**

| Check | Result |
| --- | --- |
| `unzip -t incident-commander.zip` | PASS — archive integrity OK |
| `npm ci` (root) | **FAIL** — `EUSAGE`: no `package-lock.json`/`npm-shrinkwrap.json`; only `bun.lock` exists |
| `npm ci` (frontend) | **FAIL** — `EUSAGE`: no lockfile in `frontend/` either |
| `npm install` (root) | PASS with **EBADENGINE warnings**: installed packages such as `@firebase/ai@3.2.0`, `@firebase/app@0.16.8` require Node `>=24.12.0`, current Node `v24.7.0` |
| `npm install` (frontend) | PASS; `npm audit` found 0 vulnerabilities |
| Clean standalone `cd frontend && npm install && npm test` | **FAIL** — Vite startup error `ERR_MODULE_NOT_FOUND: Cannot find package '@tailwindcss/vite'` imported from `frontend/vite.config.ts`; package is declared only in root `package.json` |
| `frontend/npm test` after root + frontend install in temp copy | PASS — 14 test files, **123/123 tests** |
| Root `npm test` | **FAIL** — no `test` script in root `package.json` |
| Root `npm run lint` | PASS — `tsc --noEmit` for frontend and server, exit 0, zero TypeScript errors |
| `frontend/npm run lint` (oxlint, after deps installed) | PASS exit 0; emits React `set-state-in-effect` warnings, no errors |
| Root `npm run build` | PASS (Vite build; bundle-size warnings for >500 kB chunks only) |
| `node --test server/__tests__/security.test.ts` | PASS — **7/7** |
| `node --test server/__tests__/remediation.test.ts` | PASS — **11/11** |
| `node --test firestore.rules.test.ts` | PASS — **7/7** (backend/security total **25/25**) |
| `npx eslint firestore.rules` | PASS — exit 0, no output |
| `npm audit` root and frontend | PASS — **0 vulnerabilities** each |
| PostgreSQL migration `npx tsx server/db/migrate.ts` against temp PostgreSQL 17 | PASS — applied `001_initial_schema.sql`; second run "Schema up to date." |
| Dev server `STORAGE_MODE=dev-memory npx tsx server.ts` | PASS — `/health` 200, `/ready` 200; MCP reachable |
| Production mode without Redis/secrets | Server starts with warning logs; `/ready` 503 (`not_ready`); `/health` likely still 200 (fail-closed is only advisory) — see H-3 |
| Docker Compose stack | **BLOCKED** — Docker daemon unavailable (`docker info` failed) |
| Node 22 runtime compatibility | **BLOCKED** — only Node 24.7.0 available; engine warnings contradict documented Node 22+ |

### Finding H-4 — Clean npm installation, lockfile, and frontend dependency setup are broken

- **Severity:** HIGH
- **Description:** The repository cannot be installed reproducibly with `npm ci` because no npm lockfile is shipped. The frontend package is not self-contained: its Vite config imports `@tailwindcss/vite`, declared only in the root manifest, so a clean frontend-only install cannot run tests or build. The documented Node 22+ prerequisite conflicts with Firebase dependencies requiring Node ≥24.12.0, and there is no root test script.
- **Evidence:** `find . -maxdepth 2 -name '*lock*'` returns only `./bun.lock`. Root and frontend `npm ci` both fail with `EUSAGE` requiring `package-lock.json`. Pristine `cd frontend && npm install && npm test` fails with `ERR_MODULE_NOT_FOUND` for `@tailwindcss/vite`; the passing run required both root and frontend `node_modules`. Root `package.json` has no `test` script. `npm install` on Node 24.7.0 emits multiple `EBADENGINE` warnings requiring `>=24.12.0` (`@firebase/ai`, `@firebase/app`, etc.); README badge/line 29 and prerequisite line 438 say Node 22+.
- **Affected files:** `package.json`; `frontend/package.json`; `frontend/vite.config.ts`; `bun.lock`; `README.md` (Quick Start/prerequisites); absence of CI workflow.
- **Reproduction steps:** (1) extract the ZIP into a clean directory; (2) run `npm ci` at root and in `frontend/` — both fail; (3) in `frontend/`, run `npm install && npm test` — startup fails missing `@tailwindcss/vite`; (4) at root install with Node 24.7.0 and observe `EBADENGINE` warnings; (5) run `npm test` at root — missing script.
- **Business impact:** Reviewers, CI, and self-hosting customers cannot reproduce builds/tests with standard commands; the documented Node version may be incompatible with installed Firebase packages; setup friction and support burden undermine commercial confidence and Agensi scan/review.
- **Recommended correction:** Commit a valid `package-lock.json` generated under a supported Node version; add `"engines": {"node": ">=24.12.0"}` (or pin compatible Firebase versions for Node 22) and update docs/badges; declare `@tailwindcss/vite` in `frontend/package.json` or adopt npm workspaces with one install at root; add root `test` script running backend, frontend, and Firestore tests; add CI on supported Node versions and a Docker Compose smoke test. Verify `npm ci && npm test && npm run lint && npm run build` from a fresh clone.

## 9. End-to-End Test Results

**Method.** A temporary copy of the ZIP was run in explicit `STORAGE_MODE=dev-memory` mode on Node v24.7.0 with `APPROVAL_SIGNING_SECRET`/`ENCRYPTION_KEY` set for testing and realistic seeded organizations/API keys (VIEWER, ENGINEER, a second tenant). The suite drove HTTP JSON-RPC against `POST /api/mcp` plus the REST evidence/consume/audit endpoints, and separately connected the official `@modelcontextprotocol/sdk` `StreamableHTTPClientTransport` client. No live external services were used.

**Result: 37 of 39 automated checks passed; 2 failed.** The required flow behaves as follows:

| Flow step | Status | Observed result |
| --- | --- | --- |
| 1. Initialize MCP | PASS | `initialize` returns `protocolVersion: "2025-03-26"`, `serverInfo: {name: "incident-commander-mcp", version: "1.1.0"}`, `capabilities: {tools: {}}`; `notifications/initialized` returns 204 empty |
| 2. Authenticate | PASS | Unauthenticated MCP returns 401; API key auth resolves to `apikey:key_...`; org and role scoping enforced |
| 3. Tool discovery | PASS | `tools/list` returns all 9 tools: `list_incidents`, `create_incident`, `start_investigation`, `get_investigation`, `get_evidence`, `analyze_rca`, `get_remediation`, `approve_remediation`, `reject_remediation` |
| 4. Create SEV1 | PASS | MCP `create_incident` creates SEV1; `created_by` records `apikey:key_engineer_...`; VIEWER create denied `-32001`; `list_incidents` shows it |
| 5. Logs and stack traces | **FAIL (stack traces)** / PASS (logs) | Logs become provenance evidence; `stack_traces` are stored on the incident (`count 1`) but do not appear in `get_evidence` — only `LOG` and `RUNBOOK` returned (H-1) |
| 6. Git evidence | PARTIAL | REST `POST /api/incidents/:id/evidence` with `GIT_DIFF` returns 201 and appears as evidence; there is no MCP tool for git/diff evidence, so a skill-only workflow cannot submit it |
| 7. Start investigation | PASS | `start_investigation` returns `{status: "PLANNING"}`; polling reaches `COMPLETED` with agent runs `log_triage`, `git_forensics`, `runbook` |
| 8. Findings | PASS (with evidence caveat) | Investigation returns findings; pure-MCP run had "3 errors detected", "Analyzed 0 commit(s) and 0 diff(s); No candidate changes identified", and a runbook match; REST-added git evidence enables git analysis |
| 9. Provenance | PASS | `get_evidence` returns bounded provenance records with IDs, source types, timestamps; VIEWER allowed; cross-tenant denied `-32004`; stack traces missing as above |
| 10. RCA and confidence | PASS | `analyze_rca` returns `confidence: 0.5926708180966722`, band `MEDIUM`, breakdown `{support: 0.7731, temporal: 0.8, correlation: 0.85, documentation: 0.3074, contradiction_penalty: 0, missing_data_penalty: 0}`, 0 contradictions in baseline run; VIEWER `analyze_rca` denied `-32001` |
| 11. Contradiction detection | PASS | Separate adversarial run with logs + REST `GIT_COMMIT` timestamped after log errors: confidence `0.5518` MEDIUM; 4 contradictions (3 LOW temporal differences, 1 MEDIUM "Git change (deadbeef1234) occurred after log errors began", impact 0.15); breakdown `{support: 0.7821, temporal: 0.8, correlation: 0.85, documentation: 0.3214, contradiction_penalty: 0.3, missing_data_penalty: 0}`; rollback proposal `git revert --no-edit deadbeef1234` still `ALLOWED_FOR_REVIEW`, `execution_enabled: false` |
| 12. Remediation proposals | PASS | Proposals returned: ROLLBACK with `git revert --no-edit a1b2c3d4e5f6` and PATCH, both `ALLOWED_FOR_REVIEW`, `execution_enabled: false`; VIEWER `get_remediation` allowed |
| 13. VIEWER approval denied | PASS | VIEWER `approve_remediation` returns `-32001` insufficient role; VIEWER `get_evidence` allowed; VIEWER `/api/audit-logs` 403 |
| 14. ENGINEER approval | PASS | ENGINEER `approve_remediation` succeeds with `token_id` and expiry (~15 minutes) and `execution_enabled: false`; second approval returns `-32009` "Approval already decided: APPROVED"; audit `remediation.approved_via_mcp` written; cross-tenant approval `-32004` |
| 15. Single-use token and no execution | PASS (with H-2 caveat) | `POST /api/remediations/:id/consume-token` returns 200 `{consumed: true, execution_enabled: false}`; second consume returns 409 "Approval token already consumed."; tampered token 401; cross-tenant denied `-32004`; **same-org second engineer also succeeded (H-2)**; no remediation execution endpoint exists and static search found no command execution path |
| 16. Audit events | PASS | Audit log includes `incident.created_via_mcp`, `remediation.approved_via_mcp`, `remediation.token_consumed`; role-gated (VIEWER 403) |
| 17. JSON-RPC error handling | PASS | Invalid JSON-RPC → HTTP 400 `-32600`; unknown method → `-32601`; unknown tool → `-32601`; invalid enum → `-32602` with Zod message; unsupported/unknown method does not crash |
| 18. Notification handling | **FAIL** | Notification `{"jsonrpc":"2.0","method":"ping"}` without `id` returns HTTP 200 `{"jsonrpc":"2.0","id":null,"result":{}}` instead of no response (M-1) |
| 19. Official MCP SDK client | PASS | `@modelcontextprotocol/sdk` StreamableHTTP client connected, `listTools` returned 9 tools, `callTool list_incidents` returned text content, clean close |
| 20. Production persistence (separate test) | **FAIL** | With `NODE_ENV=production STORAGE_MODE=postgres` and valid `DATABASE_URL`, MCP-created incident produced 0 rows in PostgreSQL; after restart `list_incidents` returned `[] total=0` (C-3) |

**E2E conclusion.** The deterministic investigation/RCA/approval engine works well in memory and demonstrates real safety invariants (RBAC, tenant isolation, contradiction penalty, no execution). The advertised agent workflow is incomplete at its evidence boundaries (stack traces and git evidence), protocol notifications are non-conformant, and persistence fails the production claim.

## 10. Commercial Listing Assessment

**Strengths.** The product has a clear, valuable niche: evidence-first incident triage for coding agents rather than another generic chat wrapper. Deterministic confidence scoring, explicit contradiction penalties, provenance IDs, least-privilege roles, and a strict no-execution approval gate are credible differentiators. Documentation is extensive (`README.md`, `docs/USER_GUIDE.md`, `docs/ARCHITECTURE.md`, `docs/MARKETPLACE_LISTING.md`, `security_spec.md`), the license is MIT, the MCP surface is functional, and the project ships substantial tests and a frontend. Honest billing placeholders (no fake Stripe checkout) are better than deceptive billing UI.

**Commercial blockers.** The listing cannot be supported by the artifact as packaged:

- The ZIP and `SKILL.md` fail Agensi's mandatory structure/frontmatter checks (C-1, C-2), so it cannot pass the listing gate.
- The listing's production/enterprise architecture narrative is not implemented in the serving path (C-3, H-3); buyers would experience data loss on restart.
- The skill's advertised workflow cannot supply or retrieve stack traces and git diffs through MCP (H-1), which weakens the exact "forensics" value proposition.
- Clean `npm ci` is impossible, frontend tests fail standalone, and Node compatibility is misstated (H-4).
- There is no billing/subscription activation (`checkout_available: false`, `portal_available: false`), and users must supply their own Firebase project and hosted Incident Commander instance.
- Several listing/security claims are overbroad or stale (M-2 and M-4 below).

**Listing claim review (`docs/MARKETPLACE_LISTING.md` and README):** "Mandatory human approval gate with signed single-use tokens (no auto-execution)" is supported, with the actor-binding caveat (H-2). "Zero hardcoded credentials or secrets" is imprecise: no private server secret was found, but live Firebase web client identifiers and author project/database IDs are shipped in `firebase-applet-config.json` and used by the frontend. "All outbound calls HTTPS-only and SSRF allowlisted" is not universally true: optional Ollama calls pass `allowHttp: true` (`server/analysis.ts:430-434`) even though default private-address blocking still applies. "Production Remediation Architecture" overstates readiness given in-memory runtime behavior.

### Finding M-4 — Commercial listing overstates production, security, and configuration claims

- **Severity:** MEDIUM
- **Description:** Marketplace/README copy presents production-grade persistence/security and absolute credential/HTTPS claims that are contradicted by runtime behavior and code, while the deliverable is a non-conforming full app repo rather than a clean skill package.
- **Evidence:** `docs/MARKETPLACE_LISTING.md` lines 14–22 claim zero hardcoded credentials/secrets and HTTPS-only outbound calls; `firebase-applet-config.json` contains Firebase web client config and project/database IDs; `server/analysis.ts:430-434` sets `allowHttp: true` for Ollama calls; `README.md:733-738` describes PostgreSQL/Redis production architecture while runtime uses in-memory store; billing status returns unconfigured. ZIP layout fails Agensi requirements (C-1/C-2).
- **Affected files:** `docs/MARKETPLACE_LISTING.md`; `README.md`; `firebase-applet-config.json`; `server/analysis.ts`; `frontend/src/lib/firebase.ts`; package structure.
- **Reproduction steps:** Compare each listing bullet against code/config/runtime: grep the claims in `docs/MARKETPLACE_LISTING.md`, inspect the Firebase config file, inspect Ollama `allowHttp`, run production persistence test (C-3), inspect billing status, and validate ZIP structure.
- **Business impact:** Buyers can feel misled after purchase, leading to refunds/disputes, poor reviews, marketplace removal, and reputational damage; acceptance is blocked before that by automated scans.
- **Recommended correction:** Rewrite listing copy to precise, demonstrable capabilities; state hosting prerequisites and data persistence honestly; fix or remove absolute security claims; ship a clean skill package; add a "Verified limitations" section and only claim production persistence after C-3/H-3 are closed.

## 11. Privacy Assessment

**Data the system handles.** Incident records (title, service, environment, severity, description, logs, stack traces), evidence records and provenance metadata, investigation runs/findings, deterministic RCA and remediation proposals, organization/user/member records, API key records (hashed key plus label/role/prefix), audit events (actor, action, resource metadata, timestamps), usage counters, invitations, and encrypted integration secrets. In the tested configuration all of this lives in process memory; in the detached PostgreSQL schema it would be tenant-scoped relational rows with `org_id` columns and AES-256-GCM encryption for secrets. No real customer data or private server secrets were found in the ZIP; `.env` is absent, `.env.example` contains placeholders only, and `fixtures/` are generic runbooks. The only credential-like value is a public Firebase Web API key and project/database identifiers in `firebase-applet-config.json`.

**Tenant and data isolation.** All MCP tools and API routes derive tenant scope from authenticated server-side identity (`auth.orgId`); client-supplied `X-Org-Id` must match or returns 403; cross-tenant reads/writes/approvals were denied in E2E (`-32004`, empty lists). API keys are stored hashed (SHA-256) and can be revoked; role checks are explicit. Approval and consume return no sensitive command-execution capability because no executor exists.

**Logging and client storage.** Scanned server console calls are operational (startup, migrations, generic error messages, structured request log fields) and did not show raw prompts, provider payloads, or incident content dumps in tested paths; error responses are minimal with a `request_id`; malformed JSON returns 400. Frontend auth state is held in memory; `localStorage` is used only for the `ic_theme` theme key (code inspection). The frontend does persist user profile/org summary data to Firebase Firestore when configured (`frontend/src/lib/firebase.ts`), which is a separate data flow the buyer must understand.

**Retention and deletion.** Per-org `retention_days` exists in the PostgreSQL schema and `server/db/retention.ts` defines cleanup of resolved/closed incidents and expired security records, but it is not wired/scheduled at runtime (C-3/H-3), and in-memory state has no equivalent retention enforcement. There is no documented deletion/export workflow for in-memory mode.

**Third-party data flow.** Firebase Authentication/Firestore are used when the frontend is used; optional Ollama analysis is invoked only when `OLLAMA_BASE_URL` is configured; GitHub/GitLab/Sentry integrations run only when configured with allowed hosts; Stripe billing is not active/unconfigured. No Anthropic/Bedrock client exists in the codebase despite `CLAUDE.md`'s architecture requirement. Compose includes default development Postgres password fallback (`dev_change_me_local_only`) that must never be used in production.

### Finding M-3 — Shipped live Firebase client configuration and author project identifiers

- **Severity:** MEDIUM
- **Description:** The package ships a populated `firebase-applet-config.json` and initializes Firebase from it in `frontend/src/lib/firebase.ts`. The embedded Firebase Web API key is a public client identifier by design (not a private server secret), but the file ties deployments to the author's Firebase project/database IDs and can cause a buyer's deployment (or demo) to connect to that project if not replaced. The listing's "Zero hardcoded credentials or secrets" claim is therefore misleading, even though no private secret leaked.
- **Evidence:** `firebase-applet-config.json` contains `projectId`, `authDomain`, `storageBucket`, `messagingSenderId`, `appId`, Firestore `databaseId`, and a web API key beginning `AIza...`; `frontend/src/lib/firebase.ts` calls `initializeApp` with this config; the frontend bundle includes it. No `.env` or private key files exist in the archive.
- **Affected files:** `firebase-applet-config.json`; `frontend/src/lib/firebase.ts`; `docs/MARKETPLACE_LISTING.md`; built bundle assets (not in ZIP but generated).
- **Reproduction steps:** Inspect `firebase-applet-config.json`; grep `initializeApp` in `frontend/src/lib/firebase.ts`; grep the ZIP for `.env`, private keys, `sk_`, `AIza`, `AKIA`, etc.; observe only the public web config.
- **Business impact:** Deployment misconfiguration and unintended data residency/project linkage; buyer may assume credentials are private or that the skill works without their own Firebase setup; marketplace claim imprecision.
- **Recommended correction:** Remove the author's live config from distributed artifacts; replace with `.env`-driven frontend configuration or a documented template with empty placeholders; require buyers to create their own Firebase project; rotate/restrict the Firebase web key and authorized origins if the author's project was exposed; revise listing wording to "no private server secrets included; buyer supplies Firebase config."

### Finding L-2 — Optional Ollama egress can use HTTP and sends incident facts

- **Severity:** LOW (privacy/configuration dependent)
- **Description:** If `OLLAMA_BASE_URL` is set, the RCA narrative path sends the incident title and up to six observed facts to that endpoint. Redaction is enabled by default (`OLLAMA_REDACT_INCIDENT_DATA !== 'false'`), private destinations are blocked unless `OLLAMA_ALLOW_PRIVATE=true`, and there are no redirects and a 4-second timeout. However, `allowHttp: true` is always passed for Ollama, so an operator can configure a plaintext remote endpoint; setting `OLLAMA_REDACT_INCIDENT_DATA=false` or `OLLAMA_ALLOW_PRIVATE=true` weakens privacy further. This path is off unless explicitly configured.
- **Evidence:** `server/analysis.ts:399-441` constructs the prompt from title + up to 6 observed facts (`redactSensitiveText` when enabled), calls `safeFetch` with `allowedHosts: [parsedHost]`, `allowHttp: true`, `allowPrivate`, `maxRedirects: 0`, `timeoutMs: 4000`; `docs/MARKETPLACE_LISTING.md` claims all outbound calls are HTTPS-only.
- **Affected files:** `server/analysis.ts`; `.env.example` (`OLLAMA_*` variables); `docs/MARKETPLACE_LISTING.md`.
- **Reproduction steps:** Set `OLLAMA_BASE_URL=http://<reachable-host>:11434` (without `OLLAMA_ALLOW_PRIVATE` for public host) and run `analyze_rca`; observe safeFetch permits HTTP to the configured allowed host; inspect request payload construction for title/facts and redaction toggle.
- **Business impact:** Potential unencrypted transmission or over-sharing of incident details when operators choose permissive settings; documentation claim mismatch.
- **Recommended correction:** Default to HTTPS for non-loopback Ollama endpoints and only permit HTTP for explicit loopback/private opt-in; document exactly what fields are sent, redaction limits, and the privacy implication; add audit/telemetry metadata for external LLM calls (without content); align marketplace wording with the actual exception.

## 12. Remaining Blockers

| Priority | Blocker | Why it blocks submission | Status |
| --- | --- | --- | --- |
| P0 | Invalid ZIP/skill structure (C-1) | Agensi requires one top-level folder named after the skill with `SKILL.md` at its root and no unexpected files/binaries; current archive is the whole repo. | **OPEN — confirmed** |
| P0 | Invalid `SKILL.md` frontmatter/placement (C-2) | `name`/folder mismatch, list `compatibility`, top-level `version`; automated validation fails. | **OPEN — confirmed** |
| P0 | Production PostgreSQL persistence not wired (C-3) | Runtime uses in-memory store; restart loses all incidents/evidence/audit; production docs/listing false. | **OPEN — reproduced** |
| P0 | No MCP path for stack-trace and git/diff evidence (H-1) | Core advertised stack-trace/git-correlation workflow cannot run through the skill; SKILL.md overpromises `get_evidence`. | **OPEN — reproduced** |
| P1 | Approval token consumption not actor-bound (H-2) | Another engineer in the same org can consume an approver's token. | **OPEN — reproduced** |
| P1 | Ephemeral state and warning-only production startup (H-3) | API keys/tokens/audit/rate-limit/replay state lost or split across instances; secret floor inconsistency (16 vs 32). | **OPEN — code + runtime evidence** |
| P1 | Clean npm install and reproducibility broken (H-4) | `npm ci` fails; clean frontend test fails; Node 22 claim conflicts with Firebase engine requirement. | **OPEN — reproduced** |
| P1 | MCP notification/transport conformance gaps (M-1) | `ping` notification returns a response; stateless POST-only, hardcoded protocol version. | **OPEN — reproduced** |
| P1 | Documentation and listing inaccuracies (M-2, M-4) | Contradictory env/secret/persistence/test/CORS claims and overbroad marketplace statements. | **OPEN — confirmed** |
| P2 | Public Firebase client configuration/project IDs shipped (M-3) | Config hygiene/privacy and "no hardcoded credentials" claim; not a private secret. | **OPEN — confirmed** |
| P2 | Optional Ollama HTTP egress claim mismatch (L-2) | `allowHttp: true` for configured Ollama endpoint; documentation says HTTPS-only. | **OPEN — confirmed** |
| Verification | Docker Compose, Redis coordinator, Firebase emulator/live, real GitHub/GitLab/Sentry, Stripe, Node 22, `skills-ref` CLI, live Agensi scan | Cannot be verified in this environment; must be run before claiming production readiness. | **BLOCKED — not run** |

## 13. Required Fixes

### P0 — Must close before any Agensi submission

1. **Repackage the deliverable (closes C-1/C-2).** Build a separate release ZIP with exactly `incident-commander/SKILL.md` at the top of the skill folder (plus only referenced supporting files). Remove app source, tests, docs, `CLAUDE.md`, dotfiles, Docker files, fixtures, and `hero.png` from the skill package. Keep the MIT license reference in metadata/README as appropriate. Fix `SKILL.md`: `name: incident-commander` matching parent folder; `compatibility` as a 1–500 char string (or omit); move `version` under `metadata`; add concise input/output/error contracts and supporting references. Validate with `skills-ref validate incident-commander/` and an Agensi dry-run scan. Update `skill/README.md` to include all 9 tools and correct folder-copy instructions.
2. **Wire PostgreSQL persistence end-to-end or stop claiming production readiness (closes C-3, reduces H-3).** Make all routes and MCP tools use an async store backed by `PostgresStore` when `STORAGE_MODE=postgres`; persist incidents, evidence, investigations, findings, RCA/proposals/approvals, tokens (and used state), API keys, usage, audit logs, organizations/members, invitations, and integration secrets; schedule retention cleanup. Add an integration test that creates via MCP, restarts the server, and reads the incident, evidence, approval, token, and audit rows back from PostgreSQL. If not delivered now, remove "Production Remediation Architecture" claims and clearly label the product development/demo-only with in-memory persistence.
3. **Complete the MCP evidence workflow (closes H-1).** Persist `stack_traces` as `STACK_TRACE` evidence during `create_incident`; add a validated, org-scoped MCP tool for evidence submission (`GIT_COMMIT`, `GIT_DIFF`, `POSTMORTEM`, etc.) with bounds and provenance; add E2E checks that logs, stack traces, git commit, git diff, and runbooks appear in `get_evidence` and drive `git_forensics` findings and rollback proposals. Align SKILL.md text exactly with supported tool/evidence behavior.

### P1 — Required for commercial readiness

4. **Bind approval-token consumption to the approving actor (H-2).** Require `actorUid` in both verification and store consumption; reject another actor's token; record `consumed_by_uid`; add same-org cross-actor rejection test.
5. **Harden runtime and fail closed (H-3).** Persist used JTI/nonces/rate limits in PostgreSQL/Redis with atomic operations; require 32+ character `APPROVAL_SIGNING_SECRET`/`ENCRYPTION_KEY` everywhere; remove ephemeral production fallback; exit non-zero (or refuse to serve) when production prerequisites are missing; add API-key expiry/rotation; test restarts and two concurrent instances.
6. **Fix reproducible installation and CI (H-4).** Commit `package-lock.json`; add root `test` script; fix frontend dependency declaration or use npm workspaces; align `engines`/README with Node ≥24.12 or pin Node-22-compatible Firebase versions; add CI for `npm ci`, root lint/build, 25 backend tests, 123 frontend tests, Firestore lint/rules tests, and npm audit; verify Docker Compose in CI.
7. **Fix MCP protocol behavior (M-1).** Return no JSON-RPC body for any request missing `id`; negotiate `protocolVersion`; implement/document sessions and GET/SSE behavior per Streamable HTTP; add conformance tests for notifications and initialization.
8. **Reconcile docs and listing (M-2, M-4).** Correct env var names, 32-char minimum, `ALLOWED_ORIGINS` status, test results table, Node version, skill README, and persistence description; rewrite marketplace copy to match tested reality and explicitly list limitations/prerequisites.

### P2 — Recommended polish

9. **Remove live Firebase config from distribution (M-3)** and use environment-driven configuration with placeholders; rotate/restrict any exposed project settings; revise credential wording.
10. **Tighten Ollama egress (L-2):** default HTTPS for non-loopback, require explicit opt-in for HTTP/private hosts, document exactly what data is sent, and align marketplace claim.
11. **Complete unverified areas:** run Docker Compose, Redis coordinator, Firebase Auth/Firestore emulator, mocked/staging integrations, and Node 22/24 matrix; publish results with commands and versions.

## 14. Recommended Listing Description

> Use this copy **only after P0–P1 fixes are completed and verified**. If persistence remains in-memory, replace the persistence sentence with: "This release is a development/demo engine with in-memory state; do not use for production incident records."

**Title:** Incident Commander — Evidence-First Incident Investigation MCP Skill

**Short description (≤1024 chars):** Evidence-first incident investigation for AI coding agents over authenticated MCP. Turn production alerts into structured, auditable investigations: collect logs, stack traces, git changes, and runbooks as provenance records; run deterministic log-triage, git-forensics, and runbook agents; compute a transparent confidence score with contradiction penalties; and review safety-checked remediation proposals that require explicit human approval. Incident Commander never executes commands automatically.

**Full listing description:**

> **Investigate production incidents with evidence, not guesses.**
>
> Incident Commander connects Claude Code, OpenAI Codex, Cursor, and other MCP-capable agents to a structured incident investigation engine. Instead of improvising from a pasted error, the agent works through nine authenticated, organization-scoped MCP tools:
>
> `list_incidents`, `create_incident`, `start_investigation`, `get_investigation`, `get_evidence`, `analyze_rca`, `get_remediation`, `approve_remediation`, and `reject_remediation`.
>
> **What you get**
> - Evidence provenance: logs, stack traces, git commits/diffs, and matched runbooks are stored with IDs and timestamps.
> - Deterministic investigation: `log_triage`, `git_forensics`, and `runbook` agents produce findings from the collected evidence.
> - Transparent RCA: confidence is computed from support, temporal fit, correlation, documentation coverage, contradiction penalties, and missing-data penalties — not hidden model intuition.
> - Contradiction detection: conflicting evidence (for example, a commit occurring after errors began) lowers confidence and is surfaced explicitly.
> - Safety-gated remediation: proposals are checked against a strict command allowlist. Approval records a decision and issues a short-lived, single-use signed token; **Incident Commander never executes commands or mutates production**.
> - Multi-tenant RBAC: VIEWER keys are read-only; ENGINEER+ keys can create incidents, run investigations, analyze RCA, and record approvals. Every operation is scoped to the organization from server-side auth.
>
> **Requirements**
> - A running Incident Commander instance (self-hosted; URL provided by the operator) and an organization-scoped API key (`ic_...`).
> - MCP client support for authenticated HTTP JSON-RPC tool calls (`POST /api/mcp`).
> - For the full application/self-hosting workflow: Node.js version per repository `engines`, npm/pnpm lockfile install, Firebase Authentication/Firestore configuration, and optional Ollama endpoint for narrative summaries. See installation docs for exact prerequisites.
> - [After C-3 fix] Persistent deployment uses PostgreSQL and Redis; data survives restart and supports multi-instance coordination. [Otherwise retain the development/demo-only disclaimer.]
>
> **Safety and scope**
> - No automatic remediation execution; no shell command execution route.
> - API keys are stored hashed; secrets are encrypted at rest with AES-256-GCM where configured.
> - Integration and optional Ollama endpoints are validated for SSRF; configurable Ollama redaction is enabled by default.
> - Not a replacement for paging, incident response, or human judgment. Review every remediation proposal before acting.
>
> **Included in this skill:** `SKILL.md`, MCP client configuration template, and usage instructions. The Incident Commander server is installed and hosted separately.

**Tags:** incident-response, sre, mcp, root-cause-analysis, observability, runbooks, safety, multi-tenant

**Do not claim in the listing:** "zero hardcoded credentials," "all outbound calls HTTPS-only" (while Ollama HTTP is allowed), "production-ready persistence" (until C-3 is fixed and tested), or "install the single file" (use the folder-based skill package).

## 15. Final Checklist

| Check | Result | Evidence / note |
| --- | --- | --- |
| Audit was read-only; originals unmodified | PASS | Tests/installs ran only in temp copies; only new file added is this report; no `node_modules`, `dist`, or generated files left in repo |
| ZIP integrity (`unzip -t`) | PASS | Archive valid; 131 files, 26 dirs, no symlinks/executables |
| Agensi single top-level skill folder + root `SKILL.md` | **FAIL** | Archive root contains repo files; `skill/SKILL.md` is nested; folder name `skill` ≠ `incident-commander` |
| `SKILL.md` valid YAML frontmatter / spec fields | **FAIL** | `compatibility` is a list; top-level `version`; name/folder mismatch; `skills-ref` not run (BLOCKED) |
| Clean `npm ci` root and frontend | **FAIL** | No `package-lock.json`; only `bun.lock` |
| Clean standalone frontend tests | **FAIL** | Missing `@tailwindcss/vite` in `frontend/package.json`; passes with root+frontend install (123/123) |
| Backend/security tests | **PASS** | 25/25 (security 7, remediation 11, Firestore rules 7) |
| Frontend tests | **PASS** | 123/123 across 14 files in verified install setup |
| TypeScript lint | **PASS** | Root `npm run lint` exit 0, zero errors |
| Frontend oxlint | **PASS** | Exit 0 after deps installed; React effect warnings only |
| Production build | **PASS** | Vite build completed; bundle-size warnings only |
| Firestore rules lint | **PASS** | `npx eslint firestore.rules` exit 0 |
| Dependency vulnerabilities | **PASS** | `npm audit` root and frontend: 0 each |
| MCP initialization, 9-tool discovery, official SDK client | **PASS** | SDK connected, listed 9 tools, called tool |
| RBAC / tenant isolation / VIEWER denial | **PASS** | E2E checks; cross-tenant `-32004`, VIEWER `-32001` |
| Logs, stack traces, git evidence, provenance | **FAIL / PARTIAL** | Stack traces not in `get_evidence`; git evidence REST-only (H-1) |
| Deterministic RCA, confidence, contradiction handling | **PASS** | Baseline and adversarial contradiction runs verified |
| Approval flow: VIEWER denied, ENGINEER approve, single-use token, no execution, audit | **PASS with caveat** | Token single-use/tamper/cross-tenant checks pass; actor binding fails (H-2); no execution route |
| MCP JSON-RPC error handling / notifications | **PARTIAL** | Errors `-32600/-32601/-32602` pass; ping notification response wrong (M-1) |
| Production PostgreSQL persistence / restart | **FAIL** | Zero PG rows; empty state after restart (C-3) |
| Docker Compose stack | **BLOCKED** | Docker daemon unavailable |
| Redis coordinator/rate limit/replay | **BLOCKED** | Redis unavailable; LocalCoordinator only; `/ready` 503 without Redis |
| Firebase Auth/Firestore emulator/live | **BLOCKED** | Not available/attempted; static lint/rules tests pass |
| Live GitHub/GitLab/Sentry / Stripe | **BLOCKED / not implemented** | No real credentials; billing unconfigured |
| Node 22 compatibility | **BLOCKED** | Only Node 24.7 tested; engine warnings require ≥24.12 for Firebase |
| Documentation and listing accuracy | **FAIL** | M-2/M-4 contradictions and overclaims |
| Private secrets in package | **PASS (with caveat)** | No `.env`/private keys; public Firebase web config/project IDs shipped (M-3) |
| **SUBMIT TODAY?** | **NO — WAIT** | Close P0 blockers C-1, C-2, C-3, H-1; verify clean install and E2E, then resubmit |

**Final binary decision: WAIT.** Do not upload the current ZIP to Agensi. Re-run this audit's package-validation, clean-install, E2E, and persistence checks after the P0 fixes; a revised score/verdict should be issued from fresh evidence, not from this report.

