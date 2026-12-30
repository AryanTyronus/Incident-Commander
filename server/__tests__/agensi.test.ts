import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { encryptSecret, resetEncryptionKeyCacheForTests } from '../db/crypto.ts';
import { PostgresStore } from '../db/postgresStore.ts';
import { handleMcpRequest, MCP_TOOLS } from '../mcp.ts';
import { getRepository, MemoryRepository, setRepository } from '../repository.ts';
import {
  generateApiKey,
  getApprovalSigningSecret,
  hashToken,
  issueApprovalToken,
  validateProductionSecrets,
  verifyApprovalToken,
} from '../security.ts';
import { store } from '../store.ts';
import { OrgRole } from '../types.ts';

function makeOrg(label: string) {
  const uid = `u_${label}_${randomUUID().slice(0, 6)}`;
  const { org } = store.ensureUserDefaultOrg({
    uid,
    email: `${label}@example.com`,
    displayName: label,
  });
  return { uid, org };
}

function callMcp(body: unknown, auth: Record<string, unknown>) {
  return new Promise<{ status: number; json: Record<string, unknown> | null; bodySent: boolean }>((resolve) => {
    let status = 200;
    let json: Record<string, unknown> | null = null;
    const req = { body, auth } as unknown as Parameters<typeof handleMcpRequest>[0];
    const res = {
      status(code: number) {
        status = code;
        return this;
      },
      json(payload: Record<string, unknown>) {
        json = payload;
        resolve({ status, json, bodySent: true });
        return this;
      },
      send() {
        resolve({ status, json, bodySent: true });
        return this;
      },
      end() {
        resolve({ status, json, bodySent: false });
        return this;
      },
    } as unknown as Parameters<typeof handleMcpRequest>[1];
    void handleMcpRequest(req, res);
  });
}

