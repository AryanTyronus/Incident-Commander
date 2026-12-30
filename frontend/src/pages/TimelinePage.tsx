import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, ChevronRight, Clock, RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import { Badge, Button, Card, CardHeader, EmptyState, NoticeBanner, PageHeader, SkeletonRows } from '../components/ui';
import type { IncidentEvent } from '../types/events';
import type { Incident, IncidentListResponse } from '../types/incident';

interface TimelineEntry extends IncidentEvent {
  incident_title: string;
}

export default function TimelinePage() {
  const [entries, setEntries] = useState<TimelineEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { incidents } = await api.get<IncidentListResponse>('/api/incidents?limit=15');
      let partialFailures = 0;
      const lists = await Promise.all(
        incidents.map((inc: Incident) =>
          api
            .get<{ events: IncidentEvent[] }>(`/api/incidents/${inc.id}/events`)
            .then((res) => res.events.map((ev) => ({ ...ev, incident_title: inc.title })))
            .catch(() => {
              partialFailures += 1;
              return [] as TimelineEntry[];
            }),
        ),
      );
      const merged = lists
        .flat()
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
        .slice(0, 100);
      setEntries(merged);
      setError(
        partialFailures > 0
          ? `Could not load events for ${partialFailures} incident(s).`
          : null,
      );
    } catch (err) {
      setEntries([]);
      setError(err instanceof Error ? err.message : 'Failed to load investigation timeline.');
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
        title="Timeline"
        description="Chronological investigation events across your organization’s recent incidents."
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

      <Card>
        <CardHeader
          title="Activity stream"
          actions={
            <span className="font-mono text-xs text-[var(--text-muted)] tabular-nums">
              {entries.length} events
            </span>
          }
        />
        {loading ? (
          <SkeletonRows rows={6} />
        ) : error && entries.length === 0 ? null : entries.length === 0 ? (
          <EmptyState
            icon={<Clock className="w-4 h-4" />}
            title="No investigation events yet"
            description="Start an investigation on any incident to populate this chronological timeline."
          />
        ) : (
          <div className="relative p-5">
            <div aria-hidden="true" className="absolute left-[30px] top-6 bottom-6 w-px bg-[var(--border-hairline)]" />
            <div className="space-y-5">
              {entries.map((ev) => {
                const open = !!expanded[ev.id];
                const hasPayload = ev.payload && Object.keys(ev.payload).length > 0;
                const tone =
                  ev.event_type.includes('FAILED') || ev.event_type.includes('REJECTED')
                    ? 'crit'
                    : ev.event_type.includes('COMPLETED') || ev.event_type.includes('APPROVED')
                      ? 'ok'
                      : 'accent';
                return (
                  <div key={ev.id} className="relative pl-8">
                    <span
                      aria-hidden="true"
                      className="absolute left-[6px] top-1.5 w-[9px] h-[9px] rounded-full border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                    />
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={tone} mono>{ev.event_type}</Badge>
                          {ev.agent_name && (
                            <span className="font-mono text-[11px] text-[var(--text-muted)]">{ev.agent_name}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <Link
                            to={`/incidents/${ev.incident_id}`}
                            className="text-[13px] font-medium text-[var(--text-primary)] hover:underline truncate"
                          >
                            {ev.incident_title}
                          </Link>
                          {hasPayload && (
                            <button
                              type="button"
                              aria-expanded={open}
                              onClick={() => setExpanded((p) => ({ ...p, [ev.id]: !open }))}
                              className="inline-flex items-center gap-0.5 text-[11px] font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                              payload
                            </button>
                          )}
                        </div>
                      </div>
                      <span className="text-xs font-mono tabular-nums text-[var(--text-muted)] whitespace-nowrap">
                        {new Date(ev.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <AnimatePresence>
                      {open && hasPayload && (
                        <motion.pre
                          tabIndex={0}
                          role="region"
                          aria-label={`Event payload for ${ev.event_type}`}
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.16 }}
                          className="mt-2 code-panel rounded-md p-2.5 text-[11px] font-mono text-[var(--text-secondary)] overflow-x-auto focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                        >
                          {JSON.stringify(ev.payload, null, 2)}
                        </motion.pre>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
