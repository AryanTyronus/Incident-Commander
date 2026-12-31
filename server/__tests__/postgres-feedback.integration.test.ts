import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { fork, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { analyzeIncident } from '../analysis.ts';
import { PostgresStore } from '../db/postgresStore.ts';
import { getRepository, setRepository } from '../repository.ts';

const databaseUrl = process.env.IC_TEST_DATABASE_URL;
const rollbackDatabaseUrl = process.env.IC_MIGRATION_ROLLBACK_DATABASE_URL;

type AnalysisWorkerMessage = {
  type: 'ready' | 'snapshot' | 'result' | 'error';
  evidenceIds?: string[];
  rcaId?: string;
  proposals?: Array<{ id: string; type: string; status: string }>;
  approvals?: Array<{ id: string; remediation_id: string; status: string }>;
  error?: string;
};

function startAnalysisWorker(input: { databaseUrl: string; orgId: string; incidentId: string; pauseAfterSnapshot: boolean }) {
  return fork(fileURLToPath(new URL('../test-helpers/postgresAnalysisWorker.ts', import.meta.url)), [JSON.stringify(input)], {
    execArgv: ['--import', 'tsx'],
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
}

function waitForWorkerMessage(worker: ChildProcess, type: AnalysisWorkerMessage['type']): Promise<AnalysisWorkerMessage> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      worker.off('message', onMessage);
      reject(new Error(`Timed out waiting for PostgreSQL analysis worker message '${type}'.`));
    }, 10_000);
    const onMessage = (message: AnalysisWorkerMessage) => {
      if (message.type === 'error') {
        clearTimeout(timeout);
        worker.off('message', onMessage);
        reject(new Error(message.error ?? 'Analysis worker failed.'));
      } else if (message.type === type) {
        clearTimeout(timeout);
        worker.off('message', onMessage);
        resolve(message);
      }
    };
    worker.on('message', onMessage);
    worker.once('error', (error) => {
      clearTimeout(timeout);
      worker.off('message', onMessage);
      reject(error);
    });
  });
}

async function waitForAdvisoryLockWaiter(pool: Pool): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await pool.query(
      `SELECT COUNT(*)::int AS count FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'
         AND query ILIKE '%pg_advisory_lock%'`,
    );
    if (result.rows[0].count > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Second PostgreSQL analysis worker did not wait on the incident advisory lock.');
}

