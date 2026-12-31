import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { analyzeIncident, classifyRemediationReversibility } from '../analysis.ts';
import { buildInvestigationTimeline } from '../investigationSchema.ts';
import { getRepository } from '../repository.ts';
import { store } from '../store.ts';
import { IncidentSeverity, IncidentStatus, SourceType } from '../types.ts';
import type { EvidenceRecord, FindingRecord } from '../types.ts';

function makeIncident(tag: string) {
  const uid = `feedback_${tag}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const { org } = store.ensureUserDefaultOrg({ uid, email: `${uid}@example.test`, displayName: 'Feedback Test' });
  const incident = store.createIncident({
    org_id: org.id,
    project_id: null,
    created_by: uid,
    source: 'MANUAL',
    title: `Synthetic ${tag}`,
    severity: IncidentSeverity.SEV2,
    service: 'checkout-service',
    environment: 'production',
    status: IncidentStatus.RECEIVED,
    description: 'Synthetic incident test only.',
    stack_traces: [],
    raw_payload: {},
  });
  store.updateIncidentStatus(incident.id, org.id, IncidentStatus.INVESTIGATING);
  return { org, incident };
}

function addEvidence(incidentId: string, orgId: string, input: Partial<EvidenceRecord> & Pick<EvidenceRecord, 'source_type' | 'source_reference' | 'content' | 'timestamp'>): EvidenceRecord {
  return store.addEvidence({
    id: `ev_${Math.random().toString(36).slice(2, 12)}`,
    org_id: orgId,
    incident_id: incidentId,
    metadata: {},
    created_at: new Date().toISOString(),
    ...input,
  });
}

function addFinding(incidentId: string, orgId: string, finding: Partial<FindingRecord> & Pick<FindingRecord, 'agent_name' | 'finding_type' | 'summary' | 'confidence' | 'evidence_ids'>) {
  return store.addFinding({
    id: `finding_${Math.random().toString(36).slice(2, 12)}`,
    org_id: orgId,
    incident_id: incidentId,
    created_at: new Date().toISOString(),
    metadata: {},
    ...finding,
  });
}

function makeRetryScenario(tag: string) {
  const { org, incident } = makeIncident(tag);
  const log = addEvidence(incident.id, org.id, {
    source_type: SourceType.LOG,
    source_reference: `${tag}/app.log`,
    content: '2026-12-30T10:00:00Z ERROR checkout failed',
    timestamp: '2026-12-30T10:00:00Z',
  });
  addFinding(incident.id, org.id, {
    agent_name: 'log_triage',
    finding_type: 'ERROR_BURST',
    summary: 'Checkout errors were observed.',
    confidence: 0.6,
    evidence_ids: [log.id],
  });
  // This evidence drives the initial PATCH proposal but is deliberately not
  // linked to the RCA hypothesis, reproducing the old reduced-evidence retry.
  const diff = addEvidence(incident.id, org.id, {
    source_type: SourceType.GIT_DIFF,
    source_reference: `${tag}/diff`,
    content: 'diff --git a/src/checkout.ts b/src/checkout.ts\n+return safeResult();',
    timestamp: '2026-12-30T09:55:00Z',
    metadata: { files_changed: ['src/checkout.ts'], corrective_patch_verified: true },
  });
  return { org, incident, diff };
}

async function decideInMemoryProposal(
  orgId: string,
  proposal: { id: string; incident_id: string },
  status: 'APPROVED' | 'REJECTED',
) {
  return getRepository().decideApproval({
    orgId,
    remediationId: proposal.id,
    status,
    remediationStatus: status,
    approvedBy: 'Synthetic Reviewer',
    approvedByUid: `reviewer_${status.toLowerCase()}`,
    decisionReason: `Synthetic ${status.toLowerCase()} decision`,
  });
}

test('deployment timeline computes UTC gaps, first error spike, multiple and subsequent deployments', () => {
  const item: EvidenceRecord = {
    id: 'timeline_log', org_id: 'o', incident_id: 'i', source_type: SourceType.LOG,
    source_reference: 'synthetic.log', timestamp: null, metadata: {}, created_at: '2026-01-01T00:00:00Z',
    content: [
      '2026-12-30T14:00:00Z INFO deployment started version=2.4.0',
      '2026-12-30T14:02:10Z INFO deployment completed version=2.4.0',
      '2026-12-30T14:04:32Z ERROR first failure',
      '2026-12-30T14:04:33Z ERROR second failure',
      '2026-12-30T14:04:34Z ERROR third failure',
      '2026-12-30T14:04:35Z ERROR fourth failure',
      '2026-12-30T14:04:36Z ERROR fifth failure',
      '2026-12-30T14:10:00Z INFO deployment started version=2.4.1',
      '2026-12-30T14:11:00Z INFO deployment completed version=2.4.1',
      '2026-12-30T14:20:00Z INFO deployment started version=2.4.1',
      '2026-12-30T14:21:00Z INFO deployment completed version=2.4.1',
    ].join('\n'),
  };
  const timeline = buildInvestigationTimeline([item], '2026-12-30T14:05:00-05:00');
  assert.equal(timeline.deployment_to_first_error_gap_seconds, 142);
  assert.equal(timeline.deployment_to_first_error_gap_display, '2 minutes 22 seconds');
  assert.equal(timeline.first_error_at, '2026-12-30T14:04:32.000Z');
  assert.equal(timeline.first_error_spike_at, '2026-12-30T14:04:36.000Z');
  assert.equal(timeline.investigation_started_at, '2026-12-30T19:05:00.000Z');
  assert.equal(timeline.deployments.length, 3);
  assert.equal(timeline.relevant_subsequent_deployments.length, 2);
  assert.equal(timeline.relevant_subsequent_deployments[0].version, '2.4.1');
});

test('timeline distinguishes missing timestamps from a zero-second gap', () => {
  const item: EvidenceRecord = {
    id: 'missing_time', org_id: 'o', incident_id: 'i', source_type: SourceType.LOG,
    source_reference: 'synthetic.log', content: 'ERROR without a timestamp', timestamp: null, metadata: {}, created_at: '2026-01-01T00:00:00Z',
  };
  const timeline = buildInvestigationTimeline([item], null);
  assert.equal(timeline.first_error_at, null);
  assert.equal(timeline.deployment_to_first_error_gap_seconds, null);
  assert.match(timeline.deployment_to_first_error_gap_display, /Unavailable/);
});

test('RCA hypotheses reference only supporting evidence, retain contradictions, and do not rule out unsupported candidates', async () => {
  const { org, incident } = makeIncident('hypothesis');
  const log = addEvidence(incident.id, org.id, {
    source_type: SourceType.LOG, source_reference: 'synthetic/app.log',
    content: '2026-12-30T10:00:00Z ERROR checkout failed; database pool exhausted active=20 idle=0', timestamp: '2026-12-30T10:00:00Z',
  });
  const commit = addEvidence(incident.id, org.id, {
    source_type: SourceType.GIT_COMMIT, source_reference: 'abcdef123456',
    content: 'commit abcdef123456\nrefactor checkout transaction', timestamp: '2026-12-30T10:10:00Z',
    metadata: { commit_hash: 'abcdef123456' },
  });
  const earlierCommit = addEvidence(incident.id, org.id, {
    source_type: SourceType.GIT_COMMIT, source_reference: 'fedcba987654',
    content: 'commit fedcba987654 earlier candidate', timestamp: '2026-12-30T09:50:00Z',
    metadata: { commit_hash: 'fedcba987654' },
  });
  addFinding(incident.id, org.id, {
    agent_name: 'log_triage', finding_type: 'ERROR_BURST', summary: 'One checkout error was observed.',
    confidence: 0.62, evidence_ids: [log.id, 'missing-evidence-id'],
  });
  addFinding(incident.id, org.id, {
    agent_name: 'git_forensics', finding_type: 'CANDIDATE_CHANGE', summary: 'One candidate change was observed.',
    confidence: 0.55, evidence_ids: [commit.id],
  });
  addFinding(incident.id, org.id, {
    agent_name: 'git_forensics', finding_type: 'CANDIDATE_CHANGE', summary: 'An earlier candidate change was observed.',
    confidence: 0.54, evidence_ids: [earlierCommit.id],
  });

  const result = await analyzeIncident(incident.id, org.id);
  const allEvidenceIds = new Set([log.id, commit.id, earlierCommit.id]);
  const hypotheses = [result.rca.primary_hypothesis, ...result.rca.alternative_hypotheses];
  assert.ok(hypotheses.length >= 2);
  for (const hypothesis of hypotheses) {
    assert.ok(hypothesis.id);
    assert.ok(hypothesis.confidence_reasoning);
    assert.ok(hypothesis.supporting_evidence_ids.every((id) => allEvidenceIds.has(id)));
    assert.ok(hypothesis.contradicting_evidence_ids.every((id) => allEvidenceIds.has(id)));
  }
  const earlierCandidate = hypotheses.find((hypothesis) => hypothesis.relevant_git_commit_shas.includes('fedcba987654'));
  assert.ok(earlierCandidate);
  assert.equal(earlierCandidate.assessment, 'SUPPORTED_CANDIDATE');
  assert.equal(result.rca.primary_hypothesis.contradicting_evidence_ids.includes(commit.id), true);
  assert.equal(result.rca.ruled_out_hypotheses.length, 1);
  assert.match(result.rca.ruled_out_hypotheses[0].reason_for_exclusion, /after the first observed error/);
  assert.ok(result.rca.ruled_out_hypotheses[0].evidence_evaluated_ids.includes(log.id));
  assert.ok(result.rca.ruled_out_hypotheses[0].evidence_evaluated_ids.includes(commit.id));
  assert.match(result.rca.hypothesis_assessment_note, /temporal order/);
  for (const contradiction of result.rca.contradictions) {
    assert.ok(allEvidenceIds.has(contradiction.evidence_a_id));
    assert.ok(allEvidenceIds.has(contradiction.evidence_b_id));
  }
  assert.equal(result.rca.primary_hypothesis.supporting_evidence_ids.includes('missing-evidence-id'), false);
});

test('missing evidence yields zero hypothesis confidence and an explicit insufficient-evidence assessment', async () => {
  const { org, incident } = makeIncident('no-evidence');
  const result = await analyzeIncident(incident.id, org.id);
  assert.equal(result.rca.primary_hypothesis.confidence, 0);
  assert.equal(result.rca.primary_hypothesis.assessment, 'INSUFFICIENT_EVIDENCE');
  assert.deepEqual(result.rca.primary_hypothesis.supporting_evidence_ids, []);
  assert.ok(result.rca.uncertainties.some((item) => /No attached evidence/.test(item)));
  assert.deepEqual(result.rca.ruled_out_hypotheses, []);
  const proposal = result.remediation_proposals[0];
  assert.equal(proposal.strategy_assessment.preferred, 'INVESTIGATE');
  assert.equal(proposal.strategy_assessment.incident_severity, 'SEV2');
  assert.equal(proposal.strategy_assessment.deployment_history_available, false);
  assert.equal(proposal.strategy_assessment.known_good_previous_state_available, false);
  assert.match(proposal.strategy_assessment.compatibility_risk, /UNKNOWN/);
});

test('proposal safety classifies unknown and irreversible actions, exposes unavailable snapshots, and deduplicates idempotently', async () => {
  assert.equal(classifyRemediationReversibility('drop production table'), 'IRREVERSIBLE');
  assert.equal(classifyRemediationReversibility('restart an unknown service'), 'UNKNOWN');
  assert.equal(classifyRemediationReversibility('read-only investigation'), 'REVERSIBLE');
  const { org, incident } = makeIncident('remediation');
  const commit = addEvidence(incident.id, org.id, {
    source_type: SourceType.GIT_COMMIT, source_reference: '0123456789abcdef',
    content: 'commit 0123456789abcdef', timestamp: '2026-12-30T10:00:00Z',
    metadata: {
      commit_hash: '0123456789abcdef',
      deployment_id: 'synthetic-deploy-verified-by-fixture',
      known_good_revision: 'fedcba9876543210',
      known_good_revision_verified: true,
    },
  });
  addFinding(incident.id, org.id, {
    agent_name: 'git_forensics', finding_type: 'CANDIDATE_CHANGE', summary: 'Candidate commit found.',
    confidence: 0.6, evidence_ids: [commit.id],
  });
  const result = await analyzeIncident(incident.id, org.id);
  const rollback = result.remediation_proposals.find((proposal) => proposal.type === 'ROLLBACK');
  assert.ok(rollback);
  assert.equal(rollback.reversibility, 'UNKNOWN');
  assert.equal(rollback.strategy_assessment.preferred, 'ROLLBACK');
  assert.equal(rollback.requires_approval, true);
  assert.equal(rollback.execution_enabled, false);
  assert.equal(rollback.snapshot_requirements.every((snapshot) => snapshot.status === 'UNAVAILABLE'), true);
  assert.ok(rollback.idempotency_key);
  assert.ok(rollback.verification);
  assert.throws(() => store.addRemediation({ ...rollback, id: `unsafe_${rollback.id}`, requires_approval: false }), /human approval/);
  assert.throws(() => store.addRemediation({ ...rollback, id: `unsafe_reversible_${rollback.id}`, reversibility: 'REVERSIBLE', requires_approval: false }), /Every remediation proposal requires human approval/);
  assert.throws(() => store.addRemediation({ ...rollback, id: `execute_${rollback.id}`, execution_enabled: true }), /execution is disabled/);
  const duplicate = store.addRemediation({ ...rollback, id: `duplicate_${rollback.id}`, created_at: new Date().toISOString() });
  assert.equal(duplicate.id, rollback.id);
  assert.equal(store.listRemediations(incident.id, org.id).filter((proposal) => proposal.idempotency_key === rollback.idempotency_key).length, 1);
  const approval = result.approvals.find((record) => record.remediation_id === rollback.id);
  assert.ok(approval);
  approval.status = 'APPROVED';
  approval.approved_by = 'Synthetic Reviewer';
  approval.approved_by_uid = 'reviewer';
  const retried = await analyzeIncident(incident.id, org.id);
  assert.equal(retried.approvals.find((record) => record.remediation_id === rollback.id)?.status, 'APPROVED');
});

test('rejected proposal stays the only proposal after reduced-evidence retries and new evidence', async () => {
  const { org, incident, diff } = makeRetryScenario('retry-rejected');
  const first = await analyzeIncident(incident.id, org.id);
  const proposal = first.remediation_proposals[0];
  assert.equal(proposal.type, 'PATCH');
  assert.ok(first.rca.supporting_evidence_ids.every((id) => id !== diff.id));
  const decision = await decideInMemoryProposal(org.id, proposal, 'REJECTED');
  assert.equal(decision.ok, true);

  addEvidence(incident.id, org.id, {
    source_type: SourceType.GIT_COMMIT,
    source_reference: 'later-new-evidence',
    content: 'newly attached change evidence',
    timestamp: '2026-12-30T10:05:00Z',
    metadata: { commit_hash: 'abcdef123456' },
  });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const retried = await analyzeIncident(incident.id, org.id);
    assert.equal(retried.remediation_proposals.length, 1);
    assert.equal(retried.remediation_proposals[0].id, proposal.id);
    assert.equal(retried.remediation_proposals[0].status, 'REJECTED');
    assert.equal(retried.approvals.length, 1);
    assert.equal(retried.approvals[0].id, first.approvals[0].id);
    assert.equal(retried.approvals[0].status, 'REJECTED');
  }
  assert.equal(store.listRemediations(incident.id, org.id).filter((item) => item.rca_id === first.rca.id).length, 1);
});

test('approved proposal and approval identity remain unchanged across retries', async () => {
  const { org, incident } = makeRetryScenario('retry-approved');
  const first = await analyzeIncident(incident.id, org.id);
  const proposal = first.remediation_proposals[0];
  const originalApproval = first.approvals[0];
  const decision = await decideInMemoryProposal(org.id, proposal, 'APPROVED');
  assert.equal(decision.ok, true);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const retried = await analyzeIncident(incident.id, org.id);
    assert.equal(retried.remediation_proposals[0].id, proposal.id);
    assert.equal(retried.remediation_proposals[0].status, 'APPROVED');
    assert.equal(retried.approvals.length, 1);
    assert.equal(retried.approvals[0].id, originalApproval.id);
    assert.equal(retried.approvals[0].status, 'APPROVED');
  }
});

test('PostgreSQL migration enforces idempotency and approval gates while retaining execution-disabled constraint', () => {
  const migration = fs.readFileSync('db/migrations/003_remediation_safety_and_idempotency.sql', 'utf8');
  const followup = fs.readFileSync('db/migrations/004_remediation_preconditions.sql', 'utf8');
  const approvalInvariant = fs.readFileSync('db/migrations/005_all_remediations_require_approval.sql', 'utf8');
  const implementation = fs.readFileSync('server/db/postgresStore.ts', 'utf8');
  assert.match(migration, /idx_remediation_org_idempotency/);
  assert.match(migration, /reversibility_class = 'REVERSIBLE' OR requires_approval = TRUE/);
  assert.match(implementation, /ON CONFLICT \(org_id, idempotency_key\) DO NOTHING/);
  assert.match(followup, /preconditions JSONB/);
  assert.match(approvalInvariant, /CHECK \(requires_approval = TRUE\)/);
  assert.match(fs.readFileSync('db/migrations/001_initial_schema.sql', 'utf8'), /execution_enabled\s+BOOLEAN.*CHECK\s*\(\s*execution_enabled\s*=\s*FALSE\s*\)/i);
});
