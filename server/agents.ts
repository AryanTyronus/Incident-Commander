import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { hashContent, isValidGitCommitHash } from './security.ts';
import { getRepository } from './repository.ts';
import { getCoordinator } from './db/redis.ts';
import { buildInvestigationTimeline } from './investigationSchema.ts';
import {
  ACTIVE_STAGES,
  AgentRunStatus,
  FindingType,
  IncidentStatus,
  InvestigationStage,
  SourceType,
} from './types.ts';
import type {
  AgentRunRecord,
  IncidentRecord,
  InvestigationState,
} from './types.ts';

interface RunbookDoc {
  id: string;
  title: string;
  filePath: string;
  content: string;
  tokens: Map<string, number>;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'are', 'was', 'when',
  'your', 'into', 'not', 'but', 'have', 'has', 'had', 'will', 'can', 'use',
  'may', 'after', 'before', 'check', 'all', 'none', 'more',
]);

// Default distributed lock lease & minimum runbook cosine threshold.
const DEFAULT_LOCK_TTL_MS = 60_000;
export const MIN_RUNBOOK_SIMILARITY = 0.08;
const INSTANCE_ID = `ic_${randomUUID().slice(0, 8)}`;

// Track active detached investigations for graceful shutdown draining.
const activeInvestigationPromises = new Set<Promise<unknown>>();
const activeLocalLocks = new Set<string>();

function lockKey(orgId: string, incidentId: string): string {
  return `inv:${orgId}:${incidentId}`;
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  const msg = err instanceof Error ? err.message : String(err);
  return code === '23505' || msg.includes('idx_investigation_jobs_active') || msg.includes('duplicate key value');
}

export async function drainActiveInvestigations(timeoutMs = 10_000): Promise<void> {
  if (activeInvestigationPromises.size === 0) return;
  const pending = Promise.allSettled(Array.from(activeInvestigationPromises));
  await Promise.race([
    pending,
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, timeoutMs);
      t.unref();
    }),
  ]);
}