test('PostgreSQL retries preserve proposal and approval identity and deserialize legacy records', {
  skip: !databaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl });
  const repository = new PostgresStore(pool);
  const previousRepository = getRepository();
  const suffix = randomUUID().replaceAll('-', '');
  const uid = `pg_feedback_${suffix}`;
  const orgId = `pg_org_${suffix}`;
  const incidentId = `pg_inc_${suffix}`;
  const approvedIncidentId = `pg_approved_inc_${suffix}`;
  const legacyIncidentId = `pg_legacy_inc_${suffix}`;
  const rcaId = `pg_legacy_rca_${suffix}`;
  const workers: ChildProcess[] = [];

  try {
    await repository.init();
    await pool.query(
      'INSERT INTO users (uid, email, display_name) VALUES ($1,$2,$3)',
      [uid, `${uid}@example.test`, 'Disposable PostgreSQL integration test'],
    );
    await pool.query(
      'INSERT INTO organizations (id, name, slug, owner_id) VALUES ($1,$2,$3,$4)',
      [orgId, `Disposable ${suffix.slice(0, 8)}`, `pg-${suffix}`, uid],
    );
    for (const id of [incidentId, approvedIncidentId, legacyIncidentId]) {
      await pool.query(
        `INSERT INTO incidents (id, org_id, created_by, source, title, severity, service, environment, status)
         VALUES ($1,$2,$3,'MANUAL',$4,'SEV2','checkout-test','development','INVESTIGATING')`,
        [id, orgId, uid, `Disposable incident ${id}`],
      );
    }
    setRepository(repository);

    const logId = `pg_log_${suffix}`;
    await repository.addEvidence({
      id: logId, org_id: orgId, incident_id: incidentId, source_type: 'LOG',
      source_reference: `synthetic/${suffix}.log`, content: '2026-12-30T10:00:00Z ERROR test failure',
      timestamp: '2026-12-30T10:00:00Z', metadata: {}, created_at: new Date().toISOString(),
    });
    await repository.addFinding({
      id: `pg_finding_${suffix}`, org_id: orgId, incident_id: incidentId,
      agent_name: 'log_triage', finding_type: 'ERROR_BURST', summary: 'Synthetic error for retry test.',
      confidence: 0.6, evidence_ids: [logId], metadata: {}, created_at: new Date().toISOString(),
    });
    await repository.addEvidence({
      id: `pg_diff_${suffix}`, org_id: orgId, incident_id: incidentId, source_type: 'GIT_DIFF',
      source_reference: `synthetic/${suffix}.diff`, content: 'diff --git a/src/checkout.ts b/src/checkout.ts\n+return safeResult();',
      timestamp: '2026-12-30T09:55:00Z',
      metadata: { files_changed: ['src/checkout.ts'], corrective_patch_verified: true },
      created_at: new Date().toISOString(),
    });

    const initial = await analyzeIncident(incidentId, orgId);
    const proposal = initial.remediation_proposals[0];
    assert.equal(proposal.type, 'PATCH');
    assert.equal(initial.rca.supporting_evidence_ids.includes(`pg_diff_${suffix}`), false);
    const rejected = await repository.decideApproval({
      orgId, remediationId: proposal.id, status: 'REJECTED', remediationStatus: 'REJECTED',
      approvedBy: 'Disposable Reviewer', approvedByUid: uid, decisionReason: 'Rejected in integration test.',
    });
    assert.equal(rejected.ok, true);

    // Add evidence after the decision. It must not change this RCA's proposal set.
    await repository.addEvidence({
      id: `pg_new_evidence_${suffix}`, org_id: orgId, incident_id: incidentId,
      source_type: 'GIT_COMMIT', source_reference: `new/${suffix}`, content: 'Later synthetic evidence.',
      timestamp: '2026-12-30T10:05:00Z', metadata: { commit_hash: 'abcdef123456' }, created_at: new Date().toISOString(),
    });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const retried = await analyzeIncident(incidentId, orgId);
      assert.equal(retried.remediation_proposals.length, 1);
      assert.equal(retried.remediation_proposals[0].id, proposal.id);
      assert.equal(retried.remediation_proposals[0].status, 'REJECTED');
      assert.equal(retried.approvals.length, 1);
      assert.equal(retried.approvals[0].id, rejected.ok ? rejected.approval.id : '');
      assert.equal(retried.approvals[0].status, 'REJECTED');
    }

    const concurrent = await Promise.all([
      repository.addRemediation({ ...proposal, id: `pg_dup_a_${suffix}` }),
      repository.addRemediation({ ...proposal, id: `pg_dup_b_${suffix}` }),
    ]);
    assert.equal(concurrent[0].id, proposal.id);
    assert.equal(concurrent[1].id, proposal.id);
    const proposalCount = await pool.query(
      'SELECT count(*)::int AS count FROM remediation_proposals WHERE org_id = $1 AND rca_id = $2',
      [orgId, initial.rca.id],
    );
    assert.equal(proposalCount.rows[0].count, 1);
    const approvalCount = await pool.query(
      'SELECT count(*)::int AS count FROM approvals WHERE org_id = $1 AND remediation_id = $2',
      [orgId, proposal.id],
    );
    assert.equal(approvalCount.rows[0].count, 1);

    const approvedResult = await analyzeIncident(approvedIncidentId, orgId);
    const approvedProposal = approvedResult.remediation_proposals[0];
    const approved = await repository.decideApproval({
      orgId, remediationId: approvedProposal.id, status: 'APPROVED', remediationStatus: 'APPROVED',
      approvedBy: 'Disposable Reviewer', approvedByUid: uid, decisionReason: 'Approved in integration test.',
    });
    assert.equal(approved.ok, true);
    const approvedRetry = await analyzeIncident(approvedIncidentId, orgId);
    assert.equal(approvedRetry.remediation_proposals.length, 1);
    assert.equal(approvedRetry.remediation_proposals[0].id, approvedProposal.id);
    assert.equal(approvedRetry.remediation_proposals[0].status, 'APPROVED');
    assert.equal(approvedRetry.approvals[0].id, approved.ok ? approved.approval.id : '');
    assert.equal(approvedRetry.approvals[0].status, 'APPROVED');

    await assert.rejects(
      pool.query('UPDATE remediation_proposals SET requires_approval = FALSE WHERE id = $1', [proposal.id]),
      (error: unknown) => (error as { code?: string }).code === '23514',
    );

    await pool.query(
      `INSERT INTO rca_reports (id, org_id, incident_id, report, confidence, confidence_band)
       VALUES ($1,$2,$3,$4::jsonb,0.4,'LOW')`,
      [rcaId, orgId, legacyIncidentId, JSON.stringify({
        id: rcaId, org_id: orgId, incident_id: legacyIncidentId,
        primary_hypothesis: { id: 'old-hypothesis', title: 'Legacy hypothesis', explanation: 'Older record.', confidence: 0.4 },
        alternative_hypotheses: [], confidence: 0.4, confidence_band: 'LOW',
        contradictions: [], supporting_evidence_ids: [], contradicting_evidence_ids: [],
        observed_facts: [], inferred_facts: [], uncertainties: [], created_at: new Date().toISOString(),
      })],
    );
    const legacyRca = await repository.getRCA(legacyIncidentId, orgId);
    assert.equal(legacyRca?.narrative_summary, '');
    assert.deepEqual(legacyRca?.ruled_out_hypotheses, []);
    assert.equal(legacyRca?.timeline.deployment_to_first_error_gap_seconds, null);
    assert.match(legacyRca?.primary_hypothesis.confidence_reasoning ?? '', /legacy RCA/i);

    const legacyProposalId = `pg_legacy_prop_${suffix}`;
    await pool.query(
      `INSERT INTO remediation_proposals (
         id, org_id, incident_id, rca_id, type, risk_level, safety_status, title, description,
         rationale, expected_effect, requires_approval, execution_enabled, status, idempotency_key
       ) VALUES ($1,$2,$3,$4,'INVESTIGATION','LOW','ALLOWED_FOR_REVIEW','Legacy proposal',
         'Older persisted row.','Legacy rationale.','Gather context.',TRUE,FALSE,'PROPOSED',$5)`,
      [legacyProposalId, orgId, legacyIncidentId, rcaId, `legacy_${legacyProposalId}`],
    );
    const legacyProposal = await repository.getRemediation(legacyProposalId, orgId);
    assert.equal(legacyProposal?.reversibility, 'UNKNOWN');
    assert.deepEqual(legacyProposal?.preconditions, []);
    assert.equal(legacyProposal?.verification.expected_result.includes('legacy proposal'), true);
    assert.equal(legacyProposal?.snapshot_requirements[0].status, 'NOT_REQUIRED');

    const cancellation = Object.assign(new Error('Synthetic analysis cancellation.'), { name: 'AbortError' });
    await assert.rejects(
      repository.runWithIncidentAnalysisLock(orgId, incidentId, async () => { throw cancellation; }),
      (error: unknown) => error === cancellation,
    );
    assert.equal(
      await repository.runWithIncidentAnalysisLock(orgId, incidentId, async () => 'lock-released'),
      'lock-released',
    );

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const raceIncidentId = `pg_race_${attempt}_${suffix}`;
      const unrelatedIncidentId = `pg_unrelated_${attempt}_${suffix}`;
      for (const id of [raceIncidentId, unrelatedIncidentId]) {
        await pool.query(
          `INSERT INTO incidents (id, org_id, created_by, source, title, severity, service, environment, status)
           VALUES ($1,$2,$3,'MANUAL',$4,'SEV2','checkout-test','development','INVESTIGATING')`,
          [id, orgId, uid, `Concurrency incident ${id}`],
        );
        const evidenceId = `pg_race_log_${attempt}_${id}`;
        await repository.addEvidence({
          id: evidenceId, org_id: orgId, incident_id: id, source_type: 'LOG',
          source_reference: `race/${id}.log`, content: '2026-12-30T10:00:00Z ERROR retry race',
          timestamp: '2026-12-30T10:00:00Z', metadata: {}, created_at: new Date().toISOString(),
        });
        await repository.addFinding({
          id: `pg_race_finding_${attempt}_${id}`, org_id: orgId, incident_id: id,
          agent_name: 'log_triage', finding_type: 'ERROR_BURST', summary: 'Synthetic concurrency error.',
          confidence: 0.6, evidence_ids: [evidenceId], metadata: {}, created_at: new Date().toISOString(),
        });
      }

      const first = startAnalysisWorker({ databaseUrl: databaseUrl!, orgId, incidentId: raceIncidentId, pauseAfterSnapshot: true });
      workers.push(first);
      const firstReady = waitForWorkerMessage(first, 'ready');
      const firstSnapshot = waitForWorkerMessage(first, 'snapshot');
      await firstReady;
      const firstEvidence = await firstSnapshot;

      const diffId = `pg_race_diff_${attempt}_${suffix}`;
      await repository.addEvidence({
        id: diffId, org_id: orgId, incident_id: raceIncidentId, source_type: 'GIT_DIFF',
        source_reference: `race/${raceIncidentId}.diff`, content: 'diff --git a/file.ts b/file.ts\n+patch();',
        timestamp: '2026-12-30T09:55:00Z',
        metadata: { files_changed: ['file.ts'], corrective_patch_verified: true },
        created_at: new Date().toISOString(),
      });
      assert.equal(firstEvidence.evidenceIds?.includes(diffId), false);

      const second = startAnalysisWorker({ databaseUrl: databaseUrl!, orgId, incidentId: raceIncidentId, pauseAfterSnapshot: true });
      workers.push(second);
      const secondReady = waitForWorkerMessage(second, 'ready');
      await secondReady;
      await waitForAdvisoryLockWaiter(pool);

      const unrelated = startAnalysisWorker({ databaseUrl: databaseUrl!, orgId, incidentId: unrelatedIncidentId, pauseAfterSnapshot: true });
      workers.push(unrelated);
      const unrelatedReady = waitForWorkerMessage(unrelated, 'ready');
      const unrelatedSnapshot = waitForWorkerMessage(unrelated, 'snapshot');
      await unrelatedReady;
      const unrelatedEvidence = await unrelatedSnapshot;
      assert.ok(unrelatedEvidence.evidenceIds?.length);

      const firstResult = waitForWorkerMessage(first, 'result');
      const secondResult = waitForWorkerMessage(second, 'result');
      const unrelatedResult = waitForWorkerMessage(unrelated, 'result');
      first.send({ type: 'continue' });
      unrelated.send({ type: 'continue' });
      const [firstAnalysis, secondAnalysis, unrelatedAnalysis] = await Promise.all([
        firstResult, secondResult, unrelatedResult,
      ]);

      assert.deepEqual(firstAnalysis.proposals, secondAnalysis.proposals);
      assert.equal(firstAnalysis.proposals?.length, 1);
      assert.equal(firstAnalysis.proposals?.[0].type, 'INVESTIGATION');
      assert.equal(firstAnalysis.approvals?.length, 1);
      assert.equal(secondAnalysis.approvals?.length, 1);
      assert.equal(secondAnalysis.approvals?.[0].id, firstAnalysis.approvals?.[0].id);
      assert.equal(unrelatedAnalysis.proposals?.length, 1);
      const racePersisted = await pool.query(
        `SELECT count(*)::int AS proposals,
                (SELECT count(*)::int FROM approvals WHERE incident_id = $1) AS approvals
         FROM remediation_proposals WHERE incident_id = $1`,
        [raceIncidentId],
      );
      assert.deepEqual(racePersisted.rows[0], { proposals: 1, approvals: 1 });
    }
  } finally {
      await Promise.allSettled(workers.map((worker) => new Promise<void>((resolve) => {
        if (worker.exitCode !== null || worker.signalCode !== null) return resolve();
        worker.once('exit', () => resolve());
        worker.kill();
      })));
    setRepository(previousRepository);
    await repository.close();
  }
});

