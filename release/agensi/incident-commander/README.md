# Incident Commander — Agent Skill & MCP Package

Use the exact same deterministic incident investigation engine from the Incident Commander SaaS workspace inside **Claude Code**, **OpenAI Codex**, and **Cursor**.

## Package Contents

- `SKILL.md` — Agent Skills specification, safety rules, and investigation workflow
- `assets/mcp-config.json` — Placeholder MCP client configuration template (no secrets)
- `references/installation.md` — Step-by-step installation for Claude Code, Codex, and Cursor
- `references/tools.md` — Schemas, roles, output shapes, and JSON-RPC error codes for all 10 tools
- `references/security.md` — Security guarantees, actor-bound approval tokens, SSRF, and Ollama disclosures
- `references/troubleshooting.md` — Common setup, auth, quota, and investigation errors
- `LICENSE` — MIT License

## Quick Setup

1. Install the full `incident-commander/` folder (including `references/` and `assets/`) into your coding agent's skills directory (do **not** copy `SKILL.md` alone).
2. In your Incident Commander SaaS workspace, open **Usage & Billing** and issue an organization-scoped API key (`VIEWER` for read-only triage or `ENGINEER` for full investigations). Optional expiry (`expires_in_days`) is supported.
3. Copy `assets/mcp-config.json` into your MCP client configuration and replace the placeholder URL with your Incident Commander instance URL.
4. Export `INCIDENT_COMMANDER_API_KEY` in your shell environment. Never commit the key to git.

## Available MCP Tools (10)

| Tool | Role Required | Purpose |
| --- | :---: | --- |
| `list_incidents` | `VIEWER`+ | List recent organization incidents |
| `create_incident` | `ENGINEER`+ | Create an incident; persists `logs` and `stack_traces` as evidence |
| `add_evidence` | `ENGINEER`+ | Attach `LOG`, `STACK_TRACE`, `GIT_COMMIT`, `GIT_DIFF`, `RUNBOOK`, or `POSTMORTEM` evidence |
| `start_investigation` | `ENGINEER`+ | Run `log_triage`, `git_forensics`, and `runbook` agents |
| `get_investigation` | `VIEWER`+ | Retrieve agent execution stage and findings |
| `get_evidence` | `VIEWER`+ | Inspect immutable evidence provenance records and IDs |
| `analyze_rca` | `ENGINEER`+ | Run contradiction detection, deterministic confidence scoring, and remediation safety planning |
| `get_remediation` | `VIEWER`+ | List remediation proposals and approval statuses |
| `approve_remediation` | `ENGINEER`+ | Record an explicit human approval decision and issue actor-bound single-use token (no execution) |
| `reject_remediation` | `ENGINEER`+ | Record an explicit human rejection decision with optional reason |

## Safety Notice

Incident Commander **never** automatically executes shell commands or production mutations. Approving a remediation proposal only records a signed human decision (`execution_enabled: false`) and returns an actor-bound single-use token.
