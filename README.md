<div align="center">

<!-- Minimal inline SVG banner-style mark referenced cleanly via GitHub-safe HTML -->
<img src="frontend/public/favicon.svg" alt="Incident Commander" width="64" height="64" />

# Incident-Commander

### An AI-powered incident investigation platform that turns production failures into evidence-backed root-cause analyses.

*Deterministic forensic correlation · Multi-agent investigation · Contradiction detection · Signed human-in-the-loop remediation · MCP Agent Skill*

<p>
  <a href="https://github.com/AryanTyronus/Incident-Commander/stargazers">
    <img src="https://img.shields.io/github/stars/AryanTyronus/Incident-Commander?style=for-the-badge&logo=github&color=2563EB" alt="GitHub Stars" />
  </a>
  <a href="https://github.com/AryanTyronus/Incident-Commander/network/members">
    <img src="https://img.shields.io/github/forks/AryanTyronus/Incident-Commander?style=for-the-badge&logo=github&color=1E293B" alt="GitHub Forks" />
  </a>
  <a href="https://github.com/AryanTyronus/Incident-Commander/issues">
    <img src="https://img.shields.io/github/issues/AryanTyronus/Incident-Commander?style=for-the-badge&logo=github&color=D97706" alt="GitHub Issues" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/github/license/AryanTyronus/Incident-Commander?style=for-the-badge&color=059669" alt="MIT License" />
  </a>
  <img src="https://img.shields.io/badge/security%20tests-7%2F7%20passing-059669?style=for-the-badge&logo=node.js&logoColor=white" alt="Security Tests" />
</p>

<p>
  <img src="https://img.shields.io/badge/Node.js-24.15%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 24.15+" />
  <img src="https://img.shields.io/badge/TypeScript-6.0-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Express-5.1-000000?style=flat-square&logo=express&logoColor=white" alt="Express 5" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/Tailwind%20CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite 8" />
  <img src="https://img.shields.io/badge/Firebase-Auth%20%2B%20Firestore-FFCA28?style=flat-square&logo=firebase&logoColor=black" alt="Firebase" />
  <img src="https://img.shields.io/badge/MCP-JSON--RPC-7C3AED?style=flat-square" alt="MCP JSON-RPC" />
</p>

<p>
  <a href="docs/USER_GUIDE.md"><strong>User Guide</strong></a> ·
  <a href="#product-demo">Product Demo</a> ·
  <a href="#-quick-start">Quick Start</a> ·
  <a href="#-how-it-works">How It Works</a> ·
  <a href="#-architecture-overview">Architecture</a> ·
  <a href="#-mcp--agent-skill-integration">MCP Skill</a> ·
  <a href="#-api-documentation">API Reference</a> ·
  <a href="#-roadmap">Roadmap</a>
</p>

> ⭐ **If Incident-Commander helps you build more reliable systems, consider giving it a star.**

</div>

---

## Product Demo

Watch a three-minute product demonstration of Incident Commander's architecture, MCP integration, investigation workflow, evidence-backed RCA, and human-approved remediation.

<div align="center">
  <video src="https://github.com/user-attachments/assets/d0054310-4266-4ff8-a7c5-4602247c0bd8" controls="controls" preload="none" poster="docs/assets/incident-commander-demo-thumbnail.png" width="960">
    Your browser does not support embedded video.
  </video>
</div>

<!-- The MP4 is hosted as a GitHub user attachment; only the thumbnail is stored in this repository. -->

---

## Documentation

