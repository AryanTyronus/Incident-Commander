import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, CheckCircle2, Copy, RefreshCw, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import { api } from '../api/client';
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
  NoticeBanner,
  PageHeader,
  SkeletonRows,
  StatusIndicator,
  Textarea,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { RemediationProposal } from '../types/remediation';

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

export default function RemediationCentrePage() {
  const { me } = useAuth();
  const { toast } = useToast();
  const [proposals, setProposals] = useState<RemediationProposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingDecision, setPendingDecision] = useState<PendingDecision | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [issuedToken, setIssuedToken] = useState<IssuedTokenModal | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{ proposals: RemediationProposal[] }>('/api/remediations');
      setProposals(res.proposals);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load remediations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const confirmDecision = async () => {
    if (!pendingDecision) return;
    const { proposal, action } = pendingDecision;
    setBusyId(proposal.id);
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
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Failed to ${action} proposal.`;
      setError(msg);
      toast({ title: 'Decision failed', description: msg, tone: 'crit' });
    } finally {
      setBusyId(null);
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

  // Default-deny: only authenticated OWNER, ADMIN, or ENGINEER can approve/reject
  const canDecide = Boolean(me && ['OWNER', 'ADMIN', 'ENGINEER'].includes(me.role));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Remediation & Approvals"
        description="Safety-validated proposals requiring human sign-off. Approved decisions issue signed single-use tokens and never auto-execute."
      />

      {error && (
        <NoticeBanner tone="crit">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </Button>
          </div>
        </NoticeBanner>
      )}

      {loading ? (
        <Card>
          <SkeletonRows rows={4} />
        </Card>
      ) : error && proposals.length === 0 ? null : proposals.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ShieldCheck className="w-4 h-4" />}
            title="Approval queue is empty"
            description="Run RCA analysis inside an incident to generate safety-checked remediation proposals."
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {proposals.map((p) => {
            const blocked = p.safety_status === 'BLOCKED' || p.status === 'BLOCKED';
            const pending = p.status === 'PROPOSED' && !blocked;
            return (
              <Card key={p.id}>
                <CardHeader
                  title={p.title}
                  subtitle={
                    <span className="font-mono text-[11px]">
                      {p.type} · RISK {p.risk_level ?? 'MEDIUM'}
                      {p.incident_id && (
                        <>
                          {' · '}
                          <Link
                            to={`/incidents/${p.incident_id}`}
                            className="text-[var(--accent)] hover:underline"
                          >
                            {p.incident_title ?? p.incident_id.slice(0, 8)}
                          </Link>
                        </>
                      )}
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
                  <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{p.description}</p>
                  {p.commands.length > 0 && (
                    <CodePanel label="Command sequence" meta="allowlist checked">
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
                  {p.approval?.decision_reason && (
                    <div className="text-xs text-[var(--text-muted)]">
                      Decision note: <span className="text-[var(--text-secondary)]">{p.approval.decision_reason}</span>
                    </div>
                  )}
                  {pending && canDecide && (
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-4 hairline-t">
                      <span className="text-xs text-[var(--text-muted)]">
                        Human sign-off required · Signed approval never auto-executes
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={busyId === p.id}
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
                          disabled={busyId === p.id}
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
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDecision)}
        onClose={() => {
          if (!busyId) {
            setPendingDecision(null);
            setDecisionReason('');
          }
        }}
        onConfirm={() => void confirmDecision()}
        loading={Boolean(busyId)}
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
          <label htmlFor="decision-reason" className="text-xs font-medium text-[var(--text-primary)]">
            Reason (optional)
          </label>
          <Textarea
            id="decision-reason"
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
