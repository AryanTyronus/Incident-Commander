import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, BookOpen, Check, Copy, Moon, ShieldCheck, Sun, Terminal } from 'lucide-react';
import {
  Badge,
  BrandMark,
  Card,
  CardBody,
  CardHeader,
  CodePanel,
  copyToClipboard,
  PageHeader,
  Tooltip,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';

const API_ROUTES: Array<[string, string, string]> = [
  ['POST', '/api/incidents', 'Create incident with optional logs, stack traces, and commit SHA'],
  ['POST', '/api/incidents/:id/investigate', 'Start background log_triage, git_forensics, and runbook agents (202)'],
  ['POST', '/api/incidents/:id/reopen', 'Explicitly reopen a RESOLVED, CLOSED, or FAILED incident for re-investigation'],
  ['GET', '/api/incidents/:id/evidence', 'Retrieve immutable evidence provenance records and IDs'],
  ['POST', '/api/incidents/:id/analyze', 'Idempotent evidence-linked hypotheses, ruled-out assessments, UTC deployment timeline, deterministic confidence, and remediation proposals'],
  ['GET', '/api/incidents/:id/remediation', 'List remediation proposals with reversibility, snapshot requirements, strategy reasoning, verification, idempotency, and approval status'],
  ['GET', '/api/rcas', 'List all root-cause analyses for the active organization (no N+1 calls)'],
  ['POST', '/api/remediations/:id/approve', 'Record signed human approval decision & issue single-use token (no auto-execution)'],
  ['POST', '/api/remediations/:id/reject', 'Record signed rejection decision with optional audit reason'],
  ['POST', '/api/remediations/:id/consume-token', 'Atomically verify and consume a single-use approval token (no auto-execution)'],
  ['GET', '/api/orgs/invitations', 'List organization invitations (ADMIN/OWNER)'],
  ['POST', '/api/orgs/invitations', 'Issue expiring invitation token tied to email & role (ADMIN/OWNER)'],
  ['POST', '/api/invitations/accept', 'Accept invitation token matching verified user email'],
  ['GET', '/api/billing/status', 'Inspect real billing provider configuration status'],
  ['POST', '/api/webhooks/pagerduty?org_id=…', 'PagerDuty v3 X-PagerDuty-Signature or generic X-IC-Signature ingestion'],
  ['POST', '/api/webhooks/sentry?org_id=…', 'Sentry-Hook-Signature or generic X-IC-Signature ingestion'],
  ['WS', '/api/incidents/:id/stream?token=…', 'Authenticated live investigation event stream'],
];

const MCP_TOOLS = [
  'list_incidents',
  'create_incident',
  'add_evidence',
  'start_investigation',
  'get_investigation',
  'get_evidence',
  'analyze_rca',
  'get_remediation',
  'approve_remediation',
  'reject_remediation',
];

export default function DocsPage() {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const [copiedMcp, setCopiedMcp] = useState(false);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://your-instance.example.com';

  const mcpSnippet = `{
  "mcpServers": {
    "incident-commander": {
      "url": "${origin}/api/mcp",
      "headers": {
        "Authorization": "Bearer ic_YOUR_SCOPED_API_KEY"
      }
    }
  }
}`;

  const copyMcp = async () => {
    const ok = await copyToClipboard(mcpSnippet);
    if (ok) {
      setCopiedMcp(true);
      toast({ title: 'MCP config copied', description: 'Paste into Claude Code, Codex, or Cursor.', tone: 'ok' });
      window.setTimeout(() => setCopiedMcp(false), 1800);
    } else {
      toast({ title: 'Copy failed', description: 'Select and copy the snippet manually.', tone: 'warn' });
    }
  };

  return (
    <div className={user ? 'space-y-6' : 'min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]'}>
      {!user && (
        <header className="h-14 bg-[var(--bg-canvas)]/85 backdrop-blur-md hairline-b sticky top-0 z-30">
          <div className="max-w-5xl mx-auto h-full px-5 sm:px-6 flex items-center justify-between gap-3">
            <Link to="/" className="flex items-center gap-2.5 font-semibold text-sm tracking-tight">
              <BrandMark size={22} />
              <span>Incident Commander</span>
            </Link>
            <div className="flex items-center gap-2">
              <Tooltip content={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="p-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                  aria-label="Toggle color theme"
                >
                  {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                </button>
              </Tooltip>
              <Link to="/login" className="btn-primary py-1.5 px-3 text-xs">
                Sign in
              </Link>
            </div>
          </div>
        </header>
      )}

      <div className={user ? 'max-w-5xl space-y-6' : 'max-w-5xl mx-auto px-5 sm:px-6 py-10 space-y-6'}>
        <PageHeader
          meta={
            <Link
              to={user ? '/dashboard' : '/'}
              className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {user ? 'Back to dashboard' : 'Back to home'}
            </Link>
          }
          title="Documentation & Agent Skill Guide"
          description="Integrate Incident Commander’s shared investigation engine with REST APIs, webhooks, Claude Code, Codex, and Cursor."
        />

        <Card>
          <CardHeader
            title={
              <>
                <Terminal className="w-4 h-4 text-[var(--text-muted)]" />
                <span>MCP Server Configuration</span>
              </>
            }
            subtitle="Authenticated stateless Streamable HTTP (POST-only) JSON-RPC 2.0 endpoint for coding agents."
          />
          <CardBody className="space-y-4">
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
              Generate an org-scoped API key under{' '}
              <strong className="font-medium text-[var(--text-primary)]">Usage &amp; Billing</strong>, then
              point your MCP-compatible editor or coding agent to{' '}
              <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border-hairline)] text-[var(--text-primary)]">
                {origin}/api/mcp
              </code>
              .
            </p>
            <CodePanel
              label="mcp-config.json"
              meta="application/json"
              actions={
                <button
                  type="button"
                  onClick={() => void copyMcp()}
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                >
                  {copiedMcp ? (
                    <Check className="w-3.5 h-3.5 text-[var(--status-ok)]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedMcp ? 'Copied' : 'Copy JSON'}
                </button>
              }
            >
              <pre
                tabIndex={0}
                role="region"
                aria-label="MCP configuration JSON"
                className="p-4 text-xs font-mono leading-relaxed text-[var(--text-primary)] overflow-x-auto"
              >
                {mcpSnippet}
              </pre>
            </CodePanel>
            <div className="space-y-2 pt-1">
              <div className="text-xs font-medium text-[var(--text-muted)]">Available MCP tools ({MCP_TOOLS.length})</div>
              <div className="flex flex-wrap gap-1.5">
                {MCP_TOOLS.map((tool) => (
                  <Badge key={tool} tone="neutral" mono>
                    {tool}
                  </Badge>
                ))}
              </div>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title={
              <>
                <BookOpen className="w-4 h-4 text-[var(--text-muted)]" />
                <span>REST API Reference</span>
              </>
            }
            subtitle="Authenticated endpoints enforcing organization isolation and RBAC."
          />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] hairline-b">
                <tr>
                  <th className="py-2.5 px-5 font-medium w-20">Method</th>
                  <th className="py-2.5 px-4 font-medium">Endpoint</th>
                  <th className="py-2.5 px-5 font-medium">Description</th>
                </tr>
              </thead>
              <tbody>
                {API_ROUTES.map(([method, route, desc]) => (
                  <tr key={`${method}-${route}`} className="data-row">
                    <td className="py-2.5 px-5 whitespace-nowrap">
                      <Badge
                        tone={method === 'POST' ? 'ok' : method === 'WS' ? 'warn' : 'accent'}
                        mono
                      >
                        {method}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[var(--text-primary)] whitespace-nowrap">
                      {route}
                    </td>
                    <td className="py-2.5 px-5 text-[var(--text-secondary)]">{desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <CardHeader
            title={
              <>
                <ShieldCheck className="w-4 h-4 text-[var(--status-ok)]" />
                <span>Security &amp; Governance Model</span>
              </>
            }
            subtitle="Safety guarantees enforced server-side on every request."
          />
          <CardBody>
            <ul className="text-xs sm:text-sm text-[var(--text-secondary)] space-y-3">
              {[
                'Multi-tenant organization isolation enforced across every API route, WebSocket stream, and Firestore rule.',
                'Structured remediation command allowlist blocking shell chaining, piping, substitution, redirection, and unsafe flags.',
                'Proposal idempotency keys, UNKNOWN reversibility classification, explicit snapshot availability, and contextual rollback/roll-forward/investigate reasoning.',
                'Provider-native webhook HMAC-SHA256 verification (PagerDuty v3, Sentry, generic X-IC-Signature + X-IC-Timestamp) with replay protection.',
                'All remediation approvals require human identity verification and issue actor-bound single-use signed tokens; zero production commands are auto-executed.',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2.5 leading-relaxed">
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--status-ok)] shrink-0 mt-1" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
