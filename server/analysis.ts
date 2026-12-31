import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  hashContent,
  isValidGitCommitHash,
  redactSensitiveText,
  safeFetch,
  validateRemediationCommands,
} from './security.ts';
import { getRepository } from './repository.ts';
import { buildInvestigationTimeline } from './investigationSchema.ts';
import {
  ApprovalStatus,
  IncidentStatus,
  InvalidTransitionError,
  RemediationStatus,
  RemediationType,
  computeConfidenceBand,
} from './types.ts';
import type {
  ApprovalRecord,
  ConfidenceBreakdown,
  ContradictionRecord,
  EvidenceRecord,
  FindingRecord,
  IncidentRecord,
  RemediationProposal,
  RootCauseAnalysis,
  RootCauseHypothesis,
  RuledOutHypothesis,
} from './types.ts';

export function classifyRemediationReversibility(action: string): 'REVERSIBLE' | 'IRREVERSIBLE' | 'UNKNOWN' {
  const normalized = action.toLowerCase();
  if (/\b(drop|delete|destroy|truncate|force[- ]push|schema migration|irreversible)\b/.test(normalized)) {
    return 'IRREVERSIBLE';
  }
  if (/\b(read[- ]only|investigate|collect evidence|analyze)\b/.test(normalized)) return 'REVERSIBLE';
  return 'UNKNOWN';
}

// Per-incident concurrency lock so simultaneous analyzeIncident() calls coalesce to one RCA.
const inFlightAnalysis = new Map<
  string,
  Promise<{
    rca: RootCauseAnalysis;
    remediation_proposals: RemediationProposal[];
    approvals: ApprovalRecord[];
  }>
>();

function parseValidTimestamp(ts: string | null | undefined): number | null {
  if (!ts || typeof ts !== 'string') return null;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : null;
}

