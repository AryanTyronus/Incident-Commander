# Incident-Commander User Guide

Welcome to **Incident-Commander**. This manual walks you through operating the application from initial launch and sign-in to investigating a production incident, interpreting root-cause analysis (RCA), reviewing safety-validated remediation proposals, connecting integrations, managing team access, and using the MCP Agent Skill.

> **Source of Truth Notice:** Every screen name, button label, API route, environment variable, and workflow in this guide matches the current repository implementation. No fabricated screenshots or unimplemented features are presented as active.

---

## Table of Contents

- [Chapter 1 — Getting Started](#chapter-1--getting-started)
- [Chapter 2 — Understanding the Dashboard](#chapter-2--understanding-the-dashboard)
- [Chapter 3 — Creating and Investigating Incidents](#chapter-3--creating-and-investigating-incidents)
- [Chapter 4 — Understanding Investigation Results](#chapter-4--understanding-investigation-results)
- [Chapter 5 — Remediation & Human Approval](#chapter-5--remediation--human-approval)
- [Chapter 6 — Integrations](#chapter-6--integrations)
- [Chapter 7 — Team Management & Security](#chapter-7--team-management--security)
- [Chapter 8 — MCP Agent Skill](#chapter-8--mcp-agent-skill)
- [Chapter 9 — Usage & Billing](#chapter-9--usage--billing)
- [Chapter 10 — Troubleshooting](#chapter-10--troubleshooting)
- [Complete Practical Walkthrough: Production HTTP 500 Outage](#complete-practical-walkthrough-production-http-500-outage)

---

## Chapter 1 — Getting Started

### What Incident-Commander Does

Incident-Commander is an **evidence-first AI incident investigation platform**. When a production outage occurs, it coordinates three specialized forensic agents—**Log Triage**, **Git Forensics**, and **Runbook Retrieval**—links every finding to immutable evidence IDs, checks for conflicting timestamps or agent disagreements, calculates a **deterministic mathematical confidence score**, synthesizes a **Root Cause Analysis (RCA)**, and produces **safety-validated remediation proposals** requiring explicit human approval.

> **Core Safety Rule:** Incident-Commander **never** automatically executes commands against your production infrastructure. Approving a remediation proposal records a signed human decision—you execute (or hand off) the actual fix manually.

### How to Launch Locally

**Prerequisites:**
- **Node.js >=24.15.0** and **npm**
- A configured Firebase project with Google Sign-In enabled (`firebase-applet-config.json` is already present in the workspace root)
- *(Optional)* **Ollama** running locally or remotely if you want LLM-enhanced 2-sentence RCA narrative summaries

**Steps:**

1. Install dependencies from the repository root:
   ```bash
   npm install
   ```
2. Create a local environment file from the template:
   ```bash
   cp .env.example .env
   ```
3. *(Recommended)* Set `APPROVAL_SIGNING_SECRET` and `ENCRYPTION_KEY` in `.env` (both **required >= 32 characters** in `NODE_ENV=production`; in local `dev-memory` mode ephemeral keys are generated per restart).
4. Start the server:
   ```bash
   npm run dev
   ```
5. Open **`http://localhost:3000`** in your browser.
6. Verify readiness in another terminal:
   ```bash
   curl http://localhost:3000/health
   # {"status":"ok"}

   curl http://localhost:3000/ready
   # {"status":"ready","checks":{"engine":"ok","runbooks":"ok"}}
   ```

> **Tip:** Both the Express API, WebSocket stream, MCP JSON-RPC endpoint, and Vite React frontend are served together from port `3000`. You do not need to run a separate frontend terminal.

### Creating an Account & Google Authentication

1. Open `/` (the **Landing Page**).
2. Click **Get started** (routes to `/register`) or **Sign in** (routes to `/login`) in the top navigation bar.
3. Click **Create workspace with Google** (on `/register`) or **Continue with Google** (on `/login`).
4. Complete the Google Sign-In popup.
5. Behind the scenes, Incident-Commander:
   - Authenticates you with **Firebase Auth** (`frontend/src/contexts/AuthContext.tsx`).
   - Calls `GET /api/me` with your Firebase ID token kept strictly **in memory** (never stored in `localStorage`).
   - Automatically provisions a default organization (`org_<first-12-chars-of-uid>`) with you as **`OWNER`** and seeds a default project named **Payment Service** (`payment-service`, `production`) (`server/store.ts`).

> **Note on Auth Providers:** Google Sign-In is enabled out of the box. Email/password registration and password reset are **not** built into the UI and require enabling Email/Password auth in the Firebase Console if you want to add them later.

### Organization Onboarding (`/onboarding`)

After registering, you are routed to **`/onboarding`**. Complete these fields:

1. **Organization name** — Rename your default workspace (e.g., `Acme Engineering`).
2. **First project name** & **Service identifier** — Defaults to `Core API` / `core-api`. This creates a project record under `POST /api/projects`.
3. **Default environment** — Choose `production`, `staging`, or `development`.
4. **Create sample payment-service incident** *(checked by default)* — Automatically creates the deterministic SEV-1 demo incident and navigates you directly to its workspace so you can try the full investigation loop immediately.
5. Click **Launch workspace** (or **Skip for now** to go straight to `/dashboard`).

---

## Chapter 2 — Understanding the Dashboard

Once signed in, the left sidebar (`frontend/src/components/AppShell.tsx`) gives you persistent navigation across the platform. On mobile screens, open it with the menu button in the top bar.

### Sidebar Navigation

| Group | Link | Route | What It Opens |
| --- | --- | --- | --- |
| **Header** | Incident Commander | `/dashboard` | Brand mark and active workspace summary (`name`, `role · plan`) |
| **Operations** | Dashboard | `/dashboard` | Organization KPIs, severity chart, and recent incidents |
| | Incidents | `/incidents` | Searchable incident queue, create modal, and sample replay |
| | Evidence Explorer | `/evidence` | Org-wide searchable view of all collected evidence records |
| | Timeline | `/timeline` | Chronological stream of events across your 15 most recent incidents |
| | RCA Centre | `/rca` | Index of all generated Root Cause Analyses and contradictions |
| | Remediation | `/remediation` | Org-wide queue of remediation proposals and approval actions |
| **Platform** | Integrations | `/integrations` | GitHub, Sentry, Slack, PagerDuty, GitLab, and Datadog setup |
| | Usage & Billing | `/billing` | Monthly consumption counters, quota bar, plan list, and MCP API keys |
| | Docs & Agent Skill | `/docs` | REST reference, MCP JSON-RPC config snippet, and security overview |
| **Workspace** | Organization | `/settings/org` | Org name, retention policy, webhook secret rotation, and audit logs |
| | Team & RBAC | `/settings/team` | Member list, add member form, role selector, and removal controls |
| | Account | `/settings/account` | Profile details, light/dark theme toggle, and sign out |
| **Footer** | Theme toggle (Sun/Moon) | — | Switches between light and dark themes (`ThemeContext`) |
| | Sign out | — | Ends your Firebase session and returns to `/` |

### Dashboard Metrics & Charts (`/dashboard`)

Every number on **`/dashboard`** is computed live from your organization's actual records via `GET /api/dashboard/metrics` (`server.ts`). No synthetic or placeholder numbers are shown.

- **Active incidents** — Count of incidents whose status is neither `RESOLVED` nor `FAILED`, with total recorded incidents shown below.
- **Pending approvals** — Number of remediation proposals currently in `PROPOSED` state awaiting a human decision, plus the count marked `BLOCKED` by the safety validator.
- **Mean RCA confidence** — Arithmetic mean of `rca.confidence` across all generated RCAs (displays `N/A` when no RCAs exist), plus total RCAs and total detected contradictions.
- **Avg investigation time** — Mean duration in seconds between `started_at` and `completed_at` for completed investigations (displays `N/A` until at least one investigation finishes).
- **Incidents by severity chart** — Recharts bar chart breaking down actual counts across `SEV1` (red), `SEV2` (amber), `SEV3` (blue), and `SEV4` (slate). When no incidents exist, it displays an empty-state prompt.
- **Recent incidents table** — Shows up to 8 most recent incidents with title, short ID, environment, severity, service, and status. Click any row to open `/incidents/:id`.

**Header Quick Actions:**
- **Run sample incident** — Calls `POST /api/demo/incidents` and opens the newly created SEV-1 sample incident.
- **New incident** — Navigates to `/incidents`.

---

## Chapter 3 — Creating and Investigating Incidents

### How to Create an Incident (`/incidents`)

> **Role Required:** `ENGINEER`, `ADMIN`, or `OWNER`. Users with the `VIEWER` role cannot create incidents or start investigations.

1. Go to **Incidents** (`/incidents`).
2. Click **Create incident** to open the creation modal (`frontend/src/pages/IncidentsPage.tsx`).
3. Fill in the fields:
   - **Title** *(required)* — Short description of the failure (up to 200 chars), e.g., `Checkout API elevated 500s after v2.4 deploy`.
   - **Service** *(required)* — Service identifier (up to 120 chars), e.g., `checkout-api`. Used by `git_forensics` and `runbook` matching.
   - **Environment** — `production`, `staging`, or `development`.
   - **Severity** — `SEV1`, `SEV2`, `SEV3`, or `SEV4`.
   - **Description** — Context about user impact, error rate, and start time (up to 4,000 chars).
   - **Initial logs (optional)** — Paste raw `ERROR`, `CRITICAL`, `FATAL`, or `WARN` lines. Stored automatically as `LOG` evidence.
   - **Stack trace (optional)** — Paste an exception traceback. Stored as `STACK_TRACE` evidence and inspected by `git_forensics` for matching filenames.
   - **Suspect commit SHA (hex, optional)** — A 7–40 character hexadecimal commit hash (e.g., `a1b2c3d4e5f6`). Stored as `GIT_COMMIT` evidence so `git_forensics` and the rollback planner can correlate it.
4. Click **Create & open**. You are redirected to the live **Incident Workspace** (`/incidents/:id`).

> **API Tip:** The UI modal does not have a dedicated diff text box, but `POST /api/incidents` also accepts an optional `commit_diff` string field (up to 50,000 chars). When provided alongside `commit_hash`, it is stored as `GIT_DIFF` evidence.

Alternatively, click **Sample incident** on `/incidents` to load the built-in reproducible payment outage (`server/demo.ts`).

### Searching & Filtering Incidents

On `/incidents`:
- Use the search box to filter by incident **title**, **service**, or **ID**.
- Use the severity dropdown (`All severities`, `SEV1`, `SEV2`, `SEV3`, `SEV4`) to narrow the table.

### Initiating an Investigation

1. Inside the Incident Workspace (`/incidents/:id`), confirm the header metadata (`severity · service · environment · status · Live stream active`).
2. Click **Start investigation**.
3. The backend (`POST /api/incidents/:incidentId/investigate`) checks:
   - Your role (`ENGINEER` or above).
   - Your organization's monthly investigation quota (`403 QUOTA_EXCEEDED` if at 100%).
   - Whether an investigation is already running for this incident (`409` if active).
4. The API responds immediately with **`202 Accepted`**, while the investigation runs asynchronously in the background (`server/agents.ts`).

```mermaid
sequenceDiagram
    participant U as Operator (Browser)
    participant API as Express Server
    participant RUN as Investigation Runner
    participant WS as WebSocket Stream

    U->>API: POST /api/incidents/:id/investigate
    API-->>U: 202 Accepted (stage: PLANNING)
    API->>RUN: Start background execution
    RUN->>WS: INVESTIGATION_STAGE_CHANGED (PLANNING)
    RUN->>WS: PLAN_CREATED (3 tasks)
    RUN->>WS: AGENT_STARTED (log_triage)
    RUN->>WS: AGENT_COMPLETED (log_triage)
    RUN->>WS: AGENT_STARTED (git_forensics)
    RUN->>WS: AGENT_COMPLETED (git_forensics)
    RUN->>WS: AGENT_STARTED (runbook)
    RUN->>WS: EVIDENCE_ADDED / AGENT_COMPLETED (runbook)
    RUN->>WS: INVESTIGATION_COMPLETED
    WS-->>U: Live timeline updates + auto-refresh
```

### Understanding the Agent Graph & Live Event Timeline

In the **Investigation & Timeline** tab (`overview`):

- **Agent execution graph** shows the overall stage (`NOT_STARTED`, `PLANNING`, `EXECUTING`, `AGGREGATING`, `COMPLETED`, or `FAILED`) and one card per forensic agent:
  - **`log_triage`** — Analyzes `LOG` and `STACK_TRACE` evidence.
  - **`git_forensics`** — Inspects `GIT_COMMIT` and `GIT_DIFF` evidence.
  - **`runbook`** — Searches Markdown runbooks in `fixtures/runbooks/`.
  - Each card transitions cleanly through `Waiting` → `Queued` → `Running…` → `Completed` (or `Failed`).
- **Findings** lists every structured finding emitted by the agents, showing `agent_name · finding_type`, confidence percentage, summary, and the count of linked evidence IDs.
- **Live event timeline** streams real-time sequence-numbered events (`#1`, `#2`, `#3`, …) over an authenticated WebSocket (`WS /api/incidents/:id/stream?ticket=<wst>`), authorized via a short-lived single-use ticket issued by `POST /api/incidents/:id/ws-ticket`. On reconnect, the server replays all prior events so nothing is missed, and `useIncidentStream` deduplicates by `sequence`.

> **Tip:** If the header displays `Stream reconnecting`, check your network connection or reload the page—`useIncidentStream` automatically retries with exponential backoff using a fresh single-use stream ticket.

---

## Chapter 4 — Understanding Investigation Results

Once the investigation completes, click **Analyze RCA** (top right of `/incidents/:id`) to run `POST /api/incidents/:incidentId/analyze` (`server/analysis.ts`). This step is **idempotent**: clicking it again returns the existing RCA and preserves any approvals you have already made.

### How Each Agent Works

| Agent | Input Evidence | Logic (`server/agents.ts`) | Output Finding Type |
| --- | --- | --- | --- |
| **`log_triage`** | `LOG`, `STACK_TRACE` | Counts `ERROR`/`CRITICAL`/`FATAL` and `WARN`/`WARNING` lines, flags an error burst when `errorCount >= 5`, extracts top exception names matching `([A-Za-z0-9_]+(?:Exception\|Error)):`. | `ERROR_BURST`, `LOG_ANOMALY`, or `GENERAL` |
| **`git_forensics`** | `GIT_COMMIT`, `GIT_DIFF` | Correlates commit files against stack trace text, service name (stripping `-service`), and high-risk keywords (`deploy`, `migration`, `schema`, `config`, `env`, `secret`, `auth`, `permission`, `database`, `cache`, `timeout`, `rate`). | `CANDIDATE_CHANGE` or `GENERAL` |
| **`runbook`** | Incident `service`, `title`, `description` | Tokenizes query and computes lexical cosine similarity against Markdown files in `RUNBOOK_DIRECTORY` (`fixtures/runbooks/`: `database-errors.md`, `deployment-rollback.md`, `payment-failures.md`). Attaches up to 5 matched docs as new `RUNBOOK` evidence. | `RUNBOOK_MATCH` or `GENERAL` |

### Using the Evidence Explorer

- **Per-incident view:** Open the **Evidence (N)** tab inside `/incidents/:id` to inspect every immutable evidence block (`LOG`, `STACK_TRACE`, `GIT_COMMIT`, `GIT_DIFF`, `RUNBOOK`) with its `source_reference`, raw content, and truncated `ID`.
- **Org-wide view:** Open **Evidence Explorer** (`/evidence`) from the sidebar to search across all incidents by reference, ID, or text content, and filter by source type.

### Contradiction Detection

Before calculating confidence, `detectContradictions` (`server/analysis.ts`) checks for three classes of conflicting signals:

1. **Temporal spread (`LOW`, penalty `0.05`):** Two evidence records of *different* source types have timestamps more than **1 hour (`3600s`)** apart.
2. **Commit after log errors (`MEDIUM`, penalty `0.15`):** A `GIT_COMMIT` or `GIT_DIFF` timestamp is more than **5 minutes (`300s`)** *after* a `LOG` timestamp—suggesting the commit may not have caused the initial errors.
3. **Agent confidence disagreement (`LOW`, penalty `0.05`):** One agent reports confidence `> 0.70` while another reports confidence `< 0.30`.

Any detected contradiction appears in the amber **Detected contradictions** card on the **Root Cause Analysis** tab and lowers the confidence score.

### Weighted Confidence Scoring

Incident-Commander computes confidence mathematically—an LLM never invents the score:

```text
confidence = clamp(0, 1,
  support * 0.30
  + temporal * 0.20
  + correlation * 0.20
  + documentation * 0.10
  - contradiction_penalty * 0.15
  - missing_data_penalty * 0.10
)
```

In the **Root Cause Analysis** tab, the **Score breakdown** bar chart plots each term's *weighted contribution* (`+` for Support, Temporal, Correlation, Runbook; `-` for Contradiction and Missing penalties).

| Score | Band | How to Interpret |
| :---: | --- | --- |
| `0.00 – 0.39` | **`LOW`** | Insufficient, uncorroborated, or heavily contradicted evidence. Gather more logs, traces, or commit history before acting. |
| `0.40 – 0.69` | **`MEDIUM`** | Partial correlation (e.g., logs + commit match without full runbook or with minor contradictions). Review closely before approving rollback/patch. |
| `0.70 – 0.89` | **`HIGH`** | Strong multi-source corroboration with timestamps and runbook/diff alignment. |
| `0.90 – 1.00` | **`VERY_HIGH`** | Nearly complete evidence alignment across all four source classes and zero contradictions. |

### Interpreting the Final RCA: Evidence vs. Hypotheses

The **Root Cause Analysis** tab explicitly separates three lists so speculation is never disguised as fact:

- **Observed facts** — High-confidence (`> 0.50`) agent summaries or raw evidence source references directly recorded during the investigation.
- **Inferred facts** — Lower-confidence summaries and causal inferences linking commits or diff patterns (for example, detecting a guard change from `<= 0` to `< 0`) to the outage window.
- **Uncertainties** — Detected contradictions, missing runbook matches, and a note when no external LLM (`OLLAMA_BASE_URL`) is configured.

> **Example:** If an incident has 10 `PaymentValidationException` errors (`log_triage`), a commit touching `payment/validator.py` 30 minutes *earlier* (`git_forensics`), and a matched runbook (`runbook`), the observed facts cite the exact error count and file path, while the inferred fact notes the commit coincides with the failure window. If a commit instead happened *after* the error burst started, it appears under **Detected contradictions** and **Uncertainties** and deducts `0.15 × 0.15 = 0.0225` from the final confidence score.

### Evidence-linked hypotheses and deployment timeline

Each generated hypothesis has its own ID, confidence, confidence reasoning, supporting and contradicting evidence IDs, valid commit SHAs when present in linked evidence, deployment IDs when provided, and an evidence time window. Hypothesis confidence is taken from its linked deterministic agent finding; missing or non-existent evidence IDs are discarded. This score reports support for a candidate and does not prove causation.

The optional `narrative_summary` is supplemental context only; it cannot change hypothesis confidence, evidence links, contradictions, or the distinction between observed and inferred facts.

`ruled_out_hypotheses` is a separate RCA array. The engine only fills it when it has evidence sufficient to classify a candidate as disproven or unlikely. Otherwise it stays empty and `hypothesis_assessment_note` says that no candidate was ruled out. Insufficient investigation is not treated as disproof.

The RCA timeline reads timestamped deployment start/completion and error lines from `LOG` evidence. It displays the first observed error, fifth error (the engine's error-burst threshold), investigation start, deployments after the first error, and a deployment-to-first-error gap. Times are normalized to UTC. The gap is only computed from a known deployment completion before the first error; missing completion time is shown as unavailable, never as zero. Temporal proximity is evidence of timing only, not causation.

Synthetic example: a log records deployment completion at `14:02:10Z` and the first error at `14:04:32Z`; the timeline reports **2 minutes 22 seconds**. A later deployment is shown separately as subsequent to the first error.

---

## Chapter 5 — Remediation & Human Approval

Open the **Remediation (N)** tab inside `/incidents/:id`, or view all proposals across your organization in the **Remediation** centre (`/remediation`).

### How Proposals Are Generated

`generateProposals` (`server/analysis.ts`) derives proposals directly from the incident's evidence:

- **`ROLLBACK`** (`HIGH` baseline risk) — Generated only when non-synthetic `GIT_COMMIT` or `GIT_DIFF` evidence contains a valid `metadata.commit_hash`. Explicitly synthetic Git evidence never yields an executable-looking revert command.
- **`PATCH`** (`MEDIUM` baseline risk) — Generated if any `GIT_DIFF` evidence lists `metadata.files_changed`. Produces a `patch_summary` listing affected files (no shell commands).
- **`INVESTIGATION`** (`LOW` baseline risk) — Fallback proposal when no git candidates or diffs exist, recommending additional evidence gathering.

Every proposal now includes an `idempotency_key` protected by a PostgreSQL unique index per organization. Retrying analysis repairs missing proposal/approval records and reuses the proposal already stored for that key without resetting a prior approval decision. This is proposal creation idempotency; there is no remediation execution workflow in this product.

Every proposal has `reversibility` (`REVERSIBLE`, `IRREVERSIBLE`, or `UNKNOWN`), snapshot requirements, a contextual `strategy_assessment` comparing rollback, roll-forward, or further investigation, verification instructions, preconditions, and a required approval level. The assessment records incident severity, suspected cause, deployment history, known-good state availability, compatibility risk, database migration impact, and rollback/roll-forward impacts. Current rollback and patch proposals are `UNKNOWN`. **Every proposal requires human approval**, and both application storage and PostgreSQL enforce that invariant. Preconditions are operator review guidance displayed with the proposal; the application does not automatically evaluate them. The current engine always reports destructive-action snapshots as `UNAVAILABLE`; it does not create or verify snapshots.

The strategy assessment does not select a universal rollback direction. It considers whether Git evidence is synthetic, whether a deployment ID or diff exists, and whether evidence carries known-good revision or corrective-patch verification annotations. Those annotations are source-provided and are not cross-checked with a live Git or deployment provider. The report calls out missing compatibility, migration, known-good revision, and health-check context. Without verified service context, the system does not invent a service URL or database name. Verification commands are display-only and require human review.

### Command Allowlist & Safety Restrictions

Every proposed command is checked by `validateRemediationCommands` (`server/security.ts`) before it ever reaches an operator:

| Binary | Allowed Subcommands | Extra Rule |
| --- | --- | --- |
| `kubectl` | `get`, `describe`, `logs`, `rollout` | — |
| `git` | `status`, `log`, `diff`, `show`, `revert` | `git revert` requires a validated **7–40 character hexadecimal commit SHA** |
| `systemctl` | `status` | — |
| `curl` | *(none)* | Blocked by default to prevent exfiltration/SSRF |

**Always blocked shell operators/tokens:** `|`, `&&`, `||`, `;`, `>`, `<`, `$(`, `` ` ``, `..`, `\n`, `\r`.

If any command fails validation, the proposal is tagged:
- **`risk_level: "CRITICAL"`**
- **`safety_status: "BLOCKED"`**
- **`status: "BLOCKED"`**

Blocked proposals display a red **Blocked** badge, hide the approve/reject buttons, and return `403 SAFETY_BLOCKED` if called via API.

### Reviewing, Approving, or Rejecting a Proposal

> **Role Required:** `ENGINEER`, `ADMIN`, or `OWNER`.

1. Inspect the proposal's **type**, **risk level**, **description**, **commands**, **patch summary**, and any **Safety note** lines.
2. Confirm the green **Validated for review** (or **Allowlisted**) indicator.
3. Under the divider, note the signing identity shown: *Decision signed as `<your-email>` · No auto-execution*. (You cannot spoof another engineer's ID—the server derives it strictly from your verified auth token.)
4. Click **Approve decision** or **Reject**.

### How Approval Tokens Work & What Happens After Approval

When you click **Approve decision**:
1. The server calls `issueApprovalToken` (`server/security.ts`), creating an HMAC-SHA256-signed token containing a unique token ID (`jti`), `orgId`, `remediationId`, `actorUid`, and a **15-minute expiry** (`ttlSeconds: 900`).
2. The approval record stores `status: "APPROVED"`, `approved_by`, `approved_by_uid`, `approval_token_id`, `approval_token_expires_at`, and `decided_at`.
3. The proposal status becomes `APPROVED` (duplicate approve/reject requests return `409 Conflict`).
4. An immutable audit log entry (`remediation.approved`) and live WebSocket event (`REMEDIATION_APPROVED`) are recorded.

> **⚠️ Critical Warning:** Approving a remediation proposal **does NOT execute the command**. The API explicitly returns `"execution_enabled": false` and `"message": "Remediation decision recorded with signed approval token. NOTE: No execution has occurred."` You must run any approved rollback or patch manually in your own deployment pipeline or terminal, then verify service health.

---

## Chapter 6 — Integrations

Navigate to **Integrations** (`/integrations`). Only **`OWNER`** and **`ADMIN`** roles can save, edit, or re-verify integrations; all other roles see read-only status.

Secrets are **write-only** on the server (`server/store.ts`). Once saved, only the last 4 characters (`····abcd`) are displayed in the label—raw tokens and webhook URLs are never returned by the API.

### Provider Verification Matrix

| Provider | Target Field | Secret Field | What **Save & verify** Actually Does (`server/commercial.ts`) |
| --- | --- | --- | --- |
| **GitHub** | `owner/repo` (e.g., `acme/payment-service`) | Fine-grained PAT (read-only repo metadata scope) | Live `GET https://api.github.com/repos/{owner}/{repo}` (6s timeout). Marks `CONNECTED` only on HTTP 2xx. |
| **Sentry** | Organization slug (e.g., `acme-corp`) | Sentry Auth Token (`org:read` scope) | Live `GET https://sentry.io/api/0/organizations/{slug}/` (6s timeout). Marks `CONNECTED` only on HTTP 2xx. |
| **Slack** | Channel label (e.g., `#incidents`) | Incoming Webhook URL (`hooks.slack.com` HTTPS only) | SSRF-guarded `POST` sending `"Incident-Commander connection test..."`. Marks `CONNECTED` only on HTTP 2xx. |
| **PagerDuty** | Service routing key / label | Webhook HMAC signing secret | Stores secret write-only and marks `CONNECTED` (no outbound API ping). |
| **GitLab** | Project path (e.g., `acme/core-api`) | Read-only access token | Stores secret write-only and marks `CONNECTED` (reserved for future commit forensics). |
| **Datadog** | Site / environment tag | API / Webhook secret | Stores secret write-only and marks `CONNECTED` (reserved for future telemetry ingestion). |

### Setting Up Incoming Webhooks (PagerDuty & Sentry)

Both webhook endpoints require **HMAC-SHA256 verification** by default (`WEBHOOK_REQUIRE_SIGNATURE=true` in `.env.example`):

- **PagerDuty endpoint:** `POST /api/webhooks/pagerduty?org_id=<YOUR_ORG_ID>`
- **Sentry endpoint:** `POST /api/webhooks/sentry?org_id=<YOUR_ORG_ID>`

**Steps:**

1. Open **Organization Settings** (`/settings/org`) and click **Rotate signing secret** to obtain your org's `whsec_...` secret (copy immediately—it is displayed once).
2. Find your **Organization ID** on the same page (`org_...`).
3. Configure your sender to compute:
   ```text
   signature = HMAC_SHA256(secret, "<unix_timestamp>.<raw_request_body>")
   ```
   and send these headers:
   - `X-IC-Timestamp: <unix_timestamp_seconds>` *(must be within ±5 minutes of server clock)*
   - `X-IC-Signature: sha256=<hex_digest>` *(also accepts `X-PagerDuty-Signature` or `Sentry-Hook-Signature`)*
4. **Testing a signed webhook locally:**
   ```bash
   ORG_ID="org_your_id"
   SECRET="whsec_your_secret"
   TS="$(date +%s)"
   BODY='{"id":"evt-1001","event":{"data":{"id":"pd-1","title":"API 500 spike","urgency":"high","service":{"summary":"checkout-api"},"body":{"details":{"environment":"production","description":"HTTP 500 rate > 10%"}}}}}'
   SIG="$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | awk '{print $2}')"

   curl -X POST "http://localhost:3000/api/webhooks/pagerduty?org_id=$ORG_ID" \
     -H "Content-Type: application/json" \
     -H "X-IC-Timestamp: $TS" \
     -H "X-IC-Signature: sha256=$SIG" \
     -d "$BODY"
   ```
   Expected response (`201 Created`):
   ```json
   {
     "incident_id": "<uuid>",
     "status": "RECEIVED",
     "message": "Incident created from PagerDuty webhook"
   }
   ```
   Re-sending the exact same timestamp and signature returns **`409 Duplicate webhook delivery (replay detected)`**. Sending a new timestamp with the same external event ID returns the existing incident without duplicating it.

> **Environment Variable Note:** You can also set a fallback `WEBHOOK_SECRET` in `.env`, or disable signature verification strictly for local testing with `WEBHOOK_REQUIRE_SIGNATURE=false` (never disable in production).

---

## Chapter 7 — Team Management & Security

### Organizations (`/settings/org`)

From **Organization Settings** (`/settings/org`):
- View your **Organization ID** (needed for webhook URLs and optional `X-Org-Id` headers).
- Update **Organization name** and **Retention policy (days)** (`7–3650` days). *(Note: retention policy is stored as metadata; automated background data-purging jobs are not yet implemented.)*
- Rotate the **Webhook Signing Secret** (`POST /api/orgs/rotate-webhook-secret`).
- Inspect the **Audit Log** (`ADMIN` / `OWNER` only), showing up to 500 recent actions per org (e.g., `incident.created`, `remediation.approved`, `api_key.created`, `member.role_updated`, `integration.updated`).

### Team Members (`/settings/team`)

`OWNER` and `ADMIN` users can manage the organization member directory:
- **Add member:** Enter **Name**, **Email**, choose **Role** (`ADMIN`, `ENGINEER`, or `VIEWER`), and click **Add member**.
- **Change role:** Use the inline role dropdown on any non-owner member row.
- **Remove member:** Click the trash icon on any non-owner member row (the organization owner cannot be downgraded or removed).

> **Important Limitation:** Adding a member in `/settings/team` currently registers a directory entry in the backend store (`invited_<id>`)—it does **not** send an invitation email or automatically bind that user's Firebase UID until full invite-acceptance workflows are added.

### RBAC Permissions Matrix

Roles use a strict hierarchy in `server/auth.ts`: `OWNER` (4) > `ADMIN` (3) > `ENGINEER` (2) > `VIEWER` (1).

| Action | `VIEWER` | `ENGINEER` | `ADMIN` | `OWNER` |
| --- | :---: | :---: | :---: | :---: |
| View dashboard, incidents, evidence, timeline, RCA, remediations, integrations | Yes | Yes | Yes | Yes |
| Create incidents, attach evidence, create projects | No | Yes | Yes | Yes |
| Start investigations & run RCA analysis | No | Yes | Yes | Yes |
| Approve or reject remediation proposals | No | Yes | Yes | Yes |
| Update org name/retention & rotate webhook secrets | No | No | Yes | Yes |
| Manage team members & roles (except owner) | No | No | Yes | Yes |
| Save/verify integrations & view audit logs | No | No | Yes | Yes |
| Issue & revoke MCP API keys | No | No | Yes | Yes |

### API Key Creation & Revocation

1. Open **Usage & Billing** (`/billing`) as an `ADMIN` or `OWNER`.
2. Under **Agent Skill & MCP API Keys**, enter a **Key label** (e.g., `Claude Code CLI`).
3. Choose the least-privilege **Role scope**:
   - `VIEWER` — Read-only triage (recommended when you only want an AI client to inspect incidents and evidence).
   - `ENGINEER` — Allows creating incidents, starting investigations, analyzing RCAs, and recording approvals.
   - `ADMIN` — Administrative API scope.
4. Click **Issue key**.
5. **Copy the `ic_...` key immediately.** The server stores only its SHA-256 hash (`key_hash`) and never displays the raw key again.
6. To revoke a key, click the trash icon in the **Revoke** column. Revoked keys immediately fail authentication with `401 Unauthorized`.

### Security Considerations

- **No secrets in frontend:** Firebase ID tokens remain in memory; API keys and integration secrets are write-only on the server.
- **No auto-execution:** Approvals never trigger remote shells.
- **Review `firestore.rules`:** Client-side Firestore mirror collections are protected by deployed rules enforcing default-deny, owner-only PII, member-scoped RBAC, and temporal checks. Always review `firestore.rules` before opening access to external users.
- **Log redaction:** `server/security.ts` recursively redacts fields matching `token`, `secret`, `password`, `authorization`, `api_key`, `cookie`, and `credential` before writing structured request logs.

---

## Chapter 8 — MCP Agent Skill

### What Is MCP?

The **Model Context Protocol (MCP)** is a standard JSON-RPC 2.0 interface allowing AI coding clients (such as **Claude Code**, **OpenAI Codex**, and **Cursor**) to call authenticated tools directly on external services.

### What the Incident-Commander MCP Server Does

`server/mcp.ts` exposes **`POST /api/mcp`** backed by the **exact same investigation engine, RBAC rules, quota checks, and audit log** as the web dashboard. No separate backend process is required.

### Configuration

1. Issue an org-scoped API key under **Usage & Billing** (`/billing`).
2. Set it in your shell environment (never commit it to git):
   ```bash
   export INCIDENT_COMMANDER_API_KEY="ic_your_key_here"
   ```
3. Copy [`skill/mcp-config.json`](../skill/mcp-config.json) into your AI client's MCP configuration file and set your instance URL (for local development, `http://localhost:3000/api/mcp`):
   ```json
   {
     "mcpServers": {
       "incident-commander": {
         "url": "http://localhost:3000/api/mcp",
         "headers": {
           "Authorization": "Bearer ${INCIDENT_COMMANDER_API_KEY}"
         }
       }
     }
   }
   ```
4. Copy [`skill/SKILL.md`](../skill/SKILL.md) into your coding agent's skills directory so the agent follows evidence-first and human-confirmation rules.

### Available MCP Tools (10)

| Tool | Required Role | Arguments | Returns |
| --- | :---: | --- | --- |
| `list_incidents` | `VIEWER` | `{ limit? }` | Org incident list & total |
| `create_incident` | `ENGINEER` | `{ title, service, environment?, severity?, description?, logs?, stack_traces? }` | Created incident record (`logs` & `stack_traces` persisted as evidence) |
| `add_evidence` | `ENGINEER` | `{ incident_id, source_type, source_reference, content, timestamp?, metadata? }` | `{ evidence, deduplicated }` (supports `LOG`, `STACK_TRACE`, `GIT_COMMIT`, `GIT_DIFF`, `RUNBOOK`, `POSTMORTEM`) |
| `start_investigation` | `ENGINEER` | `{ incident_id }` | `{ incident_id, status: "PLANNING", warning }` |
| `get_investigation` | `VIEWER` | `{ incident_id }` | Investigation stage, runs, findings |
| `get_evidence` | `VIEWER` | `{ incident_id }` | Evidence items with immutable IDs |
| `analyze_rca` | `ENGINEER` | `{ incident_id }` | Contradictions, confidence breakdown, RCA, proposals |
| `get_remediation` | `VIEWER` | `{ incident_id }` | Proposals & statuses |
| `approve_remediation` | `ENGINEER` | `{ remediation_id, reason? }` | Signed approval decision & actor-bound single-use token (`execution_enabled: false`) |
| `reject_remediation` | `ENGINEER` | `{ remediation_id, reason? }` | Signed rejection decision with optional audit reason |

### Testing MCP Directly with `curl`

```bash
curl -X POST http://localhost:3000/api/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $INCIDENT_COMMANDER_API_KEY" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

### Example Prompts for Your AI Agent

- *"List our most recent incidents and check if any are still active."*
- *"Create a SEV1 incident for `checkout-api` in production with these logs and start an investigation."*
- *"Poll `get_investigation` until it finishes, then inspect `get_evidence` and run `analyze_rca`. Summarize observed facts, contradictions, and the confidence score using exact evidence IDs."*
- *"Show me the remediation proposals for this incident and their safety status. Do not call `approve_remediation` until I explicitly confirm which ID to approve."*

> **Authentication Requirement:** Requests to `POST /api/mcp` without a valid `ic_...` API key or Firebase ID token return `401 Unauthorized`. Every tool call increments your org's `tool_calls` usage counter.

---

## Chapter 9 — Usage & Billing

Open **Usage & Billing** (`/billing`) to monitor real monthly consumption and manage MCP API keys.

### Implemented Metering & Quotas (`server/commercial.ts`)

Every organization has a monthly ledger keyed by `YYYY-MM`:

| Metric | What Increments It |
| --- | --- |
| **Monthly investigations** (`investigations_run`) | Each call to `start_investigation` / `POST /api/incidents/:id/investigate` |
| **Tool calls** (`tool_calls`) | Each agent run (`log_triage`, `git_forensics`, `runbook`) and each MCP `tools/call` |
| **Search requests** (`search_requests`) | Each runbook cosine search |
| **Inference tokens** (`inference_tokens`) | Token count (`eval_count`) returned by Ollama when `OLLAMA_BASE_URL` is configured |
| **Evidence bytes** (`storage_bytes`) | UTF-8 byte length of stored evidence content |

**Quota Enforcement:**
- **80%–99% used:** Displays an amber warning banner inside `/billing` and returns `quota_warning` on investigation launch.
- **100% used:** Blocks new investigations with `403 QUOTA_EXCEEDED` (`Monthly investigation quota reached...`).

### Proposed Plan Tiers

| Tier | Investigations / mo | Max Members | Max Integrations | Retention | Price Note in Code |
| --- | :---: | :---: | :---: | :---: | --- |
| **`FREE`** | 20 | 2 | 2 | 30 days | Proposed `$0 / month` |
| **`PRO`** | 200 | 5 | 6 | 90 days | Proposed custom / configurable via Stripe |
| **`TEAM`** | 1,000 | 25 | 12 | 365 days | Proposed per-seat / configurable via Stripe |
| **`ENTERPRISE`** | 10,000 | 500 | 50 | 3,650 days | Custom contract |

> **Billing Status Clarification:** Entitlements, usage metering, quota warnings, and API key management are **implemented**. **Live Stripe billing, checkout, invoicing, and self-service plan upgrades are NOT implemented yet.** `STRIPE_SECRET_KEY` in `.env.example` is a placeholder for future Stripe integration.

---

## Chapter 10 — Troubleshooting

| Symptom / Error | Likely Cause | How to Fix |
| --- | --- | --- |
| `401 Unauthorized: Valid Bearer ID token or API key is required.` | Not signed in, expired token, or revoked/typoed `ic_...` key. | Sign in again via Google popup, or issue a new API key in `/billing`. |
| `403 Forbidden: Requires one of roles: ...` | Your account or API key has `VIEWER` role (or lacks `ADMIN`/`OWNER`). | Ask an `OWNER`/`ADMIN` to upgrade your role in `/settings/team` or use a higher-scoped API key. |
| `403 QUOTA_EXCEEDED` | Organization reached its monthly investigation limit (20 on `FREE`). | Check `/billing` to confirm usage for the current `YYYY-MM` period. |
| `403 SAFETY_BLOCKED` on approve | A proposed command failed the structured allowlist (shell operators or non-hex SHA). | Read the proposal's `safety_reasons` and remediate manually outside the platform. |
| `409 Invalid transition` | Attempted to move an incident out of sequence or from terminal state `RESOLVED`/`FAILED`. | Verify valid transitions in the state machine diagram (`RECEIVED → TRIAGING → INVESTIGATING → SYNTHESIZING → AWAITING_APPROVAL → RESOLVED`). |
| `409 Duplicate webhook delivery (replay detected)` | Same `X-IC-Timestamp` + `X-IC-Signature` pair reused within 5 minutes. | Recompute a fresh Unix timestamp and HMAC signature for each delivery. |
| `401 Webhook timestamp outside allowed freshness window` | Sender clock differs from server clock by > 5 minutes. | Sync NTP on the sender and send current Unix epoch seconds in `X-IC-Timestamp`. |
| `503 Webhook signing secret is not configured` | `WEBHOOK_REQUIRE_SIGNATURE=true` and neither an org secret nor `WEBHOOK_SECRET` exists. | Use a valid `?org_id=...` after rotating the org secret in `/settings/org`, or set `WEBHOOK_SECRET` in `.env`. |
| Integration shows `ERROR` | Invalid repo format (`owner/repo`), bad Sentry slug, expired token, or non-`hooks.slack.com` URL (blocked by SSRF guard). | Fix target/secret in `/integrations` and click **Save & verify**. |
| `Stream reconnecting` in Incident Workspace | Temporary disconnect or missing WebSocket auth token. | Ensure you remain signed in; the client retries every 3s automatically. |
| **Data disappeared after server restart** | **Expected limitation:** Engine state (`MultiTenantStore`) lives in memory. | Re-run your incident or demo seed. Durable persistence for investigations/evidence/audit logs is on the roadmap. |
| **Browser console shows `Firestore ... skipped`** | Non-fatal Firestore mirror sync skipped due to strict `firestore.rules` schema mismatch or offline probe. | Normal during local testing; the Express investigation engine continues operating unaffected. |
| **Google Sign-In popup blocked or fails** | Browser blocked popup or domain not authorized in Firebase Auth. | Allow popups for `localhost:3000` (or your hosted domain) and confirm the domain is listed under Authorized Domains in Firebase Console. |
| **Ollama summary not appearing** | `OLLAMA_BASE_URL` unset, unreachable, or timed out (> 4 seconds). | Verify `curl $OLLAMA_BASE_URL/api/tags`. The engine safely falls back to deterministic synthesis without failing the RCA. |

---

## Complete Practical Walkthrough: Production HTTP 500 Outage

Follow this end-to-end scenario to operate Incident-Commander confidently from start to finish.

**Synthetic scenario:** Ten minutes after deploying test version `v2.4.1` of `checkout-api`, synthetic requests show a burst of **HTTP 500** errors with `TypeError` failures inside `checkout/pricing.ts`. No production system is contacted, and all evidence is test data.

### Step 1 — Open Incident-Commander & Sign In
1. Start the app (`npm run dev`) and open `http://localhost:3000`.
2. Click **Sign in** → **Continue with Google**.
3. Confirm your workspace name and role (`OWNER`, `ADMIN`, or `ENGINEER`) appear in the top of the left sidebar.

### Step 2 — Create the Incident
1. Click **Incidents** in the sidebar.
2. Click **Create incident**.

### Step 3 — Provide Incident Information
Enter the following realistic details in the modal:
- **Title:** `Checkout API HTTP 500 spike after v2.4.1 deploy`
- **Service:** `checkout-api`
- **Environment:** `production`
- **Severity:** `SEV1`
- **Description:** `HTTP 500 error rate spiked to 18% on POST /checkout following deployment v2.4.1.`
- **Initial logs:**
  ```text
  2026-12-24T10:02:10Z INFO [checkout-api] deployment completed version=2.4.1
  2026-12-24T10:12:01Z ERROR [checkout-api] TypeError: Cannot read properties of undefined (reading 'taxRate')
  2026-12-24T10:12:02Z ERROR [checkout-api] TypeError: Cannot read properties of undefined (reading 'taxRate')
  2026-12-24T10:12:03Z ERROR [checkout-api] TypeError: Cannot read properties of undefined (reading 'taxRate')
  2026-12-24T10:12:04Z ERROR [checkout-api] TypeError: Cannot read properties of undefined (reading 'taxRate')
  2026-12-24T10:12:05Z ERROR [checkout-api] TypeError: Cannot read properties of undefined (reading 'taxRate')
  2026-12-24T10:12:06Z ERROR [checkout-api] TypeError: Cannot read properties of undefined (reading 'taxRate')
  ```
- **Stack trace:**
  ```text
  TypeError: Cannot read properties of undefined (reading 'taxRate')
      at calculateTotal (checkout/pricing.ts:48:27)
      at processCheckout (checkout/handler.ts:112:18)
  ```

Leave **Suspect commit SHA** blank unless you have a real, verified repository reference. For an isolated Git-forensics demo, attach a Git record using MCP with provenance marked `synthetic: true`; the engine will retain it as test evidence and suppress a rollback command. Do not use a fabricated SHA as if it were present in a real repository.

Click **Create & open**. You land on `/incidents/<id>` with status **`RECEIVED`**.

*(Optional API equivalent if you also want to attach a `commit_diff` so a `PATCH` proposal is generated too: send the same fields plus `"commit_diff": "diff --git a/checkout/pricing.ts ..."` via `POST /api/incidents` with your Bearer token.)*

### Step 4 — Start the Investigation
1. Confirm the header reads **`Live stream active`**.
2. Click **Start investigation**.
3. **What to expect:** A green banner reads *"Investigation started. Live agent events are streaming below."* The incident status switches to **`INVESTIGATING`**.

### Step 5 — Watch the Agents Work
Watch the **Agent execution graph** and **Live event timeline** on the right:
1. Overall stage steps through `PLANNING` → `EXECUTING` → `AGGREGATING` → `COMPLETED`.
2. Each card runs sequentially (`~250ms` each):
   - **`log_triage`** → `Running…` → `Completed`
   - **`git_forensics`** → `Running…` → `Completed`
   - **`runbook`** → `Running…` → `Completed`
3. Sequence numbers (`#1`, `#2`, …) increment as events (`INVESTIGATION_STARTED`, `PLAN_CREATED`, `AGENT_STARTED`, `AGENT_COMPLETED`, `EVIDENCE_ADDED`, `INVESTIGATION_COMPLETED`) stream live.

### Step 6 — Review Logs, Git Changes & Findings
Still on **Investigation & Timeline**, check the **Findings (3)** section:
- **`log_triage · ERROR_BURST`** — Reports `6 errors detected; 1 error burst(s) detected; 1 stack trace(s) found; Top exceptions: TypeError(6)` with `confidence` `0.56` (`56% conf.`).
- **`git_forensics`** — Reports the evidence it actually received. With no commit evidence, it cannot identify a candidate change. A synthetic commit record is clearly identified as synthetic.
- **`runbook · RUNBOOK_MATCH`** — Lists matching runbooks such as **Deployment Rollback** (`fixtures/runbooks/deployment-rollback.md`).

### Step 7 — Examine Evidence & Contradictions
1. Switch to the **Evidence** tab.
2. Verify every collected item (`LOG`, `STACK_TRACE`, `GIT_COMMIT`, and attached `RUNBOOK` excerpts) carries its own unique provenance `ID`.
3. Click **Analyze RCA** in the top right. The app generates the RCA and switches you to the **Root Cause Analysis** tab.
4. Check for the amber **Detected contradictions** box. Because you submitted all initial evidence simultaneously right after the outage, timestamps align cleanly unless a git commit was explicitly timestamped > 5 minutes after the log errors.

### Step 8 — Understand the Confidence Score
Look at the top-right corner of the **Primary hypothesis** card (e.g., `61% · MEDIUM`) and the **Score breakdown** bar chart:
- **Positive bars:** `Support` (linked findings & evidence count), `Temporal` (timestamp coverage across items), `Correlation` (combination of `LOG`, `STACK_TRACE`, `GIT_COMMIT`, `RUNBOOK`), and `Runbook` (match strength).
- **Negative bars:** `Contradict.` (`0` if timestamps agree) and `Missing` (nonzero only if data is missing).

### Step 9 — Read the Generated RCA
Read the evidence-linked primary and alternative hypotheses, the ruled-out section, and all three fact panels:
- **Observed facts** — Verified statements directly tied to `log_triage` and `runbook` findings.
- **Inferred facts** — Correlations such as deployment timing. Temporal proximity does not prove the deployment caused the failure.
- **Uncertainties** — Any contradictions, missing runbook signatures, or note about deterministic synthesis if Ollama is not configured.

### Step 10 — Review the Remediation Recommendation
1. Click the **Remediation** tab.
2. With no verified commit, expect an **Investigation** proposal rather than a guessed rollback. Its read-only action is classified `REVERSIBLE`; potential change proposals remain `UNKNOWN` until action-specific evidence supports another classification. The panel shows snapshot availability, strategy reasoning, preconditions, verification guidance, and its required approval level.
3. If a real, evidence-backed commit or corrective diff is attached, any proposed command is based on that context. Synthetic commit records never produce a rollback command. Snapshot status remains unavailable because this product does not create snapshots.

### Step 11 — Approve or Reject the Proposed Action
1. Confirm the signing identity displays your email address.
2. Click **Approve decision** (or **Reject** if you decide to hot-fix instead of rolling back).
3. **What to expect:**
   - Green banner: *"Remediation decision recorded with signed approval token. NOTE: No execution has occurred."*
   - Status updates to **`APPROVED`**, and the action buttons disappear (duplicate votes return `409`).
   - Open **Organization Settings → Audit Log** (`/settings/org`) to verify the `remediation.approved` audit record was logged with your email and token ID.

### Step 12 — Verify the Outcome (Outside Incident-Commander)
1. Incident Commander records the human approval decision and does not execute commands. Do not run commands from a synthetic scenario.
2. For a real incident, an authorized operator should independently verify the repository, deployment, snapshot, and service health context before taking action. Follow the **Verification** checklist from [`fixtures/runbooks/deployment-rollback.md`](../fixtures/runbooks/deployment-rollback.md):
   - Health check returns HTTP `200`
   - Error rate returns to baseline
   - No data corruption
   - All dependent services healthy
3. Once production is verified healthy, transition the incident status to **`RESOLVED`** via API (`PATCH /api/incidents/:id/status` with `{"status":"RESOLVED"}`) and confirm **Dashboard** (`/dashboard`) active incidents decrements accordingly.

---

## Related Documentation

- [`README.md`](../README.md) — Project overview, badges, architecture diagrams, and Quick Start
- [`docs/ARCHITECTURE.md`](ARCHITECTURE.md) — Technical architecture summary
- [`skill/SKILL.md`](../skill/SKILL.md) — Agent Skill workflow instructions for AI coding clients
- [`skill/README.md`](../skill/README.md) — MCP configuration guide
- [`firestore.rules`](../firestore.rules) — Deployed Cloud Firestore security rules


---

## Appendix — Security & Operations Updates

- **Joining via invitation token:** Admins issue expiring invitation tokens under **Team & RBAC** (`/settings/team`). Invitees sign in with the matching verified email and redeem the token under **Onboarding** (`/onboarding`) or via `POST /api/invitations/accept`.
- **Confirming approvals & single-use tokens:** Approving or rejecting a remediation in **Incident Workspace** or **Remediation Centre** requires a confirmation dialog (with optional audit reason). Approved decisions display a single-use approval token **once** — copy it immediately if passing to an authorized external runner; Incident Commander never auto-executes commands.
- **Reopening incidents:** `RESOLVED`, `CLOSED`, and `FAILED` incidents display a **Reopen incident** button (for `ENGINEER`, `ADMIN`, `OWNER`) that calls `POST /api/incidents/:id/reopen`.
- **Honest integration & billing states:** Integrations without credentials show `NOT_CONFIGURED`. PagerDuty remains `VERIFICATION_REQUIRED` until a valid signed webhook arrives. Billing displays a warning banner from `GET /api/billing/status` while Stripe is unconfigured.
- **MCP tools (10 total):** `list_incidents`, `create_incident`, `add_evidence`, `start_investigation`, `get_investigation`, `get_evidence`, `analyze_rca`, `get_remediation`, `approve_remediation`, and `reject_remediation`.
- **Storage modes:** Production (`NODE_ENV=production`) requires `STORAGE_MODE=postgres` with PostgreSQL 16, Redis 7, and 32+ char `ENCRYPTION_KEY` / `APPROVAL_SIGNING_SECRET`. Local dev/test runs in `STORAGE_MODE=dev-memory` (in-memory only, resets on restart).
- **API key expiration:** `POST /api/api-keys` accepts optional `expires_in_days` (`1–365`). Expired keys fail authentication with `401 Unauthorized`.
- **Actor-bound approval token consumption:** `POST /api/remediations/:remediationId/consume-token` requires the approving user's identity (`403` for any other actor) and atomically marks `consumed_by_uid`.
