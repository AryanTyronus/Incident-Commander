# Installation & Client Setup

This skill connects your coding agent to a running **Incident Commander** server via stateless Streamable HTTP (`POST /api/mcp`).

## 1. Install the Skill Folder

Copy the entire `incident-commander/` directory (keeping `SKILL.md`, `references/`, `assets/`, and `LICENSE` together) into your agent's skills directory:

- **Claude Code:** `~/.claude/skills/incident-commander/` (or `.claude/skills/incident-commander/` in a project)
- **Cursor / Codex:** your configured Agent Skills directory containing `incident-commander/SKILL.md`

> Do not copy `SKILL.md` alone—the skill references `references/*.md` and `assets/mcp-config.json`.

## 2. Hosting Prerequisites

You must have a reachable Incident Commander instance:

- **Self-hosted production:** Requires Node.js `22+` (`24.12+` recommended to satisfy `@firebase/*` client SDK engine requirements without warnings), **PostgreSQL 16**, **Redis 7**, `ENCRYPTION_KEY` (>= 32 random chars), `APPROVAL_SIGNING_SECRET` (>= 32 random chars), and a Firebase project with Google Sign-In enabled.
- **Local development:** Runs in `STORAGE_MODE=dev-memory` (non-production only) for quick evaluation.

See the main repository's `docker-compose.yml` and `.env.example` for full hosting instructions.

## 3. Issue an API Key

1. Sign in to Incident Commander and open **Usage & Billing** (`/billing`).
2. Under **Agent Skill & MCP API Keys**, choose a label and least-privilege role:
   - `VIEWER` — Read-only triage (`list_incidents`, `get_investigation`, `get_evidence`, `get_remediation`).
   - `ENGINEER` — Full investigation workflow (`create_incident`, `add_evidence`, `start_investigation`, `analyze_rca`, and human-confirmed `approve_remediation` / `reject_remediation`).
3. Optionally set an expiry (`1–365` days via API `expires_in_days`).
4. Copy the `ic_...` key immediately—it is hashed with SHA-256 on the server and never displayed again.

## 4. Configure Your MCP Client

Set the environment variable in your shell profile (never commit it):

```bash
export INCIDENT_COMMANDER_API_KEY="ic_your_scoped_key"
```

Copy `assets/mcp-config.json` into your MCP client config and replace `https://your-incident-commander-instance.example.com/api/mcp` with your server URL:

```json
{
  "mcpServers": {
    "incident-commander": {
      "url": "https://your-incident-commander-instance.example.com/api/mcp",
      "headers": {
        "Authorization": "Bearer ${INCIDENT_COMMANDER_API_KEY}"
      }
    }
  }
}
```

## 5. Verify Connectivity

```bash
curl -sS -X POST https://your-incident-commander-instance.example.com/api/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $INCIDENT_COMMANDER_API_KEY" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'
```

Expected response includes `"protocolVersion":"2025-03-26"`, `"serverInfo":{"name":"incident-commander-mcp","version":"1.1.0"}`, and `"capabilities":{"tools":{}}`.