export function deduplicateEvidence(evidence: EvidenceRecord[]): EvidenceRecord[] {
  const seen = new Set<string>();
  const out: EvidenceRecord[] = [];
  for (const item of evidence) {
    const hash = item.content_hash ?? hashContent(item.content.trim());
    const key = `${item.source_type}:${item.source_reference}:${hash}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function deduplicateFindings(findings: FindingRecord[]): FindingRecord[] {
  const seen = new Set<string>();
  const out: FindingRecord[] = [];
  for (const f of findings) {
    const key = f.dedup_key ?? hashContent(`${f.agent_name}:${f.finding_type}:${f.summary}`);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

function extractDiffFiles(diffContent: string): string[] {
  const files = new Set<string>();
  for (const line of diffContent.split(/\r?\n/)) {
    const gitHeader = line.match(/^diff --git a\/(\S+) b\/(\S+)/);
    if (gitHeader && gitHeader[2] !== '/dev/null') {
      files.add(gitHeader[2]);
      continue;
    }
    const plusHeader = line.match(/^\+\+\+\s+(?:b\/)?(\S+)/);
    if (plusHeader && plusHeader[1] !== '/dev/null') {
      files.add(plusHeader[1]);
    }
  }
  return Array.from(files);
}

function extractExceptions(evidence: EvidenceRecord[]): string[] {
  const counts = new Map<string, number>();
  for (const item of evidence) {
    if (item.source_type !== 'LOG' && item.source_type !== 'STACK_TRACE') continue;
    const matches = item.content.matchAll(/\b([A-Za-z0-9_]+(?:Exception|Error))\b/g);
    for (const m of matches) {
      counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name]) => name);
}

function extractFirstDiffChangePair(diffContent: string): { removed?: string; added?: string } {
  let removed: string | undefined;
  let added: string | undefined;
  for (const line of diffContent.split(/\r?\n/)) {
    if (line.startsWith('---') || line.startsWith('+++')) continue;
    if (!removed && line.startsWith('-') && line.slice(1).trim().length > 0) {
      removed = line.slice(1).trim().slice(0, 80);
    } else if (!added && line.startsWith('+') && line.slice(1).trim().length > 0) {
      added = line.slice(1).trim().slice(0, 80);
    }
    if (removed && added) break;
  }
  return { removed, added };
}

export function detectContradictions(
  rawEvidence: EvidenceRecord[],
  rawFindings: FindingRecord[],
): ContradictionRecord[] {
  const evidence = deduplicateEvidence(rawEvidence);
  const findings = deduplicateFindings(rawFindings);
  const contradictions: ContradictionRecord[] = [];

  // Temporal contradictions (>1 hour apart across operational telemetry source types).
  // Reference documents (RUNBOOK, POSTMORTEM) are excluded because their creation/ingestion
  // timestamps naturally differ from live incident telemetry.
  const NON_TEMPORAL_SOURCES = new Set(['RUNBOOK', 'POSTMORTEM']);
  const timestamped = evidence
    .filter((e) => !NON_TEMPORAL_SOURCES.has(e.source_type))
    .map((e) => ({ item: e, ms: parseValidTimestamp(e.timestamp) }))
    .filter((entry): entry is { item: EvidenceRecord; ms: number } => entry.ms !== null);

  const seenContradictions = new Set<string>();
  const pushUnique = (record: ContradictionRecord) => {
    const key = `${record.evidence_a_id}:${record.evidence_b_id}:${record.description}`;
    if (seenContradictions.has(key)) return;
    seenContradictions.add(key);
    contradictions.push(record);
  };

  for (let i = 0; i < timestamped.length; i += 1) {
    for (let j = i + 1; j < timestamped.length; j += 1) {
      const a = timestamped[i];
      const b = timestamped[j];
      if (a.item.source_type === b.item.source_type) continue;
      const diffSec = Math.abs(a.ms - b.ms) / 1000;
      if (diffSec > 3600) {
        pushUnique({
          evidence_a_id: a.item.id,
          evidence_b_id: b.item.id,
          description: `Evidence timestamps differ significantly: ${a.item.source_type} vs ${b.item.source_type} (${Math.round(diffSec)}s apart)`,
          severity: 'LOW',
          impact_on_confidence: 0.05,
        });
      }
    }
  }

  // Git change recorded >5 minutes after log errors began.
  const gitItems = timestamped.filter(
    (entry) => entry.item.source_type === 'GIT_COMMIT' || entry.item.source_type === 'GIT_DIFF',
  );
  const logItems = timestamped.filter((entry) => entry.item.source_type === 'LOG');
  for (const g of gitItems) {
    for (const l of logItems) {
      if (g.ms > l.ms + 300_000) {
        pushUnique({
          evidence_a_id: g.item.id,
          evidence_b_id: l.item.id,
          description: `Git change (${g.item.source_reference}) occurred after log errors began.`,
          severity: 'MEDIUM',
          impact_on_confidence: 0.15,
        });
      }
    }
  }

  // Finding confidence disagreement
  for (let i = 0; i < findings.length; i += 1) {
    for (let j = i + 1; j < findings.length; j += 1) {
      const a = findings[i];
      const b = findings[j];
      if (a.confidence > 0.7 && b.confidence < 0.3) {
        const evidenceIdSet = new Set(evidence.map((item) => item.id));
        const evidenceA = a.evidence_ids.find((id) => evidenceIdSet.has(id));
        const evidenceB = b.evidence_ids.find((id) => evidenceIdSet.has(id));
        if (!evidenceA || !evidenceB) continue;
        pushUnique({
          evidence_a_id: evidenceA,
          evidence_b_id: evidenceB,
          description: `Agent '${a.agent_name}' has high confidence (${a.confidence.toFixed(2)}) while '${b.agent_name}' has low confidence (${b.confidence.toFixed(2)})`,
          severity: 'LOW',
          impact_on_confidence: 0.05,
        });
      }
    }
  }

  return contradictions;
}

export function calculateConfidenceWithBreakdown(
  rawFindings: FindingRecord[],
  rawEvidence: EvidenceRecord[],
  contradictions: ContradictionRecord[],
): { score: number; breakdown: ConfidenceBreakdown } {
  const evidence = deduplicateEvidence(rawEvidence);
  const findings = deduplicateFindings(rawFindings);

  const supportScore = (() => {
    if (findings.length === 0) return 0;
    const withEv = findings.filter((f) => f.evidence_ids.length > 0).length;
    const avgConf = findings.reduce((acc, f) => acc + f.confidence, 0) / findings.length;
    const evScore = Math.min(1, evidence.length / 5);
    return (withEv / findings.length) * 0.4 + avgConf * 0.3 + evScore * 0.3;
  })();

  const temporalScore = (() => {
    if (evidence.length === 0) return 0;
    const validTimestampCount = evidence.filter((e) => parseValidTimestamp(e.timestamp) !== null).length;
    const coverage = validTimestampCount / evidence.length;
    return coverage * 0.6 + 0.5 * 0.4;
  })();

  const correlationScore = (() => {
    const types = new Set(evidence.map((e) => e.source_type));
    const hasLog = types.has('LOG');
    const hasGit = types.has('GIT_COMMIT') || types.has('GIT_DIFF');
    const hasStack = types.has('STACK_TRACE');
    const hasRunbook = types.has('RUNBOOK');
    let pts = 0;
    if (hasLog) pts += 0.25;
    if (hasGit) pts += 0.25;
    if (hasStack) pts += 0.25;
    if (hasRunbook) pts += 0.25;
    if (hasLog && hasGit) pts += 0.1;
    if (hasStack && hasGit) pts += 0.1;
    return Math.min(1, pts);
  })();

  const docScore = (() => {
    const runbookFindings = findings.filter((f) => f.finding_type === 'RUNBOOK_MATCH');
    if (runbookFindings.length === 0) return 0;
    return runbookFindings.reduce((acc, f) => acc + f.confidence, 0) / runbookFindings.length;
  })();

  const contradictionPenalty = contradictions.reduce((acc, c) => acc + c.impact_on_confidence, 0);

  const missingDataPenalty = (() => {
    let p = 0;
    if (findings.length === 0) p += 0.3;
    if (evidence.length === 0) p += 0.3;
    if (evidence.length > 0 && evidence.length < 2) p += 0.1;
    const types = new Set(evidence.map((e) => e.source_type));
    if (!types.has('GIT_COMMIT') && !types.has('GIT_DIFF')) p += 0.1;
    return Math.min(1, p);
  })();

  const raw =
    supportScore * 0.3 +
    temporalScore * 0.2 +
    correlationScore * 0.2 +
    docScore * 0.1 -
    contradictionPenalty * 0.15 -
    missingDataPenalty * 0.1;

  return {
    score: Math.max(0, Math.min(1, raw)),
    breakdown: {
      support: Number(supportScore.toFixed(4)),
      temporal: Number(temporalScore.toFixed(4)),
      correlation: Number(correlationScore.toFixed(4)),
      documentation: Number(docScore.toFixed(4)),
      contradiction_penalty: Number(contradictionPenalty.toFixed(4)),
      missing_data_penalty: Number(missingDataPenalty.toFixed(4)),
    },
  };
}

function generateDeterministicSynthesis(
  incident: IncidentRecord,
  findings: FindingRecord[],
  evidence: EvidenceRecord[],
  contradictions: ContradictionRecord[],
): {
  title: string;
  explanation: string;
  contributing_factors: string[];
  observed_facts: string[];
  inferred_facts: string[];
  uncertainties: string[];
} {
  const observed: string[] = [];
  const inferred: string[] = [];
  const uncertainties: string[] = [];

  const diffItem = evidence.find((e) => e.source_type === 'GIT_DIFF');
  const commitItem = evidence.find((e) => e.source_type === 'GIT_COMMIT') ?? diffItem;
  const commitHash = commitItem
    ? String(commitItem.metadata.commit_hash || commitItem.source_reference || '').slice(0, 12)
    : '';
  const diffFiles = diffItem
    ? Array.from(
        new Set([
          ...(Array.isArray(diffItem.metadata.files_changed)
            ? diffItem.metadata.files_changed.map(String)
            : []),
          ...extractDiffFiles(diffItem.content),
        ]),
      )
    : [];
  const topExceptions = extractExceptions(evidence);
  const stackTraceText = [
    ...incident.stack_traces,
    ...evidence.filter((e) => e.source_type === 'STACK_TRACE').map((e) => e.content),
  ]
    .join('\n')
    .toLowerCase();
  const matchedFile =
    diffFiles.find(
      (f) =>
        stackTraceText.includes(f.toLowerCase()) ||
        stackTraceText.includes(path.basename(f).toLowerCase()),
    ) ?? diffFiles[0];

  for (const f of findings) {
    if (f.confidence > 0.5) {
      observed.push(f.summary);
    } else {
      inferred.push(f.summary);
    }
  }

  if (observed.length === 0 && evidence.length > 0) {
    for (const e of evidence.slice(0, 4)) {
      observed.push(`[${e.source_type}] Collected from ${e.source_reference}`);
    }
  }

  if (commitItem && commitHash) {
    const firstErrorMs = evidence
      .filter((item) => item.source_type === 'LOG')
      .flatMap((item) => item.content.split(/\r?\n/))
      .filter((line) => /\b(ERROR|CRITICAL|FATAL)\b/i.test(line))
      .map((line) => parseValidTimestamp(line.match(/^(\d{4}-\d{2}-\d{2}T\S+)/)?.[1] ?? null))
      .filter((timestamp): timestamp is number => timestamp !== null)
      .sort((a, b) => a - b)[0];
    const commitMs = parseValidTimestamp(commitItem.timestamp);
    inferred.push(firstErrorMs !== undefined && commitMs !== null && commitMs > firstErrorMs
      ? `Source change ${commitHash} is timestamped after the first observed error and cannot explain the incident's initial error onset.`
      : `Source change ${commitHash} is temporally associated with the ${incident.service} (${incident.environment}) failure window; this is not proof of causation.`);
  }
  if (diffItem) {
    const pair = extractFirstDiffChangePair(diffItem.content);
    if (pair.removed && pair.added) {
      inferred.push(`Diff modified \`${pair.removed}\` to \`${pair.added}\`.`);
    }
  }

  if (contradictions.length > 0) {
    for (const c of contradictions) {
      uncertainties.push(c.description);
    }
  }
  if (evidence.length === 0) {
    uncertainties.push('No evidence items were attached to this incident prior to synthesis.');
  }
  if (!findings.some((f) => f.finding_type === 'RUNBOOK_MATCH')) {
    uncertainties.push('No matching runbook finding confirmed the exact failure signature.');
  }
  if (!process.env.OLLAMA_BASE_URL) {
    uncertainties.push('Synthesized via deterministic evidence engine (no external LLM configured).');
  }

  const title = (() => {
    if (matchedFile && commitHash) {
      return `Candidate regression in ${matchedFile} (${commitHash.slice(0, 8)})`;
    }
    if (commitHash) {
      return `Candidate regression introduced by change ${commitHash.slice(0, 8)}`;
    }
    if (topExceptions.length > 0) {
      return `Recurring ${topExceptions[0]} in ${incident.service}`;
    }
    return `Deterministic analysis for ${incident.title}`;
  })();

  const explanationParts: string[] = [];
  if (evidence.length > 0) {
    explanationParts.push(
      `Correlated ${evidence.length} deduplicated evidence item(s) across ${new Set(evidence.map((e) => e.source_type)).size} source type(s) for ${incident.service} (${incident.environment}).`,
    );
  } else {
    explanationParts.push(
      `Insufficient evidence was available to establish a definitive root cause for ${incident.service} (${incident.environment}).`,
    );
  }
  if (matchedFile && commitHash) {
    explanationParts.push(`Change ${commitHash.slice(0, 8)} modifies ${matchedFile}.`);
  } else if (commitHash) {
    explanationParts.push(`Change ${commitHash.slice(0, 8)} is the closest candidate in the incident window.`);
  }
  if (topExceptions.length > 0) {
    explanationParts.push(`Observed exceptions include ${topExceptions.join(', ')}.`);
  }

  return {
    title,
    explanation: explanationParts.join(' '),
    contributing_factors: findings.slice(0, 5).map((f) => f.summary),
    observed_facts: observed.slice(0, 10),
    inferred_facts: inferred.slice(0, 10),
    uncertainties,
  };
}

