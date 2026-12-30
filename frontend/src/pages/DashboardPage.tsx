import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertCircle, ArrowRight, Play, Plus, RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import { AnimatedNumber } from '../components/motion';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  getChartPalette,
  NoticeBanner,
  PageHeader,
  SeverityText,
  SkeletonRows,
  StatusIndicator,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import type { Incident, IncidentListResponse } from '../types/incident';
import type { DashboardMetrics } from '../types/saas';

export default function DashboardPage() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const { theme } = useTheme();
  const { toast } = useToast();
  const palette = getChartPalette(theme);
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);
  const [creatingDemo, setCreatingDemo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [m, list] = await Promise.all([
        api.get<DashboardMetrics>('/api/dashboard/metrics'),
        api.get<IncidentListResponse>('/api/incidents?limit=8'),
      ]);
      setMetrics(m);
      setIncidents(list.incidents);
      setError(null);
    } catch (err) {
      setMetrics(null);
      setIncidents([]);
      setError(err instanceof Error ? err.message : 'Failed to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRunDemo = async () => {
    setCreatingDemo(true);
    setError(null);
    try {
      const incident = await api.post<Incident>('/api/demo/incidents');
      toast({ title: 'Sample incident created', description: incident.title, tone: 'ok' });
      navigate(`/incidents/${incident.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create sample incident.');
    } finally {
      setCreatingDemo(false);
    }
  };

  // Default-deny: hide mutating controls when unauthenticated or VIEWER
  const canMutate = Boolean(me && ['OWNER', 'ADMIN', 'ENGINEER'].includes(me.role));

  const sevColors: Record<string, string> = {
    SEV1: palette.crit,
    SEV2: palette.warn,
    SEV3: palette.accent,
    SEV4: palette.neutral,
  };

  const chartData = metrics
    ? ['SEV1', 'SEV2', 'SEV3', 'SEV4'].map((sev) => ({
        severity: sev,
        count: metrics.severity_breakdown[sev] ?? 0,
      }))
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description="Metrics computed live from your organization’s recorded incidents and investigations."
        actions={
          canMutate ? (
            <>
              <Button
                variant="secondary"
                onClick={() => void handleRunDemo()}
                disabled={creatingDemo}
              >
                <Play className="w-3.5 h-3.5" />
                {creatingDemo ? 'Creating…' : 'Run sample incident'}
              </Button>
              <Link to="/incidents" className="btn-primary">
                <Plus className="w-3.5 h-3.5" />
                New incident
              </Link>
            </>
          ) : undefined
        }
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

      {!loading && error && !metrics ? null : (
        <>
          {/* Restrained single-surface KPI strip */}
          <div className="surface-card rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)] overflow-hidden">
            <div className="p-5 space-y-1.5">
              <div className="text-xs text-[var(--text-muted)]">Active incidents</div>
              <div className="text-3xl font-semibold tracking-tight text-[var(--text-primary)]">
                {loading || !metrics ? '—' : <AnimatedNumber value={metrics.active_incidents} />}
              </div>
              <div className="text-xs font-mono text-[var(--text-muted)] tabular-nums">
                {metrics ? `${metrics.total_incidents} total recorded` : '—'}
              </div>
            </div>
            <div className="p-5 space-y-1.5">
              <div className="text-xs text-[var(--text-muted)]">Pending approvals</div>
              <div className="text-3xl font-semibold tracking-tight text-[var(--text-primary)]">
                {loading || !metrics ? '—' : <AnimatedNumber value={metrics.pending_approvals} />}
              </div>
              <div className="text-xs font-mono text-[var(--text-muted)] tabular-nums">
                {metrics ? `${metrics.blocked_remediations} blocked by gate` : '—'}
              </div>
            </div>
            <div className="p-5 space-y-1.5">
              <div className="text-xs text-[var(--text-muted)]">Mean RCA confidence</div>
              <div className="text-3xl font-semibold tracking-tight text-[var(--text-primary)]">
                {loading || !metrics ? (
                  '—'
                ) : metrics.avg_confidence !== null && metrics.avg_confidence !== undefined ? (
                  <AnimatedNumber value={Math.round(metrics.avg_confidence * 100)} suffix="%" />
                ) : (
                  <span className="font-mono text-2xl text-[var(--text-muted)]">N/A</span>
                )}
              </div>
              <div className="text-xs font-mono text-[var(--text-muted)] tabular-nums">
                {metrics ? `${metrics.total_rcas} RCAs · ${metrics.total_contradictions} conflicts` : '—'}
              </div>
            </div>
            <div className="p-5 space-y-1.5">
              <div className="text-xs text-[var(--text-muted)]">Avg investigation time</div>
              <div className="text-3xl font-semibold tracking-tight text-[var(--text-primary)]">
                {loading || !metrics ? (
                  '—'
                ) : metrics.avg_investigation_seconds !== null &&
                  metrics.avg_investigation_seconds !== undefined ? (
                  <span className="font-mono tabular-nums">{metrics.avg_investigation_seconds}s</span>
                ) : (
                  <span className="font-mono text-2xl text-[var(--text-muted)]">N/A</span>
                )}
              </div>
              <div className="text-xs font-mono text-[var(--text-muted)] tabular-nums">
                {metrics ? `${metrics.completed_investigations} completed runs` : '—'}
              </div>
            </div>
          </div>

          {/* Distribution chart + Recent incidents */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <Card className="lg:col-span-4 flex flex-col">
              <CardHeader title="Severity distribution" subtitle="Recorded counts in this workspace" />
              <CardBody className="flex-1">
                <div className="h-56">
                  {metrics && metrics.total_incidents > 0 ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData} margin={{ top: 8, right: 4, left: -24, bottom: 0 }}>
                        <CartesianGrid stroke={palette.grid} vertical={false} />
                        <XAxis
                          dataKey="severity"
                          tick={{ fontSize: 11, fill: palette.axis, fontFamily: 'JetBrains Mono, monospace' }}
                          axisLine={{ stroke: palette.grid }}
                          tickLine={false}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fontSize: 11, fill: palette.axis, fontFamily: 'JetBrains Mono, monospace' }}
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
                        <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={42}>
                          {chartData.map((entry) => (
                            <Cell key={entry.severity} fill={sevColors[entry.severity] ?? palette.accent} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)] text-center px-4 leading-relaxed">
                      No incidents recorded yet. Create an incident or run a sample investigation to populate severity distribution.
                    </div>
                  )}
                </div>
              </CardBody>
            </Card>

            <Card className="lg:col-span-8">
              <CardHeader
                title="Recent incidents"
                subtitle="Select any row to open its investigation workspace"
                actions={
                  <Link
                    to="/incidents"
                    className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 transition-colors"
                  >
                    View all <ArrowRight className="w-3 h-3" />
                  </Link>
                }
              />
              {loading ? (
                <SkeletonRows rows={5} />
              ) : incidents.length === 0 ? (
                <EmptyState
                  icon={<AlertCircle className="w-4 h-4" />}
                  title="No incidents yet"
                  description="Submit a production incident or walk through the sample payment-service outage."
                  action={
                    canMutate ? (
                      <Button size="sm" onClick={() => void handleRunDemo()} disabled={creatingDemo}>
                        <Play className="w-3.5 h-3.5" />
                        Run sample incident
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-[11px] text-[var(--text-muted)] hairline-b">
                      <tr>
                        <th className="py-2.5 px-5 font-medium">Incident</th>
                        <th className="py-2.5 px-3 font-medium">Severity</th>
                        <th className="py-2.5 px-3 font-medium">Service</th>
                        <th className="py-2.5 px-5 font-medium text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {incidents.map((inc) => (
                        <tr
                          key={inc.id}
                          tabIndex={0}
                          role="link"
                          aria-label={`Open incident ${inc.title}`}
                          onClick={() => navigate(`/incidents/${inc.id}`)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              navigate(`/incidents/${inc.id}`);
                            }
                          }}
                          className="data-row cursor-pointer focus:outline-none focus-visible:bg-[var(--bg-hover)] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--accent)]"
                        >
                          <td className="py-3.5 px-5">
                            <div className="text-[13px] font-medium text-[var(--text-primary)] line-clamp-1">
                              {inc.title}
                            </div>
                            <div className="text-[11px] font-mono text-[var(--text-muted)] mt-0.5">
                              {inc.id.slice(0, 8)} · {inc.environment}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 whitespace-nowrap">
                            <SeverityText severity={inc.severity} />
                          </td>
                          <td className="py-3.5 px-3 text-xs font-mono text-[var(--text-secondary)] whitespace-nowrap">
                            {inc.service}
                          </td>
                          <td className="py-3.5 px-5 text-right whitespace-nowrap">
                            <StatusIndicator status={inc.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