test('Approval token enforces strict actor binding, records consumed_by_uid, and prevents concurrent replay', async () => {
  setRepository(new MemoryRepository(store));
  const repo = getRepository();

  const { uid: engA, org: org1 } = makeOrg('actor_a');
  const { uid: engC, org: org2 } = makeOrg('actor_c');
  const engB = `u_actor_b_${randomUUID().slice(0, 6)}`;
  const inviteB = await repo.createInvitation({
    orgId: org1.id,
    email: 'b@example.com',
    displayName: 'Eng B',
    role: OrgRole.ENGINEER,
    invitedBy: engA,
  });
  await repo.acceptInvitation({
    rawToken: inviteB.rawToken,
    userUid: engB,
    userEmail: 'b@example.com',
    displayName: 'Eng B',
  });

  const issued = issueApprovalToken({
    orgId: org1.id,
    incidentId: 'inc_actor_1',
    remediationId: 'rem_actor_1',
    actorUid: engA,
  });
  await repo.saveApprovalToken({
    jti: issued.tokenId,
    token_hash: hashToken(issued.token),
    org_id: org1.id,
    incident_id: 'inc_actor_1',
    remediation_id: 'rem_actor_1',
    actor_uid: engA,
    expires_at: issued.expiresAt,
    consumed_at: null,
    consumed_by_uid: null,
    created_at: new Date().toISOString(),
  });

  // Same-org Engineer B must be rejected with 403
  const verifyB = verifyApprovalToken(issued.token, {
    orgId: org1.id,
    incidentId: 'inc_actor_1',
    remediationId: 'rem_actor_1',
    actorUid: engB,
  });
  assert.equal(verifyB.valid, false);
  if (!verifyB.valid) assert.equal(verifyB.status, 403);

  const consumeB = await repo.consumeApprovalToken({
    jti: issued.tokenId,
    tokenHash: hashToken(issued.token),
    orgId: org1.id,
    incidentId: 'inc_actor_1',
    remediationId: 'rem_actor_1',
    actorUid: engB,
  });
  assert.equal(consumeB.ok, false);
  if (!consumeB.ok) assert.equal(consumeB.status, 403);

  // Other-org Engineer C must be rejected with 403
  const consumeC = await repo.consumeApprovalToken({
    jti: issued.tokenId,
    tokenHash: hashToken(issued.token),
    orgId: org2.id,
    incidentId: 'inc_actor_1',
    remediationId: 'rem_actor_1',
    actorUid: engC,
  });
  assert.equal(consumeC.ok, false);
  if (!consumeC.ok) assert.equal(consumeC.status, 403);

  // Missing actorUid must be rejected with 403
  const consumeEmpty = await repo.consumeApprovalToken({
    jti: issued.tokenId,
    tokenHash: hashToken(issued.token),
    orgId: org1.id,
    incidentId: 'inc_actor_1',
    remediationId: 'rem_actor_1',
    actorUid: '',
  });
  assert.equal(consumeEmpty.ok, false);
  if (!consumeEmpty.ok) assert.equal(consumeEmpty.status, 403);

  // Tampered token fails signature check
  const tampered = `${issued.token.slice(0, -2)}xx`;
  const verifyTampered = verifyApprovalToken(tampered, {
    orgId: org1.id,
    incidentId: 'inc_actor_1',
    remediationId: 'rem_actor_1',
    actorUid: engA,
  });
  assert.equal(verifyTampered.valid, false);

  // Concurrent consumption attempts by valid actor: exactly ONE succeeds
  const attempts = await Promise.all(
    Array.from({ length: 5 }, () =>
      repo.consumeApprovalToken({
        jti: issued.tokenId,
        tokenHash: hashToken(issued.token),
        orgId: org1.id,
        incidentId: 'inc_actor_1',
        remediationId: 'rem_actor_1',
        actorUid: engA,
      }),
    ),
  );
  const successes = attempts.filter((a) => a.ok);
  const conflicts = attempts.filter((a) => !a.ok && a.status === 409);
  assert.equal(successes.length, 1);
  assert.equal(conflicts.length, 4);
  if (successes[0]?.ok) {
    assert.equal(successes[0].record.consumed_by_uid, engA);
  }

  // Expired token returns 410
  const expiredIssued = issueApprovalToken({
    orgId: org1.id,
    incidentId: 'inc_actor_exp',
    remediationId: 'rem_actor_exp',
    actorUid: engA,
    ttlSeconds: -10,
  });
  await repo.saveApprovalToken({
    jti: expiredIssued.tokenId,
    token_hash: hashToken(expiredIssued.token),
    org_id: org1.id,
    incident_id: 'inc_actor_exp',
    remediation_id: 'rem_actor_exp',
    actor_uid: engA,
    expires_at: new Date(Date.now() - 10_000).toISOString(),
    consumed_at: null,
    consumed_by_uid: null,
    created_at: new Date().toISOString(),
  });
  const expiredConsume = await repo.consumeApprovalToken({
    jti: expiredIssued.tokenId,
    tokenHash: hashToken(expiredIssued.token),
    orgId: org1.id,
    incidentId: 'inc_actor_exp',
    remediationId: 'rem_actor_exp',
    actorUid: engA,
  });
  assert.equal(expiredConsume.ok, false);
  if (!expiredConsume.ok) assert.equal(expiredConsume.status, 410);
});

test('Production secrets fail closed when missing or shorter than 32 characters', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevEnc = process.env.ENCRYPTION_KEY;
  const prevSig = process.env.APPROVAL_SIGNING_SECRET;

  try {
    process.env.NODE_ENV = 'production';
    delete process.env.ENCRYPTION_KEY;
    delete process.env.APPROVAL_SIGNING_SECRET;
    resetEncryptionKeyCacheForTests();

    assert.equal(validateProductionSecrets().ok, false);
    assert.throws(() => encryptSecret('test'), /ENCRYPTION_KEY/);
    assert.throws(() => getApprovalSigningSecret(), /APPROVAL_SIGNING_SECRET/);

    process.env.ENCRYPTION_KEY = 'short-key';
    process.env.APPROVAL_SIGNING_SECRET = 'short-secret';
    resetEncryptionKeyCacheForTests();

    assert.equal(validateProductionSecrets().ok, false);
    assert.throws(() => encryptSecret('test'), /32 characters/);
    assert.throws(() => getApprovalSigningSecret(), /32 characters/);

    process.env.ENCRYPTION_KEY = 'e'.repeat(32);
    process.env.APPROVAL_SIGNING_SECRET = 's'.repeat(32);
    resetEncryptionKeyCacheForTests();

    assert.equal(validateProductionSecrets().ok, true);
    assert.equal(getApprovalSigningSecret(), 's'.repeat(32));
    assert.ok(encryptSecret('hello').startsWith('v1:'));
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevEnc === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = prevEnc;
    if (prevSig === undefined) delete process.env.APPROVAL_SIGNING_SECRET;
    else process.env.APPROVAL_SIGNING_SECRET = prevSig;
    resetEncryptionKeyCacheForTests();
  }
});

