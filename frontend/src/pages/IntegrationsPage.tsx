import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, RefreshCw, ShieldAlert } from 'lucide-react';
import { api } from '../api/client';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  copyToClipboard,
  Input,
  NoticeBanner,
  PageHeader,
  SkeletonRows,
  StatusIndicator,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { IntegrationInfo, IntegrationProvider } from '../types/saas';

const PROVIDER_META: Array<{
  provider: IntegrationProvider;
  name: string;
  targetLabel: string;
  targetPlaceholder: string;
  secretLabel: string;
  secretPlaceholder: string;
  note: string;
}> = [
  {
    provider: 'github',
    name: 'GitHub',
    targetLabel: 'Repository (owner/repo)',
    targetPlaceholder: 'acme/payment-service',
    secretLabel: 'Personal access token (read-only repo scope)',
    secretPlaceholder: 'ghp_…',
    note: 'Verified live via api.github.com/repos/{owner}/{repo}.',
  },
  {
    provider: 'sentry',
    name: 'Sentry',
    targetLabel: 'Organization slug',
    targetPlaceholder: 'acme-corp',
    secretLabel: 'Auth token',
    secretPlaceholder: 'sntrys_…',
    note: 'Verified live via Sentry organization API. Also accepts Sentry-Hook-Signature webhooks.',
  },
  {
    provider: 'slack',
    name: 'Slack',
    targetLabel: 'Channel label',
    targetPlaceholder: '#incidents',
    secretLabel: 'Incoming webhook URL (hooks.slack.com only)',
    secretPlaceholder: 'https://hooks.slack.com/services/…',
    note: 'SSRF-guarded outbound test POST to hooks.slack.com.',
  },
  {
    provider: 'pagerduty',
    name: 'PagerDuty',
    targetLabel: 'Service routing key / label',
    targetPlaceholder: 'production-payments',
    secretLabel: 'Webhook HMAC signing secret',
    secretPlaceholder: 'whsec_…',
    note: 'Remains VERIFICATION_REQUIRED until a signed /api/webhooks/pagerduty delivery is received.',
  },
  {
    provider: 'gitlab',
    name: 'GitLab',
    targetLabel: 'Project path',
    targetPlaceholder: 'acme/core-api',
    secretLabel: 'Read-only access token',
    secretPlaceholder: 'glpat-…',
    note: 'Verified live via gitlab.com/api/v4/projects/{project}.',
  },
  {
    provider: 'datadog',
    name: 'Datadog',
    targetLabel: 'Site / environment tag',
    targetPlaceholder: 'datadoghq.com',
    secretLabel: 'API key',
    secretPlaceholder: 'dd_…',
    note: 'Verified live via Datadog API validate endpoint.',
  },
];

