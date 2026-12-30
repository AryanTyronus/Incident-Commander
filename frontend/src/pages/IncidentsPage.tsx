import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Play, Plus, RefreshCw, Search } from 'lucide-react';
import { api } from '../api/client';
import {
  Button,
  Card,
  CardHeader,
  Dialog,
  EmptyState,
  Input,
  NoticeBanner,
  PageHeader,
  Select,
  SeverityText,
  SkeletonRows,
  StatusIndicator,
  Textarea,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { syncIncidentToFirestore } from '../lib/firebase';
import type { Incident, IncidentListResponse } from '../types/incident';

export default function IncidentsPage() {
  const navigate = useNavigate();
  const { me, user } = useAuth();
  const { toast } = useToast();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [service, setService] = useState('payment-service');
  const [environment, setEnvironment] = useState<'production' | 'staging' | 'development'>('production');
  const [severity, setSeverity] = useState<'SEV1' | 'SEV2' | 'SEV3' | 'SEV4'>('SEV2');
  const [description, setDescription] = useState('');
  const [logs, setLogs] = useState('');
  const [stackTrace, setStackTrace] = useState('');
  const [commitHash, setCommitHash] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<IncidentListResponse>('/api/incidents?limit=100');
      setIncidents(res.incidents);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load incidents.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const mirrorToFirestore = (created: Incident) => {
    if (me?.organization && user) {
      void syncIncidentToFirestore({
        orgId: me.organization.id,
        incidentId: created.id,
        title: created.title,
        severity: created.severity,
        service: created.service,
        environment: created.environment,
        status: created.status,
        source: created.source,
        createdBy: user.uid,
        description: created.description,
      });
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const created = await api.post<Incident>('/api/incidents', {
        title: title.trim(),
        service: service.trim(),
        environment,
        severity,
        description: description.trim(),
        logs: logs.trim() || undefined,
        stack_traces: stackTrace.trim() ? [stackTrace.trim()] : [],
        commit_hash: commitHash.trim() || undefined,
      });
      mirrorToFirestore(created);
      toast({ title: 'Incident created', description: created.title, tone: 'ok' });
      navigate(`/incidents/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create incident.');
    } finally {
      setCreating(false);
    }
  };

  const handleDemo = async () => {
    setError(null);
    try {
      const created = await api.post<Incident>('/api/demo/incidents');
      mirrorToFirestore(created);
      toast({ title: 'Sample incident created', tone: 'ok' });
      navigate(`/incidents/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create sample incident.');
    }
  };

  // Default-deny: only authenticated OWNER, ADMIN, or ENGINEER can create incidents
  const canMutate = Boolean(me && ['OWNER', 'ADMIN', 'ENGINEER'].includes(me.role));

  const filtered = incidents.filter((i) => {
    const matchesSev = severityFilter === 'ALL' || i.severity === severityFilter;
    const q = search.trim().toLowerCase();
    const matchesQ =
      !q ||
      i.title.toLowerCase().includes(q) ||
      i.service.toLowerCase().includes(q) ||
      i.id.toLowerCase().includes(q);
    return matchesSev && matchesQ;
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Incidents"
        description="Submit logs, stack traces, and commit SHAs or replay the sample outage."
        actions={
          canMutate ? (
            <>
              <Button variant="secondary" onClick={() => void handleDemo()}>
                <Play className="w-3.5 h-3.5" />
                Sample incident
              </Button>
              <Button onClick={() => setShowCreate(true)}>
                <Plus className="w-3.5 h-3.5" />
                Create incident
              </Button>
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

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <label htmlFor="incidents-search" className="sr-only">Filter incidents</label>
          <Input
            id="incidents-search"
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by title, service, or ID…"
            className="pl-8 bg-[var(--bg-surface)]"
          />
        </div>
        <label htmlFor="incidents-severity-filter" className="sr-only">Filter by severity</label>
        <Select
          id="incidents-severity-filter"
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          className="w-auto bg-[var(--bg-surface)] font-mono text-xs"
        >
          <option value="ALL">All severities</option>
          <option value="SEV1">SEV1</option>
          <option value="SEV2">SEV2</option>
          <option value="SEV3">SEV3</option>
          <option value="SEV4">SEV4</option>
        </Select>
      </div>

      <Card>
        <CardHeader
          title={
            <>
              <span>Recorded incidents</span>
              <span className="font-mono text-xs font-normal text-[var(--text-muted)] tabular-nums">
                {filtered.length}
              </span>
            </>
          }
        />
        {loading ? (
          <SkeletonRows rows={6} />
        ) : error && incidents.length === 0 ? null : filtered.length === 0 ? (
          <EmptyState
            icon={<AlertCircle className="w-4 h-4" />}
            title="No matching incidents"
            description="Adjust your filters or create a new incident to begin investigating."
            action={
              canMutate ? (
                <Button size="sm" onClick={() => setShowCreate(true)}>
                  <Plus className="w-3.5 h-3.5" />
                  Create incident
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
                  <th className="py-2.5 px-3 font-medium">Source</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-5 font-medium text-right">Created</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((inc) => (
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
                      <div className="text-[13px] font-medium text-[var(--text-primary)]">{inc.title}</div>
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
                    <td className="py-3.5 px-3 text-xs font-mono text-[var(--text-muted)] whitespace-nowrap">
                      {inc.source}
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <StatusIndicator status={inc.status} />
                    </td>
                    <td className="py-3.5 px-5 text-xs font-mono text-right tabular-nums text-[var(--text-muted)] whitespace-nowrap">
                      {new Date(inc.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Dialog
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="Create incident"
        description="Attach logs, stack traces, or a suspect commit SHA to seed forensic agents."
      >
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="inc-title" className="text-xs font-medium text-[var(--text-primary)]">Title</label>
            <Input
              id="inc-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Checkout API elevated 500s after v2.4 deploy"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="inc-service" className="text-xs font-medium text-[var(--text-primary)]">Service</label>
              <Input
                id="inc-service"
                required
                value={service}
                onChange={(e) => setService(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="inc-environment" className="text-xs font-medium text-[var(--text-primary)]">Environment</label>
              <Select
                id="inc-environment"
                value={environment}
                onChange={(e) => setEnvironment(e.target.value as 'production' | 'staging' | 'development')}
                className="font-mono text-xs"
              >
                <option value="production">production</option>
                <option value="staging">staging</option>
                <option value="development">development</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="inc-severity" className="text-xs font-medium text-[var(--text-primary)]">Severity</label>
              <Select
                id="inc-severity"
                value={severity}
                onChange={(e) => setSeverity(e.target.value as 'SEV1' | 'SEV2' | 'SEV3' | 'SEV4')}
                className="font-mono text-xs"
              >
                <option value="SEV1">SEV1</option>
                <option value="SEV2">SEV2</option>
                <option value="SEV3">SEV3</option>
                <option value="SEV4">SEV4</option>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="inc-description" className="text-xs font-medium text-[var(--text-primary)]">Description</label>
            <Textarea
              id="inc-description"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe user impact and start time…"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="inc-logs" className="text-xs font-medium text-[var(--text-primary)]">Initial logs (optional)</label>
            <Textarea
              id="inc-logs"
              rows={4}
              value={logs}
              onChange={(e) => setLogs(e.target.value)}
              placeholder="Paste ERROR / WARN log lines…"
              className="font-mono text-xs"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="inc-stacktrace" className="text-xs font-medium text-[var(--text-primary)]">Stack trace (optional)</label>
              <Textarea
                id="inc-stacktrace"
                rows={3}
                value={stackTrace}
                onChange={(e) => setStackTrace(e.target.value)}
                placeholder="Traceback or stack trace…"
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="inc-commit" className="text-xs font-medium text-[var(--text-primary)]">Suspect commit SHA (optional)</label>
              <Input
                id="inc-commit"
                value={commitHash}
                onChange={(e) => setCommitHash(e.target.value)}
                placeholder="a1b2c3d4e5f6"
                className="font-mono text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 hairline-t">
            <Button type="button" variant="secondary" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={creating}>
              {creating ? 'Creating…' : 'Create & open'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
