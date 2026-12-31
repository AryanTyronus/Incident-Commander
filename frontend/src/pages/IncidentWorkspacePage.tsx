import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FileSearch,
  FileText,
  GitBranch,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import { AnimatedNumber, EASE_RESEND } from '../components/motion';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CodePanel,
  ConfirmDialog,
  copyToClipboard,
  Dialog,
  EmptyState,
  FormattedCodeBlock,
  getChartPalette,
  NoticeBanner,
  SeverityText,
  Skeleton,
  StatusIndicator,
  Tabs,
  Textarea,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import { useIncidentStream } from '../hooks/useIncidentStream';
import type { AgentRun } from '../types/agent';
import type { Evidence, Finding } from '../types/evidence';
import type { Incident } from '../types/incident';
import type { RCA } from '../types/rca';
import type { RemediationProposal } from '../types/remediation';

interface InvestigationResponse {
  stage: string;
  state: {
    active_runs: AgentRun[];
    completed_runs: AgentRun[];
    failed_runs: AgentRun[];
  };
}

interface ApproveResponse {
  message: string;
  approval_token?: string;
  approval_token_id?: string;
  approval_token_expires_at?: string;
}

interface PendingDecision {
  proposal: RemediationProposal;
  action: 'approve' | 'reject';
}

interface IssuedTokenModal {
  title: string;
  token: string;
  tokenId: string;
  expiresAt: string;
}