function tokenize(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  const words = text.toLowerCase().match(/[a-z0-9_]{3,}/g) ?? [];
  for (const w of words) {
    if (STOP_WORDS.has(w)) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return counts;
}

function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [token, count] of a) {
    normA += count * count;
    const bCount = b.get(token);
    if (bCount) dot += count * bCount;
  }
  for (const count of b.values()) {
    normB += count * count;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function loadRunbooks(): Promise<RunbookDoc[]> {
  const dir = path.resolve(process.env.RUNBOOK_DIRECTORY || 'fixtures/runbooks');
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return [];
  }
  const mdFiles = entries.filter((f) => f.endsWith('.md')).sort();
  const docs: RunbookDoc[] = [];
  for (const file of mdFiles) {
    const fullPath = path.join(dir, file);
    try {
      const content = await fs.readFile(fullPath, 'utf-8');
      const headingMatch = content.match(/^#\s+(.+)$/m);
      const title = headingMatch ? headingMatch[1].trim() : file.replace(/\.md$/, '');
      docs.push({
        id: file.replace(/\.md$/, ''),
        title,
        filePath: path.join('fixtures/runbooks', file),
        content,
        tokens: tokenize(`${title} ${content}`),
      });
    } catch {
      // Skip unreadable runbook files without crashing the agent.
    }
  }
  return docs;
}

function extractFilesFromDiff(diffContent: string): string[] {
  const found = new Set<string>();
  const lines = diffContent.split(/\r?\n/);
  for (const line of lines) {
    const gitHeader = line.match(/^diff --git a\/(\S+) b\/(\S+)/);
    if (gitHeader) {
      if (gitHeader[2] && gitHeader[2] !== '/dev/null') found.add(gitHeader[2]);
      continue;
    }
    const plusHeader = line.match(/^\+\+\+\s+(?:b\/)?(\S+)/);
    if (plusHeader && plusHeader[1] !== '/dev/null') {
      found.add(plusHeader[1]);
    }
  }
  return Array.from(found);
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function runLogTriage(incident: IncidentRecord): Promise<Record<string, unknown>> {
  const repo = getRepository();
  const evidence = await repo.listEvidence(incident.id, incident.org_id);
  const logItems = evidence.filter((e) => e.source_type === SourceType.LOG);
  const traceItems = evidence.filter((e) => e.source_type === SourceType.STACK_TRACE);

  const exceptionCounts = new Map<string, number>();
  let errorCount = 0;
  let warningCount = 0;
  let totalLines = 0;

  for (const item of logItems) {
    const lines = item.content.split(/\r?\n/).filter(Boolean);
    totalLines += lines.length;
    for (const line of lines) {
      if (/\b(ERROR|CRITICAL|FATAL)\b/i.test(line)) errorCount += 1;
      if (/\bWARN(ING)?\b/i.test(line)) warningCount += 1;
      const excMatch = line.match(/\b([A-Za-z0-9_]+(?:Exception|Error)):/);
      if (excMatch) {
        exceptionCounts.set(excMatch[1], (exceptionCounts.get(excMatch[1]) ?? 0) + 1);
      }
    }
  }

  for (const item of traceItems) {
    const excMatch = item.content.match(/\b([A-Za-z0-9_]+(?:Exception|Error))\b/);
    if (excMatch) {
      exceptionCounts.set(excMatch[1], (exceptionCounts.get(excMatch[1]) ?? 0) + 1);
    }
  }

  const evidenceIds = [...logItems, ...traceItems].map((e) => e.id);
  const hasBurst = errorCount >= 5;
  const hasTraces = traceItems.length > 0;
  let findingType: string = FindingType.GENERAL;
  let confidence = 0.2;

  if (hasBurst) {
    findingType = FindingType.ERROR_BURST;
    confidence = Math.min(0.9, 0.5 + errorCount / 100);
  } else if (errorCount > 0 && hasTraces) {
    findingType = FindingType.LOG_ANOMALY;
    confidence = Math.min(0.85, 0.4 + errorCount / 50);
  } else if (errorCount > 0) {
    findingType = FindingType.LOG_ANOMALY;
    confidence = Math.min(0.7, 0.3 + errorCount / 100);
  } else if (hasTraces) {
    findingType = FindingType.LOG_ANOMALY;
    confidence = 0.45;
  }

  const summaryParts: string[] = [];
  if (errorCount > 0) summaryParts.push(`${errorCount} errors detected`);
  if (warningCount > 0) summaryParts.push(`${warningCount} warnings`);
  if (hasBurst) summaryParts.push('1 error burst(s) detected');
  if (hasTraces) summaryParts.push(`${traceItems.length} stack trace(s) found`);
  if (exceptionCounts.size > 0) {
    const top = Array.from(exceptionCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, v]) => `${k}(${v})`)
      .join(', ');
    summaryParts.push(`Top exceptions: ${top}`);
  }

  const summary = summaryParts.length > 0 ? summaryParts.join('; ') : 'No significant log anomalies';
  const now = new Date().toISOString();
  const dedupKey = hashContent(`log_triage:${findingType}:${summary}:${[...evidenceIds].sort().join(',')}`);
  const finding = await repo.addFinding({
    id: randomUUID(),
    org_id: incident.org_id,
    incident_id: incident.id,
    agent_name: 'log_triage',
    finding_type: findingType,
    summary,
    dedup_key: dedupKey,
    confidence,
    evidence_ids: evidenceIds,
    created_at: now,
    metadata: {
      total_lines: totalLines,
      error_count: errorCount,
      warning_count: warningCount,
      burst_windows: hasBurst ? 1 : 0,
      exception_counts: Object.fromEntries(exceptionCounts),
    },
  });

  await repo.recordUsage(incident.org_id, { tool_calls: 1 });

  return {
    agent_name: 'log_triage',
    summary,
    confidence,
    findings: [
      {
        finding_id: finding.id,
        finding_type: findingType,
        summary,
        confidence,
        error_count: errorCount,
        warning_count: warningCount,
      },
    ],
    metadata: {
      evidence_ids: evidenceIds,
      finding_id: finding.id,
      total_lines: totalLines,
      error_count: errorCount,
    },
  };
}

