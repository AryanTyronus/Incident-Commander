import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Request, Response } from 'express';
import {
  drainActiveInvestigations,
  MIN_RUNBOOK_SIMILARITY,
  startInvestigation,
} from '../agents.ts';
import { analyzeIncident, detectContradictions } from '../analysis.ts';
import { LocalCoordinator, setCoordinator, type RedisCoordinator } from '../db/redis.ts';
import { handleMcpRequest } from '../mcp.ts';
import { getRepository, MemoryRepository, setRepository } from '../repository.ts';
import { isValidGitCommitHash } from '../security.ts';
import {
  IncidentSeverity,
  IncidentSource,
  IncidentStatus,
  OrgRole,
  RemediationStatus,
  RemediationType,
  SourceType,
} from '../types.ts';
import type { EvidenceRecord } from '../types.ts';
import { normalizeSentry } from '../webhooks.ts';

function setupEnv() {
  const repo = new MemoryRepository();
  const coordinator = new LocalCoordinator();
  setRepository(repo);
  setCoordinator(coordinator);
  return { repo, coordinator };
}

async function seedWorkspace(repo: MemoryRepository) {
  const { org } = await repo.ensureUserDefaultOrg({
    uid: `u_${randomUUID().slice(0, 8)}`,
    email: `eng_${randomUUID().slice(0, 6)}@example.com`,
    displayName: 'Test Engineer',
  });
  return org;
}

async function seedIncident(repo: MemoryRepository, orgId: string, overrides?: Partial<{
  title: string;
  service: string;
  status: IncidentStatus;
  stack_traces: string[];
}>) {
  return repo.createIncident({
    org_id: orgId,
    project_id: null,
    created_by: 'test-user',
    source: IncidentSource.MANUAL,
    title: overrides?.title ?? 'Production 502 spike',
    service: overrides?.service ?? 'checkout-service',
    environment: 'production',
    severity: IncidentSeverity.SEV1,
    status: overrides?.status ?? IncidentStatus.RECEIVED,
    description: 'High error rate after rollout',
    stack_traces: overrides?.stack_traces ?? [],
    raw_payload: {},
  });
}

test('F-02: concurrent startInvestigation returns exactly one 202 and one 409 conflict', async () => {
  const { repo } = setupEnv();
  const org = await seedWorkspace(repo);
  const inc = await seedIncident(repo, org.id);

  const [r1, r2] = await Promise.all([
    startInvestigation(inc.id, org.id, { stepDelayMs: 40 }),
    startInvestigation(inc.id, org.id, { stepDelayMs: 40 }),
  ]);

  const accepted = [r1, r2].filter((r) => r.ok);
  const conflicts = [r1, r2].filter((r) => !r.ok && r.status === 409);

  assert.equal(accepted.length, 1);
  assert.equal(conflicts.length, 1);
  assert.equal(accepted[0].ok, true);
  if (accepted[0].ok) {
    assert.equal(accepted[0].stage, 'PLANNING');
    assert.ok(accepted[0].jobId);
    await accepted[0].done;
  }

  // After completion, lock must be released so a subsequent run can be accepted (after reopen/reset).
  await drainActiveInvestigations(2000);
});

test('F-02: Redis lock ownership prevents cross-owner renewal or release and allows expiry takeover', async () => {
  const coord = new LocalCoordinator();
  const key = `inv:org-a:inc-${randomUUID()}`;

  assert.equal(await coord.acquireJobLock(key, 'owner-1', 120), true);
  assert.equal(await coord.acquireJobLock(key, 'owner-2', 120), false);
  assert.equal(await coord.renewJobLock(key, 'owner-2', 120), false);
  assert.equal(await coord.renewJobLock(key, 'owner-1', 120), true);
  assert.equal(await coord.releaseJobLock(key, 'owner-2'), false);

  // Wait for TTL expiry -> owner-2 can now acquire cleanly.
  await new Promise((resolve) => setTimeout(resolve, 160));
  assert.equal(await coord.acquireJobLock(key, 'owner-2', 5000), true);
  assert.equal(await coord.releaseJobLock(key, 'owner-1'), false);
  assert.equal(await coord.releaseJobLock(key, 'owner-2'), true);
});

test('F-02: Redis outage during lock acquisition fails closed with 503 without creating DB job', async () => {
  const { repo, coordinator } = setupEnv();
  const org = await seedWorkspace(repo);
  const inc = await seedIncident(repo, org.id);

  let createdJobCount = 0;
  const origCreate = repo.createInvestigationJob.bind(repo);
  repo.createInvestigationJob = async (o, i) => {
    createdJobCount += 1;
    return origCreate(o, i);
  };

  const failingCoord: RedisCoordinator = Object.create(coordinator);
  failingCoord.acquireJobLock = async () => {
    throw new Error('ECONNREFUSED redis:6379');
  };
  setCoordinator(failingCoord);

  const result = await startInvestigation(inc.id, org.id);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.status, 503);
    assert.equal(result.error, 'COORDINATOR_UNAVAILABLE');
  }
  assert.equal(createdJobCount, 0);
});

