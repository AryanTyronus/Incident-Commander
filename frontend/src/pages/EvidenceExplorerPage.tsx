import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileSearch, RefreshCw, Search } from 'lucide-react';
import { api } from '../api/client';
import {
  Button,
  Card,
  CodePanel,
  EmptyState,
  FormattedCodeBlock,
  Input,
  NoticeBanner,
  PageHeader,
  Select,
  SkeletonRows,
} from '../components/ui';
import type { Evidence } from '../types/evidence';

export default function EvidenceExplorerPage() {
  const [items, setItems] = useState<Evidence[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterType, setFilterType] = useState('ALL');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{ evidence: Evidence[] }>('/api/evidence?limit=150');
      setItems(res.evidence);
      setError(null);
    } catch (err) {
      setItems([]);
      setError(err instanceof Error ? err.message : 'Failed to load evidence records.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = items.filter((e) => {
    const typeOk = filterType === 'ALL' || e.source_type === filterType;
    const q = query.trim().toLowerCase();
    const qOk =
      !q ||
      e.source_reference.toLowerCase().includes(q) ||
      e.content.toLowerCase().includes(q) ||
      e.id.toLowerCase().includes(q);
    return typeOk && qOk;
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Evidence Explorer"
        description="Inspect immutable logs, stack traces, git commits, diffs, and matched runbooks with full provenance IDs."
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
          <label htmlFor="evidence-search" className="sr-only">Filter evidence</label>
          <Input
            id="evidence-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by reference, ID, or content…"
            className="pl-8 bg-[var(--bg-surface)]"
          />
        </div>
        <label htmlFor="evidence-type-filter" className="sr-only">Filter by evidence source type</label>
        <Select
          id="evidence-type-filter"
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="w-auto bg-[var(--bg-surface)] font-mono text-xs"
        >
          <option value="ALL">All source types</option>
          <option value="LOG">LOG</option>
          <option value="STACK_TRACE">STACK_TRACE</option>
          <option value="GIT_COMMIT">GIT_COMMIT</option>
          <option value="GIT_DIFF">GIT_DIFF</option>
          <option value="RUNBOOK">RUNBOOK</option>
        </Select>
      </div>

      {loading ? (
        <Card>
          <SkeletonRows rows={5} />
        </Card>
      ) : error && items.length === 0 ? null : filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon={<FileSearch className="w-4 h-4" />}
            title="No evidence matches your filters"
            description="Adjust your search query or select a different evidence source type."
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {filtered.map((ev) => {
            const isOpen = expanded[ev.id] ?? true;
            return (
              <CodePanel
                key={ev.id}
                label={ev.source_reference}
                meta={`${ev.source_type} · ${ev.id.slice(0, 10)}${
                  ev.timestamp ? ` · ${new Date(ev.timestamp).toLocaleString()}` : ''
                }`}
                actions={
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setExpanded((prev) => ({ ...prev, [ev.id]: !isOpen }))}
                      className="btn-ghost py-0.5 px-2 text-[11px]"
                    >
                      {isOpen ? 'Collapse' : 'Expand'}
                    </button>
                    {ev.incident_id && (
                      <Link
                        to={`/incidents/${ev.incident_id}`}
                        className="text-xs text-[var(--accent)] hover:underline whitespace-nowrap"
                      >
                        Open incident
                      </Link>
                    )}
                  </div>
                }
              >
                {isOpen && (
                  <FormattedCodeBlock content={ev.content} sourceType={ev.source_type} maxHeight="max-h-56" />
                )}
              </CodePanel>
            );
          })}
        </div>
      )}
    </div>
  );
}