async function runGitForensics(incident: IncidentRecord): Promise<Record<string, unknown>> {
  const repo = getRepository();
  const evidence = await repo.listEvidence(incident.id, incident.org_id);
  const commitItems = evidence.filter((e) => e.source_type === SourceType.GIT_COMMIT);
  const diffItems = evidence.filter((e) => e.source_type === SourceType.GIT_DIFF);
  const traceEvidence = evidence.filter((e) => e.source_type === SourceType.STACK_TRACE);

  // Correlate against BOTH incident.stack_traces and submitted STACK_TRACE evidence items.
  const combinedStackTraceText = [
    ...incident.stack_traces,
    ...traceEvidence.map((e) => e.content),
  ]
    .join('\n')
    .toLowerCase();

  const serviceLower = incident.service.toLowerCase();
  const serviceToken = serviceLower.replace(/[-_]?service$/i, '');
  const riskyKeywords = [
    'deploy', 'migration', 'schema', 'config', 'env',
    'secret', 'auth', 'permission', 'database', 'cache', 'timeout', 'rate', 'validate',
  ];

  const candidates: Array<{ hash: string; files: string[]; message: string; source_type: string }> = [];
  const seenHashes = new Set<string>();

  for (const item of [...commitItems, ...diffItems]) {
    const rawMetaHash = item.metadata.commit_hash;
    const candidateHash = isValidGitCommitHash(rawMetaHash)
      ? rawMetaHash
      : isValidGitCommitHash(item.source_reference)
        ? item.source_reference
        : '';
    if (!candidateHash) continue;
    const hash = candidateHash.slice(0, 12);
    if (seenHashes.has(hash)) continue;

    const metaFiles = Array.isArray(item.metadata.files)
      ? (item.metadata.files as string[]).map(String)
      : Array.isArray(item.metadata.files_changed)
        ? (item.metadata.files_changed as string[]).map(String)
        : [];
    const parsedDiffFiles =
      item.source_type === SourceType.GIT_DIFF ? extractFilesFromDiff(item.content) : [];
    const files = Array.from(new Set([...metaFiles, ...parsedDiffFiles]));
    const contentLower = item.content.toLowerCase();

    const matchesStack =
      combinedStackTraceText.length > 0 &&
      files.some(
        (f) =>
          combinedStackTraceText.includes(f.toLowerCase()) ||
          combinedStackTraceText.includes(path.basename(f).toLowerCase()),
      );
    const matchesService =
      Boolean(serviceToken) &&
      files.some((f) => f.toLowerCase().includes(serviceToken));
    const matchesRisky = riskyKeywords.some((kw) => contentLower.includes(kw));

    if (matchesStack || matchesService || matchesRisky) {
      seenHashes.add(hash);
      const firstLine =
        item.content
          .split(/\r?\n/)
          .find((l) => l.trim().length > 0 && !l.startsWith('diff --git'))
          ?.trim() || 'Recent change';
      candidates.push({
        hash,
        files,
        message: firstLine.slice(0, 120),
        source_type: item.source_type,
      });
    }
  }

  const evidenceIds = [...commitItems, ...diffItems].map((e) => e.id);
  const totalChanges = commitItems.length + diffItems.length;
  const findingType = candidates.length > 0 ? FindingType.CANDIDATE_CHANGE : FindingType.GENERAL;
  const confidence = candidates.length > 0 ? Math.min(0.85, 0.3 + candidates.length * 0.25) : 0.2;

  const summaryParts = [`Analyzed ${commitItems.length} commit(s) and ${diffItems.length} diff(s)`];
  if (candidates.length > 0) {
    summaryParts.push(`${candidates.length} candidate change(s) identified`);
    for (const c of candidates.slice(0, 3)) {
      const filesText = c.files.length > 0 ? ` (files: ${c.files.slice(0, 2).join(', ')})` : '';
      summaryParts.push(`${c.hash}: ${c.message.slice(0, 80)}${filesText}`);
    }
  } else {
    summaryParts.push('No candidate changes identified');
  }
  const summary = summaryParts.join('; ');

  const dedupKey = hashContent(`git_forensics:${findingType}:${summary}:${[...evidenceIds].sort().join(',')}`);
  const finding = await repo.addFinding({
    id: randomUUID(),
    org_id: incident.org_id,
    incident_id: incident.id,
    agent_name: 'git_forensics',
    finding_type: findingType,
    summary,
    dedup_key: dedupKey,
    confidence,
    evidence_ids: evidenceIds,
    created_at: new Date().toISOString(),
    metadata: {
      candidate_count: candidates.length,
      total_commits: commitItems.length,
      total_diffs: diffItems.length,
      total_changes: totalChanges,
      candidates,
    },
  });

  await repo.recordUsage(incident.org_id, { tool_calls: 1 });

  return {
    agent_name: 'git_forensics',
    summary,
    confidence,
    findings: [
      {
        finding_id: finding.id,
        finding_type: findingType,
        summary,
        confidence,
        candidate_count: candidates.length,
        candidates,
      },
    ],
    metadata: {
      evidence_ids: evidenceIds,
      finding_id: finding.id,
      total_commits: commitItems.length,
      total_diffs: diffItems.length,
      candidate_commits: candidates.length,
    },
  };
}

