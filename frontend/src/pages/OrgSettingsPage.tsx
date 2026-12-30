import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, KeyRound, RefreshCw, Shield, X } from 'lucide-react';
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
  EmptyState,
  Input,
  NoticeBanner,
  PageHeader,
  SkeletonRows,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { AuditLogEntry } from '../types/saas';

export default function OrgSettingsPage() {
  const { me, refreshMe } = useAuth();
  const { toast } = useToast();
  const [name, setName] = useState(me?.organization.name ?? '');
  const [retentionDays, setRetentionDays] = useState(me?.organization.retention_days ?? 30);
  const [rotatedSecret, setRotatedSecret] = useState<string | null>(null);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canAdmin = Boolean(me && (me.role === 'OWNER' || me.role === 'ADMIN'));

  const loadAuditLogs = useCallback(async () => {
    if (!canAdmin) {
      setLogsLoading(false);
      return;
    }
    setLogsLoading(true);
    try {
      const res = await api.get<{ logs: AuditLogEntry[] }>('/api/audit-logs?limit=30');
      setAuditLogs(res.logs);
      setLogsError(null);
    } catch (err) {
      setAuditLogs([]);
      setLogsError(err instanceof Error ? err.message : 'Failed to load audit log.');
    } finally {
      setLogsLoading(false);
    }
  }, [canAdmin]);

  useEffect(() => {
    if (me?.organization) {
      setName(me.organization.name);
      setRetentionDays(me.organization.retention_days);
    }
    void loadAuditLogs();
  }, [me, loadAuditLogs]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      await api.patch('/api/orgs', { name: name.trim(), retention_days: Number(retentionDays) });
      await refreshMe();
      setMessage('Organization settings updated.');
      toast({ title: 'Settings saved', description: 'Organization preferences updated.', tone: 'ok' });
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Update failed.';
      setError(text);
      toast({ title: 'Update failed', description: text, tone: 'crit' });
    } finally {
      setSaving(false);
    }
  };

  const handleRotateSecret = async () => {
    setRotating(true);
    setError(null);
    try {
      const res = await api.post<{ webhook_secret: string; last4: string }>('/api/orgs/rotate-webhook-secret');
      setRotatedSecret(res.webhook_secret);
      setCopiedSecret(false);
      setConfirmRotate(false);
      await refreshMe();
      await loadAuditLogs();
      toast({
        title: 'Signing secret rotated',
        description: 'Copy the new secret now; it is displayed only once.',
        tone: 'warn',
      });
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Failed to rotate secret.';
      setError(text);
      toast({ title: 'Rotation failed', description: text, tone: 'crit' });
    } finally {
      setRotating(false);
    }
  };

  const copySecret = async () => {
    if (!rotatedSecret) return;
    const ok = await copyToClipboard(rotatedSecret);
    if (ok) {
      setCopiedSecret(true);
      toast({ title: 'Signing secret copied', tone: 'ok' });
    } else {
      toast({ title: 'Copy failed', description: 'Select and copy the secret manually.', tone: 'warn' });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organization Settings"
        description="Manage workspace identity, retention window, webhook HMAC signing secrets, and audit history."
      />

      {message && <NoticeBanner tone="ok">{message}</NoticeBanner>}
      {error && <NoticeBanner tone="crit">{error}</NoticeBanner>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader title="General" subtitle="Workspace identifier and retention policy." />
          <CardBody>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[var(--text-secondary)]">Organization ID</div>
                <div className="text-xs font-mono text-[var(--text-muted)] px-3 py-2 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-hairline)] select-all">
                  {me?.organization.id}
                </div>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="org-name" className="text-xs font-medium text-[var(--text-secondary)]">
                  Organization name
                </label>
                <Input
                  id="org-name"
                  disabled={!canAdmin}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="org-retention" className="text-xs font-medium text-[var(--text-secondary)]">
                  Retention policy (days)
                </label>
                <Input
                  id="org-retention"
                  type="number"
                  min={7}
                  max={3650}
                  disabled={!canAdmin}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(Number(e.target.value))}
                  className="font-mono tabular-nums"
                />
              </div>
              {canAdmin && (
                <div className="pt-3 hairline-t flex justify-end">
                  <Button type="submit" variant="primary" size="sm" disabled={saving}>
                    {saving ? 'Saving…' : 'Save changes'}
                  </Button>
                </div>
              )}
            </form>
          </CardBody>
        </Card>

        <Card className="flex flex-col">
          <CardHeader
            title={
              <>
                <KeyRound className="w-4 h-4 text-[var(--text-muted)]" />
                <span>Webhook Signing Secret</span>
              </>
            }
            subtitle="HMAC-SHA256 verification for incoming telemetry webhooks."
          />
          <CardBody className="flex-1 flex flex-col gap-4">
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Incoming PagerDuty (<code className="font-mono text-[var(--text-primary)]">X-PagerDuty-Signature</code>),
              Sentry (<code className="font-mono text-[var(--text-primary)]">Sentry-Hook-Signature</code>), and generic
              (<code className="font-mono text-[var(--text-primary)]">X-IC-Signature</code> +{' '}
              <code className="font-mono text-[var(--text-primary)]">X-IC-Timestamp</code>) webhooks verify against{' '}
              <code className="font-mono text-[var(--text-primary)]">?org_id={me?.organization.id}</code>.
            </p>
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <span>Active secret ends in</span>
              <Badge tone="neutral" mono>
                {me?.organization.webhook_secret_last4 ?? 'none'}
              </Badge>
            </div>
            {rotatedSecret && (
              <NoticeBanner tone="warn" title="Copy now — shown once only">
                <CodePanel
                  label="HMAC Secret"
                  className="mt-2"
                  actions={
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void copySecret()}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        {copiedSecret ? (
                          <Check className="w-3 h-3 text-[var(--status-ok)]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedSecret ? 'Copied' : 'Copy'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRotatedSecret(null);
                          setCopiedSecret(false);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        aria-label="Clear displayed secret"
                      >
                        <X className="w-3 h-3" />
                        Dismiss
                      </button>
                    </div>
                  }
                >
                  <pre className="p-2.5 text-xs font-mono break-all text-[var(--text-primary)] select-all">
                    {rotatedSecret}
                  </pre>
                </CodePanel>
              </NoticeBanner>
            )}
            {canAdmin && (
              <div className="mt-auto pt-3 hairline-t flex justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={rotating}
                  onClick={() => setConfirmRotate(true)}
                >
                  {rotating ? 'Rotating…' : 'Rotate signing secret'}
                </Button>
              </div>
            )}
          </CardBody>
        </Card>
      </div>

      {canAdmin && (
        <Card>
          <CardHeader
            title={
              <>
                <Shield className="w-4 h-4 text-[var(--text-muted)]" />
                <span>Audit Log</span>
                <Badge tone="neutral" mono>
                  {auditLogs.length}
                </Badge>
              </>
            }
            subtitle="Recent privileged actions recorded for this organization."
          />
          {logsError && (
            <div className="p-4">
              <NoticeBanner tone="crit">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span>{logsError}</span>
                  <Button variant="secondary" size="sm" onClick={() => void loadAuditLogs()}>
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry
                  </Button>
                </div>
              </NoticeBanner>
            </div>
          )}
          {logsLoading ? (
            <SkeletonRows rows={4} />
          ) : logsError && auditLogs.length === 0 ? null : auditLogs.length === 0 ? (
            <EmptyState
              icon={<Shield className="w-4 h-4" />}
              title="No audit events yet"
              description="Privileged changes, API key issuances, and approval decisions appear here."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] hairline-b">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Action</th>
                    <th className="py-2.5 px-3 font-medium">Actor</th>
                    <th className="py-2.5 px-3 font-medium">Resource</th>
                    <th className="py-2.5 px-5 font-medium text-right">Time</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="data-row">
                      <td className="py-2.5 px-5 font-mono text-[var(--text-primary)]">{log.action}</td>
                      <td className="py-2.5 px-3 text-[var(--text-secondary)]">{log.actor_email}</td>
                      <td className="py-2.5 px-3 font-mono text-[var(--text-muted)]">
                        {log.resource_type}/{log.resource_id.slice(0, 10)}
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono tabular-nums text-[var(--text-muted)] whitespace-nowrap">
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <ConfirmDialog
        open={confirmRotate}
        onClose={() => !rotating && setConfirmRotate(false)}
        onConfirm={() => void handleRotateSecret()}
        loading={rotating}
        tone="danger"
        title="Rotate webhook signing secret?"
        description="Immediately invalidates the previous secret. Update PagerDuty, Sentry, or webhook senders right after rotating."
        confirmLabel="Rotate secret"
      />
    </div>
  );
}