| Guide | Purpose |
| --- | --- |
| [**User Guide (`docs/USER_GUIDE.md`)**](docs/USER_GUIDE.md) | Complete 10-chapter operational manual with step-by-step workflows, integrations, RBAC, MCP prompts, troubleshooting, and a full HTTP 500 outage walkthrough |
| [Architecture (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md) | Shared engine design, security boundaries, and hybrid persistence overview |
| [Agent Skill (`skill/README.md`)](skill/README.md) | Setup guide and tool permissions for Claude Code, Codex, and Cursor |

---

## Table of Contents

- [Why Incident-Commander?](#-why-incident-commander)
- [How It Works](#-how-it-works)
- [Architecture Overview](#-architecture-overview)
- [Feature Comparison](#-feature-comparison)
- [Example Incident Investigation](#-example-incident-investigation)
- [Confidence Scoring & Contradiction Detection](#-confidence-scoring--contradiction-detection)
- [MCP & Agent Skill Integration](#-mcp--agent-skill-integration)
- [Security Architecture](#-security-architecture)
- [SaaS Dashboard Capabilities](#-saas-dashboard-capabilities)
- [Tech Stack](#-tech-stack)
- [Quick Start](#-quick-start)
- [Configuration & Environment Variables](#-configuration--environment-variables)
- [API Documentation](#-api-documentation)
- [Project Structure](#-project-structure)
- [Testing & Verification](#-testing--verification)
- [Current Limitations](#-current-limitations)
- [Roadmap](#-roadmap)
- [Contributing](#-contributing)
- [License](#-license)

---

## Why Incident-Commander?

Most AI incident tools wrap a generic chat prompt around pasted logs and let an LLM guess both the root cause and how confident it feels. During a SEV-1 outage, ungrounded prose and self-reported confidence create risk instead of clarity.

**Incident-Commander separates evidence collection, deterministic scoring, optional LLM narration, safety validation, and human authorization.**

- **Deterministic investigation engine:** Confidence is computed mathematically from evidence coverage, temporal alignment, cross-source correlation, runbook matches, contradictions, and missing data—never invented by an LLM.
- **Evidence-first provenance:** Every finding and hypothesis links back to immutable evidence records (`LOG`, `STACK_TRACE`, `GIT_COMMIT`, `GIT_DIFF`, `RUNBOOK`, `POSTMORTEM`) with explicit IDs.
- **Traceable investigation schema:** RCA hypotheses carry only linked evidence IDs, deterministic finding-based confidence reasoning, commit/deployment context, and explicit uncertainty. Ruled-out hypotheses are separate and remain empty until evidence is sufficient. UTC deployment-to-first-error timelines distinguish missing timestamps from zero gaps.
- **Explicit uncertainty:** Conflicting timestamps, commits occurring after error onset, and agent confidence disagreements actively reduce the confidence score and surface in the RCA report.
- **Idempotent RCA synthesis:** Re-running `POST /api/incidents/:incidentId/analyze` reuses the persisted RCA proposal set and preserves prior approval decisions. PostgreSQL advisory locks serialize analysis for the same organization and incident across server processes; unrelated incidents use independent locks. Unique idempotency keys provide an additional storage guard.
- **Safety-gated human approval:** Every remediation proposal requires human approval, and every proposed command passes a structured binary/subcommand allowlist before review. Approving a decision issues an HMAC-signed single-use token—**no production command is ever auto-executed.**
- **Remediation review context:** Proposals include reversibility classification, snapshot requirements and availability, rollback-versus-roll-forward reasoning, verification guidance, mandatory approval, and organization-scoped idempotency keys. Execution remains disabled.
- **One engine, two channels:** Operate through the multi-tenant React SaaS workspace *or* invoke the exact same authenticated investigation pipeline from Claude Code, OpenAI Codex, and Cursor via `POST /api/mcp`.

---

## How It Works

Incident-Commander executes investigations asynchronously (`202 Accepted`), streaming monotonically sequenced domain events over authenticated WebSockets while persisting stage transitions through the incident lifecycle.

```mermaid
flowchart LR
    A[Incident Intake<br/>Manual · PagerDuty · Sentry · MCP] --> B[Incident Commander<br/>Background Runner]
    B --> C1[log_triage<br/>Bursts & Stack Traces]
    B --> C2[git_forensics<br/>Commits & Diffs]
    B --> C3[runbook<br/>Lexical Cosine Search]
    C1 --> D[Evidence & Findings<br/>with Provenance IDs]
    C2 --> D
    C3 --> D
    D --> E[Contradiction Detection<br/>& Deterministic Scoring]
    E --> F[RCA Synthesis<br/>Deterministic + Optional Ollama]
    F --> G[Remediation Planner<br/>Rollback · Patch · Investigate]
    G --> H[Structured Command<br/>Allowlist Validator]
    H --> I{Human Approval Gate<br/>Signed Single-Use Token}
    I -->|Approve| J[Decision Recorded<br/>No Auto-Execution]
    I -->|Reject| K[Rejected & Audited]
```

### Investigation & Incident State Machines

```mermaid
stateDiagram-v2
    direction LR
    [*] --> RECEIVED
    RECEIVED --> TRIAGING
    RECEIVED --> INVESTIGATING
    TRIAGING --> INVESTIGATING
    TRIAGING --> FAILED
    INVESTIGATING --> SYNTHESIZING
    INVESTIGATING --> AWAITING_APPROVAL
    INVESTIGATING --> FAILED
    SYNTHESIZING --> AWAITING_APPROVAL
    SYNTHESIZING --> FAILED
    AWAITING_APPROVAL --> RESOLVED
    AWAITING_APPROVAL --> FAILED
    RESOLVED --> [*]
    FAILED --> [*]
```

Inside the background runner (`server/agents.ts`), each investigation advances through `NOT_STARTED → PLANNING → EXECUTING → AGGREGATING → COMPLETED` (or `FAILED`), tracking `active_runs`, `completed_runs`, `failed_runs`, `findings`, `errors`, `started_at`, and `completed_at`.

---

## Architecture Overview

Both distribution channels—the **Standalone SaaS Platform** and the **MCP Agent Skill**—authenticate into the same Express 5 backend and share the same investigation engine, RBAC policies, quota evaluation, and audit log.

```mermaid
flowchart TB
    subgraph Clients["Distribution Channels"]
        UI["React 19 SaaS Workspace<br/>16 Routed Pages · Dual Theme"]
        MCP["Coding Agents<br/>Claude Code · Codex · Cursor"]
        WH["External Webhooks<br/>PagerDuty · Sentry"]
    end

    subgraph Edge["Express 5 API & WebSocket Server (server.ts)"]
        AUTH["Auth Middleware (server/auth.ts)<br/>Firebase ID Token · ic_... API Key"]
        HMAC["Webhook Verifier (server/security.ts)<br/>HMAC-SHA256 · ±5m Window · Replay Cache"]
        RL["Sliding-Window Rate Limiters<br/>Redacted Request Logging"]
        WS["Authenticated WS Stream<br/>Max 20 Connections / Org"]
    end

    subgraph Engine["Shared Investigation Engine (server/)"]
        AGENTS["Agents (server/agents.ts)<br/>log_triage · git_forensics · runbook"]
        ANALYSIS["Analysis (server/analysis.ts)<br/>Contradictions · Confidence · RCA"]
        SAFETY["Command Validator & Tokens<br/>Structured Allowlist · HMAC JTI"]
        COMM["Commercial & Adapters<br/>Quotas · GitHub · Sentry · Slack"]
        MCPSRV["MCP Handler (server/mcp.ts)<br/>JSON-RPC 2.0 (10 Tools)"]
    end

    subgraph Data["Persistence & Knowledge"]
        STORE["IncidentRepository (server/repository.ts)<br/>PostgresStore (prod) · MemoryRepository (dev)"]
        REDIS["Redis 7 (server/db/redis.ts)<br/>Rate Limits · Replay · Locks · Pub/Sub"]
        FS["Cloud Firestore + Rules<br/>Users · Orgs · Members · Incident Mirrors"]
        RB["Runbooks Directory<br/>fixtures/runbooks/*.md"]
        OLLAMA["Ollama (Optional)<br/>HTTPS Synthesis w/ Fallback"]
    end

    UI -->|HTTPS + Bearer ID Token| AUTH
    UI <-->|WSS /api/incidents/:id/stream?token=...| WS
    UI <-->|Client SDK| FS
    MCP -->|POST /api/mcp + Bearer ic_...| AUTH
    WH -->|POST /api/webhooks/* + HMAC| HMAC

    AUTH --> RL --> AGENTS
    RL --> ANALYSIS
    RL --> MCPSRV
    RL --> COMM
    HMAC --> STORE

    MCPSRV --> AGENTS
    MCPSRV --> ANALYSIS
    AGENTS --> RB
    AGENTS --> STORE
    ANALYSIS --> OLLAMA
    ANALYSIS --> SAFETY
    ANALYSIS --> STORE
    STORE --> WS
```

---

## Feature Comparison

| Capability | Ordinary LLM Incident Chatbot | Incident-Commander |
| --- | :---: | :---: |
| Root-cause synthesis from logs | Yes | Yes (deterministic core + optional Ollama) |
| Immutable evidence provenance IDs | Rare | Built-in (`evidence_ids` on every finding) |
| Multi-agent specialization (`log_triage`, `git_forensics`, `runbook`) | Single prompt | Yes |
| Automated contradiction detection | No | Yes (temporal, git-vs-log, agent spread) |
| Mathematical confidence scoring independent of LLM | No | Yes (weighted formula clamped to `[0, 1]`) |
| Idempotent RCA (preserves prior decisions on re-run) | No | Yes |
| Structured command allowlist (blocks shell chaining/injection) | No | Yes |
| Mandatory human approval with signed single-use tokens | Rarely enforced | Enforced on every proposal |
| Multi-tenant `org_id` isolation & RBAC (`OWNER`/`ADMIN`/`ENGINEER`/`VIEWER`) | Varies | Built-in |
| Real-time WebSocket event replay & streaming | Polling / streaming text | Sequence-ordered event replay |
| Shared MCP JSON-RPC endpoint for coding agents | Separate tool or none | Built-in (`POST /api/mcp`) |
| Auto-execution of production shell commands | Sometimes enabled | **Disabled by design** |

---

## Example Incident Investigation

Incident-Commander ships with a reproducible sample incident (`POST /api/demo/incidents`, implemented in `server/demo.ts`) modeling a **SEV-1 payment service outage** caused by a boundary-check regression:

| Field | Value |
| --- | --- |
| **Title** | `Payment service outage - validation regression` |
| **Service / Environment** | `payment-service` · `production` |
| **Severity** | `SEV1` |
| **Evidence Seeded** | 10 `ERROR` log lines (`PaymentValidationException`), stack trace at `payment/validator.py:42`, commit `a1b2c3d4e5f6` (`Deploy v2.1.0`, `2026-08-21T09:30:00Z`), and the exact git diff |

```diff
--- a/payment/validator.py
+++ b/payment/validator.py
@@ -39,7 +39,7 @@
 def validate_payment(amount: float) -> bool:
     """Validate payment amount."""
-    if amount <= 0:
+    if amount < 0:
         raise PaymentValidationException(f"Invalid amount: {amount}")
     return True
```

**What the engine produces:**

1. **`log_triage`** detects **10 errors**, flags an error burst (`>= 5` errors), extracts `PaymentValidationException(10)`, and links the log & stack-trace evidence IDs.
2. **`git_forensics`** correlates commit `a1b2c3d4e5f6` and `payment/validator.py` against the stack trace and `deploy` keyword.
3. **`runbook`** searches `fixtures/runbooks/*.md` (`database-errors.md`, `deployment-rollback.md`, `payment-failures.md`) using lexical cosine similarity and attaches matching runbooks as `RUNBOOK` evidence.
4. **`analyze_rca`** computes contradictions, the weighted confidence breakdown, observed facts, inferred facts, and uncertainties, then outputs:
   - **`ROLLBACK` proposal** (`git revert --no-edit a1b2c3d4e5f6`, classified `HIGH` risk, validated against the hex-SHA allowlist rule).
   - **`PATCH` proposal** targeting `payment/validator.py` (`MEDIUM` risk, manual review required).
5. **Human approval gate** records the decision against the authenticated user's email/UID, issues a 15-minute HMAC-signed single-use approval token, writes an audit log entry, and leaves `execution_enabled: false`.

---

## Confidence Scoring & Contradiction Detection

Confidence is computed deterministically in `server/analysis.ts` (`calculateConfidenceWithBreakdown`) and never delegated to an LLM:

```ts
confidence = clamp(0, 1,
  support * 0.30
  + temporal * 0.20
  + correlation * 0.20
  + documentation * 0.10
  - contradiction_penalty * 0.15
  - missing_data_penalty * 0.10
)
```

| Component | Weight | How It Is Computed |
| --- | :---: | --- |
| **Support** | `+0.30` | Fraction of findings linked to evidence (40%), average finding confidence (30%), and evidence volume up to 5 items (30%). |
| **Temporal** | `+0.20` | Fraction of evidence records containing timestamps (60%) plus baseline factor (40%). |
| **Correlation** | `+0.20` | Cross-source diversity across `LOG`, `GIT_COMMIT`/`GIT_DIFF`, `STACK_TRACE`, and `RUNBOOK` (+0.10 bonus for log+git and stack+git pairs, capped at 1.0). |
| **Documentation** | `+0.10` | Average confidence of `RUNBOOK_MATCH` findings (`0` if none matched). |
| **Contradiction Penalty** | `-0.15` | Sum of penalties from detected contradictions. |
| **Missing Data Penalty** | `-0.10` | Penalty for missing findings (`+0.30`), missing evidence (`+0.30`), single evidence item (`+0.10`), or missing git history (`+0.10`), capped at 1.0. |

### Confidence Bands (`server/types.ts`)

| Score Range | Band |
| :---: | --- |
| `0.00 – 0.39` | `LOW` |
| `0.40 – 0.69` | `MEDIUM` |
| `0.70 – 0.89` | `HIGH` |
| `0.90 – 1.00` | `VERY_HIGH` |

### Contradiction Checks (`detectContradictions`)

- **Temporal spread (`LOW`, `-0.05`):** Flags pairs of different source types whose timestamps differ by more than 1 hour (`3600s`).
- **Git commit after error onset (`MEDIUM`, `-0.15`):** Flags commits/diffs timestamped more than 5 minutes (`300s`) after log errors began.
- **Agent confidence disagreement (`LOW`, `-0.05`):** Flags pairs where one agent reports confidence `> 0.70` while another reports `< 0.30`.

> **Optional LLM synthesis:** If `OLLAMA_BASE_URL` is configured and reachable, `tryOllamaSynthesisSummary` asks Ollama to summarize the observed facts in 2 sentences (4-second timeout) and records token usage. It **cannot** modify the confidence score, contradictions, or evidence IDs, and falls back deterministically on any error.

---

## MCP & Agent Skill Integration

Incident-Commander includes a ready-to-use Model Context Protocol (MCP) JSON-RPC endpoint (`POST /api/mcp`) and an open Agent Skill package under [`skill/`](skill/) for **Claude Code**, **OpenAI Codex**, and **Cursor**.

### Client Configuration (`skill/mcp-config.json`)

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

### Exposed MCP Tools (`server/mcp.ts` — 10 Tools)

Stateless Streamable HTTP (`POST /api/mcp`, POST-only; no SSE GET stream or `Mcp-Session-Id`). Negotiates `protocolVersion` (`2025-06-18`, `2025-03-26`, `2024-11-05`) and returns HTTP `204` with empty body for any valid JSON-RPC 2.0 notification.

| Tool | Minimum Role | Purpose |
| --- | :---: | --- |
| `list_incidents` | `VIEWER` | List recent incidents scoped to the API key's organization |
| `create_incident` | `ENGINEER` | Create an incident; persists `logs` and `stack_traces` as evidence |
| `add_evidence` | `ENGINEER` | Attach `LOG`, `STACK_TRACE`, `GIT_COMMIT`, `GIT_DIFF`, `RUNBOOK`, or `POSTMORTEM` evidence |
| `start_investigation` | `ENGINEER` | Trigger background `log_triage`, `git_forensics`, and `runbook` agents |
| `get_investigation` | `VIEWER` | Fetch current investigation stage, agent runs, and findings |
| `get_evidence` | `VIEWER` | Retrieve evidence records and immutable provenance IDs |
| `analyze_rca` | `ENGINEER` | Run contradiction detection, confidence scoring, RCA, and safety planning |
| `get_remediation` | `VIEWER` | Inspect proposed remediations and approval states |
| `approve_remediation` | `ENGINEER` | Record human approval and issue actor-bound single-use token (never auto-executes) |
| `reject_remediation` | `ENGINEER` | Record human rejection decision with optional audit reason |

See [`skill/SKILL.md`](skill/SKILL.md) and [`skill/README.md`](skill/README.md) for agent workflow rules, progressive disclosure references, and least-privilege setup.

---

## Security Architecture

Security controls implemented in `server/security.ts`, `server/auth.ts`, `server.ts`, and `firestore.rules`:

| Layer | Implemented Control |
| --- | --- |
| **Authentication** | Firebase ID token verification (`firebase-admin/auth`, project-ID-only init) + SHA-256-hashed org-scoped `ic_...` API keys. Raw keys are returned once on creation and never stored in plaintext. |
| **Authorization & Tenancy** | Every `/api/*` route (except `/health`, `/ready`, `/api/plans`, and HMAC-verified `/api/webhooks/*`) requires auth. Every store lookup requires `org_id`. `X-Org-Id` headers are verified against org membership. |
| **Role Hierarchy (RBAC)** | `OWNER` (4) ≥ `ADMIN` (3) ≥ `ENGINEER` (2) ≥ `VIEWER` (1). Read-only `VIEWER` users/keys cannot create incidents, run investigations, or approve remediations. |
| **Webhook Security** | HMAC-SHA256 verification using `crypto.timingSafeEqual` over `${timestamp}.${rawBody}`, ±5-minute freshness window, and replay nonce cache. Fails closed by default (`WEBHOOK_REQUIRE_SIGNATURE=true`). |
| **Remediation Safety Gate** | Structured binary/subcommand allowlist (`kubectl`: `get`/`describe`/`logs`/`rollout`; `git`: `status`/`log`/`diff`/`show`/`revert` with 7–40 char hex SHA check; `systemctl`: `status`; `curl` disallowed). Blocks `\|`, `&&`, `\|\|`, `;`, `>`, `<`, `$(`, `` ` ``, `..`, and newlines. |
| **Approval Integrity** | Approver identity is derived strictly from `req.auth` (never query parameters). Blocked proposals return `403 SAFETY_BLOCKED`. Approved decisions issue HMAC-signed single-use tokens (`jti` tracked against replay). |
| **Outbound SSRF Protection** | `assertSafeOutboundUrl` enforces HTTPS-only URLs, blocks localhost/loopback/RFC1918/link-local IPv4 ranges, and validates hostnames against provider allowlists (e.g., `hooks.slack.com`). |
| **WebSocket Security** | Frontend exchanges a bearer token via `POST /api/incidents/:incidentId/ws-ticket` for a short-lived single-use `?ticket=` (`GETDEL` in Redis) bound to the exact incident and org, avoiding long-lived tokens in query strings. Legacy `?token=` remains supported for backward compatibility. Concurrent sockets are capped at `20` per organization, and Redis outages fail closed with HTTP `503`. |
| **Payload & Input Hardening** | JSON request bodies exceeding `2 MB` return HTTP `413 PAYLOAD_TOO_LARGE` (malformed JSON returns `400 INVALID_JSON`). `metadata.commit_hash` is validated against `/^[a-f0-9]{7,40}$/i` before any command construction or rollback planning. |
| **Logging & Rate Limits** | Request correlation IDs (`X-Request-Id`), recursive secret redaction (`redactForLog`), and sliding-window rate limits (`240 req/min` API, `60 req/min` webhooks). |
| **Firebase Key & Rules Hygiene** | Client Web API keys (`firebase-applet-config.json` / `VITE_FIREBASE_*`) are public identifiers for browser Auth/Firestore SDKs—never admin credentials. Restrict Web API keys by HTTP referrer & enabled APIs, and consider enabling Firebase App Check for production deployments. Deployed `firestore.rules` (linted with `@firebase/eslint-plugin-security-rules`) enforce default-deny, owner-only user PII, member-scoped RBAC, immutable fields, and temporal integrity. |

---

## SaaS Dashboard Capabilities

The frontend (`frontend/src/App.tsx`) provides **16 routed pages** across a dual-theme (light/dark) enterprise interface built with React 19, Tailwind CSS v4, Recharts, and Lucide icons:

<details>
<summary><strong>Expand full page directory (16 pages)</strong></summary>

| Area | Route | Page | Implemented Capabilities |
| --- | --- | --- | --- |
| **Public** | `/` | `LandingPage` | Editorial overview, deterministic formula, two channels, live `/api/plans` display |
| **Public** | `/login`, `/register` | `AuthPage` | Firebase Google Sign-In popup with in-memory ID tokens |
| **Public / App** | `/docs` | `DocsPage` | REST reference, MCP JSON-RPC config snippet, security model |
| **Onboarding** | `/onboarding` | `OnboardingPage` | Organization rename, first service/project creation, optional demo incident seed |
| **Operations** | `/dashboard` | `DashboardPage` | Real org-computed KPIs, Recharts severity chart, recent incidents table |
| **Operations** | `/incidents` | `IncidentsPage` | Search, severity filter, create form (logs, stack trace, commit SHA), sample replay |
| **Operations** | `/incidents/:id` | `IncidentWorkspacePage` | Live WS event timeline, agent execution graph, evidence tab, Recharts RCA breakdown, contradictions, approval controls |
| **Operations** | `/evidence` | `EvidenceExplorerPage` | Org-wide searchable evidence viewer with source-type filter & provenance IDs |
| **Operations** | `/timeline` | `TimelinePage` | Cross-incident chronological investigation event stream |
| **Operations** | `/rca` | `RCAPage` | Org-wide RCA index showing confidence bands, facts, uncertainties, and contradictions |
| **Operations** | `/remediation` | `RemediationCentrePage` | Remediation proposal queue with risk/safety status and signed approve/reject actions |
| **Platform** | `/integrations` | `IntegrationsPage` | Real verification for GitHub/Sentry/Slack; write-only secrets for PagerDuty/GitLab/Datadog |
| **Platform** | `/billing` | `UsageBillingPage` | Monthly usage counters, quota warning banner, plan entitlements, MCP API key issuance & revocation |
| **Workspace** | `/settings/org` | `OrgSettingsPage` | Organization name, retention days, one-time webhook secret rotation, audit log table |
| **Workspace** | `/settings/team` | `TeamManagementPage` | Member directory, add member, role updates, owner-protected removal |
| **Workspace** | `/settings/account` | `AccountSettingsPage` | Profile details, light/dark theme toggle, sign out |

</details>

<!-- SCREENSHOT PLACEHOLDERS -->
<details>
<summary><strong>Screenshots (Placeholders)</strong></summary>

No committed screenshots are included in the repository yet. To add them, place captures under `docs/assets/` and link them here:

- `docs/assets/dashboard.png` — Dashboard with real computed metrics and severity breakdown
- `docs/assets/workspace-live.png` — Live incident workspace with agent graph and WebSocket timeline
- `docs/assets/rca-breakdown.png` — Deterministic confidence score breakdown and detected contradictions
- `docs/assets/remediation-gate.png` — Safety-validated remediation proposal awaiting human approval

</details>

---

## Tech Stack

| Layer | Technology | Version / Notes |
| --- | --- | --- |
| **Runtime** | Node.js | `>=24.15.0` (ESM, native TypeScript type-stripping, npm workspaces) |
| **Backend** | Express + `ws` + Zod | Express `5.1`, `ws` `8.18`, Zod `4.6` |
| **Auth & Cloud Mirror** | Firebase Auth & Cloud Firestore | `firebase` `13.5`, `firebase-admin` `14.7` (ID-token verification only) |
| **Frontend** | React + TypeScript + Vite | React `19.2`, TypeScript `6.0`, Vite `8.2` |
| **Styling & Charts** | Tailwind CSS + Recharts + Lucide | Tailwind CSS `4.3` (`@tailwindcss/vite`), Recharts `3.11`, `lucide-react` `1.96` |
| **Routing** | React Router DOM | `7.18` |
| **Runbook Retrieval** | Local Markdown + Cosine Similarity | `fixtures/runbooks/*.md` (zero external vector DB required; `0.08` cosine threshold) |
| **Optional LLM** | Ollama | Configurable via `OLLAMA_BASE_URL` & `OLLAMA_MODEL` |
| **Testing & Linting** | `node:test`, Vitest, `tsc`, ESLint | `@firebase/eslint-plugin-security-rules` |

---

## Quick Start

### Prerequisites

- **Node.js >=24.15.0** and **npm** (satisfies all `@firebase/*` and `jsdom` engine requirements cleanly with zero `EBADENGINE` warnings)
- **PostgreSQL 16** and **Redis 7** for production (`STORAGE_MODE=postgres`); optional for local `STORAGE_MODE=dev-memory`
- A **Firebase project** with Authentication (Google provider) and Cloud Firestore configured (configurable via `VITE_FIREBASE_*` / `FIREBASE_PROJECT_ID` or bundled `firebase-applet-config.json`)
- *(Optional)* **Ollama** running locally (loopback HTTP allowed) or remotely (HTTPS enforced by default) for narrative RCA summaries

### 1. Clone & Install

```bash
git clone https://github.com/AryanTyronus/Incident-Commander.git
cd Incident-Commander
npm install
```

### 2. Configure Environment

```bash
cp .env.example .env
```

Fill in `ENCRYPTION_KEY` and `APPROVAL_SIGNING_SECRET` (**both required >= 32 random chars in production**; ephemeral per-process CSPRNG keys are generated only in non-production `dev-memory` mode) and optional Ollama settings.

### 3. Run in Development

```bash
npm run dev
```

The single server starts on **`http://localhost:3000`**, serving the Express API, WebSocket upgrade endpoint, MCP JSON-RPC endpoint, and Vite middleware.

> **Note:** HMR WebSockets are intentionally disabled in `frontend/vite.config.ts`, and `server.ts` serves a WebSocket-free `/@vite/client` shim during development so reverse-proxy/iframe environments never hit failing port `24678` sockets.

### 4. Build & Run in Production

```bash
npm run build
NODE_ENV=production npm start
```

### 5. Verify Health

```bash
curl http://localhost:3000/health
curl http://localhost:3000/ready
curl http://localhost:3000/api/plans
```

---

## Configuration & Environment Variables

Defined in [`.env.example`](.env.example):

| Variable | Default | Status | Description |
| --- | --- | :---: | --- |
| `PORT` | `3000` | Implemented | HTTP and WebSocket listen port (`0.0.0.0`). |
| `NODE_ENV` | `development` | Implemented | Set to `production` to enforce PostgreSQL, Redis, >= 32-char secrets, and static `dist/` serving. |
| `STORAGE_MODE` | `dev-memory` | Implemented | `postgres` (required in production) or `dev-memory`/`memory` (non-production local/test only). |
| `DATABASE_URL` / `SQL_*` | *(empty)* | Implemented | PostgreSQL 16 connection parameters (required when `STORAGE_MODE=postgres`). |
| `REDIS_URL` | *(empty)* | Implemented | Redis 7 URL for distributed rate limiting, replay protection, locks, and WS pub/sub. |
| `ENCRYPTION_KEY` | *(ephemeral in dev)* | Implemented | AES-256-GCM secret (`>= 32` chars required in production) for encrypting credentials at rest. |
| `APPROVAL_SIGNING_SECRET` | *(ephemeral in dev)* | Implemented | HMAC secret (`>= 32` chars required in production) used to sign actor-bound single-use approval tokens. |
| `FIREBASE_PROJECT_ID` / `VITE_FIREBASE_*` | *(config fallback)* | Implemented | Optional overrides for `firebase-applet-config.json` in self-hosted deployments. |
| `WEBHOOK_REQUIRE_SIGNATURE` | `true` | Implemented | Fails closed on missing/invalid/stale HMAC webhook signatures unless explicitly set to `false`. |
| `WEBHOOK_SECRET` | *(empty)* | Implemented | Optional fallback signing secret when an org-specific secret is not set. |
| `ALLOWED_ORIGINS` | *(empty)* | Implemented | Comma-separated origin allowlist enforced by Express CORS middleware in `server.ts`. |
| `TRUST_PROXY` | `false` | Implemented | Enables Express reverse-proxy trust (`1` in `docker-compose.yml`). |
| `OLLAMA_BASE_URL` | *(empty)* | Implemented (optional) | Enables optional 2-sentence narrative synthesis in `server/analysis.ts` (HTTPS required for remote hosts by default). |
| `OLLAMA_MODEL` | `llama3.2` | Implemented (optional) | Model name passed to `${OLLAMA_BASE_URL}/api/generate`. |
| `OLLAMA_ALLOW_HTTP` | `false` | Implemented (optional) | Explicit opt-in to allow plain HTTP for non-loopback Ollama hosts. |
| `OLLAMA_ALLOW_PRIVATE` | `false` | Implemented (optional) | Explicit opt-in to allow private/RFC1918 IP targets for Ollama. |
| `OLLAMA_REDACT_INCIDENT_DATA` | `true` | Implemented (optional) | Redacts sensitive values before sending summary context to Ollama. |
| `RUNBOOK_DIRECTORY` | `fixtures/runbooks` | Implemented | Directory containing Markdown runbooks indexed by the `runbook` agent. |
| `STRIPE_SECRET_KEY` | *(empty)* | Placeholder / Planned | Reserved in `.env.example`. Live Stripe checkout/billing is **not** wired yet. |

---

## API Documentation

All `/api/*` endpoints require `Authorization: Bearer <firebase_id_token_or_ic_api_key>` unless noted as public or HMAC-signed. Multi-org members may pass `X-Org-Id` (membership is always verified server-side).

<details>
<summary><strong>Public & Webhook Endpoints</strong></summary>

| Method & Path | Auth | Description |
| --- | --- | --- |
| `GET /health` | Public | Liveness check (`{ "status": "ok" }`) |
| `GET /ready` | Public | Checks engine readiness and `RUNBOOK_DIRECTORY` presence |
| `GET /api/plans` | Public | Returns proposed plan entitlement definitions (`FREE`, `PRO`, `TEAM`, `ENTERPRISE`) |
| `POST /api/webhooks/pagerduty?org_id=<id>` | HMAC-SHA256 | Ingests normalized PagerDuty alerts with replay protection |
| `POST /api/webhooks/sentry?org_id=<id>` | HMAC-SHA256 | Ingests normalized Sentry alerts with replay protection |

</details>

<details>
<summary><strong>Incidents, Investigations, Evidence, RCA & Approvals</strong></summary>

| Method & Path | Min Role | Description |
| --- | :---: | --- |
| `POST /api/demo/incidents` | `ENGINEER` | Seed the deterministic SEV-1 `payment-service` incident |
| `POST /api/incidents` | `ENGINEER` | Create an incident with optional `logs`, `stack_traces`, and `commit_hash` |
| `GET /api/incidents` | `VIEWER` | List org incidents (`limit`, `offset`) |
| `GET /api/incidents/:incidentId` | `VIEWER` | Fetch a single org-scoped incident |
| `PATCH /api/incidents/:incidentId/status` | `ENGINEER` | Enforced state-machine transition |
| `POST /api/incidents/:incidentId/evidence` | `ENGINEER` | Attach validated evidence record |
| `POST /api/incidents/:incidentId/investigate` | `ENGINEER` | Start async multi-agent investigation (`202 Accepted`) |
| `GET /api/incidents/:incidentId/investigation` | `VIEWER` | Get investigation stage, runs, findings, and timestamps |
| `GET /api/incidents/:incidentId/evidence` | `VIEWER` | List evidence records and IDs for an incident |
| `GET /api/incidents/:incidentId/findings` | `VIEWER` | List agent findings linked to evidence IDs |
| `POST /api/incidents/:incidentId/analyze` | `ENGINEER` | Idempotent contradiction check, confidence scoring, RCA, and proposals |
| `GET /api/incidents/:incidentId/rca` | `VIEWER` | Fetch persisted RCA with breakdown & contradictions |
| `GET /api/incidents/:incidentId/remediation` | `VIEWER` | List remediation proposals for an incident |
| `POST /api/remediations/:remediationId/approve` | `ENGINEER` | Issue signed single-use approval token (returns `403` if `BLOCKED`, `409` if decided) |
| `POST /api/remediations/:remediationId/reject` | `ENGINEER` | Record rejection decision (returns `409` if already decided) |
| `GET /api/incidents/:incidentId/events` | `VIEWER` | List sequence-ordered incident events |
| `POST /api/incidents/:incidentId/ws-ticket` | `VIEWER` | Issue a 60s single-use WebSocket connection ticket scoped to this incident and org |
| `WS /api/incidents/:incidentId/stream?ticket=<wst>` | `VIEWER` | Replay past events and stream live updates using single-use ticket (legacy `?token=` supported; max 20 sockets/org) |

</details>

<details>
<summary><strong>Organizations, Team, Integrations, Usage, Audit & MCP</strong></summary>

| Method & Path | Min Role | Description |
| --- | :---: | --- |
| `GET /api/me` | `VIEWER` | Current user, org, role, entitlements, usage ledger, and quota status |
| `GET /api/orgs` | `VIEWER` | Current organization and user memberships |
| `PATCH /api/orgs` | `ADMIN` | Update org name or retention policy (`7–3650` days) |
| `POST /api/orgs/rotate-webhook-secret` | `ADMIN` | Rotate HMAC signing secret (returned once) |
| `GET /api/orgs/members` | `VIEWER` | List organization members |
| `POST /api/orgs/members` | `ADMIN` | Add member (subject to plan member limit) |
| `PATCH /api/orgs/members/:userId` | `ADMIN` | Update member role (owner role protected) |
| `DELETE /api/orgs/members/:userId` | `ADMIN` | Remove member (owner protected) |
| `GET /api/projects` · `POST /api/projects` | `VIEWER` / `ENGINEER` | List or create monitored services/projects |
| `GET /api/api-keys` · `POST /api/api-keys` · `DELETE /api/api-keys/:keyId` | `ADMIN` | List, issue (shown once), and revoke `ic_...` API keys |
| `GET /api/integrations` | `VIEWER` | List configured integrations (secrets never returned) |
| `PUT /api/integrations/:provider` · `POST /api/integrations/:provider/test` | `ADMIN` | Save and verify provider connection |
| `GET /api/usage` | `VIEWER` | Current monthly usage counters and quota warnings |
| `GET /api/audit-logs` | `ADMIN` | Retrieve org audit log entries |
| `GET /api/dashboard/metrics` | `VIEWER` | Real metrics computed strictly from org records |
| `GET /api/evidence` · `GET /api/remediations` | `VIEWER` | Org-wide evidence explorer and remediation centre |
| `POST /api/mcp` | `VIEWER`+ | JSON-RPC 2.0 MCP endpoint (`initialize`, `tools/list`, `tools/call`) |

</details>

---

## Project Structure

```text
Incident-Commander/
├── server.ts                         # Express 5 + WebSocket + Vite middleware entrypoint
├── server/
│   ├── agents.ts                     # log_triage, git_forensics, runbook & async runner
│   ├── analysis.ts                   # Contradictions, confidence breakdown, RCA & planner
│   ├── auth.ts                       # Firebase ID token / API key auth & RBAC middleware
│   ├── commercial.ts                 # Plan entitlements, quotas & integration verifiers
│   ├── demo.ts                       # Deterministic SEV-1 payment-service generator
│   ├── mcp.ts                        # Shared JSON-RPC 2.0 MCP server (10 tools)
│   ├── security.ts                   # HMAC webhooks, command allowlist, commit SHA check, tokens, SSRF, redaction
│   ├── store.ts                      # Org-scoped in-memory MultiTenantStore
│   ├── types.ts                      # Shared TypeScript interfaces & state transitions
│   ├── webhooks.ts                   # PagerDuty & Sentry payload normalizers (incl. exception stack traces)
│   └── __tests__/                    # node:test security, remediation, agensi & production regression suites
├── frontend/
│   ├── index.html                    # Entry HTML (Plus Jakarta Sans & JetBrains Mono)
│   ├── vite.config.ts                # Vite 8 + @tailwindcss/vite (builds to ../dist)
│   ├── public/favicon.svg            # Project brand mark
│   └── src/
│       ├── App.tsx                   # React Router routes, AuthProvider, ThemeProvider, ErrorBoundary
│       ├── api/client.ts             # In-memory Bearer token & X-Org-Id API client
│       ├── components/               # AppShell, ErrorBoundary & investigation panels
│       ├── contexts/                 # AuthContext & ThemeContext (light/dark)
│       ├── hooks/                    # useIncidentStream (authenticated wss/ws hook)
│       ├── lib/firebase.ts           # Firebase Web SDK + Firestore mirror helpers
│       ├── pages/                    # 16 routed SaaS pages (+ legacy Dashboard/Incident files)
│       ├── styles/global.css         # Tailwind v4 @custom-variant dark & design tokens
│       └── types/                    # Frontend API models
├── skill/
│   ├── SKILL.md                      # Open Agent Skill specification (Claude Code / Codex / Cursor)
│   ├── mcp-config.json               # MCP client configuration template
│   └── README.md                     # Skill setup & tool permissions guide
├── docs/
│   ├── ARCHITECTURE.md               # Architecture summary
│   └── MARKETPLACE_LISTING.md        # Agent Skill marketplace listing draft
├── fixtures/runbooks/                # database-errors.md, deployment-rollback.md, payment-failures.md
├── firestore.rules                   # Deployed Cloud Firestore security rules
├── firebase-blueprint.json           # Firestore schema blueprint
├── security_spec.md                  # Firestore security invariants
├── eslint.config.js                  # ESLint config for firestore.rules
├── .env.example                      # Environment variable template (no secrets)
└── package.json                      # Unified scripts & dependencies
```

---

## Testing & Verification

Run the actual verification commands configured in this repository:

```bash
# All server, rules contract, and frontend tests
npm test

# Individual suites
node --test server/__tests__/*.test.ts firestore.rules.test.ts
npx vitest run --config frontend/vite.config.ts

# Firestore security rules lint
npx eslint firestore.rules

# Strict TypeScript checks (frontend + server)
npm run lint

# Production frontend bundle
npm run build
```

See [`AGENSI_SUBMISSION_AUDIT_FINAL.md`](AGENSI_SUBMISSION_AUDIT_FINAL.md) for the exact latest test run counts and external-dependency verification notes (live PostgreSQL, Redis, Docker Compose, and Java-backed Firebase Emulator require external services not installed in the build sandbox).

---

## Current Limitations

To be transparent about what is implemented vs. what would be required for high-scale production operation:

- **Production persistence prerequisites:** `PostgresStore` (`server/db/postgresStore.ts`) and Redis (`server/db/redis.ts`) are wired through `IncidentRepository` and enforced fail-fast in `NODE_ENV=production`. Local evaluation (`STORAGE_MODE=dev-memory`) uses in-memory storage that resets on restart. Live PostgreSQL/Redis restart tests must be run in an environment with running PG 16 and Redis 7 instances.
- **Lexical runbook retrieval:** Runbook search currently uses local Markdown files and lexical cosine similarity rather than a distributed vector database.
- **No automatic execution:** By design, approved remediation decisions only record actor-bound single-use authorization tokens (`execution_enabled: false`)—nothing executes shell commands against infrastructure.
- **Auth providers:** Google Sign-In is configured by default via Firebase Auth; email/password sign-in and password reset require enabling in the Firebase Console.
- **Billing placeholder:** `STRIPE_SECRET_KEY` appears in `.env.example`, but live Stripe checkout/webhooks are not yet wired into `server.ts`. `GET /api/billing/status` honestly reports `configured: false`.
- **Stateless MCP transport:** `POST /api/mcp` implements stateless Streamable HTTP (POST-only) and does not provide SSE GET streams or `Mcp-Session-Id` sessions.
- **Node.js engine requirement:** `package.json` declares `engines.node >=24.15.0` to match `@firebase/*` (`>=24.12.0`) and `jsdom` (`^22.22.2 || ^24.15.0 || >=26.0.0`). In environments still on Node `v22.24.0`, `npm install`/`npm ci` emits `EBADENGINE` warnings.
- **CI workflow:** `.github/workflows/ci.yml` runs on Node `24` (type-checks, rules lint, unit tests, frontend build, Agensi ZIP check, `npm audit`, live PostgreSQL/Redis integration checks, and Docker image build). Live workflow execution occurs on GitHub Actions.
- **Review security rules:** Always review `firestore.rules`, configure production secrets, restrict Firebase Web API keys by HTTP referrer & API, and enable Firebase App Check before inviting external users.

---

## Roadmap

### Implemented
- [x] Node.js `>=24.15.0` / TypeScript / Express 5 backend with ticket-authenticated `ws` live streaming and npm workspaces
- [x] Distributed Redis investigation locking (atomic lease acquisition, renewal, safe Lua release) with PostgreSQL `23505` conflict handling
- [x] Multi-agent engine (`log_triage`, `git_forensics`, `runbook`) with immutable evidence IDs and Sentry exception stack trace ingestion
- [x] Contradiction detection (excluding reference docs from temporal penalties), deterministic confidence breakdown, and idempotent RCA synthesis
- [x] Strict git commit SHA validation, structured command allowlist, and HMAC-signed single-use human approval tokens
- [x] Multi-tenant `org_id` isolation, RBAC, SHA-256 API keys, and audit logs
- [x] HMAC-SHA256 PagerDuty & Sentry webhook ingestion with replay protection
- [x] Authenticated JSON-RPC 2.0 MCP endpoint (`POST /api/mcp`) and `skill/SKILL.md` package
- [x] Real connection verification for GitHub, Sentry, and SSRF-guarded Slack webhooks
- [x] 16-page dual-theme React 19 SaaS dashboard with Recharts visualizations
- [x] Deployed and ESLint-verified `firestore.rules`

### Planned
- [ ] Durable database persistence for full backend engine state (investigations, evidence, RCAs, audit logs, API keys, encrypted secrets)
- [ ] Distributed Redis-backed WebSocket pub/sub, rate limiting, and webhook replay cache
- [ ] GitHub Actions CI running `node --test`, `npm run lint`, `npm run build`, and `eslint firestore.rules`
- [ ] Live Stripe subscription checkout & webhook reconciliation
- [ ] Configurable CORS middleware driven by `ALLOWED_ORIGINS`
- [ ] Hybrid semantic/vector retrieval for large runbook and postmortem corpora
- [ ] Automated post-incident postmortem generation and live GitLab / Datadog / PagerDuty collectors
- [ ] Optional sandboxed dry-run simulation for remediation proposals (never unapproved production execution)

---

## Contributing

Contributions are welcome. Before opening a pull request:

1. Fork the repository and create a feature branch.
2. Keep backend TypeScript erasable (use `as const` objects instead of `enum`, explicit `.ts` relative imports, and `import type`).
3. Preserve core invariants: evidence provenance IDs, deterministic confidence scoring, contradiction detection, and mandatory human approval.
4. Never commit real API keys, Firebase private credentials, or webhook secrets.
5. Run all local checks before submitting:
   ```bash
   node --test server/__tests__/security.test.ts
   npx eslint firestore.rules
   npm run lint
   npm run build
   ```
6. Open a pull request clearly describing what changed and how it was tested.

---

## License

Licensed under the [MIT License](LICENSE) — Copyright © 2026 Aryan Das.

---

<div align="center">

### ⭐ If Incident-Commander helps you build more reliable systems, consider giving it a star.

<a href="https://github.com/AryanTyronus/Incident-Commander">
  <img src="https://img.shields.io/github/stars/AryanTyronus/Incident-Commander?style=for-the-badge&logo=github&label=Star%20Incident-Commander&color=2563EB" alt="Star Incident-Commander on GitHub" />
</a>

<sub>Built with an evidence-first philosophy · Facts before conclusions · Determinism before autonomy · Humans remain accountable</sub>

</div>


---

## Production Remediation Architecture & Operations

### Persistence & Readiness Gate
- **PostgreSQL 16 + Redis 7 (`docker-compose.yml`):** Relational schema migrations `001`–`005`, transactional `FOR UPDATE` state transitions, per-incident cross-process analysis advisory locks, unique-index evidence/finding/remediation idempotency, mandatory human approval for every remediation proposal, `CHECK (execution_enabled = FALSE)`, and AES-256-GCM secret encryption (`server/db/crypto.ts`).
- **Fail-closed production readiness (`/ready`):** When `NODE_ENV=production` or `STORAGE_MODE=postgres`, `/ready` returns HTTP `503` if PostgreSQL, Redis, or required signing/encryption secrets are missing. In local development/test mode without `DATABASE_URL`, the server transparently runs on bounded in-memory stores.
- **Database backup & recovery:** Schedule `pg_dump` backups for PostgreSQL and run all versioned `db/migrations/*.sql` files via `runMigrations()` on deploy. Run periodic retention cleanup via `server/db/retention.ts`.

### Hardened Security & API Additions
- **Invitations workflow:** Direct synthetic member creation (`POST /api/orgs/members`) is disabled (`400 USE_INVITATIONS`). Use `GET/POST/DELETE /api/orgs/invitations` and `POST /api/invitations/accept`.
- **Single-use approval tokens:** `POST /api/remediations/:id/approve` returns a single-use signed token bound to org, incident, remediation, and actor (SHA-256 hashed at rest). `POST /api/remediations/:id/consume-token` atomically verifies and consumes it **without executing any command**.
- **Explicit reopen & bulk RCA listing:** `POST /api/incidents/:id/reopen` reopens `RESOLVED`/`CLOSED`/`FAILED` incidents back to `RECEIVED`. `GET /api/rcas` returns all org RCAs in one call (eliminating N+1 requests).
- **Provider-native webhooks:** Supports PagerDuty v3 (`X-PagerDuty-Signature`), Sentry (`Sentry-Hook-Signature`), and generic `X-IC-Signature` + `X-IC-Timestamp` with replay protection.
- **MCP JSON-RPC 2.0 (10 tools):** Adds `add_evidence` and `reject_remediation`, persists `stack_traces` as `STACK_TRACE` evidence, negotiates `protocolVersion`, returns `204` for all valid notifications (including notification `ping`), and validates enums/RBAC before metering `tool_calls`.
- **Honest integrations & billing:** `GET /api/billing/status` reports `configured: false` until Stripe credentials are supplied. PagerDuty stays `VERIFICATION_REQUIRED` until a real signed delivery arrives; unconfigured integrations report `NOT_CONFIGURED`.

### Monitoring & Troubleshooting
- **`GET /health`:** Process liveness probe.
- **`GET /ready`:** Storage/coordinator readiness probe (`503` in production if PG/Redis/secrets unavailable).
- **Unknown `/api/*` paths:** Return JSON `404` (never SPA HTML `200`).
- **Environment variables:** See `.env.example` for `STORAGE_MODE`, `DATABASE_URL`, `REDIS_URL`, `ENCRYPTION_KEY`, `APPROVAL_SIGNING_SECRET`, `FIREBASE_PROJECT_ID`, `VITE_FIREBASE_*`, `TRUST_PROXY`, `ALLOWED_ORIGINS`, `REQUIRE_EMAIL_VERIFICATION`, `OLLAMA_ALLOW_HTTP`, `OLLAMA_ALLOW_PRIVATE`, and `OLLAMA_REDACT_INCIDENT_DATA`.