function buildEvidenceLinkedHypotheses(
  synthesis: ReturnType<typeof generateDeterministicSynthesis>,
  findings: FindingRecord[],
  evidence: EvidenceRecord[],
  contradictions: ContradictionRecord[],
  timeline: ReturnType<typeof buildInvestigationTimeline>,
  createdAt: string,
): { primary: RootCauseHypothesis; alternatives: RootCauseHypothesis[]; ruled_out: RuledOutHypothesis[]; note: string } {
  const evidenceById = new Map(evidence.map((item) => [item.id, item]));
  const candidates: Array<{ title: string; explanation: string; finding: FindingRecord; ids: string[] }> = [];
  for (const finding of findings) {
    const ids = Array.from(new Set(finding.evidence_ids.filter((id) => evidenceById.has(id))));
    if (ids.length === 0) continue;
    if (finding.finding_type === 'CANDIDATE_CHANGE') {
      candidates.push({
        title: finding.summary.includes('candidate change') ? 'Candidate deployment-related change' : finding.summary.slice(0, 120),
        explanation: `${finding.summary} This is a temporal and evidence correlation, not proof of causation.`,
        finding,
        ids,
      });
    }
  }

  const poolEvidence = evidence.filter((item) =>
    (item.source_type === 'LOG' || item.source_type === 'STACK_TRACE') &&
    /pool exhausted|connection acquisition timeout|connection pool exhausted|too many connections/i.test(item.content),
  );
  if (poolEvidence.length > 0) {
    const linked = findings.find((finding) =>
      finding.finding_type === 'ERROR_BURST' && finding.evidence_ids.some((id) => poolEvidence.some((item) => item.id === id)),
    );
    if (linked) {
      const ids = Array.from(new Set(linked.evidence_ids.filter((id) => poolEvidence.some((item) => item.id === id))));
      candidates.push({
        title: 'Database connection-pool exhaustion',
        explanation: `The supplied operational evidence contains a connection acquisition timeout or exhausted-pool signature. The evidence supports the failure mode but does not establish why the pool was exhausted.`,
        finding: linked,
        ids,
      });
    }
  }

  candidates.sort((a, b) => b.finding.confidence - a.finding.confidence || a.title.localeCompare(b.title));
  const ruledOut: RuledOutHypothesis[] = [];
  const remaining: typeof candidates = [];
  for (const candidate of candidates) {
    if (candidate.finding.finding_type !== 'CANDIDATE_CHANGE' || !timeline.first_error_at) {
      remaining.push(candidate);
      continue;
    }
    const laterCommitEvidence = candidate.ids
      .map((id) => evidenceById.get(id)!)
      .filter((item) => (item.source_type === 'GIT_COMMIT' || item.source_type === 'GIT_DIFF') && parseValidTimestamp(item.timestamp) !== null && parseValidTimestamp(item.timestamp)! > Date.parse(timeline.first_error_at!));
    if (laterCommitEvidence.length === 0) {
      remaining.push(candidate);
      continue;
    }
    const errorIds = timeline.first_error_evidence_ids.filter((id) => evidenceById.has(id));
    ruledOut.push({
      id: randomUUID(),
      description: `${candidate.title} caused the first observed error`,
      evidence_evaluated_ids: Array.from(new Set([...candidate.ids, ...errorIds])),
      reason_for_exclusion: `The linked Git evidence is timestamped after the first observed error (${timeline.first_error_at}); that change cannot explain the incident's initial error onset. This does not rule out later contribution to an ongoing incident.`,
      contradicting_evidence_ids: Array.from(new Set([...laterCommitEvidence.map((item) => item.id), ...errorIds])),
      exclusion_confidence: null,
      assessment: 'DISPROVEN',
    });
  }
  const makeHypothesis = (candidate: typeof candidates[number] | null): RootCauseHypothesis => {
    const ids = candidate?.ids ?? [];
    const supportSet = new Set(ids);
    const contradictingIds = Array.from(new Set(contradictions.flatMap((item) => {
      if (supportSet.has(item.evidence_a_id) && evidenceById.has(item.evidence_b_id)) return [item.evidence_b_id];
      if (supportSet.has(item.evidence_b_id) && evidenceById.has(item.evidence_a_id)) return [item.evidence_a_id];
      return [];
    })));
    const linked = ids.map((id) => evidenceById.get(id)!).filter(Boolean);
    const commitShas = Array.from(new Set(linked.flatMap((item) => {
      const hash = item.metadata.commit_hash;
      return isValidGitCommitHash(hash) ? [String(hash).toLowerCase()] : [];
    })));
    const deploymentIds = Array.from(new Set(linked.flatMap((item) => {
      const id = item.metadata.deployment_id ?? item.metadata.deploymentId;
      return typeof id === 'string' && id.trim() ? [id.trim()] : [];
    })));
    const times = linked.map((item) => parseValidTimestamp(item.timestamp)).filter((v): v is number => v !== null).sort((a, b) => a - b);
    const confidence = candidate ? Number(candidate.finding.confidence.toFixed(4)) : 0;
    const confidenceReasoning = candidate
      ? `Uses the deterministic ${candidate.finding.agent_name} finding confidence (${confidence.toFixed(4)}) and only its ${ids.length} evidence reference(s) that exist on this incident. No causal multiplier is applied. ${contradictingIds.length} linked contradicting evidence reference(s).`
      : 'No causal finding with valid supporting evidence was available; confidence is 0 and the hypothesis remains insufficiently investigated.';
    return {
      id: randomUUID(),
      title: candidate?.title ?? synthesis.title,
      explanation: candidate?.explanation ?? 'No evidence-linked causal hypothesis could be established from the current findings.',
      confidence,
      confidence_reasoning: confidenceReasoning,
      supporting_evidence_ids: ids,
      contradicting_evidence_ids: contradictingIds,
      contributing_factors: candidate ? [candidate.finding.summary] : [],
      relevant_git_commit_shas: commitShas,
      relevant_deployment_ids: deploymentIds,
      relevant_time_window: {
        start: times.length ? new Date(times[0]).toISOString() : null,
        end: times.length ? new Date(times[times.length - 1]).toISOString() : null,
      },
      assessment: candidate ? 'SUPPORTED_CANDIDATE' : 'INSUFFICIENT_EVIDENCE',
      created_at: createdAt,
    };
  };
  const primary = makeHypothesis(remaining[0] ?? null);
  const alternatives = remaining.slice(1).map((candidate) => makeHypothesis(candidate));
  return {
    primary,
    alternatives,
    ruled_out: ruledOut,
    note: ruledOut.length > 0
      ? `${ruledOut.length} narrowly scoped hypothesis/hypotheses were ruled out by observed temporal order. Other candidate causes remain uncertain; correlation is not causation.`
      : remaining.length === 0
        ? 'No hypothesis was ruled out. Evidence is insufficient to disprove or classify a causal explanation.'
        : 'No hypothesis was ruled out because the available evidence does not disprove the remaining candidates. Correlation is not causation.',
  };
}

