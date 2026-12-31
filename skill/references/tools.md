# MCP Tools & Protocol Reference

Endpoint: `POST /api/mcp`  
Transport: Stateless Streamable HTTP (POST-only JSON-RPC 2.0; does not provide SSE/GET streams or `Mcp-Session-Id` sessions)  
Auth: `Authorization: Bearer <ic_api_key_or_firebase_id_token>`

## Protocol Methods

- **`initialize`** — Negotiates `protocolVersion` against `2025-06-18`, `2025-03-26` (default fallback), and `2024-11-05`. Returns `serverInfo` (`version: "1.1.0"`) and `capabilities: { tools: {} }`.
- **`ping`** — With `id`: returns HTTP `200` with `{ jsonrpc: "2.0", id, result: {} }`. Without `id` (notification): returns HTTP `204` with empty body.
- **`notifications/*`** (or any valid JSON-RPC 2.0 message omitting `id`) — Returns HTTP `204` with empty body.
- **`tools/list`** — Returns all 10 tool definitions and JSON schemas.
- **`tools/call`** — Executes a tool after role and Zod schema validation.

## Tool Catalog (10)

### 1. `list_incidents` (`VIEWER`+)
- Input: `{ limit?: number (1..100, default 25) }`
- Output (`content[0].text` JSON): `{ incidents: IncidentRecord[], total: number }`

### 2. `create_incident` (`ENGINEER`+)
- Input:
  - `title` (string, 1–200, required)
  - `service` (string, 1–120, required)
  - `environment` (`"production" | "staging" | "development"`, default `"production"`)
  - `severity` (`"SEV1" | "SEV2" | "SEV3" | "SEV4"`, default `"SEV2"`)
  - `description` (string, max 4000)
  - `logs` (string, max 50,000) — persisted as `LOG` evidence when non-empty
  - `stack_traces` (string[], max 20 items, max 10,000 chars each) — each non-empty entry persisted as `STACK_TRACE` evidence returned by `get_evidence`
- Output: Created `IncidentRecord` JSON.

### 3. `add_evidence` (`ENGINEER`+)
- Input:
  - `incident_id` (string, 1–128, required)
  - `source_type` (`"LOG" | "STACK_TRACE" | "GIT_COMMIT" | "GIT_DIFF" | "RUNBOOK" | "POSTMORTEM"`, required)
  - `source_reference` (string, 1–240, required) — for `GIT_COMMIT` / `GIT_DIFF`, a 7–40 char hex SHA auto-populates `metadata.commit_hash`
  - `content` (string, 1–100,000, required)
  - `timestamp` (ISO-8601 UTC datetime string or `null`, optional)
  - `metadata` (object, optional) — e.g., `{ commit_hash, files_changed }`
- Behavior: Content-hash deduplicated, publishes `EVIDENCE_ADDED` event on insert, writes `evidence.added_via_mcp` audit log.
- Output: `{ evidence: EvidenceRecord, deduplicated: boolean }`.

### 4. `start_investigation` (`ENGINEER`+)
- Input: `{ incident_id: string (required) }`
- Behavior: Checks org monthly quota and rejects `RESOLVED`/`CLOSED` incidents (`-32009`). Launches `log_triage`, `git_forensics`, and `runbook` asynchronously.
- Output: `{ incident_id, status: "PLANNING", warning: string | null }`.

### 5. `get_investigation` (`VIEWER`+)
- Input: `{ incident_id: string (required) }`
- Output: `{ id, org_id, incident_id, stage, state: { active_runs, completed_runs, failed_runs, findings, errors, started_at, completed_at, timeline? }, created_at, updated_at }`. The timeline includes deployment events, first error/spike, investigation start, subsequent deployments, and an explicit nullable deployment-to-first-error gap.

### 6. `get_evidence` (`VIEWER`+)
- Input: `{ incident_id: string (required) }`
- Output: `{ evidence: EvidenceRecord[], total: number }` where each item includes immutable `id`, `source_type`, `source_reference`, `content`, `timestamp`, and `metadata`.

### 7. `analyze_rca` (`ENGINEER`+)
- Input: `{ incident_id: string (required) }`
- Behavior: Idempotent contradiction detection, deterministic weighted confidence scoring, evidence-linked primary/alternative hypotheses, explicit `ruled_out_hypotheses`, deployment-to-error timeline, observed/inferred/uncertainty separation, and safety-validated remediation proposals.
- Hypothesis fields include `id`, `title`, `explanation`, finding-derived `confidence`, `confidence_reasoning`, valid `supporting_evidence_ids` and `contradicting_evidence_ids`, `relevant_git_commit_shas`, `relevant_deployment_ids`, `relevant_time_window`, and an `assessment`. Confidence is a candidate-support score and does not prove causation. When no causal finding has valid evidence, the primary hypothesis confidence is zero and its assessment is `INSUFFICIENT_EVIDENCE`.
- `ruled_out_hypotheses` stays empty unless evidence is sufficient to classify a candidate as disproven or unlikely. `hypothesis_assessment_note` explains when no hypothesis was ruled out.
- Timeline timestamps normalize to UTC. `deployment_to_first_error_gap_seconds` is `null` and its display value says unavailable when a completion time or first error is missing; it is not reported as a zero gap.
- Output: `{ rca, remediation_proposals, approvals }`.

