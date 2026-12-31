# Security Model & Data Handling Disclosures

## Zero Auto-Execution
- Incident Commander **never** executes shell commands or modifies production infrastructure.
- Every remediation proposal is validated against a strict binary/subcommand allowlist (`kubectl`, `git`, `systemctl`; `curl` and shell chaining operators blocked) and database rows enforce `CHECK (execution_enabled = FALSE)`.
- Approvals always return `"execution_enabled": false`.
- Remediation proposals are organization-scoped and deduplicated by a persisted idempotency key guarded by a PostgreSQL unique index. This protects proposal creation/retries; there is no remediation execution workflow.
- Every proposal, including `REVERSIBLE` proposals, requires human approval. Storage and PostgreSQL constraints enforce this rule. The database also constrains `execution_enabled` to false. Approval tokens remain actor-bound and single-use.
- Preconditions are operator review guidance displayed with a proposal. They are not automatically evaluated by the application.
- Snapshot requirements are metadata only. They are shown as unavailable until a verified snapshot reference is provided; Incident Commander does not perform database backup or resource snapshot operations.

## Actor-Bound Single-Use Approval Tokens
- `approve_remediation` issues an HMAC-SHA256-signed token bound to `orgId`, `incidentId`, `remediationId`, `actorUid`, and a 15-minute expiry (`jti`).
- Only the SHA-256 hash of the token is stored at rest.
- Consumption (`POST /api/remediations/:remediationId/consume-token`) enforces strict actor binding: another engineer (even in the same organization) receives `403`. Atomic database updates record `consumed_at` and `consumed_by_uid`, preventing concurrent replay.
- `APPROVAL_SIGNING_SECRET` and `ENCRYPTION_KEY` must each be at least 32 characters in production (`NODE_ENV=production`); missing or short values fail startup immediately.

## Multi-Tenant Isolation, RBAC & API Key Lifecycle
- Every query and MCP tool call is scoped by `org_id`.
- Roles follow `OWNER` > `ADMIN` > `ENGINEER` > `VIEWER`.
- API keys (`ic_...`) are SHA-256-hashed at rest, shown once on creation, revocable immediately, and support optional expiration (`expires_at`). Expired or revoked keys return `401 Unauthorized`.

## Outbound SSRF & Transport Security
- Integration probes (GitHub, Sentry, Slack) enforce HTTPS-only URLs, provider hostname allowlists, and block loopback/RFC1918/link-local IP ranges.
- Optional Ollama synthesis (`OLLAMA_BASE_URL`) requires **HTTPS** for remote hosts by default. Plain HTTP is allowed only for loopback hosts (`localhost`, `127.0.0.1`, `::1`) unless an operator explicitly sets `OLLAMA_ALLOW_HTTP=true` (and `OLLAMA_ALLOW_PRIVATE=true` for private IP targets).

## External Data Processing Disclosure (Ollama)
- By default (`OLLAMA_BASE_URL` unset), **no** incident data leaves the server for LLM inference; the engine runs 100% deterministically.
- When an operator configures `OLLAMA_BASE_URL`, observed facts and summary context (redacted by default via `OLLAMA_REDACT_INCIDENT_DATA=true`) are sent to that configured endpoint for a 2-sentence narrative summary only. Ollama cannot alter confidence scores, contradictions, or evidence IDs.

## Firebase Client Config Note
- The self-hosted web application uses Firebase Authentication (Google Sign-In) and Cloud Firestore mirrors. Public Firebase client config values (`apiKey`, `projectId`, etc.) can be supplied via `VITE_FIREBASE_*` environment variables (and `FIREBASE_PROJECT_ID` on the server) instead of the repository's default template config. Private service-account secrets are never bundled.