async function tryOllamaSynthesisSummary(
  incident: IncidentRecord,
  fallbackExplanation: string,
  observedFacts: string[],
): Promise<{ explanation: string; tokens: number }> {
  const baseUrl = process.env.OLLAMA_BASE_URL?.trim();
  const model = process.env.OLLAMA_MODEL?.trim() || 'llama3.2';
  if (!baseUrl) {
    return { explanation: fallbackExplanation, tokens: 0 };
  }
  try {
    const shouldRedact = process.env.OLLAMA_REDACT_INCIDENT_DATA !== 'false';
    const endpoint = `${baseUrl.replace(/\/$/, '')}/api/generate`;
    const parsedUrl = new URL(endpoint);
    const parsedHost = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const isLoopback = parsedHost === 'localhost' || parsedHost === '127.0.0.1' || parsedHost === '::1';
    // L-2: Default to HTTPS for remote hosts. Allow HTTP only on loopback or explicit opt-in.
    const allowHttp = isLoopback || process.env.OLLAMA_ALLOW_HTTP === 'true';
    const allowPrivate = isLoopback || process.env.OLLAMA_ALLOW_PRIVATE === 'true';

    const safeTitle = shouldRedact ? redactSensitiveText(incident.title) : incident.title;
    const safeFacts = observedFacts
      .slice(0, 6)
      .map((f, i) => `${i + 1}. ${shouldRedact ? redactSensitiveText(f) : f}`);

    const prompt = [
      'Summarize the probable root cause in 2 concise sentences using ONLY the observed facts below.',
      `Incident: ${safeTitle} (${incident.service}, ${incident.environment})`,
      ...safeFacts,
    ].join('\n');

    const res = await safeFetch(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, prompt, stream: false }),
      },
      {
        allowedHosts: [parsedHost],
        allowHttp,
        allowPrivate,
        maxRedirects: 0,
        timeoutMs: 4000,
      },
    );
    if (!res.ok) return { explanation: fallbackExplanation, tokens: 0 };
    const data = (await res.json()) as { response?: string; eval_count?: number };
    const text =
      typeof data.response === 'string' && data.response.trim()
        ? data.response.trim()
        : fallbackExplanation;
    return { explanation: text.slice(0, 1200), tokens: Number(data.eval_count ?? 0) };
  } catch {
    return { explanation: fallbackExplanation, tokens: 0 };
  }
}

