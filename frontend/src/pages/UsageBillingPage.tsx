import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, Key, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { api } from '../api/client';
import { AnimatedNumber } from '../components/motion';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CodePanel,
  ConfirmDialog,
  copyToClipboard,
  Input,
  NoticeBanner,
  PageHeader,
  Select,
  SkeletonRows,
  StatusIndicator,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { ApiKeyInfo, BillingStatus, PlanEntitlement, QuotaStatus, UsageLedger } from '../types/saas';

interface UsageResponse {
  plan: string;
  entitlement: PlanEntitlement;
  usage: UsageLedger;
  quota: QuotaStatus;
}

export default function UsageBillingPage() {
  const { me } = useAuth();
  const { toast } = useToast();
  const [usageData, setUsageData] = useState<UsageResponse | null>(null);
  const [billing, setBilling] = useState<BillingStatus | null>(null);
  const [plans, setPlans] = useState<PlanEntitlement[]>([]);
  const [keys, setKeys] = useState<ApiKeyInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [creatingKey, setCreatingKey] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [pendingRevoke, setPendingRevoke] = useState<ApiKeyInfo | null>(null);
  const [newKeyLabel, setNewKeyLabel] = useState('');
  const [newKeyRole, setNewKeyRole] = useState<'VIEWER' | 'ENGINEER' | 'ADMIN'>('ENGINEER');
  const [issuedRawKey, setIssuedRawKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canAdmin = Boolean(me && (me.role === 'OWNER' || me.role === 'ADMIN'));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [u, plansRes, billingRes] = await Promise.all([
        api.get<UsageResponse>('/api/usage'),
        fetch('/api/plans').then(async (r) => {
          if (!r.ok) throw new Error(`Failed to load plans (HTTP ${r.status}).`);
          return r.json() as Promise<{ plans: PlanEntitlement[] }>;
        }),
        fetch('/api/billing/status').then(async (r) => {
          if (!r.ok) throw new Error(`Failed to load billing status (HTTP ${r.status}).`);
          return r.json() as Promise<BillingStatus>;
        }),
      ]);
      setUsageData(u);
      setPlans(plansRes.plans);
      setBilling(billingRes);
      if (canAdmin) {
        const k = await api.get<{ api_keys: ApiKeyInfo[] }>('/api/api-keys');
        setKeys(k.api_keys);
      } else {
        setKeys([]);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load usage.');
    } finally {
      setLoading(false);
    }
  }, [canAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateKey = async (e: FormEvent) => {
    e.preventDefault();
    setCreatingKey(true);
    setError(null);
    try {
      const res = await api.post<{ api_key: ApiKeyInfo; raw_key: string }>('/api/api-keys', {
        label: newKeyLabel.trim(),
        role: newKeyRole,
      });
      setIssuedRawKey(res.raw_key);
      setCopiedKey(false);
      setNewKeyLabel('');
      toast({
        title: 'API key issued',
        description: 'Copy it now — it cannot be retrieved again.',
        tone: 'warn',
      });
      await load();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Failed to issue API key.';
      setError(text);
      toast({ title: 'Key creation failed', description: text, tone: 'crit' });
    } finally {
      setCreatingKey(false);
    }
  };

  const confirmRevoke = async () => {
    if (!pendingRevoke) return;
    setRevoking(true);
    setError(null);
    try {
      await api.delete(`/api/api-keys/${pendingRevoke.id}`);
      toast({ title: 'API key revoked', description: pendingRevoke.label, tone: 'neutral' });
      setPendingRevoke(null);
      await load();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Failed to revoke key.';
      setError(text);
      toast({ title: 'Revoke failed', description: text, tone: 'crit' });
    } finally {
      setRevoking(false);
    }
  };

  const copyRawKey = async () => {
    if (!issuedRawKey) return;
    const ok = await copyToClipboard(issuedRawKey);
    if (ok) {
      setCopiedKey(true);
      toast({ title: 'API key copied', tone: 'ok' });
    } else {
      toast({ title: 'Copy failed', description: 'Select and copy the API key manually.', tone: 'warn' });
    }
  };

  const percentUsed = Math.min(100, usageData?.quota.percent_used ?? 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Usage, Billing & API Keys"
        description="Real monthly consumption counters and scoped API keys for the MCP server and Agent Skill."
      />

      {billing && !billing.configured && (
        <NoticeBanner tone="warn" title="Billing provider not configured">
          {billing.message}
        </NoticeBanner>
      )}
      {usageData?.quota.warning && <NoticeBanner tone="warn">{usageData.quota.warning}</NoticeBanner>}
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

      {/* Metered Usage */}
      <Card>
        <CardHeader
          title={
            <>
              <span>Monthly consumption</span>
              <Badge tone="accent" mono>
                {usageData?.plan ?? 'FREE'}
              </Badge>
            </>
          }
          subtitle={`Period ${usageData?.usage.period ?? '—'} · ${
            billing?.configured ? 'Stripe billing connected' : 'No automated billing active'
          }`}
        />
        {loading ? (
          <SkeletonRows rows={2} />
        ) : (
          <CardBody className="space-y-6">
            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="font-medium text-[var(--text-secondary)]">Monthly investigations</span>
                <span className="font-mono tabular-nums text-[var(--text-primary)]">
                  <AnimatedNumber value={usageData?.usage.investigations_run ?? 0} /> /{' '}
                  {usageData?.quota.limit ?? 20}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--bg-secondary)] border border-[var(--border-hairline)] overflow-hidden">
                <div
                  className="h-full transition-all duration-500"
                  style={{
                    width: `${percentUsed}%`,
                    backgroundColor:
                      percentUsed >= 90
                        ? 'var(--status-crit)'
                        : percentUsed >= 75
                          ? 'var(--status-warn)'
                          : 'var(--accent)',
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 pt-5 hairline-t">
              <div>
                <div className="text-xs text-[var(--text-muted)]">Tool calls</div>
                <div className="text-2xl font-semibold font-mono tabular-nums text-[var(--text-primary)] mt-1">
                  <AnimatedNumber value={usageData?.usage.tool_calls ?? 0} />
                </div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-muted)]">Search requests</div>
                <div className="text-2xl font-semibold font-mono tabular-nums text-[var(--text-primary)] mt-1">
                  <AnimatedNumber value={usageData?.usage.search_requests ?? 0} />
                </div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-muted)]">Inference tokens</div>
                <div className="text-2xl font-semibold font-mono tabular-nums text-[var(--text-primary)] mt-1">
                  <AnimatedNumber value={usageData?.usage.inference_tokens ?? 0} />
                </div>
              </div>
              <div>
                <div className="text-xs text-[var(--text-muted)]">Evidence bytes</div>
                <div className="text-2xl font-semibold font-mono tabular-nums text-[var(--text-primary)] mt-1">
                  <AnimatedNumber value={usageData?.usage.storage_bytes ?? 0} />
                </div>
              </div>
            </div>
          </CardBody>
        )}
      </Card>

      {/* API Keys for MCP */}
      {canAdmin && (
        <Card>
          <CardHeader
            title={
              <>
                <Key className="w-4 h-4 text-[var(--text-muted)]" />
                <span>Agent Skill &amp; MCP API Keys</span>
              </>
            }
            subtitle="Keys are hashed with SHA-256 on the server and scoped strictly to your organization."
          />
          <CardBody className="space-y-5">
            <form onSubmit={(e) => void handleCreateKey(e)} className="flex flex-wrap gap-3 items-end">
              <div className="flex-1 min-w-[200px] space-y-1.5">
                <label htmlFor="key-label" className="text-xs font-medium text-[var(--text-secondary)]">
                  Key label
                </label>
                <Input
                  id="key-label"
                  required
                  value={newKeyLabel}
                  onChange={(e) => setNewKeyLabel(e.target.value)}
                  placeholder="Claude Code CLI"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="key-role" className="text-xs font-medium text-[var(--text-secondary)]">
                  Role scope
                </label>
                <Select
                  id="key-role"
                  value={newKeyRole}
                  onChange={(e) => setNewKeyRole(e.target.value as 'VIEWER' | 'ENGINEER' | 'ADMIN')}
                  className="w-auto font-mono text-xs"
                >
                  <option value="VIEWER">VIEWER (read-only)</option>
                  <option value="ENGINEER">ENGINEER</option>
                  <option value="ADMIN">ADMIN</option>
                </Select>
              </div>
              <Button type="submit" variant="primary" disabled={creatingKey}>
                <Plus className="w-3.5 h-3.5" />
                {creatingKey ? 'Issuing…' : 'Issue key'}
              </Button>
            </form>

            {issuedRawKey && (
              <NoticeBanner tone="warn" title="Copy this API key now — it will never be displayed again">
                <CodePanel
                  label="Raw API Key"
                  className="mt-2"
                  actions={
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void copyRawKey()}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        {copiedKey ? (
                          <Check className="w-3 h-3 text-[var(--status-ok)]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedKey ? 'Copied' : 'Copy'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIssuedRawKey(null);
                          setCopiedKey(false);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        aria-label="Dismiss displayed API key"
                      >
                        <X className="w-3 h-3" />
                        Dismiss
                      </button>
                    </div>
                  }
                >
                  <pre className="p-2.5 text-xs font-mono break-all text-[var(--text-primary)] select-all">
                    {issuedRawKey}
                  </pre>
                </CodePanel>
              </NoticeBanner>
            )}

            {keys.length > 0 && (
              <div className="overflow-x-auto border border-[var(--border-hairline)] rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] hairline-b">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Label</th>
                      <th className="py-2.5 px-3 font-medium">Prefix</th>
                      <th className="py-2.5 px-3 font-medium">Role</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      <th className="py-2.5 px-4 font-medium text-right">Revoke</th>
                    </tr>
                  </thead>
                  <tbody>
                    {keys.map((k) => (
                      <tr key={k.id} className="data-row">
                        <td className="py-2.5 px-4 font-medium text-[var(--text-primary)]">{k.label}</td>
                        <td className="py-2.5 px-3 font-mono text-[var(--text-muted)]">{k.prefix}…</td>
                        <td className="py-2.5 px-3">
                          <Badge tone="neutral" mono>
                            {k.role}
                          </Badge>
                        </td>
                        <td className="py-2.5 px-3">
                          <StatusIndicator status={k.revoked_at ? 'REVOKED' : 'ACTIVE'} />
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {!k.revoked_at && (
                            <button
                              type="button"
                              onClick={() => setPendingRevoke(k)}
                              className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--status-crit)] hover:bg-[var(--status-crit-bg)] cursor-pointer transition-colors"
                              aria-label={`Revoke ${k.label}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {/* Plan Comparison */}
      <div className="space-y-3">
        <h2 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider">Plans</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {plans.map((p) => {
            const isCurrent = usageData?.plan === p.tier;
            return (
              <div
                key={p.tier}
                className={`surface-card rounded-lg p-5 space-y-2.5 ${
                  isCurrent ? 'border-[var(--accent-border)]' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <Badge tone={isCurrent ? 'accent' : 'neutral'} mono>
                    {p.tier}
                  </Badge>
                  {isCurrent && (
                    <span className="text-[11px] font-medium text-[var(--accent)]">Current</span>
                  )}
                </div>
                <div className="text-sm font-semibold text-[var(--text-primary)]">{p.name}</div>
                <div className="text-xs font-mono text-[var(--text-secondary)]">
                  {p.monthly_price_note}
                </div>
                <div className="text-xs text-[var(--text-muted)] pt-3 hairline-t font-mono tabular-nums">
                  {p.max_investigations_per_month} runs/mo · {p.max_members} seats · {p.retention_days}d
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingRevoke)}
        onClose={() => !revoking && setPendingRevoke(null)}
        onConfirm={() => void confirmRevoke()}
        loading={revoking}
        tone="danger"
        title="Revoke API key?"
        description={
          pendingRevoke
            ? `Immediately invalidates "${pendingRevoke.label}" (${pendingRevoke.prefix}…). Connected MCP agents using this key will receive 401 errors.`
            : ''
        }
        confirmLabel="Revoke key"
      />
    </div>
  );
}