export default function IntegrationsPage() {
  const { me } = useAuth();
  const { toast } = useToast();
  const [records, setRecords] = useState<Map<IntegrationProvider, IntegrationInfo>>(new Map());
  const [drafts, setDrafts] = useState<Record<string, { target: string; secret: string }>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const canManage = Boolean(me && (me.role === 'OWNER' || me.role === 'ADMIN'));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{ integrations: IntegrationInfo[] }>('/api/integrations');
      const map = new Map<IntegrationProvider, IntegrationInfo>();
      const nextDrafts: Record<string, { target: string; secret: string }> = {};
      for (const r of res.integrations) {
        map.set(r.provider, r);
        nextDrafts[r.provider] = { target: r.target, secret: '' };
      }
      setRecords(map);
      setDrafts((prev) => ({ ...nextDrafts, ...prev }));
      setFeedback(null);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to load integrations.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (provider: IntegrationProvider) => {
    setBusy(provider);
    setFeedback(null);
    try {
      const draft = drafts[provider] ?? { target: '', secret: '' };
      const res = await api.put<{ integration: IntegrationInfo; verified: boolean }>(
        `/api/integrations/${provider}`,
        { target: draft.target, secret: draft.secret || undefined },
      );
      setRecords((prev) => new Map(prev).set(provider, res.integration));
      setDrafts((prev) => ({ ...prev, [provider]: { target: res.integration.target, secret: '' } }));
      const text = res.verified
        ? `${provider} verified and saved.`
        : res.integration.last_error || `${provider} saved as ${res.integration.status}.`;
      setFeedback({ type: res.verified ? 'ok' : 'err', text });
      toast({
        title: res.verified ? 'Integration verified' : 'Integration saved',
        description: text,
        tone: res.verified ? 'ok' : 'warn',
      });
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Save failed.';
      setFeedback({ type: 'err', text });
      toast({ title: 'Save failed', description: text, tone: 'crit' });
    } finally {
      setBusy(null);
    }
  };

  const handleTest = async (provider: IntegrationProvider) => {
    setBusy(provider);
    setFeedback(null);
    try {
      const res = await api.post<{ integration: IntegrationInfo; verified: boolean }>(
        `/api/integrations/${provider}/test`,
      );
      setRecords((prev) => new Map(prev).set(provider, res.integration));
      const text = res.verified
        ? `${provider} live check passed.`
        : res.integration.last_error || `${provider} check returned ${res.integration.status}.`;
      setFeedback({ type: res.verified ? 'ok' : 'err', text });
      toast({
        title: res.verified ? 'Verification passed' : 'Verification failed',
        description: text,
        tone: res.verified ? 'ok' : 'crit',
      });
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Test failed.';
      setFeedback({ type: 'err', text });
      toast({ title: 'Test failed', description: text, tone: 'crit' });
    } finally {
      setBusy(null);
    }
  };

  const copyWebhook = async (provider: string) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const url = `${origin}/api/webhooks/${provider}?org_id=${me?.organization.id ?? ''}`;
    const ok = await copyToClipboard(url);
    if (ok) {
      setCopiedId(provider);
      toast({ title: 'Webhook URL copied', tone: 'ok' });
      window.setTimeout(() => setCopiedId(null), 1800);
    } else {
      toast({ title: 'Copy failed', description: 'Select and copy the URL manually.', tone: 'warn' });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Integrations"
        description="Configure external telemetry and notification adapters. Secrets are encrypted at rest and write-only; statuses reflect real live verification."
      />

      {!canManage && (
        <NoticeBanner tone="neutral" title="Read-only view">
          <span className="inline-flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            Only organization owners and admins can edit integration credentials.
          </span>
        </NoticeBanner>
      )}

      {feedback && (
        <NoticeBanner tone={feedback.type === 'ok' ? 'ok' : 'crit'}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{feedback.text}</span>
            {feedback.type === 'err' && (
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                <RefreshCw className="w-3.5 h-3.5" />
                Reload
              </Button>
            )}
          </div>
        </NoticeBanner>
      )}

      {loading ? (
        <Card>
          <SkeletonRows rows={6} />
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {PROVIDER_META.map((meta) => {
            const rec = records.get(meta.provider);
            const draft = drafts[meta.provider] ?? { target: rec?.target ?? '', secret: '' };
            const status = rec?.status ?? 'NOT_CONFIGURED';
            const hasWebhookEndpoint = meta.provider === 'pagerduty' || meta.provider === 'sentry';
            return (
              <Card key={meta.provider} className="flex flex-col">
                <CardHeader
                  title={meta.name}
                  subtitle={meta.note}
                  actions={<StatusIndicator status={status} />}
                />
                <CardBody className="flex-1 flex flex-col gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor={`int-target-${meta.provider}`}
                      className="text-xs font-medium text-[var(--text-secondary)]"
                    >
                      {meta.targetLabel}
                    </label>
                    <Input
                      id={`int-target-${meta.provider}`}
                      disabled={!canManage}
                      value={draft.target}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [meta.provider]: { ...draft, target: e.target.value },
                        }))
                      }
                      placeholder={meta.targetPlaceholder}
                      className="font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={`int-secret-${meta.provider}`}
                      className="text-xs font-medium text-[var(--text-secondary)]"
                    >
                      {meta.secretLabel}
                      {rec?.has_secret && rec.secret_last4 ? (
                        <span className="ml-1.5 font-mono text-[var(--text-muted)]">
                          (saved ····{rec.secret_last4})
                        </span>
                      ) : null}
                    </label>
                    <Input
                      id={`int-secret-${meta.provider}`}
                      type="password"
                      disabled={!canManage}
                      value={draft.secret}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [meta.provider]: { ...draft, secret: e.target.value },
                        }))
                      }
                      placeholder={meta.secretPlaceholder}
                      className="font-mono text-xs"
                    />
                  </div>

                  {hasWebhookEndpoint && me?.organization.id && (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-secondary)] px-3 py-2">
                      <span className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                        /api/webhooks/{meta.provider}?org_id={me.organization.id}
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyWebhook(meta.provider)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
                      >
                        {copiedId === meta.provider ? (
                          <Check className="w-3 h-3 text-[var(--status-ok)]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        Copy
                      </button>
                    </div>
                  )}

                  {rec?.last_error && (
                    <NoticeBanner tone="crit">{rec.last_error}</NoticeBanner>
                  )}

                  {canManage && (
                    <div className="mt-auto pt-3 hairline-t flex items-center justify-end gap-2">
                      {rec && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={busy === meta.provider}
                          onClick={() => void handleTest(meta.provider)}
                        >
                          <RefreshCw className={`w-3 h-3 ${busy === meta.provider ? 'animate-spin' : ''}`} />
                          Re-verify
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={busy === meta.provider}
                        onClick={() => void handleSave(meta.provider)}
                      >
                        {busy === meta.provider ? 'Verifying…' : 'Save & verify'}
                      </Button>
                    </div>
                  )}
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