function generateProposals(
  rca: RootCauseAnalysis,
  evidence: EvidenceRecord[],
  incidentSeverity: IncidentRecord['severity'],
): RemediationProposal[] {
  const now = new Date().toISOString();
  const proposals: RemediationProposal[] = [];

  const extraSafetyFields = (
    type: RemediationProposal['type'],
    strategy: RemediationProposal['strategy_assessment'],
    commands: string[],
  ): Pick<RemediationProposal, 'idempotency_key' | 'reversibility' | 'snapshot_requirements' | 'strategy_assessment' | 'verification' | 'required_approval_level'> => ({
    // One proposal of each type is generated per persisted RCA. Keep this key
    // independent of evidence so reruns cannot mint a new logical proposal.
    idempotency_key: `rem_${hashContent(`${rca.org_id}:${rca.incident_id}:${rca.id}:${type}`)}`,
    reversibility: classifyRemediationReversibility(
      type === RemediationType.INVESTIGATION ? 'read-only investigation' : `${type} ${strategy.rationale}`,
    ),
    snapshot_requirements: type === RemediationType.INVESTIGATION
      ? [{ type: 'No change snapshot required', required: false, status: 'NOT_REQUIRED', reference: null }]
      : [
          { type: 'Current Git revision and repository state', required: true, status: 'UNAVAILABLE', reference: null },
          { type: 'Deployment metadata and known-good revision', required: true, status: 'UNAVAILABLE', reference: null },
          { type: 'Database checkpoint or migration state', required: true, status: 'UNAVAILABLE', reference: null },
        ],
    strategy_assessment: strategy,
    verification: {
      commands,
      expected_result: commands.length ? 'The operator must compare the observed output with the active service health and incident symptoms before closing the incident.' : 'No safe exact verification command can be generated without a verified service health endpoint and deployment context.',
      unavailable_context: commands.length ? ['Service-specific health endpoint is not present in incident evidence.'] : ['Verified repository, deployment, and service health context are unavailable.'],
    },
    required_approval_level: 'ENGINEER',
  });

  const gitEvidence = evidence.filter((item) => item.source_type === 'GIT_COMMIT' || item.source_type === 'GIT_DIFF');
  const hasSyntheticCommit = gitEvidence.some((item) => item.metadata.synthetic === true);
  const hasDeploymentContext = evidence.some((item) => {
    const deploymentId = item.metadata.deployment_id ?? item.metadata.deploymentId;
    return typeof deploymentId === 'string' && deploymentId.trim().length > 0;
  });
  const hasDiff = gitEvidence.some((item) => item.source_type === 'GIT_DIFF');
  const hasKnownGoodState = gitEvidence.some((item) =>
    item.metadata.synthetic !== true &&
    isValidGitCommitHash(item.metadata.commit_hash) &&
    item.metadata.known_good_revision_verified === true &&
    isValidGitCommitHash(item.metadata.known_good_revision),
  );
  const hasVerifiedCorrectivePatch = gitEvidence.some((item) =>
    item.source_type === 'GIT_DIFF' && item.metadata.corrective_patch_verified === true,
  );
  const migrationContext = evidence.some((item) => /schema migration|database migration|ALTER TABLE|DROP TABLE/i.test(item.content));
  const severityConsideration = incidentSeverity === 'SEV1'
    ? 'SEV1 urgency is high, but does not override missing repository, compatibility, or snapshot evidence.'
    : incidentSeverity === 'SEV2'
      ? 'SEV2 impact warrants prompt action, while missing rollback and compatibility context remains a gating uncertainty.'
      : `${incidentSeverity} severity is recorded; the strategy remains evidence-led and does not lower approval requirements.`;
  const strategy: RemediationProposal['strategy_assessment'] = {
    preferred: hasSyntheticCommit || (!hasDeploymentContext && !hasDiff)
      ? 'INVESTIGATE'
      : hasKnownGoodState
        ? 'ROLLBACK'
        : hasVerifiedCorrectivePatch
          ? 'ROLL_FORWARD'
          : 'INVESTIGATE',
    rationale: hasSyntheticCommit
      ? 'The only supplied commit record is explicitly synthetic, and there is no verified deployment or diff context. Investigate against the real repository before choosing rollback or roll-forward.'
      : !hasDeploymentContext && !hasDiff
        ? 'No deployment identity or diff is available to validate impact or compatibility. Gather those facts before choosing a direction.'
        : hasKnownGoodState
          ? 'Attached evidence identifies a verified known-good revision and deployment context, so rollback is the leading option. Confirm dependencies and migration impact before approval.'
          : hasVerifiedCorrectivePatch
            ? 'Attached evidence marks a corrective diff as verified. A roll-forward is the leading option, but compatibility and production verification still require review.'
            : 'Deployment or diff evidence is present, but there is no verified known-good revision or verified corrective patch. Investigate before selecting rollback or roll-forward.',
    incident_severity: incidentSeverity,
    severity_consideration: severityConsideration,
    suspected_cause: rca.primary_hypothesis.title,
    deployment_history_available: hasDeploymentContext,
    known_good_previous_state_available: hasKnownGoodState,
    compatibility_risk: 'UNKNOWN: no verified compatibility or test result is attached.',
    database_migration_impact: migrationContext
      ? 'Migration or schema evidence is present; rollback compatibility requires operator review.'
      : 'UNKNOWN: no verified migration history or checkpoint is attached.',
    rollback_impact: 'Rollback may remove later dependent changes and may not reverse data or schema migrations.',
    roll_forward_impact: 'Roll-forward may preserve unrelated changes but compatibility, test results, and service health effects are unverified.',
    rollback_considerations: [
      'May remove unrelated changes introduced after the candidate revision.',
      'Database migrations or state changes may not be reversible.',
      hasKnownGoodState ? 'A known-good previous revision is marked verified in attached evidence.' : 'A verified known-good previous revision is not present in the current evidence.',
    ],
    roll_forward_considerations: [severityConsideration, 'No corrective patch is supplied unless a GIT_DIFF is attached.', 'Compatibility and test results are unavailable.', 'A roll-forward could preserve unrelated changes but may introduce another regression.'],
  };

  const gitCandidates = evidence.filter(
    (e) =>
      (e.source_type === 'GIT_COMMIT' || e.source_type === 'GIT_DIFF') &&
      e.metadata.synthetic !== true &&
      strategy.preferred === 'ROLLBACK' &&
      e.metadata.known_good_revision_verified === true &&
      isValidGitCommitHash(e.metadata.commit_hash),
  );
  if (gitCandidates.length > 0) {
    const commitHash = String(gitCandidates[0].metadata.commit_hash).trim();
    const commands = [`git revert --no-edit ${commitHash}`];
    const validation = validateRemediationCommands(commands, RemediationType.ROLLBACK);
    proposals.push({
      id: randomUUID(),
      org_id: rca.org_id,
      incident_id: rca.incident_id,
      rca_id: rca.id,
      type: RemediationType.ROLLBACK,
      risk_level: validation.risk_level,
      safety_status: validation.allowed ? 'ALLOWED_FOR_REVIEW' : 'BLOCKED',
      safety_reasons: validation.reasons,
      title: `Rollback commit ${commitHash.slice(0, 8)}`,
      description: `Revert commit ${commitHash.slice(0, 8)} to restore previous behavior.`,
      rationale: `The RCA identifies commit ${commitHash.slice(0, 8)} as a likely contributor to the incident.`,
      expected_effect: 'Restore application to state before the triggering commit',
      risks: [
        'Changes introduced after the reverted commit will also be affected',
        'Database migrations may not be automatically reverted',
      ],
      prerequisites: [
        'Verify no critical changes depend on this commit',
        'Notify team of rollback',
      ],
      preconditions: [
        'Confirm this evidence SHA exists in the intended local repository.',
        'Confirm the target commit is the triggering change and review all later dependent changes.',
        'Review migration and data compatibility before applying a revert.',
        'Confirm a current repository and deployment snapshot has been captured outside Incident Commander.',
      ],
      commands,
      ...extraSafetyFields(RemediationType.ROLLBACK, strategy, ['git status --short', 'git log -1 --oneline']),
      patch_summary: '',
      evidence_ids: gitCandidates.map((e) => e.id),
      requires_approval: true,
      execution_enabled: false,
      status: validation.allowed ? RemediationStatus.PROPOSED : RemediationStatus.BLOCKED,
      created_at: now,
    });
  }

  const diffEvidence = evidence.filter((e) => e.source_type === 'GIT_DIFF');
  const affectedFiles = new Set<string>();
  for (const item of diffEvidence) {
    const files = item.metadata.files_changed;
    if (Array.isArray(files)) {
      for (const f of files) affectedFiles.add(String(f));
    }
    for (const f of extractDiffFiles(item.content)) {
      affectedFiles.add(f);
    }
  }
  if (affectedFiles.size > 0 && strategy.preferred === 'ROLL_FORWARD') {
    const filesList = Array.from(affectedFiles).sort().slice(0, 10);
    const validation = validateRemediationCommands([], RemediationType.PATCH);
    proposals.push({
      id: randomUUID(),
      org_id: rca.org_id,
      incident_id: rca.incident_id,
      rca_id: rca.id,
      type: RemediationType.PATCH,
      risk_level: validation.risk_level,
      safety_status: 'ALLOWED_FOR_REVIEW',
      safety_reasons: validation.reasons,
      title: 'Patch affected files',
      description: `Prepare a targeted patch for ${filesList.length} affected file(s) identified in the RCA.`,
      rationale: 'The RCA correlates the incident with changes in the files listed below.',
      expected_effect: 'Address the defect while preserving unrelated changes',
      risks: [
        'Patch may introduce new regressions',
        'Full test suite should be run before deployment',
      ],
      prerequisites: [
        'Review all affected files',
        'Run full test suite',
        'Verify patch addresses root cause',
      ],
      preconditions: [
        'Review the evidence-linked diff in the intended repository.',
        'Confirm a corrective patch is available and compatible with current schema and dependencies.',
        'Capture and verify required pre-change snapshots outside Incident Commander.',
      ],
      commands: [],
      ...extraSafetyFields(RemediationType.PATCH, strategy, []),
      patch_summary: `Affected files:\n${filesList.map((f) => `  - ${f}`).join('\n')}\n`,
      evidence_ids: diffEvidence.map((e) => e.id),
      requires_approval: true,
      execution_enabled: false,
      status: RemediationStatus.PROPOSED,
      created_at: now,
    });
  }

  if (proposals.length === 0) {
    const validation = validateRemediationCommands([], RemediationType.INVESTIGATION);
    proposals.push({
      id: randomUUID(),
      org_id: rca.org_id,
      incident_id: rca.incident_id,
      rca_id: rca.id,
      type: RemediationType.INVESTIGATION,
      risk_level: validation.risk_level,
      safety_status: 'ALLOWED_FOR_REVIEW',
      safety_reasons: validation.reasons,
      title: 'Continue investigation',
      description: 'The RCA has insufficient evidence for a specific remediation. Gather more evidence before acting.',
      rationale: `Confidence: ${rca.confidence.toFixed(2)} (${rca.confidence_band}). More evidence is needed.`,
      expected_effect: 'Gather additional evidence to improve RCA confidence',
      risks: [],
      prerequisites: [],
      preconditions: ['Collect verified deployment, repository, service health, and database migration context before selecting a change.'],
      commands: [],
      ...extraSafetyFields(RemediationType.INVESTIGATION, strategy, []),
      patch_summary: '',
      evidence_ids: rca.supporting_evidence_ids,
      requires_approval: true,
      execution_enabled: false,
      status: RemediationStatus.PROPOSED,
      created_at: now,
    });
  }

  return proposals;
}

