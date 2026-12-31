# Incident Commander — Architecture

Incident Commander powers both a standalone multi-tenant SaaS platform and an MCP-based Agent Skill using one shared deterministic investigation engine.

## Core Investigation Engine (`server/`)

- **Commander & Agent Runner (`server/agents.ts`)**: Executes `log_triage`, `git_forensics`, and `runbook` retrieval asynchronously through `IncidentRepository`, persists stage transitions, and records real usage metrics per organization.
- **Deterministic Analysis (`server/analysis.ts`)**: Preserves contradiction detection, weighted confidence scoring (`support*0.30 + temporal*0.20 + correlation*0.20 + documentation*0.10 - contradiction*0.15 - missing_data*0.10`), observed/inferred/uncertainty separation, idempotent RCA generation, and optional Ollama narrative synthesis (HTTPS enforced for remote hosts by default; loopback HTTP allowed; `OLLAMA_ALLOW_HTTP=true` and `OLLAMA_ALLOW_PRIVATE=true` required to opt in otherwise).
- **Evidence-linked RCA & timeline (`server/investigationSchema.ts`)**: Hypotheses retain their own valid evidence links, agent-derived deterministic confidence reasoning, Git/deployment references, and time windows. Ruled-out hypotheses are explicit but are only emitted when sufficient exclusion evidence exists. Deployment-to-first-error timing uses timezone-qualified timestamps and shows unavailable values distinctly.
- **Safety Gate & Security (`server/security.ts`)**: Enforces structured binary/subcommand allowlists, blocks shell chaining and non-hex `git revert` SHAs, signs actor-bound single-use approval tokens (`APPROVAL_SIGNING_SECRET >= 32` chars in production), verifies HMAC-SHA256 webhooks with replay protection, guards outbound integration URLs against SSRF, and redacts sensitive log fields.
- **Authentication & RBAC (`server/auth.ts`)**: Verifies Firebase ID tokens (`FIREBASE_PROJECT_ID` env override or bundled `firebase-applet-config.json`) and SHA-256-hashed org-scoped `ic_...` API keys with optional expiration (`expires_at`). Enforces `OWNER`, `ADMIN`, `ENGINEER`, and `VIEWER` roles plus strict `org_id` membership checks.
- **Shared MCP Endpoint (`server/mcp.ts`)**: Stateless Streamable HTTP (POST-only) JSON-RPC 2.0 endpoint at `POST /api/mcp` exposing 10 tools (`list_incidents`, `create_incident`, `add_evidence`, `start_investigation`, `get_investigation`, `get_evidence`, `analyze_rca`, `get_remediation`, `approve_remediation`, `reject_remediation`). Negotiates `protocolVersion` (`2025-06-18`, `2025-03-26`, `2024-11-05`) and returns HTTP `204` with empty body for any valid JSON-RPC notification (omitting `id`).

## Persistence & Multi-Tenancy

- **Repository Contract (`server/repository.ts`)**: All runtime routes, agents, analysis, auth, webhooks, and MCP handlers read and write through the async `IncidentRepository` interface.
- **PostgreSQL 16 (`server/db/postgresStore.ts`)**: Production persistence backend (`STORAGE_MODE=postgres`, required when `NODE_ENV=production`). Implements parameterized SQL, `FOR UPDATE` row locks, per-organization/incident PostgreSQL advisory locks around RCA and proposal generation, a dedicated analysis-lock pool, AES-256-GCM encryption at rest (`ENCRYPTION_KEY >= 32` chars), `CHECK (execution_enabled = FALSE)`, mandatory approval for every remediation proposal, atomic actor-bound approval token consumption (`consumed_by_uid`), API key expiry filtering, organization-scoped remediation idempotency, and migrations (`001_initial_schema.sql` through `005_all_remediations_require_approval.sql`).

Before applying migrations 003 or 005 to an existing database, review legacy proposals with `requires_approval = false`. The migrations fail transactionally on such rows; they do not rewrite existing proposal data.
- **Redis 7 (`server/db/redis.ts`)**: Distributed rate limiting, webhook replay protection, approval replay markers (`ic:approval:<jti>`), atomic investigation job locks with owner-bound lease renewal and Lua safe release, single-use WebSocket ticket storage (`GETDEL`), and WebSocket pub/sub coordination with automatic resubscription on reconnect.
- **Local Dev/Test Mode (`MemoryRepository`)**: Used only when `NODE_ENV !== 'production'` and `STORAGE_MODE` is `dev-memory` or `memory`; resets on process restart.
- **Firebase Auth & Cloud Firestore**: Client-side authentication via Google Sign-In (`firebase/auth`; configurable via `VITE_FIREBASE_*` env vars) and organization/member/incident summary mirrors governed by hardened `firestore.rules`. Browser Web API keys are public client identifiers (restrict by HTTP referrer/API and consider Firebase App Check in production).

## Real-Time Streaming

- Clients call `POST /api/incidents/:incidentId/ws-ticket` with a Bearer token to mint a 60-second single-use ticket (`wst_...`, stored hashed in Redis/coordinator) and connect to `WS /api/incidents/:incidentId/stream?ticket=<wst>`. Legacy `?token=<idToken>` remains accepted for backward compatibility. The server verifies org/incident ownership, returns `503` before upgrade if Redis is unavailable, limits concurrent sockets per org (`20`), replays prior sequence-ordered events, and broadcasts live agent progress.