function formatDuration(start: string | null, end: string | null): string | null {
  if (!start || !end) return null;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(2)}s`;
}

function formatUtc(value: string | null | undefined): string {
  if (!value) return 'Unavailable';
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? `${new Date(ms).toISOString().replace('T', ' ').replace('.000Z', ' UTC')}` : 'Unavailable';
}

const AGENT_META = [
  { key: 'log_triage', label: 'Log Triage', icon: FileText },
  { key: 'git_forensics', label: 'Git Forensics', icon: GitBranch },
  { key: 'runbook', label: 'Runbook Retrieval', icon: BookOpen },
] as const;

const REOPENABLE_STATUSES = new Set(['RESOLVED', 'CLOSED', 'FAILED']);

export default function IncidentWorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const { me } = useAuth();
  const { theme } = useTheme();
  const { toast } = useToast();
  const reduced = useReducedMotion();
  const palette = getChartPalette(theme);
  const { events, connected, error: streamError } = useIncidentStream(id);

  const [incident, setIncident] = useState<Incident | null>(null);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [investigation, setInvestigation] = useState<InvestigationResponse | null>(null);
  const [rca, setRca] = useState<RCA | null>(null);
  const [proposals, setProposals] = useState<RemediationProposal[]>([]);
  const [activeTab, setActiveTab] = useState<'overview' | 'evidence' | 'rca' | 'remediation'>('overview');
  const [expandedEvidence, setExpandedEvidence] = useState<Record<string, boolean>>({});
  const [expandedEvents, setExpandedEvents] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingDecision, setPendingDecision] = useState<PendingDecision | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [confirmReopen, setConfirmReopen] = useState(false);
  const [issuedToken, setIssuedToken] = useState<IssuedTokenModal | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [lastSeenEventId, setLastSeenEventId] = useState<string | null>(null);

  const fetchAll = useCallback(async () => {
    if (!id) return;
    try {
      const inc = await api.get<Incident>(`/api/incidents/${id}`);
      setIncident(inc);
      const [evRes, fRes, remRes] = await Promise.all([
        api.get<{ evidence: Evidence[] }>(`/api/incidents/${id}/evidence`),
        api.get<{ findings: Finding[] }>(`/api/incidents/${id}/findings`),
        api.get<{ proposals: RemediationProposal[] }>(`/api/incidents/${id}/remediation`),
      ]);
      setEvidence(evRes.evidence);
      setFindings(fRes.findings);
      setProposals(remRes.proposals);
      setError(null);
      await api
        .get<InvestigationResponse>(`/api/incidents/${id}/investigation`)
        .then(setInvestigation)
        .catch(() => setInvestigation(null));
      await api
        .get<{ rca: RCA }>(`/api/incidents/${id}/rca`)
        .then((r) => setRca(r.rca))
        .catch(() => setRca(null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load incident.');
    }
  }, [id]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchAll();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchAll]);

  useEffect(() => {
    const last = events[events.length - 1];
    if (!last || last.id === lastSeenEventId) return;
    if (
      last.event_type === 'AGENT_COMPLETED' ||
      last.event_type === 'AGENT_FAILED' ||
      last.event_type === 'INVESTIGATION_COMPLETED' ||
      last.event_type === 'INVESTIGATION_FAILED' ||
      last.event_type === 'RCA_COMPLETED' ||
      last.event_type === 'INCIDENT_REOPENED' ||
      last.event_type === 'REMEDIATION_APPROVED' ||
      last.event_type === 'REMEDIATION_REJECTED'
    ) {
      const timer = window.setTimeout(() => {
        setLastSeenEventId(last.id);
        void fetchAll();
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [events, fetchAll, lastSeenEventId]);

  const handleInvestigate = async () => {
    if (!id) return;
    setBusy('investigate');
    setError(null);
    try {
      await api.post(`/api/incidents/${id}/investigate`);
      toast({ title: 'Investigation started', description: 'Live agent events are streaming now.', tone: 'info' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start investigation.';
      setError(msg);
      toast({ title: 'Could not start investigation', description: msg, tone: 'crit' });
    } finally {
      setBusy(null);
    }
  };

  const handleAnalyze = async () => {
    if (!id) return;
    setBusy('analyze');
    setError(null);
    try {
      const res = await api.post<{ rca: RCA; remediation_proposals: RemediationProposal[] }>(
        `/api/incidents/${id}/analyze`,
      );
      setRca(res.rca);
      setProposals(res.remediation_proposals);
      setActiveTab('rca');
      toast({
        title: 'RCA generated',
        description: `${Math.round(res.rca.confidence * 100)}% confidence · ${res.remediation_proposals.length} proposal(s)`,
        tone: 'ok',
      });
      await fetchAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to analyze RCA.';
      setError(msg);
      toast({ title: 'Analysis failed', description: msg, tone: 'crit' });
    } finally {
      setBusy(null);
    }
  };

  const handleReopen = async () => {
    if (!id) return;
    setBusy('reopen');
    setError(null);
    try {
      await api.post(`/api/incidents/${id}/reopen`);
      setConfirmReopen(false);
      toast({ title: 'Incident reopened', description: 'You can now run a new investigation.', tone: 'ok' });
      await fetchAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to reopen incident.';
      setError(msg);
      toast({ title: 'Reopen failed', description: msg, tone: 'crit' });
    } finally {
      setBusy(null);
    }
  };

  const confirmDecision = async () => {
    if (!pendingDecision) return;
    const { proposal, action } = pendingDecision;
    setBusy(proposal.id);
    setError(null);
    try {
      const trimmedReason = decisionReason.trim();
      const body = trimmedReason ? { reason: trimmedReason } : {};
      const res = await api.post<ApproveResponse>(`/api/remediations/${proposal.id}/${action}`, body);
      setPendingDecision(null);
      setDecisionReason('');
      if (action === 'approve' && res.approval_token) {
        setCopiedToken(false);
        setIssuedToken({
          title: proposal.title,
          token: res.approval_token,
          tokenId: res.approval_token_id ?? 'single-use',
          expiresAt: res.approval_token_expires_at ?? '',
        });
      }
      toast({
        title: action === 'approve' ? 'Remediation approved' : 'Remediation rejected',
        description: res.message,
        tone: action === 'approve' ? 'ok' : 'warn',
      });
      await fetchAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Failed to ${action} remediation.`;
      setError(msg);
      toast({ title: 'Decision failed', description: msg, tone: 'crit' });
    } finally {
      setBusy(null);
    }
  };

  const handleCopyToken = async () => {
    if (!issuedToken) return;
    const ok = await copyToClipboard(issuedToken.token);
    if (ok) {
      setCopiedToken(true);
      toast({ title: 'Approval token copied', tone: 'ok' });
    } else {
      toast({ title: 'Copy failed', description: 'Select and copy the token manually.', tone: 'warn' });
    }
  };

  const closeTokenModal = () => {
    setIssuedToken(null);
    setCopiedToken(false);
  };

  // Default-deny: require authenticated OWNER, ADMIN, or ENGINEER for state-changing actions
  const canMutate = Boolean(me && ['OWNER', 'ADMIN', 'ENGINEER'].includes(me.role));
  const canReopen = Boolean(canMutate && incident && REOPENABLE_STATUSES.has(incident.status));

  const allRuns = investigation
    ? [
        ...investigation.state.completed_runs,
        ...investigation.state.active_runs,
        ...investigation.state.failed_runs,
      ]
    : [];

  const breakdownData = rca?.confidence_breakdown
    ? [
        { name: 'Support', value: Number((rca.confidence_breakdown.support * 0.3).toFixed(3)), color: palette.ok },
        { name: 'Temporal', value: Number((rca.confidence_breakdown.temporal * 0.2).toFixed(3)), color: palette.accent },
        { name: 'Correl.', value: Number((rca.confidence_breakdown.correlation * 0.2).toFixed(3)), color: palette.accent },
        { name: 'Runbook', value: Number((rca.confidence_breakdown.documentation * 0.1).toFixed(3)), color: palette.ok },
        { name: 'Conflict', value: -Number((rca.confidence_breakdown.contradiction_penalty * 0.15).toFixed(3)), color: palette.crit },
        { name: 'Missing', value: -Number((rca.confidence_breakdown.missing_data_penalty * 0.1).toFixed(3)), color: palette.warn },
      ]
    : [];

  if (!incident) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-8 w-2/3" />
        {error ? (
          <NoticeBanner tone="crit">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{error}</span>
              <Button variant="secondary" size="sm" onClick={() => void fetchAll()}>
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </Button>
            </div>
          </NoticeBanner>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 pt-4">
            <Skeleton className="h-64 lg:col-span-2 rounded-xl" />
            <Skeleton className="h-64 rounded-xl" />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Investigation header */}
      <div className="space-y-4 pb-6 hairline-b">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/incidents"
            className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All incidents
          </Link>
          <span
            className="inline-flex items-center gap-1.5 text-xs font-mono"
            style={{
              color: connected
                ? 'var(--status-ok)'
                : streamError
                  ? 'var(--status-crit)'
                  : 'var(--status-warn)',
            }}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                connected
                  ? 'bg-[var(--status-ok)]'
                  : streamError
                    ? 'bg-[var(--status-crit)]'
                    : 'bg-[var(--status-warn)]'
              }`}
              aria-hidden="true"
            />
            {connected ? 'Live stream connected' : streamError ?? 'Reconnecting stream'}
          </span>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2.5 min-w-0">
            <h1 className="text-2xl sm:text-[26px] font-semibold tracking-tight text-[var(--text-primary)] leading-tight">
              {incident.title}
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[var(--text-secondary)]">
              <StatusIndicator status={incident.status} />
              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
              <SeverityText severity={incident.severity} />
              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
              <span className="font-mono">{incident.service}</span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
              <span className="font-mono">{incident.environment}</span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
              <span className="font-mono text-[var(--text-muted)]">{incident.id.slice(0, 8)}</span>
            </div>
          </div>

          {canMutate && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canReopen && (
                <Button
                  variant="secondary"
                  disabled={busy === 'reopen'}
                  onClick={() => setConfirmReopen(true)}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reopen incident
                </Button>
              )}
              <Button
                variant="secondary"
                disabled={busy === 'investigate'}
                onClick={() => void handleInvestigate()}
              >
                <Play className="w-3.5 h-3.5" />
                {busy === 'investigate' ? 'Starting…' : 'Start investigation'}
              </Button>
              <Button
                disabled={busy === 'analyze'}
                onClick={() => void handleAnalyze()}
              >
                <Sparkles className="w-3.5 h-3.5" />
                {busy === 'analyze' ? 'Analyzing…' : 'Analyze RCA'}
              </Button>
            </div>
          )}
        </div>
      </div>

      {error && (
        <NoticeBanner tone="crit">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <Button variant="secondary" size="sm" onClick={() => void fetchAll()}>
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </Button>
          </div>
        </NoticeBanner>
      )}

      {/* Animated workspace tabs */}
      <Tabs
        id="incident-workspace-tabs"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { key: 'overview', label: 'Investigation', count: allRuns.length, icon: <Activity className="w-3.5 h-3.5" /> },
          { key: 'evidence', label: 'Evidence', count: evidence.length, icon: <FileSearch className="w-3.5 h-3.5" /> },
          { key: 'rca', label: 'Root Cause', count: rca ? 1 : 0, icon: <Target className="w-3.5 h-3.5" /> },
          { key: 'remediation', label: 'Remediation', count: proposals.length, icon: <ShieldCheck className="w-3.5 h-3.5" /> },
        ]}
      />

      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          role="tabpanel"
          id={`incident-workspace-tabs-panel-${activeTab}`}
          aria-labelledby={`incident-workspace-tabs-tab-${activeTab}`}
          initial={reduced ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? undefined : { opacity: 0, y: -4 }}
          transition={{ duration: 0.2, ease: EASE_RESEND }}
        >
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 space-y-5">
                {/* Agent execution visualization */}
                <Card>
                  <CardHeader
                    title="Agent execution"
                    subtitle="Live status across the three forensic agents"
                    actions={<Badge mono>{investigation?.stage ?? 'NOT_STARTED'}</Badge>}
                  />
                  <div className="divide-y divide-[var(--border-muted)]">
                    {AGENT_META.map(({ key, label, icon: Icon }) => {
                      const run = allRuns.find((r) => r.agent_name === key);
                      const status = run?.status ?? 'WAITING';
                      const count = findings.filter((f) => f.agent_name === key).length;
                      const duration = formatDuration(run?.started_at ?? null, run?.completed_at ?? null);
                      const active = status === 'RUNNING' || status === 'PENDING';
                      return (
                        <div
                          key={key}
                          className={`px-5 py-3.5 flex items-center justify-between gap-4 transition-colors ${
                            active ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-8 h-8 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-inset)] flex items-center justify-center shrink-0">
                              <Icon
                                className="w-4 h-4"
                                style={{
                                  color:
                                    status === 'COMPLETED'
                                      ? 'var(--status-ok)'
                                      : status === 'FAILED'
                                        ? 'var(--status-crit)'
                                        : active
                                          ? 'var(--accent)'
                                          : 'var(--text-muted)',
                                }}
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium text-[var(--text-primary)]">{label}</div>
                              <div className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
                                {key} · {count} finding{count === 1 ? '' : 's'}
                                {duration ? ` · ${duration}` : ''}
                              </div>
                            </div>
                          </div>
                          <StatusIndicator status={status} />
                        </div>
                      );
                    })}
                  </div>
                </Card>

                {/* Findings */}
                <Card>
                  <CardHeader
                    title="Agent findings"
                    subtitle="Structured conclusions linked to immutable evidence IDs"
                    actions={
                      <span className="font-mono text-xs text-[var(--text-muted)] tabular-nums">
                        {findings.length}
                      </span>
                    }
                  />
                  {findings.length === 0 ? (
                    <EmptyState
                      icon={<Activity className="w-4 h-4" />}
                      title="No findings yet"
                      description="Start an investigation to execute log triage, git forensics, and runbook retrieval."
                    />
                  ) : (
                    <div className="divide-y divide-[var(--border-muted)]">
                      {findings.map((f) => (
                        <div key={f.id} className="px-5 py-4 space-y-2 hover:bg-[var(--bg-hover)] transition-colors">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2">
                              <Badge tone="accent" mono>{f.agent_name}</Badge>
                              <span className="font-mono text-[var(--text-muted)]">{f.finding_type}</span>
                            </div>
                            <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                              {Math.round(f.confidence * 100)}% confidence
                            </span>
                          </div>
                          <p className="text-[13px] text-[var(--text-primary)] leading-relaxed">{f.summary}</p>
                          <div className="text-[11px] font-mono text-[var(--text-muted)]">
                            {f.evidence_ids.length} linked evidence record{f.evidence_ids.length === 1 ? '' : 's'}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>

              {/* Right: Live investigation timeline */}
              <Card className="lg:col-span-5 flex flex-col">
                <CardHeader
                  title="Live timeline"
                  subtitle="Authenticated WebSocket event stream"
                  actions={
                    <span className="font-mono text-xs text-[var(--text-muted)] tabular-nums">
                      {events.length} events
                    </span>
                  }
                />
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Live investigation timeline"
                  className="max-h-[580px] overflow-y-auto p-5 focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                >
                  {events.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[var(--text-muted)] leading-relaxed">
                      Waiting for investigation events. Start an investigation to watch live progress here.
                    </div>
                  ) : (
                    <div className="relative space-y-4">
                      <div aria-hidden="true" className="absolute left-[11px] top-2 bottom-2 w-px bg-[var(--border-hairline)]" />
                      {events.map((ev) => {
                        const open = !!expandedEvents[ev.id];
                        const hasPayload = ev.payload && Object.keys(ev.payload).length > 0;
                        return (
                          <motion.div
                            key={ev.id}
                            initial={reduced ? false : { opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.2, ease: EASE_RESEND }}
                            className="relative pl-7"
                          >
                            <span
                              aria-hidden="true"
                              className="absolute left-[7px] top-1.5 w-[9px] h-[9px] rounded-full border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                            />
                            <button
                              type="button"
                              disabled={!hasPayload}
                              aria-expanded={hasPayload ? open : undefined}
                              onClick={() =>
                                hasPayload &&
                                setExpandedEvents((prev) => ({ ...prev, [ev.id]: !prev[ev.id] }))
                              }
                              className={`w-full text-left space-y-0.5 ${hasPayload ? 'cursor-pointer' : 'cursor-default'}`}
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-mono font-medium text-[var(--text-primary)] truncate flex items-center gap-1">
                                  {hasPayload &&
                                    (open ? (
                                      <ChevronDown className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                                    ) : (
                                      <ChevronRight className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                                    ))}
                                  <span className="truncate">{ev.event_type}</span>
                                </span>
                                <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums shrink-0">
                                  #{ev.sequence}
                                </span>
                              </div>
                              <div className="text-[11px] font-mono text-[var(--text-muted)]">
                                {ev.agent_name ? `${ev.agent_name} · ` : ''}
                                {new Date(ev.timestamp).toLocaleTimeString()}
                              </div>
                            </button>
                            <AnimatePresence>
                              {open && hasPayload && (
                                <motion.pre
                                  initial={{ opacity: 0, height: 0 }}
                                  animate={{ opacity: 1, height: 'auto' }}
                                  exit={{ opacity: 0, height: 0 }}
                                  transition={{ duration: 0.18 }}
                                  className="mt-2 code-panel rounded-md p-2.5 text-[11px] font-mono text-[var(--text-secondary)] overflow-x-auto"
                                >
                                  {JSON.stringify(ev.payload, null, 2)}
                                </motion.pre>
                              )}
                            </AnimatePresence>
                          </motion.div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </Card>
            </div>
          )}

          {activeTab === 'evidence' && (
            <div className="space-y-3">
              {evidence.length === 0 ? (
                <Card>
                  <EmptyState
                    icon={<FileSearch className="w-4 h-4" />}
                    title="No evidence attached"
                    description="Start an investigation or attach logs, stack traces, and commits when creating an incident."
                  />
                </Card>
              ) : (
                evidence.map((ev) => {
                  const isOpen = expandedEvidence[ev.id] ?? true;
                  return (
                    <CodePanel
                      key={ev.id}
                      label={ev.source_reference}
                      meta={`${ev.source_type} · ${ev.id.slice(0, 10)}${
                        ev.timestamp ? ` · ${new Date(ev.timestamp).toLocaleString()}` : ''
                      }`}
                      actions={
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() =>
                            setExpandedEvidence((prev) => ({ ...prev, [ev.id]: !isOpen }))
                          }
                          className="btn-ghost py-0.5 px-2 text-[11px]"
                        >
                          {isOpen ? 'Collapse' : 'Expand'}
                        </button>
                      }
                    >
                      {isOpen && <FormattedCodeBlock content={ev.content} sourceType={ev.source_type} />}
                    </CodePanel>
                  );
                })
              )}
            </div>
          )}

          {activeTab === 'rca' && (
            !rca ? (
              <Card>
                <EmptyState
                  icon={<Target className="w-4 h-4" />}
                  title="No RCA generated yet"
                  description="Run deterministic analysis to evaluate contradictions, compute weighted confidence, and generate proposals."
                  action={
                    canMutate ? (
                      <Button onClick={() => void handleAnalyze()} disabled={busy === 'analyze'}>
                        <Sparkles className="w-3.5 h-3.5" />
                        Run deterministic RCA
                      </Button>
                    ) : undefined
                  }
                />
              </Card>
            ) : (
              <div className="space-y-5">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  <Card className="lg:col-span-7">
                    <CardHeader
                      title="Primary root-cause hypothesis"
                      actions={
                        <Badge
                          tone={rca.confidence >= 0.7 ? 'ok' : rca.confidence >= 0.45 ? 'warn' : 'crit'}
                          mono
                        >
                          {rca.confidence_band}
                        </Badge>
                      }
                    />
                    <CardBody className="space-y-4">
                      <div className="flex items-baseline gap-3">
                        <span className="text-4xl font-semibold tracking-tight text-[var(--text-primary)]">
                          <AnimatedNumber value={Math.round(rca.confidence * 100)} suffix="%" />
                        </span>
                        <span className="text-xs text-[var(--text-muted)]">deterministic confidence</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[var(--bg-secondary)] overflow-hidden">
                        <motion.div
                          initial={reduced ? false : { width: 0 }}
                          animate={{ width: `${Math.round(rca.confidence * 100)}%` }}
                          transition={{ duration: 0.55, ease: EASE_RESEND }}
                          className="h-full rounded-full"
                          style={{
                            backgroundColor:
                              rca.confidence >= 0.7
                                ? 'var(--status-ok)'
                                : rca.confidence >= 0.45
                                  ? 'var(--status-warn)'
                                  : 'var(--status-crit)',
                          }}
                        />
                      </div>
                      <h2 className="text-base font-semibold text-[var(--text-primary)] pt-1">
                        {rca.primary_hypothesis.title}
                      </h2>
                      <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                        {rca.primary_hypothesis.explanation}
                      </p>
                      {rca.narrative_summary && <div className="mt-2 text-xs text-[var(--text-muted)]"><span className="font-medium text-[var(--text-primary)]">Narrative summary</span> · supplemental context; it does not change hypothesis confidence or evidence links.<p className="mt-1 text-[var(--text-secondary)]">{rca.narrative_summary}</p></div>}
                      <div className="mt-3 space-y-2 text-xs text-[var(--text-muted)]">
                        <div>Hypothesis confidence: <span className="font-mono text-[var(--text-primary)]">{Math.round(rca.primary_hypothesis.confidence * 100)}%</span> · {rca.primary_hypothesis.assessment ?? 'candidate'}</div>
                        {rca.primary_hypothesis.confidence_reasoning && <div>{rca.primary_hypothesis.confidence_reasoning}</div>}
                        <div>Supporting evidence: {rca.primary_hypothesis.supporting_evidence_ids?.length
                          ? rca.primary_hypothesis.supporting_evidence_ids.map((evidenceId) => <code key={evidenceId} className="mr-1 inline-block">{evidenceId}</code>)
                          : 'None attached'}</div>
                        <div>Contradicting evidence: {rca.primary_hypothesis.contradicting_evidence_ids?.length
                          ? rca.primary_hypothesis.contradicting_evidence_ids.map((evidenceId) => <code key={evidenceId} className="mr-1 inline-block">{evidenceId}</code>)
                          : 'None identified'}</div>
                      </div>
                      {rca.alternative_hypotheses.length > 0 && (
                        <div className="mt-4 border-t border-[var(--border-muted)] pt-3">
                          <h3 className="text-xs font-semibold text-[var(--text-primary)]">Alternative hypotheses</h3>
                          {rca.alternative_hypotheses.map((hypothesis) => (
                            <div key={hypothesis.id} className="mt-2 rounded-md border border-[var(--border-muted)] p-3">
                              <div className="text-xs font-medium text-[var(--text-primary)]">{hypothesis.title} · {Math.round(hypothesis.confidence * 100)}%</div>
                              <p className="mt-1 text-xs text-[var(--text-secondary)]">{hypothesis.explanation}</p>
                              <div className="mt-1 text-[11px] text-[var(--text-muted)]">Evidence: {hypothesis.supporting_evidence_ids?.length ? hypothesis.supporting_evidence_ids.join(', ') : 'None attached'}</div>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="mt-4 border-t border-[var(--border-muted)] pt-3">
                        <h3 className="text-xs font-semibold text-[var(--text-primary)]">Ruled-out hypotheses</h3>
                        {rca.ruled_out_hypotheses?.length ? rca.ruled_out_hypotheses.map((hypothesis) => (
                          <div key={hypothesis.id} className="mt-2 text-xs text-[var(--text-secondary)]">
                            <span className="font-medium">{hypothesis.description}</span> — {hypothesis.reason_for_exclusion} Evidence: {hypothesis.evidence_evaluated_ids.join(', ') || 'None'}.
                          </div>
                        )) : <p className="mt-1 text-xs text-[var(--text-muted)]">No hypotheses were ruled out. {rca.hypothesis_assessment_note ?? 'Insufficient evidence to exclude a candidate.'}</p>}
                      </div>
                      {rca.timeline && (
                        <div className="mt-4 border-t border-[var(--border-muted)] pt-3">
                          <h3 className="text-xs font-semibold text-[var(--text-primary)]">Deployment-to-error timeline (UTC)</h3>
                          <div className="mt-2 grid grid-cols-1 gap-1 text-xs text-[var(--text-secondary)] sm:grid-cols-2">
                            <div>First error: <span className="font-mono">{formatUtc(rca.timeline.first_error_at)}</span></div>
                            <div>First error spike: <span className="font-mono">{formatUtc(rca.timeline.first_error_spike_at)}</span></div>
                            <div>Investigation started: <span className="font-mono">{formatUtc(rca.timeline.investigation_started_at)}</span></div>
                            <div>Deployment-to-first-error gap: <span className="font-mono">{rca.timeline.deployment_to_first_error_gap_display}</span></div>
                          </div>
                          {rca.timeline.deployments.length > 0 ? rca.timeline.deployments.map((deployment, index) => (
                            <div key={`${deployment.deployment_id ?? deployment.version ?? 'deployment'}-${index}`} className="mt-2 text-xs text-[var(--text-muted)]">
                              Deployment {deployment.deployment_id ?? deployment.version ?? `#${index + 1}`}: started {formatUtc(deployment.started_at)}; completed {formatUtc(deployment.completed_at)}{deployment.subsequent_to_first_error ? ' · after first observed error' : ''}
                            </div>
                          )) : <p className="mt-2 text-xs text-[var(--text-muted)]">No deployment timestamps found in the attached logs.</p>}
                        </div>
                      )}
                    </CardBody>
                  </Card>

                  <Card className="lg:col-span-5">
                    <CardHeader title="Confidence breakdown" subtitle="Weighted factors vs penalties" />
                    <CardBody>
                      <div className="h-52">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={breakdownData} margin={{ top: 8, right: 6, left: -24, bottom: 0 }}>
                            <CartesianGrid stroke={palette.grid} vertical={false} />
                            <ReferenceLine y={0} stroke={palette.axis} />
                            <XAxis
                              dataKey="name"
                              tick={{ fontSize: 10, fill: palette.axis, fontFamily: 'JetBrains Mono, monospace' }}
                              axisLine={{ stroke: palette.grid }}
                              tickLine={false}
                            />
                            <YAxis
                              tick={{ fontSize: 10, fill: palette.axis, fontFamily: 'JetBrains Mono, monospace' }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip
                              cursor={{ fill: 'var(--bg-hover)' }}
                              contentStyle={{
                                backgroundColor: palette.tooltipBg,
                                border: `1px solid ${palette.tooltipBorder}`,
                                borderRadius: 8,
                                fontSize: 12,
                                color: palette.tooltipText,
                                fontFamily: 'JetBrains Mono, monospace',
                              }}
                            />
                            <Bar dataKey="value" radius={[3, 3, 0, 0]} maxBarSize={32}>
                              {breakdownData.map((d) => (
                                <Cell key={d.name} fill={d.color} />
                              ))}
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </CardBody>
                  </Card>
                </div>

                {rca.contradictions && rca.contradictions.length > 0 && (
                  <Card>
                    <CardHeader
                      title={
                        <>
                          <AlertTriangle className="w-4 h-4 text-[var(--status-warn)]" />
                          <span>Detected contradictions</span>
                        </>
                      }
                      actions={<Badge tone="warn" mono>{rca.contradictions.length}</Badge>}
                    />
                    <div className="divide-y divide-[var(--border-muted)]">
                      {rca.contradictions.map((c, idx) => (
                        <div key={idx} className="px-5 py-3.5 flex items-start gap-3 text-xs">
                          <Badge tone="warn" mono>{c.severity}</Badge>
                          <span className="text-[var(--text-primary)] leading-relaxed">{c.description}</span>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <Card>
                    <CardHeader
                      title={
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--status-ok)]" />
                          <span>Observed facts</span>
                        </>
                      }
                    />
                    <CardBody>
                      <ul className="space-y-2 text-xs text-[var(--text-secondary)] list-disc pl-4 leading-relaxed">
                        {rca.observed_facts.map((f, i) => <li key={i}>{f}</li>)}
                      </ul>
                    </CardBody>
                  </Card>
                  <Card>
                    <CardHeader
                      title={
                        <>
                          <Clock className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>Inferred facts</span>
                        </>
                      }
                    />
                    <CardBody>
                      <ul className="space-y-2 text-xs text-[var(--text-secondary)] list-disc pl-4 leading-relaxed">
                        {rca.inferred_facts.map((f, i) => <li key={i}>{f}</li>)}
                      </ul>
                    </CardBody>
                  </Card>
                  <Card>
                    <CardHeader
                      title={
                        <>
                          <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-warn)]" />
                          <span>Uncertainties</span>
                        </>
                      }
                    />
                    <CardBody>
                      <ul className="space-y-2 text-xs text-[var(--text-secondary)] list-disc pl-4 leading-relaxed">
                        {rca.uncertainties.map((f, i) => <li key={i}>{f}</li>)}
                      </ul>
                    </CardBody>
                  </Card>
                </div>
              </div>
            )
          )}

          {activeTab === 'remediation' && (
            <div className="space-y-4">
              {proposals.length === 0 ? (
                <Card>
                  <EmptyState
                    icon={<ShieldCheck className="w-4 h-4" />}
                    title="No remediation proposals yet"
                    description="Run RCA analysis to generate safety-validated remediation proposals."
                  />
                </Card>
              ) : (
                proposals.map((p) => {
                  const blocked = p.safety_status === 'BLOCKED' || p.status === 'BLOCKED';
                  const pending = p.status === 'PROPOSED' && !blocked;
                  return (
                    <Card key={p.id}>
                      <CardHeader
                        title={p.title}
                        subtitle={
                          <span className="font-mono text-[11px]">
                            {p.type} · RISK {p.risk_level ?? 'MEDIUM'}
                          </span>
                        }
                        actions={
                          <div className="flex items-center gap-3">
                            <StatusIndicator status={p.status} />
                            {blocked ? (
                              <Badge tone="crit">
                                <ShieldAlert className="w-3 h-3" />
                                Blocked
                              </Badge>
                            ) : (
                              <Badge tone="ok">
                                <ShieldCheck className="w-3 h-3" />
                                Allowlisted
                              </Badge>
                            )}
                          </div>
                        }
                      />
                      <CardBody className="space-y-4">
                        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                          {p.description}
                        </p>

                        <div className="grid gap-3 rounded-lg border border-[var(--border-muted)] bg-[var(--bg-secondary)] p-3 text-xs sm:grid-cols-2">
                          <div><span className="text-[var(--text-muted)]">Reversibility</span><div className="font-medium text-[var(--text-primary)]">{p.reversibility ?? 'UNKNOWN'} · human approval required</div></div>
                          <div><span className="text-[var(--text-muted)]">Required approval</span><div className="font-medium text-[var(--text-primary)]">{p.required_approval_level ?? 'ENGINEER'}</div></div>
                          <div className="sm:col-span-2"><span className="text-[var(--text-muted)]">Preferred strategy</span><div className="font-medium text-[var(--text-primary)]">{p.strategy_assessment?.preferred ?? 'Not assessed'} · {p.strategy_assessment?.rationale ?? 'No strategy assessment is available.'}</div></div>
                          {p.strategy_assessment && <>
                            <div className="sm:col-span-2 text-[var(--text-secondary)]">Severity {p.strategy_assessment.incident_severity}: {p.strategy_assessment.severity_consideration}<br />Suspected cause: {p.strategy_assessment.suspected_cause}<br />Deployment history: {p.strategy_assessment.deployment_history_available ? 'available in attached evidence' : 'unavailable'} · Known-good previous state: {p.strategy_assessment.known_good_previous_state_available ? 'marked verified in attached evidence' : 'unavailable'}<br />Compatibility: {p.strategy_assessment.compatibility_risk}<br />Database migration impact: {p.strategy_assessment.database_migration_impact}</div>
                            <div><span className="text-[var(--text-muted)]">Rollback impact</span><p className="mt-1 text-[var(--text-secondary)]">{p.strategy_assessment.rollback_impact}</p></div>
                            <div><span className="text-[var(--text-muted)]">Roll-forward impact</span><p className="mt-1 text-[var(--text-secondary)]">{p.strategy_assessment.roll_forward_impact}</p></div>
                            <div><span className="text-[var(--text-muted)]">Rollback considerations</span><ul className="mt-1 list-disc pl-4 text-[var(--text-secondary)]">{p.strategy_assessment.rollback_considerations.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
                            <div><span className="text-[var(--text-muted)]">Roll-forward considerations</span><ul className="mt-1 list-disc pl-4 text-[var(--text-secondary)]">{p.strategy_assessment.roll_forward_considerations.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
                          </>}
                        </div>
                        {p.snapshot_requirements && p.snapshot_requirements.length > 0 && (
                          <div className="text-xs text-[var(--text-secondary)]">
                            <div className="mb-1 font-medium text-[var(--text-primary)]">Pre-change snapshots</div>
                            <ul className="list-disc space-y-1 pl-4">
                              {p.snapshot_requirements.map((snapshot, index) => <li key={`${snapshot.type}-${index}`}>{snapshot.type}: {snapshot.status}{snapshot.reference ? ` (${snapshot.reference})` : snapshot.status === 'UNAVAILABLE' ? ' — no verified snapshot reference is available' : ''}</li>)}
                            </ul>
                          </div>
                        )}
                        {p.preconditions && p.preconditions.length > 0 && (
                          <div className="text-xs text-[var(--text-secondary)]">
                            <div className="mb-1 font-medium text-[var(--text-primary)]">Preconditions</div>
                            <ul className="list-disc space-y-1 pl-4">{p.preconditions.map((condition, index) => <li key={index}>{condition}</li>)}</ul>
                          </div>
                        )}

                        {p.commands.length > 0 && (
                          <CodePanel label="Proposed command(s)" meta="validated against allowlist">
                            <pre
                              tabIndex={0}
                              role="region"
                              aria-label={`Commands for ${p.title}`}
                              className="p-3.5 text-xs font-mono text-[var(--text-primary)] leading-relaxed overflow-x-auto focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                            >
                              {p.commands.join('\n')}
                            </pre>
                          </CodePanel>
                        )}
                        {p.verification && (
                          <div className="space-y-2 text-xs">
                            {p.verification.commands.length > 0 && (
                              <CodePanel label="Verification command(s)" meta="review and run manually">
                                <pre className="p-3.5 text-xs font-mono text-[var(--text-primary)] leading-relaxed overflow-x-auto">{p.verification.commands.join('\n')}</pre>
                              </CodePanel>
                            )}
                            <div className="text-[var(--text-secondary)]"><span className="font-medium text-[var(--text-primary)]">Expected result:</span> {p.verification.expected_result}</div>
                            {p.verification.unavailable_context.length > 0 && <div className="text-[var(--text-muted)]">Context unavailable: {p.verification.unavailable_context.join(' ')}</div>}
                          </div>
                        )}

                        {p.patch_summary && (
                          <CodePanel label="Patch summary" meta="diff preview">
                            <FormattedCodeBlock content={p.patch_summary} sourceType="GIT_DIFF" />
                          </CodePanel>
                        )}

                        {p.safety_reasons && p.safety_reasons.length > 0 && (
                          <NoticeBanner tone={blocked ? 'crit' : 'warn'} title="Safety gate notes">
                            <ul className="list-disc pl-4 space-y-0.5">
                              {p.safety_reasons.map((r, i) => <li key={i}>{r}</li>)}
                            </ul>
                          </NoticeBanner>
                        )}

                        {p.approval?.decision_reason && (
                          <div className="text-xs text-[var(--text-muted)]">
                            Decision note:{' '}
                            <span className="text-[var(--text-secondary)]">{p.approval.decision_reason}</span>
                          </div>
                        )}

                        {pending && canMutate && (
                          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 hairline-t">
                            <span className="text-xs text-[var(--text-muted)]">
                              Signed as <span className="font-mono text-[var(--text-primary)]">{me?.user.email}</span> · Never auto-executes in production
                            </span>
                            <div className="flex items-center gap-2">
                              <Button
                                variant="danger"
                                size="sm"
                                disabled={busy === p.id}
                                onClick={() => {
                                  setDecisionReason('');
                                  setPendingDecision({ proposal: p, action: 'reject' });
                                }}
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Reject
                              </Button>
                              <Button
                                variant="success"
                                size="sm"
                                disabled={busy === p.id}
                                onClick={() => {
                                  setDecisionReason('');
                                  setPendingDecision({ proposal: p, action: 'approve' });
                                }}
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Approve decision
                              </Button>
                            </div>
                          </div>
                        )}
                      </CardBody>
                    </Card>
                  );
                })
              )}
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      <ConfirmDialog
        open={confirmReopen}
        onClose={() => !busy && setConfirmReopen(false)}
        onConfirm={() => void handleReopen()}
        loading={busy === 'reopen'}
        tone="primary"
        title="Reopen incident?"
        description="Moves this incident back to active triage so forensic agents can run again."
        confirmLabel="Reopen incident"
      />

      <ConfirmDialog
        open={Boolean(pendingDecision)}
        onClose={() => {
          if (!busy) {
            setPendingDecision(null);
            setDecisionReason('');
          }
        }}
        onConfirm={() => void confirmDecision()}
        loading={Boolean(busy)}
        tone={pendingDecision?.action === 'approve' ? 'success' : 'danger'}
        title={
          pendingDecision?.action === 'approve'
            ? 'Approve remediation decision?'
            : 'Reject remediation proposal?'
        }
        description={
          pendingDecision?.action === 'approve'
            ? `Records signed approval for "${pendingDecision.proposal.title}" and issues a single-use token. No commands are executed by Incident Commander.`
            : `Marks "${pendingDecision?.proposal.title ?? ''}" as rejected in the audit log.`
        }
        confirmLabel={pendingDecision?.action === 'approve' ? 'Confirm approval' : 'Confirm rejection'}
      >
        <div className="space-y-1.5">
          <label htmlFor="ws-decision-reason" className="text-xs font-medium text-[var(--text-primary)]">
            Reason (optional)
          </label>
          <Textarea
            id="ws-decision-reason"
            rows={2}
            value={decisionReason}
            onChange={(e) => setDecisionReason(e.target.value)}
            placeholder="Record brief context for the audit log…"
          />
        </div>
      </ConfirmDialog>

      <Dialog
        open={Boolean(issuedToken)}
        onClose={closeTokenModal}
        title="Single-use approval token"
        description="Shown once only. Store or pass to your authorized runner now — only a SHA-256 hash is persisted on the server."
      >
        {issuedToken && (
          <div className="space-y-4">
            <div className="text-xs text-[var(--text-secondary)]">
              Proposal: <span className="font-medium text-[var(--text-primary)]">{issuedToken.title}</span>
            </div>
            <CodePanel
              label={`Token ID · ${issuedToken.tokenId}`}
              meta={issuedToken.expiresAt ? `Expires ${new Date(issuedToken.expiresAt).toLocaleString()}` : 'single-use'}
              actions={
                <Button variant="ghost" size="sm" onClick={() => void handleCopyToken()}>
                  {copiedToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedToken ? 'Copied' : 'Copy'}
                </Button>
              }
            >
              <pre
                tabIndex={0}
                role="region"
                aria-label="Single-use approval token"
                className="p-3.5 text-xs font-mono text-[var(--text-primary)] break-all whitespace-pre-wrap select-all"
              >
                {issuedToken.token}
              </pre>
            </CodePanel>
            <NoticeBanner tone="warn">
              Incident Commander never executes commands automatically. This token authorizes external verification only.
            </NoticeBanner>
            <div className="flex justify-end pt-2 hairline-t">
              <Button onClick={closeTokenModal}>Done</Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