async function runRunbookSearch(incident: IncidentRecord): Promise<Record<string, unknown>> {
  const repo = getRepository();
  const query = [incident.service, incident.title, incident.description.slice(0, 200)]
    .filter(Boolean)
    .join(' ');
  const queryTokens = tokenize(query);
  const docs = await loadRunbooks();

  const matches = docs
    .map((doc) => ({
      doc,
      similarity: cosineSimilarity(queryTokens, doc.tokens),
    }))
    .filter((m) => m.similarity >= MIN_RUNBOOK_SIMILARITY)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 5);

  const evidenceIds: string[] = [];
  const now = new Date().toISOString();
  for (const m of matches) {
    const { record: ev, inserted } = await repo.addEvidence({
      id: randomUUID(),
      org_id: incident.org_id,
      incident_id: incident.id,
      source_type: SourceType.RUNBOOK,
      source_reference: m.doc.filePath,
      content: m.doc.content.slice(0, 1200),
      timestamp: now,
      metadata: {
        document_id: m.doc.id,
        title: m.doc.title,
        similarity: Number(m.similarity.toFixed(4)),
        document_type: 'runbook',
      },
      created_at: now,
    });
    evidenceIds.push(ev.id);
    if (inserted) {
      await repo.publishEvent({
        org_id: incident.org_id,
        incident_id: incident.id,
        event_type: 'EVIDENCE_ADDED',
        agent_name: 'runbook',
        payload: { source_type: SourceType.RUNBOOK, title: m.doc.title },
      });
    }
  }

  const findingType = matches.length > 0 ? FindingType.RUNBOOK_MATCH : FindingType.GENERAL;
  const topSimilarity = matches[0]?.similarity ?? 0;
  const confidence = matches.length > 0 ? Math.min(0.85, 0.3 + topSimilarity * 0.5) : 0.1;

  const summary =
    matches.length > 0
      ? `Found ${matches.length} relevant document(s) for query '${query.slice(0, 50)}': ${matches
          .slice(0, 3)
          .map((m) => m.doc.title)
          .join(', ')}`
      : `No relevant runbooks found for query '${query.slice(0, 50)}'. Consider creating documentation for this scenario.`;

  const dedupKey = hashContent(`runbook:${findingType}:${summary}:${[...evidenceIds].sort().join(',')}`);
  const finding = await repo.addFinding({
    id: randomUUID(),
    org_id: incident.org_id,
    incident_id: incident.id,
    agent_name: 'runbook',
    finding_type: findingType,
    summary,
    dedup_key: dedupKey,
    confidence,
    evidence_ids: evidenceIds,
    created_at: now,
    metadata: { query, results_count: matches.length },
  });

  await repo.recordUsage(incident.org_id, { tool_calls: 1, search_requests: 1 });

  return {
    agent_name: 'runbook',
    summary,
    confidence,
    findings: [
      {
        finding_id: finding.id,
        finding_type: findingType,
        summary,
        confidence,
        results_count: matches.length,
        documents: matches.slice(0, 3).map((m) => ({
          document_id: m.doc.id,
          title: m.doc.title,
          similarity: Number(m.similarity.toFixed(4)),
        })),
      },
    ],
    metadata: {
      evidence_ids: evidenceIds,
      finding_id: finding.id,
      query,
      relevant_results: matches.length,
    },
  };
}

