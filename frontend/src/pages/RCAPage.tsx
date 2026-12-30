import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, RefreshCw, Target } from 'lucide-react';
import { api } from '../api/client';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  NoticeBanner,
  PageHeader,
  SkeletonRows,
} from '../components/ui';
import type { RCA } from '../types/rca';

export default function RCAPage() {
  const [rcas, setRcas] = useState<RCA[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{ rcas: RCA[]; total: number }>('/api/rcas');
      setRcas(res.rcas);
      setError(null);
    } catch (err) {
      setRcas([]);
      setError(err instanceof Error ? err.message : 'Failed to load root-cause analyses.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="RCA Centre"
        description="Deterministic root-cause analyses, weighted confidence scores, and detected evidence contradictions."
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
      ) : error && rcas.length === 0 ? null : rcas.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Target className="w-4 h-4" />}
            title="No RCAs generated yet"
            description="Open an incident and run Analyze RCA to compute deterministic root-cause hypotheses."
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {rcas.map((rca) => (
            <Card key={rca.id}>
              <CardHeader
                title={rca.primary_hypothesis.title}
                subtitle={
                  <Link
                    to={`/incidents/${rca.incident_id}`}
                    className="font-mono text-xs text-[var(--accent)] hover:underline"
                  >
                    {rca.incident_service ?? 'service'} · {rca.incident_title ?? rca.incident_id.slice(0, 8)} (
                    {rca.incident_id.slice(0, 8)})
                  </Link>
                }
                actions={
                  <Badge
                    tone={rca.confidence >= 0.7 ? 'ok' : rca.confidence >= 0.45 ? 'warn' : 'crit'}
                    mono
                  >
                    {Math.round(rca.confidence * 100)}% · {rca.confidence_band}
                  </Badge>
                }
              />
              <CardBody className="space-y-4">
                <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                  {rca.primary_hypothesis.explanation}
                </p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-3 hairline-t text-xs font-mono text-[var(--text-muted)]">
                  <span>{rca.observed_facts.length} observed</span>
                  <span>{rca.inferred_facts.length} inferred</span>
                  <span>{rca.uncertainties.length} uncertainties</span>
                  {rca.contradictions && rca.contradictions.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-[var(--status-warn)] font-medium">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      {rca.contradictions.length} contradiction(s)
                    </span>
                  )}
                </div>
              </CardBody>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