test('migration 005 rolls back and remains unrecorded when a legacy false-approval row exists', {
  skip: !rollbackDatabaseUrl,
}, async () => {
  const pool = new Pool({ connectionString: rollbackDatabaseUrl });
  const client = await pool.connect();
  const suffix = randomUUID().replaceAll('-', '');
  const migrationFiles = [
    '001_initial_schema.sql',
    '002_actor_binding_and_api_key_expiry.sql',
    '003_remediation_safety_and_idempotency.sql',
    '004_remediation_preconditions.sql',
  ];
  try {
    for (const file of migrationFiles) {
      const sql = await fs.readFile(path.resolve('db/migrations', file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }

    const uid = `rollback_user_${suffix}`;
    const orgId = `rollback_org_${suffix}`;
    const incidentId = `rollback_incident_${suffix}`;
    const rcaId = `rollback_rca_${suffix}`;
    const proposalId = `rollback_proposal_${suffix}`;
    await client.query('INSERT INTO users(uid,email,display_name) VALUES ($1,$2,$3)', [uid, `${uid}@example.test`, 'Migration rollback test']);
    await client.query('INSERT INTO organizations(id,name,slug,owner_id) VALUES ($1,$2,$3,$4)', [orgId, `Rollback ${suffix.slice(0, 8)}`, `rb-${suffix}`, uid]);
    await client.query(
      `INSERT INTO incidents(id,org_id,created_by,source,title,severity,service,environment,status)
       VALUES ($1,$2,$3,'MANUAL','Legacy migration proposal','SEV3','test','development','INVESTIGATING')`,
      [incidentId, orgId, uid],
    );
    await client.query(
      `INSERT INTO rca_reports(id,org_id,incident_id,report,confidence,confidence_band)
       VALUES ($1,$2,$3,'{}',0.2,'LOW')`,
      [rcaId, orgId, incidentId],
    );
    await client.query(
      `INSERT INTO remediation_proposals(
         id,org_id,incident_id,rca_id,type,risk_level,safety_status,title,description,rationale,
         expected_effect,requires_approval,execution_enabled,status,idempotency_key,reversibility_class
       ) VALUES ($1,$2,$3,$4,'INVESTIGATION','LOW','ALLOWED_FOR_REVIEW','Legacy false approval',
         'Preflight fixture.','Legacy row.','No change.',TRUE,FALSE,'PROPOSED',$5,'REVERSIBLE')`,
      [proposalId, orgId, incidentId, rcaId, `legacy_${proposalId}`],
    );
    await client.query('UPDATE remediation_proposals SET requires_approval = FALSE WHERE id = $1', [proposalId]);

    const migration005 = await fs.readFile(path.resolve('db/migrations/005_all_remediations_require_approval.sql'), 'utf8');
    await assert.rejects(async () => {
      await client.query('BEGIN');
      try {
        await client.query(migration005);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', ['005_all_remediations_require_approval.sql']);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }, (error: unknown) => (error as { code?: string }).code === '23514');

    const migrationState = await client.query(
      `SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE version = '005_all_remediations_require_approval.sql') AS recorded,
              EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'remediation_requires_approval_check') AS constraint_exists`,
    );
    assert.equal(migrationState.rows[0].recorded, false);
    assert.equal(migrationState.rows[0].constraint_exists, false);
    const preserved = await client.query('SELECT requires_approval FROM remediation_proposals WHERE id = $1', [proposalId]);
    assert.equal(preserved.rows[0].requires_approval, false);
  } finally {
    client.release();
    await pool.end();
  }
});