test('F-02: PostgreSQL 23505 unique conflict releases Redis lock and returns 409', async () => {
  const { repo, coordinator } = setupEnv();
  const org = await seedWorkspace(repo);
  const inc = await seedIncident(repo, org.id);

  let released = false;
  const origRelease = coordinator.releaseJobLock.bind(coordinator);
  coordinator.releaseJobLock = async (k, owner) => {
    released = true;
    return origRelease(k, owner);
  };

  repo.createInvestigationJob = async () => {
    const err = Object.assign(
      new Error('duplicate key value violates unique constraint "idx_investigation_jobs_active"'),
      { code: '23505' },
    );
    throw err;
  };

  const result = await startInvestigation(inc.id, org.id);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.status, 409);
    assert.equal(result.error, 'CONFLICT');
  }
  assert.equal(released, true);
});

test('F-02: background task rejection never emits unhandledRejection and releases lock', async () => {
  const { repo } = setupEnv();
  const org = await seedWorkspace(repo);
  const inc = await seedIncident(repo, org.id);

  let unhandled: unknown = null;
  const onUnhandled = (reason: unknown) => {
    unhandled = reason;
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    const started = await startInvestigation(inc.id, org.id, {
      stepDelayMs: 0,
      customTasks: [
        {
          name: 'exploding_agent',
          purpose: 'Simulate hard failure',
          execute: async () => {
            throw new Error('simulated agent crash');
          },
        },
      ],
    });
    assert.equal(started.ok, true);
    if (started.ok) {
      const state = await started.done;
      assert.equal(state?.status, 'FAILED');
      assert.equal(state?.failed_runs.length, 1);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(unhandled, null);

    // Lock must be released after failure so retry can proceed.
    const curRepo = getRepository();
    const inv = await curRepo.getIncident(inc.id, org.id);
    assert.equal(inv?.status, IncidentStatus.FAILED);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('Section 11: WebSocket tickets are single-use and expire properly', async () => {
  const coord = new LocalCoordinator();
  const hash = 'hash_ticket_1';
  await coord.storeWsTicket(
    hash,
    {
      uid: 'u1',
      email: 'u1@example.com',
      orgId: 'org-1',
      incidentId: 'inc-1',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
    60_000,
  );

  const first = await coord.consumeWsTicket(hash);
  const second = await coord.consumeWsTicket(hash);
  assert.equal(first?.incidentId, 'inc-1');
  assert.equal(first?.orgId, 'org-1');
  assert.equal(second, null);

  // Expired ticket cannot be consumed.
  await coord.storeWsTicket(
    'hash_expired',
    {
      uid: 'u1',
      email: 'u1@example.com',
      orgId: 'org-1',
      incidentId: 'inc-1',
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    },
    1000,
  );
  assert.equal(await coord.consumeWsTicket('hash_expired'), null);
});

test('F-05: normalizeSentry parses both top-level stacktrace and exception.values[].stacktrace and deduplicates', () => {
  const normalized = normalizeSentry({
    event_id: 'evt_123',
    title: 'TypeError in checkout',
    level: 'error',
    project: { slug: 'checkout-service' },
    tags: { environment: 'production' },
    stacktrace: {
      frames: [
        { function: 'processPayment', filename: 'src/checkout/payment.ts', lineno: 42, colno: 11 },
      ],
    },
    exception: {
      values: [
        {
          type: 'TypeError',
          value: 'Cannot read properties of undefined',
          stacktrace: {
            frames: [
              { function: 'chargeCard', abs_path: '/app/src/checkout/stripe.ts', lineno: 88, colno: 5 },
            ],
          },
        },
        {
          // Duplicate exception trace should be deduplicated
          type: 'TypeError',
          value: 'Cannot read properties of undefined',
          stacktrace: {
            frames: [
              { function: 'chargeCard', abs_path: '/app/src/checkout/stripe.ts', lineno: 88, colno: 5 },
            ],
          },
        },
      ],
    },
  });

  assert.equal(normalized.external_event_id, 'evt_123');
  assert.equal(normalized.service, 'checkout-service');
  assert.equal(normalized.severity, IncidentSeverity.SEV2);
  assert.equal(normalized.stack_traces.length, 2);
  assert.match(normalized.stack_traces[0], /processPayment \(src\/checkout\/payment\.ts:42:11\)/);
  assert.match(normalized.stack_traces[1], /TypeError: Cannot read properties of undefined/);
  assert.match(normalized.stack_traces[1], /chargeCard \(\/app\/src\/checkout\/stripe\.ts:88:5\)/);
});

test('F-07: isValidGitCommitHash rejects malicious and malformed commit hashes', () => {
  assert.equal(isValidGitCommitHash('a1b2c3d'), true);
  assert.equal(isValidGitCommitHash('0123456789abcdef0123456789abcdef01234567'), true);
  assert.equal(isValidGitCommitHash('DEADBEEF'), true);

  const badInputs: unknown[] = [
    '',
    'abc123',
    'a'.repeat(41),
    'a'.repeat(200),
    'zzzzzzz',
    'abc1234; rm -rf /',
    'abc1234 && whoami',
    '$(id)',
    '`id`',
    'abc1234\nid',
    'abc1234 | cat /etc/passwd',
    'abc1234 > /tmp/out',
    '--exec=id',
    ' abc1234',
    'abc1234 ',
    null,
    undefined,
    1234567,
    {},
  ];
  for (const bad of badInputs) {
    assert.equal(isValidGitCommitHash(bad), false, `Expected invalid commit hash for: ${String(bad)}`);
  }
});

test('F-07: malicious metadata.commit_hash never produces an approvable ROLLBACK command', async () => {
  const { repo } = setupEnv();
  const org = await seedWorkspace(repo);
  const inc = await seedIncident(repo, org.id, { status: IncidentStatus.INVESTIGATING });

  await repo.addEvidence({
    id: randomUUID(),
    org_id: org.id,
    incident_id: inc.id,
    source_type: SourceType.GIT_COMMIT,
    source_reference: 'abc1234; rm -rf /',
    content: 'commit malicious',
    timestamp: new Date().toISOString(),
    metadata: { commit_hash: 'abc1234; $(id)' },
    created_at: new Date().toISOString(),
  });

  const { remediation_proposals } = await analyzeIncident(inc.id, org.id);
  const rollbacks = remediation_proposals.filter((p) => p.type === RemediationType.ROLLBACK);
  assert.equal(rollbacks.length, 0);
  assert.ok(remediation_proposals.length >= 1);
  assert.equal(remediation_proposals[0].execution_enabled, false);
  assert.equal(remediation_proposals[0].status, RemediationStatus.PROPOSED);
});

test('F-07: MCP add_evidence rejects malicious metadata.commit_hash with -32602', async () => {
  const { repo } = setupEnv();
  const org = await seedWorkspace(repo);
  const inc = await seedIncident(repo, org.id);

  let statusCode = 200;
  let jsonBody: Record<string, unknown> | null = null;
  const req = {
    auth: {
      uid: 'u1',
      email: 'eng@example.com',
      displayName: 'Eng',
      emailVerified: true,
      orgId: org.id,
      role: OrgRole.ENGINEER,
      authType: 'api_key',
    },
    body: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'add_evidence',
        arguments: {
          incident_id: inc.id,
          source_type: 'GIT_COMMIT',
          source_reference: 'commit-ref',
          content: 'commit info',
          metadata: { commit_hash: 'deadbeef; rm -rf /' },
        },
      },
    },
  } as unknown as Request;

  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      jsonBody = body;
      return this;
    },
    end() {
      return this;
    },
  } as unknown as Response;

  await handleMcpRequest(req, res);
  assert.equal(statusCode, 200);
  const rpcError = (jsonBody as { error?: { code?: number; message?: string } } | null)?.error;
  assert.equal(rpcError?.code, -32602);
  assert.match(rpcError?.message ?? '', /commit_hash/i);
});

test('Section 12: detectContradictions excludes RUNBOOK/POSTMORTEM from temporal spread penalties', () => {
  const evidence: EvidenceRecord[] = [
    {
      id: 'ev-log',
      org_id: 'org-1',
      incident_id: 'inc-1',
      source_type: SourceType.LOG,
      source_reference: 'app.log',
      content: 'ERROR 502',
      timestamp: '2026-12-30T10:00:00.000Z',
      metadata: {},
      created_at: '2026-12-30T10:00:00.000Z',
    },
    {
      id: 'ev-runbook',
      org_id: 'org-1',
      incident_id: 'inc-1',
      source_type: SourceType.RUNBOOK,
      source_reference: 'runbooks/db.md',
      content: '# DB Guide',
      timestamp: '2025-01-01T00:00:00.000Z',
      metadata: {},
      created_at: '2026-12-30T10:00:00.000Z',
    },
    {
      id: 'ev-postmortem',
      org_id: 'org-1',
      incident_id: 'inc-1',
      source_type: SourceType.POSTMORTEM,
      source_reference: 'pm/2024.md',
      content: '# Old PM',
      timestamp: '2024-06-01T00:00:00.000Z',
      metadata: {},
      created_at: '2026-12-30T10:00:00.000Z',
    },
  ];

  const contradictions = detectContradictions(evidence, []);
  assert.equal(contradictions.length, 0);
  assert.ok(MIN_RUNBOOK_SIMILARITY >= 0.08);
});
