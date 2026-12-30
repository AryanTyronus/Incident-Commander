---
name: incident-commander
description: Evidence-first incident investigation, deterministic root-cause analysis (RCA), contradiction detection, and safety-gated remediation planning via the authenticated Incident-Commander MCP server. Use when investigating production outages, analyzing error bursts and stack traces, attaching git commits or diffs, correlating changes with failures, or reviewing human-approved remediation proposals.
license: MIT
compatibility: "Requires an MCP client supporting authenticated Streamable HTTP POST (Claude Code, Codex, Cursor) and a reachable Incident-Commander server."
metadata:
  version: "1.1.0"
  author: "Aryan Das"
  transport: "streamable-http-stateless"
---

# Incident Commander Skill

Investigate production incidents through the shared Incident-Commander engine using authenticated MCP tools over stateless Streamable HTTP (`POST /api/mcp`).

## Required Configuration

Configure your MCP client with the URL of your Incident-Commander instance and an organization-scoped API key issued in **Usage & Billing** (`ic_...`).

- Endpoint: `POST /api/mcp` (stateless JSON-RPC 2.0 POST-only; no SSE GET stream or `Mcp-Session-Id` required)
- Auth header: `Authorization: Bearer ${INCIDENT_COMMANDER_API_KEY}`
- Reference config: [`assets/mcp-config.json`](assets/mcp-config.json)

## Safety Rules

1. **Never fabricate evidence or confidence scores.** Cite exact `evidence_id` values returned by `get_evidence`.
2. **Never bypass human approval.** Only call `approve_remediation` or `reject_remediation` after the user explicitly instructs you to decide a specific `remediation_id`.
3. **Never execute shell commands automatically.** Approved remediation decisions issue an actor-bound single-use token only; `execution_enabled` is always `false`.
4. **Respect least privilege.** Use a `VIEWER`-scoped API key for read-only triage and an `ENGINEER`-scoped key only when creating incidents, attaching evidence, running investigations, or recording human-confirmed decisions.
5. **Confirm external LLM data sharing.** If the target server sets `OLLAMA_BASE_URL`, note that redacted incident summaries may be sent to that configured Ollama host for narrative phrasing.

## Recommended Workflow

1. **Locate or create the incident:** Call `list_incidents` to check for an existing incident, or `create_incident` with `title`, `service`, `severity`, `logs`, and `stack_traces` (each non-empty log block and stack trace is persisted as evidence).
2. **Attach additional evidence when available:** Call `add_evidence` to attach `GIT_COMMIT`, `GIT_DIFF`, `LOG`, `STACK_TRACE`, `RUNBOOK`, or `POSTMORTEM` artifacts. When `source_reference` is a 7–40 character hex commit SHA, `metadata.commit_hash` is populated automatically for `git_forensics` and rollback planning.
3. **Run specialized agents:** Call `start_investigation` with `incident_id` to execute `log_triage`, `git_forensics`, and `runbook` retrieval asynchronously. Incidents in `RESOLVED` or `CLOSED` status must be reopened via the UI/REST API before re-investigating.
4. **Poll completion:** Call `get_investigation` until `stage` is `COMPLETED` or `FAILED`.
5. **Inspect provenance:** Call `get_evidence` to review raw logs, stack traces, commits, diffs, and matched runbooks with immutable IDs.
6. **Synthesize deterministic RCA:** Call `analyze_rca` to compute contradiction detection, weighted confidence breakdown, observed/inferred/uncertainty lists, and safety-validated remediation proposals.
7. **Review remediation proposals:** Call `get_remediation` if checking proposals separately. Present observed facts, inferred facts, uncertainties, contradictions, and any `BLOCKED` or `ALLOWED_FOR_REVIEW` proposals to the operator. Ask the user for explicit confirmation before calling `approve_remediation` or `reject_remediation` (optional `reason` supported).

## Available MCP Tools (10)

| Tool | Role | Purpose |
| --- | :---: | --- |
| `list_incidents` | `VIEWER`+ | List recent incidents in the authenticated organization |
| `create_incident` | `ENGINEER`+ | Create an incident; persists `logs` and `stack_traces` as evidence |
| `add_evidence` | `ENGINEER`+ | Attach `LOG`, `STACK_TRACE`, `GIT_COMMIT`, `GIT_DIFF`, `RUNBOOK`, or `POSTMORTEM` evidence |
| `start_investigation` | `ENGINEER`+ | Start background `log_triage`, `git_forensics`, and `runbook` agents |
| `get_investigation` | `VIEWER`+ | Fetch investigation stage, agent runs, and findings |
| `get_evidence` | `VIEWER`+ | Retrieve immutable evidence provenance items and IDs |
| `analyze_rca` | `ENGINEER`+ | Run deterministic contradiction detection, confidence scoring, RCA, and safety planning |
| `get_remediation` | `VIEWER`+ | List remediation proposals and approval statuses |
| `approve_remediation` | `ENGINEER`+ | Record human approval and issue actor-bound single-use token (no execution) |
| `reject_remediation` | `ENGINEER`+ | Record human rejection decision with optional audit reason |

## Protocol & Error Codes

- Supported `protocolVersion` negotiation: `2025-06-18`, `2025-03-26` (default), `2024-11-05`.
- Notifications (requests omitting `id`, including `notifications/initialized` and notification `ping`) return HTTP `204` with no body.
- JSON-RPC errors: `-32600` (HTTP `400`, invalid envelope), `-32601` (unknown method/tool), `-32602` (invalid arguments), `-32001` (insufficient role), `-32002` (quota exceeded), `-32003` (safety blocked), `-32004` (not found), `-32009` (conflict/terminal status/already running), `-32000` (execution error).
- Validation and RBAC failures do **not** increment monthly `tool_calls` usage counters.

## Progressive Disclosure References

- Installation & client setup: [`references/installation.md`](references/installation.md)
- Complete tool schemas & output shapes: [`references/tools.md`](references/tools.md)
- Security model, actor-bound tokens & disclosures: [`references/security.md`](references/security.md)
- Troubleshooting & error recovery: [`references/troubleshooting.md`](references/troubleshooting.md)
