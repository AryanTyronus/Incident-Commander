# Incident Commander — Marketplace Listing Draft

## Tagline
Evidence-first incident investigation, deterministic RCA, and safety-gated remediation for Claude Code, Codex, and Cursor.

## Summary
Incident Commander connects your coding agent directly to a structured forensic investigation engine over authenticated stateless Streamable HTTP (`POST /api/mcp`). Instead of guessing from pasted logs, your agent coordinates three specialized triage agents—Log Triage, Git Forensics, and Runbook Retrieval—attaches logs/stack traces/git commits/diffs, detects conflicting evidence, computes a transparent confidence breakdown, and validates remediation proposals against a strict command allowlist before requesting explicit human approval.

## Key Capabilities
- 10 authenticated MCP tools: `list_incidents`, `create_incident`, `add_evidence`, `start_investigation`, `get_investigation`, `get_evidence`, `analyze_rca`, `get_remediation`, `approve_remediation`, `reject_remediation`
- Multi-agent investigation pipeline (`log_triage`, `git_forensics`, `runbook`)
- Immutable evidence provenance IDs linking every finding to source data (`LOG`, `STACK_TRACE`, `GIT_COMMIT`, `GIT_DIFF`, `RUNBOOK`, `POSTMORTEM`)
- Contradiction detection and deterministic weighted confidence scoring
- Structured command allowlist with shell-operator blocking
- Mandatory human approval gate with actor-bound single-use tokens (`execution_enabled: false`)
- Organization-scoped SHA-256 API keys with optional expiration and RBAC (`OWNER`, `ADMIN`, `ENGINEER`, `VIEWER`)

## Hosting Prerequisites
This Agent Skill connects to a self-hosted (or operator-hosted) Incident Commander server:
- **Production:** Node.js `>=24.15.0`, PostgreSQL 16, Redis 7, `ENCRYPTION_KEY` (>= 32 chars), `APPROVAL_SIGNING_SECRET` (>= 32 chars), and a Firebase project (Google Sign-In; restrict Web API keys by referrer/API and optionally enable App Check).
- **Local evaluation:** Supports `STORAGE_MODE=dev-memory` in non-production environments.

## Security & Disclosure Checklist
- [x] No private secrets or service-account keys bundled; template config uses `${INCIDENT_COMMANDER_API_KEY}` and placeholder URLs (public Firebase client config is overridable via `VITE_FIREBASE_*` / `FIREBASE_PROJECT_ID`)
- [x] Read-only `VIEWER` API key scope supported (with optional expiry)
- [x] No automatic execution of shell commands or production mutations (`execution_enabled: false`, DB `CHECK`)
- [x] Explicit user confirmation required before calling `approve_remediation` or `reject_remediation`
- [x] Actor-bound single-use approval token consumption (`403` on wrong actor, atomic replay prevention)
- [x] Outbound integration probes (GitHub, Sentry, Slack) are HTTPS-only and SSRF-allowlisted
- [x] Optional Ollama synthesis defaults to HTTPS for remote hosts (loopback HTTP allowed; explicit `OLLAMA_ALLOW_HTTP=true` required for non-loopback HTTP)
- [x] Data-sharing disclosure: when `OLLAMA_BASE_URL` is configured, redacted incident summaries (`OLLAMA_REDACT_INCIDENT_DATA=true`) are sent to that endpoint for 2-sentence narration only

## Pricing Structure (Proposed)
- Free tier: 20 investigations/month via SaaS or MCP
- Paid tiers (Pro / Team / Enterprise): Not yet wired for live Stripe checkout; configurable once payment provider credentials are connected