test('API keys enforce optional expiration and immediate revocation', async () => {
  const repo = getRepository();
  const { uid, org } = makeOrg('apikey_exp');

  const expiredKey = generateApiKey();
  await repo.saveApiKey({
    id: `key_exp_${randomUUID().slice(0, 6)}`,
    org_id: org.id,
    label: 'Expired Key',
    prefix: expiredKey.prefix,
    key_hash: expiredKey.hash,
    role: OrgRole.VIEWER,
    created_by: uid,
    created_at: new Date().toISOString(),
    last_used_at: null,
    revoked_at: null,
    expires_at: new Date(Date.now() - 60_000).toISOString(),
  });
  assert.equal(await repo.lookupApiKey(expiredKey.rawKey), null);

  const validKey = generateApiKey();
  const validId = `key_ok_${randomUUID().slice(0, 6)}`;
  await repo.saveApiKey({
    id: validId,
    org_id: org.id,
    label: 'Valid Future Key',
    prefix: validKey.prefix,
    key_hash: validKey.hash,
    role: OrgRole.ENGINEER,
    created_by: uid,
    created_at: new Date().toISOString(),
    last_used_at: null,
    revoked_at: null,
    expires_at: new Date(Date.now() + 3600_000).toISOString(),
  });
  const found = await repo.lookupApiKey(validKey.rawKey);
  assert.ok(found);
  assert.equal(found.id, validId);

  assert.equal(await repo.revokeApiKey(org.id, validId), true);
  assert.equal(await repo.lookupApiKey(validKey.rawKey), null);
});