async function performAnalysis(
  incidentId: string,
  orgId: string,
): Promise<{
  rca: RootCauseAnalysis;
  remediation_proposals: RemediationProposal[];
  approvals: ApprovalRecord[];
}> {
  const repo = getRepository();
  const incident = await repo.getIncident(incidentId, orgId);
  if (!incident) {
    throw new Error(`Incident not found: ${incidentId}`);
  }

  // Idempotent: return existing analysis if already computed so decisions are never lost.
  const existingRca = await repo.getRCA(incidentId, orgId);
  if (existingRca) {
    // An RCA and its first proposal set are one review unit. Return the stored
    // set on retries so new evidence cannot replace a decision or mint a new
    // proposal/approval pair for the same RCA.
    let existingProposals = (await repo.listRemediations(incidentId, orgId))
      .filter((proposal) => proposal.rca_id === existingRca.id);
    if (existingProposals.length === 0) {
      const allExistingEvidence = await repo.listEvidence(incidentId, orgId);
      const rcaEvidenceIds = new Set(existingRca.supporting_evidence_ids);
      const rcaEvidence = allExistingEvidence.filter((item) => rcaEvidenceIds.has(item.id));
      existingProposals = await persistProposalSet(
        repo,
        existingRca,
        generateProposals(existingRca, rcaEvidence, incident.severity),
      );
    } else {
      for (const proposal of existingProposals) {
        if (proposal.requires_approval && proposal.safety_status === 'ALLOWED_FOR_REVIEW' &&
            !(await repo.getApprovalByRemediation(proposal.id, orgId))) {
          await repo.saveApproval({
            id: randomUUID(),
            org_id: orgId,
            remediation_id: proposal.id,
            incident_id: proposal.incident_id,
            status: ApprovalStatus.PENDING,
            approved_by: null,
            approved_by_uid: null,
            decision_reason: null,
            approval_token_id: null,
            approval_token_expires_at: null,
            decided_at: null,
            created_at: new Date().toISOString(),
          });
        }
      }
    }
    const existingApprovals = (await Promise.all(existingProposals.map((proposal) => repo.getApprovalByRemediation(proposal.id, orgId))))
      .filter((approval): approval is ApprovalRecord => Boolean(approval));
    if (existingProposals.length > 0) {
      await repo.updateIncidentStatus(incidentId, orgId, IncidentStatus.AWAITING_APPROVAL, { allowSame: true });
    }
    return {
      rca: existingRca,
      remediation_proposals: existingProposals,
      approvals: existingApprovals,
    };
  }

  // Enforce strict state transitions: RECEIVED cannot jump directly to AWAITING_APPROVAL.
  if (
    incident.status === IncidentStatus.RESOLVED ||
    incident.status === IncidentStatus.CLOSED
  ) {
    throw new InvalidTransitionError(
      `Cannot run RCA on incident in terminal status '${incident.status}'. Reopen the incident first.`,
    );
  }
  if (
    incident.status === IncidentStatus.RECEIVED ||
    incident.status === IncidentStatus.TRIAGING
  ) {
    throw new InvalidTransitionError(
      `Incident must complete investigation before RCA synthesis (current status: ${incident.status}).`,
    );
  }

  if (incident.status === IncidentStatus.INVESTIGATING) {
    await repo.updateIncidentStatus(incidentId, orgId, IncidentStatus.SYNTHESIZING);
  }

  await repo.publishEvent({
    org_id: orgId,
    incident_id: incidentId,
    event_type: 'RCA_STARTED',
    payload: { incident_id: incidentId },
  });

  const evidence = deduplicateEvidence(await repo.listEvidence(incidentId, orgId));
  const evidenceIdSet = new Set(evidence.map((e) => e.id));
  const validFindings = deduplicateFindings(
    (await repo.listFindings(incidentId, orgId))
      .filter((f) => f.evidence_ids.some((eid) => evidenceIdSet.has(eid))),
  );

  const contradictions = detectContradictions(evidence, validFindings);
  const { score: confidenceScore, breakdown } = calculateConfidenceWithBreakdown(
    validFindings,
    evidence,
    contradictions,
  );
  const band = computeConfidenceBand(confidenceScore);

  const synthesis = generateDeterministicSynthesis(incident, validFindings, evidence, contradictions);
  const investigation = await repo.getInvestigation(incidentId, orgId);
  const timeline = buildInvestigationTimeline(evidence, investigation?.state.started_at ?? null);
  const llmEnhanced = await tryOllamaSynthesisSummary(
    incident,
    synthesis.explanation,
    synthesis.observed_facts,
  );
  if (llmEnhanced.tokens > 0) {
    await repo.recordUsage(orgId, { inference_tokens: llmEnhanced.tokens });
  }

  const now = new Date().toISOString();
  const hypothesisSet = buildEvidenceLinkedHypotheses(
    synthesis,
    validFindings,
    evidence,
    contradictions,
    timeline,
    now,
  );
  const hypothesisEvidenceIds = Array.from(new Set([
    ...hypothesisSet.primary.supporting_evidence_ids,
    ...hypothesisSet.alternatives.flatMap((hypothesis) => hypothesis.supporting_evidence_ids),
  ]));
  const actualEvidenceIds = new Set(evidence.map((item) => item.id));
  const contradictingEvidenceIds = Array.from(new Set(contradictions.flatMap((item) => [item.evidence_a_id, item.evidence_b_id])))
    .filter((id) => actualEvidenceIds.has(id));

  const rca: RootCauseAnalysis = {
    id: randomUUID(),
    org_id: orgId,
    incident_id: incidentId,
    primary_hypothesis: hypothesisSet.primary,
    alternative_hypotheses: hypothesisSet.alternatives,
    ruled_out_hypotheses: hypothesisSet.ruled_out,
    hypothesis_assessment_note: hypothesisSet.note,
    narrative_summary: evidence.length > 0 ? llmEnhanced.explanation : synthesis.explanation,
    timeline,
    confidence: confidenceScore,
    confidence_band: band,
    confidence_breakdown: breakdown,
    contradictions,
    supporting_evidence_ids: hypothesisEvidenceIds,
    contradicting_evidence_ids: contradictingEvidenceIds,
    observed_facts: synthesis.observed_facts,
    inferred_facts: synthesis.inferred_facts,
    uncertainties: evidence.length === 0
      ? [...synthesis.uncertainties, 'No attached evidence is available to support a causal hypothesis.']
      : synthesis.uncertainties,
    created_at: now,
  };

  const savedRca = await repo.saveRCA(rca);
  await repo.publishEvent({
    org_id: orgId,
    incident_id: incidentId,
    event_type: 'RCA_COMPLETED',
    payload: { confidence: Number(confidenceScore.toFixed(2)), confidence_band: band },
  });

  const proposals = await persistProposalSet(repo, savedRca, generateProposals(savedRca, evidence, incident.severity));
  const approvals: ApprovalRecord[] = [];
  for (const proposal of proposals) {
    const approval = await repo.getApprovalByRemediation(proposal.id, orgId);
    if (approval) approvals.push(approval);
  }

  await repo.updateIncidentStatus(incidentId, orgId, IncidentStatus.AWAITING_APPROVAL, { allowSame: true });

  return { rca: savedRca, remediation_proposals: proposals, approvals };
}

