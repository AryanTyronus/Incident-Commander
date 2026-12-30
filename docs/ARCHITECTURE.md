# Incident Commander — Architecture

Incident Commander powers both a standalone multi-tenant SaaS platform and an MCP-based Agent Skill using one shared deterministic investigation engine.

## Core Investigation Engine (`server/`)

- **Commander & Agent Runner (`server/agents.ts`)**: Executes `log_triage`, `git_forensics`, and `runbook` retrieval asynchronously through `IncidentRepository`, persists stage transitions, and records real usage metrics per organization.
- **Deterministic Analysis (`server/analysis.ts`)**: Preserves contradiction detection, weighted confidence scoring (`support*0.30 + temporal*0.20 + correlation*0.20 + documentation*0.10 - contradiction*0.15 - missing_data*0.10`), observed/inferred/uncertainty separation, idempotent RCA generation, and optional Ollama narrative synthesis (HTTPS enforced for remote hosts by default; loopback HTTP allowed; `OLLAMA_ALLOW_HTTP=true` and `OLLAMA_ALLOW_PRIVATE=true` required to opt in otherwise).
- **Safety Gate & Security (`server/security.ts`)**: Enforces structured binary/subcommand allowlists, blocks shell chaining and non-hex `git revert` SHAs, signs actor-bound single-use approval tokens (`APPROVAL_SIGNING_SECRET >= 32` chars in production), verifies HMAC-SHA256 webhooks with replay protection, guards outbound integration URLs against SSRF, and redacts sensitive log fields.
- **Authentication & RBAC (`server/auth.ts`)**: Verifies Firebase ID tokens (`FIREBASE_PROJECT_ID` env override or bundled `firebase-applet-config.json`) and SHA-256-hashed org-scoped `ic_...` API keys with optional expiration (`expires_at`). Enforces `OWNER`, `ADMIN`, `ENGINEER`, and `VIEWER` roles plus strict `org_id` membership checks.
- **Shared MCP Endpoint (`server/mcp.ts`)**: Stateless Streamable HTTP (POST-only) JSON-RPC 2.0 endpoint at `POST /api/mcp` exposing 10 tools (`list_incidents`, `create_incident`, `add_evidence`, `start_investigation`, `get_investigation`, `get_evidence`, `analyze_rca`, `get_remediation`, `approve_remediation`, `reject_remediation`). Negotiates `protocolVersion` (`2025-06-18`, `2025-03-26`, `2024-11-05`) and returns HTTP `204` with empty body for any valid JSON-RPC notification (omitting `id`).

## Persistence & Multi-Tenancy

- **Repository Contract (`server/repository.ts`)**: All runtime routes, agents, analysis, auth, webhooks, and MCP handlers read and write through the async `IncidentRepository` interface.
- **PostgreSQL 16 (`server/db/postgresStore.ts`)**: Production persistence backend (`STORAGE_MODE=postgres`, required when `NODE_ENV=production`). Implements parameterized SQL, `FOR UPDATE` row locks, AES-256-GCM encryption at rest (`ENCRYPTION_KEY >= 32` chars), `CHECK (execution_enabled = FALSE)`, atomic actor-bound approval token consumption (`consumed_by_uid`), API key expiry filtering, and idempotent migrations (`001_initial_schema.sql`, `002_actor_binding_and_api_key_expiry.sql`).
- **Redis 7 (`server/db/redis.ts`)**: Distributed rate limiting, webhook replay protection, approval replay markers (`ic:approval:<jti>`), job locks, and WebSocket pub/sub coordination.
- **Local Dev/Test Mode (`MemoryRepository`)**: Used only when `NODE_ENV !== 'production'` and `STORAGE_MODE` is `dev-memory` or `memory`; resets on process restart.
- **Firebase Auth & Cloud Firestore**: Client-side authentication via Google Sign-In (`firebase/auth`; configurable via `VITE_FIREBASE_*` env vars) and organization/member/incident summary mirrors governed by hardened `firestore.rules`.

## Real-Time Streaming

- `WS /api/incidents/:incidentId/stream?token=<idToken>` authenticates the caller, verifies organization ownership of the incident, limits concurrent sockets per org, replays prior sequence-ordered events, and broadcasts live agent progress.