async function persistState(orgId: string, incidentId: string, state: InvestigationState): Promise<void> {
  const repo = getRepository();
  const now = new Date().toISOString();
  const existing = await repo.getInvestigation(incidentId, orgId);
  await repo.saveInvestigation({
    id: existing?.id ?? randomUUID(),
    org_id: orgId,
    incident_id: incidentId,
    stage: state.status,
    state: {
      ...state,
      active_runs: [...state.active_runs],
      completed_runs: [...state.completed_runs],
      failed_runs: [...state.failed_runs],
      findings: [...state.findings],
      errors: [...state.errors],
    },
    created_at: existing?.created_at ?? now,
    updated_at: now,
  });

  await repo.publishEvent({
    org_id: orgId,
    incident_id: incidentId,
    event_type: 'INVESTIGATION_STAGE_CHANGED',
    payload: { stage: state.status },
  });
}

export async function isInvestigationRunning(incidentId: string, orgId: string): Promise<boolean> {
  if (activeLocalLocks.has(lockKey(orgId, incidentId))) return true;
  const existing = await getRepository().getInvestigation(incidentId, orgId);
  return existing !== null && ACTIVE_STAGES.has(existing.stage);
}

export interface InvestigationOptions {
  customTasks?: Array<{
    name: string;
    purpose: string;
    execute: () => Record<string, unknown> | Promise<Record<string, unknown>>;
  }>;
  stepDelayMs?: number;
  lockTtlMs?: number;
}

export type StartInvestigationResult =
  | { ok: true; jobId: string; stage: 'PLANNING'; done: Promise<InvestigationState | null> }
  | { ok: false; status: 404 | 409 | 503; error: string; detail: string };

/**
 * Safe distributed investigation launcher:
 * 1. Acquires Redis distributed lock with unique owner token & TTL (fails 503 on Redis outage).
 * 2. Creates investigation_jobs row before returning 202 (catches PG 23505 -> 409 and releases lock).
 * 3. Renews lock lease periodically while running; releases lock safely in finally.
 * 4. Wraps detached execution so background errors never produce unhandled rejections.
 */
export async function startInvestigation(
  incidentId: string,
  orgId: string,
  options?: InvestigationOptions,
): Promise<StartInvestigationResult> {
  const repo = getRepository();
  const coordinator = getCoordinator();

  const incident = await repo.getIncident(incidentId, orgId);
  if (!incident) {
    return { ok: false, status: 404, error: 'NOT_FOUND', detail: 'Incident not found' };
  }

  const key = lockKey(orgId, incidentId);
  const ownerId = `${INSTANCE_ID}:${randomUUID()}`;
  const lockTtlMs = Math.max(1500, options?.lockTtlMs ?? DEFAULT_LOCK_TTL_MS);

  let acquired = false;
  try {
    acquired = await coordinator.acquireJobLock(key, ownerId, lockTtlMs);
  } catch (err) {
    console.error('[agents] Redis lock acquisition failed:', err instanceof Error ? err.message : String(err));
    return {
      ok: false,
      status: 503,
      error: 'COORDINATOR_UNAVAILABLE',
      detail: 'Distributed investigation coordinator is temporarily unavailable.',
    };
  }
  if (!acquired) {
    return {
      ok: false,
      status: 409,
      error: 'CONFLICT',
      detail: `Investigation already running for ${incidentId}`,
    };
  }

  let job;
  try {
    job = await repo.createInvestigationJob(orgId, incidentId);
    await repo.updateInvestigationJob(job.id, {
      status: 'RUNNING',
      attempts: 1,
      locked_by: ownerId,
      locked_until: new Date(Date.now() + lockTtlMs).toISOString(),
    });
  } catch (err) {
    await coordinator.releaseJobLock(key, ownerId).catch(() => {});
    if (isPgUniqueViolation(err)) {
      return {
        ok: false,
        status: 409,
        error: 'CONFLICT',
        detail: `Investigation already running for ${incidentId}`,
      };
    }
    console.error('[agents] Failed to create investigation job:', err instanceof Error ? err.message : String(err));
    return {
      ok: false,
      status: 503,
      error: 'STORAGE_UNAVAILABLE',
      detail: 'Unable to persist investigation job right now.',
    };
  }

  activeLocalLocks.add(key);

  const done = executeInvestigationBody(incident, job.id, key, ownerId, lockTtlMs, options).catch(
    (err) => {
      console.error(
        `[agents] Uncaught error in background investigation ${incidentId}:`,
        err instanceof Error ? err.message : String(err),
      );
      return null;
    },
  );
  activeInvestigationPromises.add(done);
  void done.finally(() => {
    activeInvestigationPromises.delete(done);
  });

  return { ok: true, jobId: job.id, stage: 'PLANNING', done };
}

