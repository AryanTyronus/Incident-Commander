import type { EvidenceRecord, InvestigationTimeline } from './types.ts';

function parseTime(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(value.trim())) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function formatGap(seconds: number | null): string {
  if (seconds === null) return 'Unavailable (no deployment completion timestamp before first error).';
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const parts: string[] = [];
  if (hours) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
  if (minutes) parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
  if (secs || parts.length === 0) parts.push(`${secs} ${secs === 1 ? 'second' : 'seconds'}`);
  return parts.join(' ');
}

export function buildInvestigationTimeline(
  evidence: EvidenceRecord[],
  investigationStartedAt: string | null,
): InvestigationTimeline {
  const deployments = new Map<string, {
    deployment_id: string | null;
    version: string | null;
    started_at: string | null;
    completed_at: string | null;
    evidence_ids: Set<string>;
    subsequent_to_first_error: boolean;
  }>();
  const errors: Array<{ at: string; evidenceId: string }> = [];
  const errorLines: Array<{ at: string; evidenceId: string }> = [];

  for (const item of evidence) {
    if (item.source_type !== 'LOG') continue;
    const metaDeploymentId = item.metadata.deployment_id ?? item.metadata.deploymentId;
    const metaVersion = item.metadata.version;
    const metadataStarted = parseTime(item.metadata.deployment_started_at ?? item.metadata.started_at);
    const metadataCompleted = parseTime(item.metadata.deployment_completed_at ?? item.metadata.completed_at);
    const implicitDeploymentKeys = new Map<string, string>();
    let implicitDeploymentSequence = 0;
    if (metadataStarted || metadataCompleted) {
      const deploymentId = typeof metaDeploymentId === 'string' ? metaDeploymentId : null;
      const version = typeof metaVersion === 'string' ? metaVersion : null;
      const key = deploymentId ?? `${item.id}:${version ?? 'unknown'}`;
      deployments.set(key, {
        deployment_id: deploymentId,
        version,
        started_at: metadataStarted,
        completed_at: metadataCompleted,
        evidence_ids: new Set([item.id]),
        subsequent_to_first_error: false,
      });
    }
    for (const line of item.content.split(/\r?\n/)) {
      const ts = parseTime(line.match(/^(\d{4}-\d{2}-\d{2}T\S+)/)?.[1]);
      if (!ts) continue;
      const deploymentMatch = line.match(/\bdeployment\s+(started|start|completed|complete|finished|succeeded)\b/i);
      if (deploymentMatch) {
        const version = line.match(/\bversion=([^\s]+)/i)?.[1] ?? (typeof metaVersion === 'string' ? metaVersion : null);
        const deploymentId = typeof metaDeploymentId === 'string' ? metaDeploymentId : null;
        const versionKey = version ?? 'unknown';
        const isStart = /started|start/i.test(deploymentMatch[1]);
        const key = deploymentId ?? (isStart
          ? `${item.id}:${versionKey}:${implicitDeploymentSequence++}`
          : implicitDeploymentKeys.get(versionKey) ?? `${item.id}:${versionKey}:${implicitDeploymentSequence++}`);
        if (!deploymentId && isStart) implicitDeploymentKeys.set(versionKey, key);
        const row = deployments.get(key) ?? {
          deployment_id: deploymentId,
          version,
          started_at: null,
          completed_at: null,
          evidence_ids: new Set<string>(),
          subsequent_to_first_error: false,
        };
        row.evidence_ids.add(item.id);
        if (isStart) row.started_at = row.started_at && row.started_at < ts ? row.started_at : ts;
        else {
          row.completed_at = row.completed_at && row.completed_at > ts ? row.completed_at : ts;
          if (!deploymentId) implicitDeploymentKeys.delete(versionKey);
        }
        deployments.set(key, row);
      }
      if (/\b(ERROR|CRITICAL|FATAL)\b/i.test(line)) {
        errors.push({ at: ts, evidenceId: item.id });
        errorLines.push({ at: ts, evidenceId: item.id });
      }
    }
  }

  errors.sort((a, b) => a.at.localeCompare(b.at));
  errorLines.sort((a, b) => a.at.localeCompare(b.at));
  const firstError = errors[0] ?? null;
  const firstErrorSpike = errorLines.length >= 5 ? errorLines[4] : null;
  const deploymentRows = Array.from(deployments.values()).map((d) => ({
    ...d,
    evidence_ids: Array.from(d.evidence_ids),
    subsequent_to_first_error: Boolean(firstError && ((d.started_at && d.started_at > firstError.at) || (d.completed_at && d.completed_at > firstError.at))),
  })).sort((a, b) => (a.started_at ?? a.completed_at ?? '').localeCompare(b.started_at ?? b.completed_at ?? ''));
  const precedingCompleted = firstError
    ? deploymentRows.filter((d) => d.completed_at && d.completed_at <= firstError.at).sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''))[0]
    : undefined;
  const gap = precedingCompleted?.completed_at && firstError
    ? (Date.parse(firstError.at) - Date.parse(precedingCompleted.completed_at)) / 1000
    : null;

  return {
    deployments: deploymentRows,
    first_error_at: firstError?.at ?? null,
    first_error_evidence_ids: Array.from(new Set(errors.filter((e) => e.at === firstError?.at).map((e) => e.evidenceId))),
    first_error_spike_at: firstErrorSpike?.at ?? null,
    investigation_started_at: parseTime(investigationStartedAt),
    relevant_subsequent_deployments: deploymentRows.filter((d) => d.subsequent_to_first_error),
    deployment_to_first_error_gap_seconds: gap,
    deployment_to_first_error_gap_display: formatGap(gap),
  };
}
