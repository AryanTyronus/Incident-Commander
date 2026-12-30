import { hashContent, redactForLog } from './security.ts';
import { IncidentSeverity } from './types.ts';

export interface NormalizedWebhook {
  external_event_id: string;
  title: string;
  severity: IncidentSeverity;
  service: string;
  environment: string;
  description: string;
  stack_traces: string[];
  sanitized_payload: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function clip(value: unknown, max: number, fallback = ''): string {
  if (typeof value === 'string') return value.trim().slice(0, max) || fallback;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).slice(0, max);
  return fallback;
}

export function normalizePagerDuty(payload: Record<string, unknown>, rawBody?: string): NormalizedWebhook {
  const event = asRecord(payload.event);
  const data = asRecord(event.data);

  const explicitId = clip(payload.id ?? data.id ?? event.id, 160);
  const externalEventId = explicitId || `pd_${hashContent(rawBody ?? JSON.stringify(payload)).slice(0, 24)}`;
  const title = clip(data.title, 200, 'Untitled PagerDuty Incident');

  const rawService = data.service;
  const service =
    rawService && typeof rawService === 'object'
      ? clip(asRecord(rawService).summary ?? asRecord(rawService).name, 120, 'unknown')
      : clip(rawService, 120, 'unknown');

  const bodyDetails = asRecord(asRecord(data.body).details);
  const environment = clip(bodyDetails.environment, 40, 'production').toLowerCase();
  const rawDescription = data.description ?? bodyDetails.description ?? '';
  const description =
    typeof rawDescription === 'string'
      ? rawDescription.slice(0, 4000)
      : JSON.stringify(redactForLog(rawDescription)).slice(0, 4000);

  const urgency = clip(data.urgency, 20, 'high').toLowerCase();
  const severityMap: Record<string, IncidentSeverity> = {
    high: IncidentSeverity.SEV1,
    medium: IncidentSeverity.SEV2,
    low: IncidentSeverity.SEV3,
  };

  return {
    external_event_id: externalEventId,
    title,
    severity: severityMap[urgency] ?? IncidentSeverity.SEV2,
    service,
    environment,
    description,
    stack_traces: [],
    sanitized_payload: redactForLog({
      provider: 'PAGERDUTY',
      event_type: clip(event.event_type, 80, 'incident'),
      external_event_id: externalEventId,
      service,
      environment,
      urgency,
    }) as Record<string, unknown>,
  };
}

export function normalizeSentry(payload: Record<string, unknown>, rawBody?: string): NormalizedWebhook {
  const explicitId = clip(payload.id ?? payload.eventID ?? payload.event_id, 160);
  const externalEventId = explicitId || `sentry_${hashContent(rawBody ?? JSON.stringify(payload)).slice(0, 24)}`;
  const title = clip(payload.message ?? payload.title ?? payload.culprit, 200, 'Untitled Sentry Issue');

  const rawProject = payload.project;
  const service =
    rawProject && typeof rawProject === 'object'
      ? clip(asRecord(rawProject).name ?? asRecord(rawProject).slug, 120, 'unknown')
      : clip(rawProject, 120, 'unknown');

  const tags = asRecord(payload.tags);
  const environment = clip(tags.environment ?? payload.environment, 40, 'production').toLowerCase();

  const level = clip(payload.level, 20, 'error').toLowerCase();
  const severityMap: Record<string, IncidentSeverity> = {
    fatal: IncidentSeverity.SEV1,
    error: IncidentSeverity.SEV2,
    warning: IncidentSeverity.SEV3,
    info: IncidentSeverity.SEV4,
  };

  const stackTraces: string[] = [];
  const seenTraces = new Set<string>();
  const addTrace = (trace: string) => {
    const trimmed = trace.trim().slice(0, 10_000);
    if (!trimmed || seenTraces.has(trimmed) || stackTraces.length >= 20) return;
    seenTraces.add(trimmed);
    stackTraces.push(trimmed);
  };
  const formatFrames = (frames: unknown[]): string =>
    frames
      .slice(0, 100)
      .map((f) => {
        const frame = asRecord(f);
        const fn = clip(frame.function, 120, 'unknown');
        const file = clip(frame.filename ?? frame.abs_path ?? frame.module, 200, 'unknown');
        const lineno =
          typeof frame.lineno === 'number' && Number.isFinite(frame.lineno) ? `:${frame.lineno}` : '';
        const colno =
          lineno && typeof frame.colno === 'number' && Number.isFinite(frame.colno) ? `:${frame.colno}` : '';
        return `  at ${fn} (${file}${lineno}${colno})`;
      })
      .join('\n');

  const rawTrace = asRecord(payload.stacktrace);
  if (Array.isArray(rawTrace.frames) && rawTrace.frames.length > 0) {
    addTrace(formatFrames(rawTrace.frames));
  }

  const rawException = asRecord(payload.exception);
  if (Array.isArray(rawException.values)) {
    for (const val of rawException.values.slice(0, 20)) {
      const exc = asRecord(val);
      const excTrace = asRecord(exc.stacktrace);
      if (!Array.isArray(excTrace.frames) || excTrace.frames.length === 0) continue;
      const excType = clip(exc.type, 120);
      const excValue = clip(exc.value, 500);
      const header =
        excType && excValue
          ? `${excType}: ${excValue}\n`
          : excType
            ? `${excType}\n`
            : excValue
              ? `${excValue}\n`
              : '';
      addTrace(`${header}${formatFrames(excTrace.frames)}`);
    }
  }

  return {
    external_event_id: externalEventId,
    title,
    severity: severityMap[level] ?? IncidentSeverity.SEV2,
    service,
    environment,
    description: clip(payload.culprit ?? payload.message, 4000),
    stack_traces: stackTraces,
    sanitized_payload: redactForLog({
      provider: 'SENTRY',
      external_event_id: externalEventId,
      project: service,
      environment,
      level,
    }) as Record<string, unknown>,
  };
}