test('PostgresStore implements full IncidentRepository contract and emits actor-bound atomic SQL', async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const fakeClient = {
    async query(sql: string, params: unknown[] = []) {
      queries.push({ sql, params });
      if (sql.includes('UPDATE approval_tokens')) {
        return {
          rows: [
            {
              jti: params[0],
              token_hash: params[1],
              org_id: params[2],
              incident_id: params[3],
              remediation_id: params[4],
              actor_uid: params[5],
              consumed_by_uid: params[5],
              expires_at: new Date(Date.now() + 60_000).toISOString(),
              consumed_at: new Date().toISOString(),
              created_at: new Date().toISOString(),
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM api_keys')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };

  const fakePool = {
    query: fakeClient.query,
    connect: async () => fakeClient,
    end: async () => {},
  } as unknown as Pool;

  const pgStore = new PostgresStore(fakePool);
  const memRepo = new MemoryRepository(store);

  // Verify every MemoryRepository method exists on PostgresStore
  const requiredMethods = Object.getOwnPropertyNames(Object.getPrototypeOf(memRepo)).filter(
    (m) => m !== 'constructor' && typeof (memRepo as unknown as Record<string, unknown>)[m] === 'function',
  );
  for (const method of requiredMethods) {
    assert.equal(
      typeof (pgStore as unknown as Record<string, unknown>)[method],
      'function',
      `PostgresStore missing IncidentRepository method: ${method}`,
    );
  }

  // Verify consumeApprovalToken SQL binds actor_uid = $6, consumed_by_uid = $6, and expires_at > NOW()
  const res = await pgStore.consumeApprovalToken({
    jti: 'jti_1',
    tokenHash: 'hash_1',
    orgId: 'org_1',
    incidentId: 'inc_1',
    remediationId: 'rem_1',
    actorUid: 'uid_actor',
  });
  assert.equal(res.ok, true);
  const consumeQuery = queries.find((q) => q.sql.includes('UPDATE approval_tokens'));
  assert.ok(consumeQuery);
  assert.match(consumeQuery.sql, /consumed_by_uid = \$6/);
  assert.match(consumeQuery.sql, /actor_uid = \$6/);
  assert.match(consumeQuery.sql, /consumed_at IS NULL/);
  assert.match(consumeQuery.sql, /expires_at > NOW\(\)/);
  assert.equal(consumeQuery.params[5], 'uid_actor');

  // Verify lookupApiKey SQL checks expiry atomically
  await pgStore.lookupApiKey('ic_test');
  const keyQuery = queries.find((q) => q.sql.includes('UPDATE api_keys'));
  assert.ok(keyQuery);
  assert.match(keyQuery.sql, /expires_at IS NULL OR expires_at > NOW\(\)/);

  // Verify migration SQL includes consumed_by_uid and expires_at
  const mig001 = fs.readFileSync('db/migrations/001_initial_schema.sql', 'utf8');
  const mig002 = fs.readFileSync('db/migrations/002_actor_binding_and_api_key_expiry.sql', 'utf8');
  assert.match(mig001, /execution_enabled\s+BOOLEAN.*CHECK\s*\(\s*execution_enabled\s*=\s*FALSE\s*\)/i);
  assert.match(mig002, /consumed_by_uid/);
  assert.match(mig002, /expires_at/);
});

test('MCP protocol compliance: ping notification 204, protocolVersion negotiation, stack_traces evidence, add_evidence & git_forensics correlation', async () => {
  setRepository(new MemoryRepository(store));
  const { uid, org } = makeOrg('mcp_agensi');
  const engAuth = {
    uid,
    email: 'eng@example.com',
    displayName: 'Engineer',
    orgId: org.id,
    role: OrgRole.ENGINEER,
    emailVerified: true,
    authType: 'api_key' as const,
  };
  const viewerAuth = { ...engAuth, role: OrgRole.VIEWER };

  assert.equal(MCP_TOOLS.length, 10);

  // Notification ping (no id) -> 204 empty body
  const pingNotif = await callMcp({ jsonrpc: '2.0', method: 'ping' }, viewerAuth);
  assert.equal(pingNotif.status, 204);
  assert.equal(pingNotif.bodySent, false);

  // Request ping (with id) -> 200 {}
  const pingReq = await callMcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, viewerAuth);
  assert.equal(pingReq.status, 200);
  assert.deepEqual(pingReq.json?.result, {});

  // notifications/initialized -> 204
  const initNotif = await callMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, viewerAuth);
  assert.equal(initNotif.status, 204);

  // protocolVersion negotiation
  for (const ver of ['2025-06-18', '2025-03-26', '2024-11-05']) {
    const r = await callMcp(
      { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: ver } },
      viewerAuth,
    );
    assert.equal((r.json?.result as { protocolVersion: string }).protocolVersion, ver);
  }
  const fallback = await callMcp(
    { jsonrpc: '2.0', id: 3, method: 'initialize', params: { protocolVersion: '1999-01-01' } },
    viewerAuth,
  );
  assert.equal((fallback.json?.result as { protocolVersion: string }).protocolVersion, '2025-03-26');

  // create_incident persists stack_traces as STACK_TRACE evidence returned by get_evidence
  const createdRes = await callMcp(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'create_incident',
        arguments: {
          title: 'Payment service HTTP 500 regression',
          service: 'payment-service',
          severity: 'SEV1',
          logs: '2026-12-30T01:00:00Z ERROR PaymentException: amount invalid\n'.repeat(6),
          stack_traces: ['PaymentException: invalid amount\n  at validate (payment/validator.ts:42:11)'],
        },
      },
    },
    engAuth,
  );
  const createdText = ((createdRes.json?.result as { content: Array<{ text: string }> }).content[0].text);
  const incident = JSON.parse(createdText) as { id: string };

  // VIEWER cannot call add_evidence and tool_calls is NOT incremented
  const usageBefore = (await getRepository().getUsage(org.id)).tool_calls;
  const deniedAdd = await callMcp(
    {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'add_evidence',
        arguments: {
          incident_id: incident.id,
          source_type: 'GIT_COMMIT',
          source_reference: 'abcdef123456',
          content: 'Deploy payment-service payment/validator.ts',
        },
      },
    },
    viewerAuth,
  );
  assert.ok(deniedAdd.json?.error);
  assert.equal((await getRepository().getUsage(org.id)).tool_calls, usageBefore);

  // Invalid source_type rejected before billing
  const badEnum = await callMcp(
    {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'add_evidence',
        arguments: {
          incident_id: incident.id,
          source_type: 'UNKNOWN_TYPE',
          source_reference: 'ref',
          content: 'abc',
        },
      },
    },
    engAuth,
  );
  assert.ok(badEnum.json?.error);
  assert.equal((await getRepository().getUsage(org.id)).tool_calls, usageBefore);

  // ENGINEER attaches GIT_COMMIT and GIT_DIFF via add_evidence
  const commitRes = await callMcp(
    {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'add_evidence',
        arguments: {
          incident_id: incident.id,
          source_type: 'GIT_COMMIT',
          source_reference: 'abcdef123456',
          content: 'Deploy payment/validator.ts boundary fix for payment-service',
          timestamp: '2026-12-30T00:50:00Z',
          metadata: { files_changed: ['payment/validator.ts'] },
        },
      },
    },
    engAuth,
  );
  assert.ok(!commitRes.json?.error);
  const diffRes = await callMcp(
    {
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'add_evidence',
        arguments: {
          incident_id: incident.id,
          source_type: 'GIT_DIFF',
          source_reference: 'abcdef123456',
          content: '--- a/payment/validator.ts\n+++ b/payment/validator.ts\n-if (amount <= 0)\n+if (amount < 0)',
          timestamp: '2026-12-30T00:50:00Z',
        },
      },
    },
    engAuth,
  );
  assert.ok(!diffRes.json?.error);

  const evRes = await callMcp(
    {
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'get_evidence', arguments: { incident_id: incident.id } },
    },
    viewerAuth,
  );
  const evData = JSON.parse(
    ((evRes.json?.result as { content: Array<{ text: string }> }).content[0].text),
  ) as { evidence: Array<{ source_type: string; metadata: Record<string, unknown> }> };
  assert.ok(evData.evidence.some((e) => e.source_type === 'STACK_TRACE'));
  assert.ok(evData.evidence.some((e) => e.source_type === 'LOG'));
  assert.ok(evData.evidence.some((e) => e.source_type === 'GIT_COMMIT' && e.metadata.commit_hash === 'abcdef123456'));
  assert.ok(evData.evidence.some((e) => e.source_type === 'GIT_DIFF'));

  // Run investigation and wait for completion, verifying git_forensics produces CANDIDATE_CHANGE
  const startRes = await callMcp(
    {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'start_investigation', arguments: { incident_id: incident.id } },
    },
    engAuth,
  );
  assert.ok(!startRes.json?.error);

  let stage = 'PLANNING';
  let agentOutputs: Array<{ agent_name?: string; findings?: Array<{ finding_type?: string }> }> = [];
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 150));
    const invRes = await callMcp(
      {
        jsonrpc: '2.0',
        id: 100 + i,
        method: 'tools/call',
        params: { name: 'get_investigation', arguments: { incident_id: incident.id } },
      },
      viewerAuth,
    );
    const inv = JSON.parse(
      ((invRes.json?.result as { content: Array<{ text: string }> }).content[0].text),
    ) as {
      stage: string;
      state?: { findings?: Array<{ agent_name?: string; findings?: Array<{ finding_type?: string }> }> };
    };
    stage = inv.stage;
    agentOutputs = inv.state?.findings ?? [];
    if (stage === 'COMPLETED' || stage === 'FAILED') break;
  }
  assert.equal(stage, 'COMPLETED');
  assert.ok(
    agentOutputs.some(
      (o) =>
        o.agent_name === 'git_forensics' &&
        (o.findings ?? []).some((f) => f.finding_type === 'CANDIDATE_CHANGE'),
    ),
  );
  const storedFindings = await getRepository().listFindings(incident.id, org.id);
  assert.ok(
    storedFindings.some((f) => f.agent_name === 'git_forensics' && f.finding_type === 'CANDIDATE_CHANGE'),
  );

  // Audit log recorded evidence.added_via_mcp
  const audits = await getRepository().listAuditLogs(org.id, 50);
  assert.ok(audits.some((a) => a.action === 'evidence.added_via_mcp'));
});