async function persistProposalSet(
  repo: ReturnType<typeof getRepository>,
  rca: RootCauseAnalysis,
  candidates: RemediationProposal[],
): Promise<RemediationProposal[]> {
  const proposals: RemediationProposal[] = [];
  for (const candidate of candidates) {
    const proposal = await repo.addRemediation(candidate);
    proposals.push(proposal);
    const wasInserted = proposal.id === candidate.id;
    if (wasInserted) {
      await repo.publishEvent({
        org_id: rca.org_id,
        incident_id: rca.incident_id,
        event_type: 'REMEDIATION_PROPOSED',
        payload: {
          remediation_id: proposal.id,
          type: proposal.type,
          title: proposal.title,
          risk_level: proposal.risk_level,
          safety_status: proposal.safety_status,
        },
      });
    }
    if (proposal.requires_approval && proposal.safety_status === 'ALLOWED_FOR_REVIEW' && !(await repo.getApprovalByRemediation(proposal.id, rca.org_id))) {
      const approval = await repo.saveApproval({
        id: randomUUID(),
        org_id: rca.org_id,
        remediation_id: proposal.id,
        incident_id: rca.incident_id,
        status: ApprovalStatus.PENDING,
        approved_by: null,
        approved_by_uid: null,
        decision_reason: null,
        approval_token_id: null,
        approval_token_expires_at: null,
        decided_at: null,
        created_at: new Date().toISOString(),
      });
      await repo.publishEvent({
        org_id: rca.org_id,
        incident_id: rca.incident_id,
        event_type: 'APPROVAL_REQUIRED',
        payload: { remediation_id: proposal.id, approval_id: approval.id },
      });
    }
  }
  return proposals;
}

export async function analyzeIncident(
  incidentId: string,
  orgId: string,
): Promise<{
  rca: RootCauseAnalysis;
  remediation_proposals: RemediationProposal[];
  approvals: ApprovalRecord[];
}> {
  const key = `${orgId}:${incidentId}`;
  const pending = inFlightAnalysis.get(key);
  if (pending) {
    return pending;
  }
  const repo = getRepository();
  const promise = repo.runWithIncidentAnalysisLock(orgId, incidentId, () =>
    performAnalysis(incidentId, orgId),
  ).finally(() => {
    inFlightAnalysis.delete(key);
  });
  inFlightAnalysis.set(key, promise);
  return promise;
}