### 8. `get_remediation` (`VIEWER`+)
- Input: `{ incident_id: string (required) }`
- Output: `{ proposals: RemediationProposal[], total: number }`. Each proposal includes `idempotency_key`, `reversibility`, `snapshot_requirements`, `strategy_assessment` (severity, suspected cause, deployment history, known-good state, compatibility, migration, and action impact), `preconditions`, `verification`, `required_approval_level`, and existing commands, evidence IDs, risk and approval status. Preconditions are operator review guidance; the application does not automatically evaluate them. Snapshot state for change proposals is currently `UNAVAILABLE`; the product does not create snapshots or have a remediation executor. Every proposal requires human approval.

### 9. `approve_remediation` (`ENGINEER`+)
- Input: `{ remediation_id: string (required), reason?: string (max 500) }`
- Behavior: Rejects `BLOCKED` proposals (`-32003`) and already-decided proposals (`-32009`). Atomically updates approval and persists an actor-bound single-use token (15-min expiry, SHA-256 hashed at rest). **Never executes commands.**
- Output: `{ approval_id, remediation_id, status: "APPROVED", approved_by, approval_token, approval_token_id, approval_token_expires_at, execution_enabled: false, message }`.

### 10. `reject_remediation` (`ENGINEER`+)
- Input: `{ remediation_id: string (required), reason?: string (max 500) }`
- Behavior: Atomically records human rejection and audit entry `remediation.rejected_via_mcp`.
- Output: `{ approval_id, remediation_id, status: "REJECTED", approved_by, decision_reason, decided_at, message }`.

## JSON-RPC Error Codes

| Code | HTTP | Meaning |
| --- | :---: | --- |
| `-32600` | `400` | Invalid JSON-RPC 2.0 request envelope |
| `-32601` | `200` | Unsupported method or unknown tool name |
| `-32602` | `200` | Invalid tool arguments (Zod validation failed) |
| `-32001` | `200` | Insufficient RBAC role for tool |
| `-32002` | `200` | Organization monthly investigation quota exceeded |
| `-32003` | `200` | Proposal blocked by remediation safety allowlist |
| `-32004` | `200` | Incident, investigation, or remediation not found in org |
| `-32009` | `200` | Conflict (already decided, already running, or terminal status) |
| `-32000` | `200` | Unexpected server execution error |

RBAC denials (`-32001`) and argument validation errors (`-32602`) never increment monthly `tool_calls` usage.

## Synthetic schema walkthrough

Given a synthetic log with deployment completion at `2026-12-30T14:02:10Z` and first error at `2026-12-30T14:04:32Z`, the timeline reports a 142-second gap (`2 minutes 22 seconds`). An attached commit record and error finding can create separate evidence-linked hypotheses; their confidence comes from their linked agent findings. Without evidence that disproves a candidate, `ruled_out_hypotheses` is `[]` and the note says none were ruled out. A remediation may show `UNKNOWN` reversibility, snapshots `UNAVAILABLE`, strategy `INVESTIGATE` because the commit or deployment context is unverified, and manual verification guidance. Every proposal still requires human approval, and `execution_enabled` remains `false`.

The following is a **schema illustration only**; angle-bracket values are placeholders, not evidence records or real commit/deployment identifiers:

```json
{
  "primary_hypothesis": {
    "id": "<hypothesis-id>",
    "title": "Database connection-pool exhaustion",
    "confidence": 0.62,
    "confidence_reasoning": "Uses the linked deterministic log_triage finding confidence; no causal multiplier is applied.",
    "supporting_evidence_ids": ["<evidence-id-log>", "<evidence-id-stack>"],
    "contradicting_evidence_ids": [],
    "relevant_git_commit_shas": [],
    "relevant_deployment_ids": [],
    "relevant_time_window": { "start": "2026-12-30T14:02:10.000Z", "end": "2026-12-30T14:04:32.000Z" },
    "assessment": "SUPPORTED_CANDIDATE"
  },
  "alternative_hypotheses": [
    {
      "id": "<alternative-hypothesis-id>",
      "title": "Candidate deployment-related change",
      "confidence": 0.55,
      "supporting_evidence_ids": ["<evidence-id-synthetic-commit>"],
      "assessment": "SUPPORTED_CANDIDATE"
    }
  ],
  "ruled_out_hypotheses": [],
  "hypothesis_assessment_note": "No hypothesis was ruled out because evidence does not disprove the remaining candidates.",
  "timeline": {
    "first_error_at": "2026-12-30T14:04:32.000Z",
    "deployment_to_first_error_gap_seconds": 142,
    "deployment_to_first_error_gap_display": "2 minutes 22 seconds"
  },
  "remediation_proposal": {
    "reversibility": "UNKNOWN",
    "snapshot_requirements": [{ "type": "Current Git revision", "required": true, "status": "UNAVAILABLE", "reference": null }],
    "strategy_assessment": { "preferred": "INVESTIGATE", "rationale": "No verified known-good revision is available." },
    "preconditions": ["Verify repository and deployment context manually."],
    "commands": [],
    "verification": { "commands": [], "expected_result": "Gather verified context before selecting a change." },
    "required_approval_level": "ENGINEER",
    "requires_approval": true,
    "execution_enabled": false
  }
}
```