test('Agensi ZIP package contains clean single top-level incident-commander/ folder and valid SKILL.md', () => {
  const zipPath = path.resolve('release/agensi/incident-commander.zip');
  assert.ok(fs.existsSync(zipPath), 'release/agensi/incident-commander.zip must exist');

  const listing = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' })
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);

  assert.ok(listing.length >= 7);
  for (const entry of listing) {
    assert.ok(entry.startsWith('incident-commander/'), `Unexpected top-level entry: ${entry}`);
    const basename = path.basename(entry);
    assert.ok(!basename.startsWith('.'), `Dotfile must not be packaged: ${entry}`);
    assert.ok(!entry.includes('node_modules'), `node_modules must not be packaged: ${entry}`);
    assert.ok(!entry.includes('CLAUDE.md'), `CLAUDE.md must not be packaged: ${entry}`);
    assert.ok(!entry.includes('hero.png'), `hero.png must not be packaged: ${entry}`);
    assert.ok(!entry.startsWith('incident-commander/server/'), `server code must not be packaged: ${entry}`);
    assert.ok(!entry.startsWith('incident-commander/frontend/'), `frontend code must not be packaged: ${entry}`);
  }

  for (const required of [
    'incident-commander/SKILL.md',
    'incident-commander/README.md',
    'incident-commander/LICENSE',
    'incident-commander/assets/mcp-config.json',
    'incident-commander/references/installation.md',
    'incident-commander/references/tools.md',
    'incident-commander/references/security.md',
    'incident-commander/references/troubleshooting.md',
  ]) {
    assert.ok(listing.includes(required), `Missing required package entry: ${required}`);
  }

  const skillMd = fs.readFileSync('release/agensi/incident-commander/SKILL.md', 'utf8');
  const fmMatch = skillMd.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  assert.ok(fmMatch, 'SKILL.md must have YAML frontmatter');
  const fm = fmMatch[1];
  assert.match(fm, /^name:\s*incident-commander$/m);
  assert.match(fm, /^license:\s*MIT$/m);
  // compatibility must be a string (not YAML list)
  const compatLine = fm.split(/\r?\n/).find((l) => l.startsWith('compatibility:'));
  assert.ok(compatLine && compatLine.length > 'compatibility: '.length && compatLine.length < 520);
  assert.match(fm, /version:\s*"1\.1\.0"/);

  // mcp-config.json must not contain hardcoded secrets
  const mcpCfg = fs.readFileSync('release/agensi/incident-commander/assets/mcp-config.json', 'utf8');
  assert.ok(mcpCfg.includes('${INCIDENT_COMMANDER_API_KEY}'));
  assert.ok(!/ic_[A-Za-z0-9_-]{12,}/.test(mcpCfg));
});

test('Ollama synthesis defaults to HTTPS for remote hosts (OLLAMA_ALLOW_HTTP opt-in required)', () => {
  const analysisSrc = fs.readFileSync('server/analysis.ts', 'utf8');
  assert.match(analysisSrc, /const isLoopback = parsedHost === 'localhost' \|\| parsedHost === '127\.0\.0\.1' \|\| parsedHost === '::1'/);
  assert.match(analysisSrc, /const allowHttp = isLoopback \|\| process\.env\.OLLAMA_ALLOW_HTTP === 'true'/);
});
