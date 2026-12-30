# Troubleshooting

| Symptom | Cause | Resolution |
| --- | --- | --- |
| `401 Unauthorized` on `/api/mcp` | Missing, typoed, revoked, or expired `ic_...` API key (or expired Firebase ID token). | Verify `INCIDENT_COMMANDER_API_KEY` is exported and issue a fresh key in **Usage & Billing** if expired or revoked. |
| `-32001 Insufficient role` | API key has `VIEWER` scope for a mutating tool. | Use an `ENGINEER` or `ADMIN` key only when mutations are required. |
| `-32002 Investigation quota exceeded` | Organization reached its monthly `investigations_run` cap. | Check **Usage & Billing** (`/billing`) for the current `YYYY-MM` period. |
| `-32003` on `approve_remediation` | Proposal failed command allowlist validation (`status: "BLOCKED"`). | Read `safety_reasons` from `get_remediation` and remediate manually outside the platform. |
| `-32009 Cannot investigate incident in status 'RESOLVED'/'CLOSED'` | Incident is in a terminal state. | Reopen the incident in the web UI or via `POST /api/incidents/:id/reopen` before calling `start_investigation`. |
| `-32009 Investigation is already running` | Active investigation already exists for this incident. | Poll `get_investigation` until `stage` reaches `COMPLETED` or `FAILED`. |
| `git_forensics` returns generic finding with no candidate commit | No `GIT_COMMIT` or `GIT_DIFF` evidence was attached to the incident. | Call `add_evidence` with `source_type: "GIT_COMMIT"` (and/or `"GIT_DIFF"`), commit SHA in `source_reference`, and changed files/message in `content` before running `start_investigation`. |
| `403` on `/api/remediations/:id/consume-token` | Caller UID differs from the `actor_uid` who approved the proposal. | Approval tokens are strictly actor-bound. Only the approving actor can consume the token. |
| `503` on `/ready` in production | PostgreSQL, Redis, or required >= 32-char secrets (`ENCRYPTION_KEY`, `APPROVAL_SIGNING_SECRET`) are missing or unreachable. | Confirm `STORAGE_MODE=postgres`, database/Redis health, and secret lengths before starting the server. |
| MCP client hangs waiting for SSE stream | Client attempted `GET /api/mcp` expecting an SSE stream. | This server uses stateless Streamable HTTP **POST-only**. Configure your client for HTTP POST JSON-RPC. |