export async function runInvestigationInBackground(
  incidentId: string,
  orgId: string,
  options?: InvestigationOptions,
): Promise<InvestigationState | null> {
  const started = await startInvestigation(incidentId, orgId, options);
  if (!started.ok) return null;
  return started.done;
}

async function executeInvestigationBody(
  incident: IncidentRecord,
  jobId: string,
  key: string,
  ownerId: string,
  lockTtlMs: number,
  options?: InvestigationOptions,
): Promise<InvestigationState | null> {
  const repo = getRepository();
  const coordinator = getCoordinator();
  const incidentId = incident.id;
  const orgId = incident.org_id;
  const job = { id: jobId };

  let lockLost = false;
  const renewIntervalMs = Math.max(500, Math.floor(lockTtlMs / 3));
  const renewTimer = setInterval(() => {
    void coordinator
      .renewJobLock(key, ownerId, lockTtlMs)
      .then((ok) => {
        if (!ok) {
          lockLost = true;
          console.error(`[agents] Lost distributed lock lease for ${key} (owner ${ownerId}).`);
        } else {
          void repo
            .updateInvestigationJob(job.id, {
              locked_until: new Date(Date.now() + lockTtlMs).toISOString(),
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        lockLost = true;
        console.error('[agents] Lock renewal error:', err instanceof Error ? err.message : String(err));
      });
  }, renewIntervalMs);
  renewTimer.unref();

  const stepDelay = options?.stepDelayMs ?? 180;
  const startedAt = new Date().toISOString();
  const state: InvestigationState = {
    incident_id: incidentId,
    status: InvestigationStage.PLANNING,
    current_stage: InvestigationStage.PLANNING,
    active_runs: [],
    completed_runs: [],
    failed_runs: [],
    findings: [],
    errors: [],
    started_at: startedAt,
    completed_at: null,
  };

  try {
    await repo.recordUsage(orgId, { investigations_run: 1 });
    await persistState(orgId, incidentId, state);
    await repo.publishEvent({
      org_id: orgId,
      incident_id: incidentId,
      event_type: 'INVESTIGATION_STARTED',
      payload: { service: incident.service, job_id: job.id },
    });

    if (incident.status !== IncidentStatus.INVESTIGATING) {
      await repo.updateIncidentStatus(incidentId, orgId, IncidentStatus.INVESTIGATING, { allowSame: true });
    }

    if (stepDelay > 0) await delay(stepDelay);
    if (lockLost) throw new Error('Investigation lock lease was lost; aborting safely.');

    const tasks = options?.customTasks ?? [
      {
        name: 'log_triage',
        purpose: 'Analyze error logs, bursts, and stack traces',
        execute: () => runLogTriage(incident),
      },
      {
        name: 'git_forensics',
        purpose: 'Inspect recent commits and diffs for candidate changes',
        execute: () => runGitForensics(incident),
      },
      {
        name: 'runbook',
        purpose: 'Search operational runbooks for matching symptoms',
        execute: () => runRunbookSearch(incident),
      },
    ];

    state.status = InvestigationStage.EXECUTING;
    state.current_stage = InvestigationStage.EXECUTING;
    state.active_runs = tasks.map<AgentRunRecord>((t) => ({
      id: randomUUID(),
      incident_id: incidentId,
      agent_name: t.name,
      status: AgentRunStatus.PENDING,
      started_at: null,
      completed_at: null,
      input: { purpose: t.purpose },
      output: null,
      error: null,
    }));

    await persistState(orgId, incidentId, state);
    await repo.publishEvent({
      org_id: orgId,
      incident_id: incidentId,
      event_type: 'PLAN_CREATED',
      payload: { task_count: tasks.length },
    });

    for (const task of tasks) {
      if (lockLost) throw new Error('Investigation lock lease was lost; aborting safely.');
      const run = state.active_runs.find((r) => r.agent_name === task.name);
      if (!run) continue;

      run.status = AgentRunStatus.RUNNING;
      run.started_at = new Date().toISOString();
      await persistState(orgId, incidentId, state);
      await repo.publishEvent({
        org_id: orgId,
        incident_id: incidentId,
        event_type: 'AGENT_STARTED',
        agent_name: task.name,
        payload: { agent_name: task.name, purpose: task.purpose },
      });

      if (stepDelay > 0) await delay(stepDelay);

      try {
        const output = await task.execute();
        run.status = AgentRunStatus.COMPLETED;
        run.completed_at = new Date().toISOString();
        run.output = output;
        state.active_runs = state.active_runs.filter((r) => r.id !== run.id);
        state.completed_runs.push(run);
        state.findings.push(output);
        await persistState(orgId, incidentId, state);
        await repo.publishEvent({
          org_id: orgId,
          incident_id: incidentId,
          event_type: 'AGENT_COMPLETED',
          agent_name: task.name,
          payload: { agent_name: task.name, run_id: run.id },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        run.status = AgentRunStatus.FAILED;
        run.completed_at = new Date().toISOString();
        run.error = msg;
        state.active_runs = state.active_runs.filter((r) => r.id !== run.id);
        state.failed_runs.push(run);
        state.errors.push(`${task.name}: ${msg}`);
        await persistState(orgId, incidentId, state);
        await repo.publishEvent({
          org_id: orgId,
          incident_id: incidentId,
          event_type: 'AGENT_FAILED',
          agent_name: task.name,
          payload: { agent_name: task.name, run_id: run.id, error: msg },
        });
      }
    }

    // Never report an investigation as COMPLETED if every agent failed.
    if (state.completed_runs.length === 0 && state.failed_runs.length > 0) {
      state.status = InvestigationStage.FAILED;
      state.current_stage = InvestigationStage.FAILED;
      state.completed_at = new Date().toISOString();
      await persistState(orgId, incidentId, state);
      await repo.updateIncidentStatus(incidentId, orgId, IncidentStatus.FAILED, { allowSame: true });
      await repo.updateInvestigationJob(job.id, {
        status: 'FAILED',
        last_error: state.errors.join('; '),
        completed_at: state.completed_at,
      });
      await repo.publishEvent({
        org_id: orgId,
        incident_id: incidentId,
        event_type: 'INVESTIGATION_FAILED',
        payload: {
          completed: 0,
          failed: state.failed_runs.length,
          errors: state.errors,
        },
      });
      return state;
    }

    state.status = InvestigationStage.AGGREGATING;
    state.current_stage = InvestigationStage.AGGREGATING;
    await persistState(orgId, incidentId, state);
    if (stepDelay > 0) await delay(Math.min(120, stepDelay));

    state.status = InvestigationStage.COMPLETED;
    state.current_stage = InvestigationStage.COMPLETED;
    state.completed_at = new Date().toISOString();
    state.timeline = buildInvestigationTimeline(
      await repo.listEvidence(incidentId, orgId),
      state.started_at,
    );
    await persistState(orgId, incidentId, state);
    await repo.updateInvestigationJob(job.id, {
      status: 'COMPLETED',
      completed_at: state.completed_at,
    });
    await repo.publishEvent({
      org_id: orgId,
      incident_id: incidentId,
      event_type: 'INVESTIGATION_COMPLETED',
      payload: {
        completed: state.completed_runs.length,
        failed: state.failed_runs.length,
        partial_failure: state.failed_runs.length > 0,
      },
    });
    return state;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    state.status = InvestigationStage.FAILED;
    state.current_stage = InvestigationStage.FAILED;
    state.completed_at = new Date().toISOString();
    state.errors.push(msg);
    try {
      await persistState(orgId, incidentId, state);
    } catch {
      // Best-effort failure persistence.
    }
    try {
      await repo.updateIncidentStatus(incidentId, orgId, IncidentStatus.FAILED, { allowSame: true });
    } catch {
      // Preserve terminal status if already transitioned.
    }
    try {
      await repo.updateInvestigationJob(job.id, {
        status: 'FAILED',
        last_error: msg,
        completed_at: state.completed_at,
      });
    } catch {
      // Best-effort job status update.
    }
    try {
      await repo.publishEvent({
        org_id: orgId,
        incident_id: incidentId,
        event_type: 'INVESTIGATION_FAILED',
        payload: { error: msg },
      });
    } catch {
      // Best-effort failure event publish.
    }
    return state;
  } finally {
    clearInterval(renewTimer);
    activeLocalLocks.delete(key);
    await coordinator.releaseJobLock(key, ownerId).catch(() => {});
  }
}
