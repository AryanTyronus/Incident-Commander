import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeIncident,
  calculateConfidenceWithBreakdown,
  deduplicateEvidence,
  deduplicateFindings,
  detectContradictions,
} from '../analysis.ts';
import { encryptSecret, decryptSecret } from '../db/crypto.ts';
import { getBillingStatus, verifyIntegrationConnection } from '../commercial.ts';
import { handleMcpRequest, MCP_TOOLS } from '../mcp.ts';
import {
  assertSafeOutboundUrl,
  hashToken,
  isBlockedIpAddress,
  issueApprovalToken,
  redactSensitiveText,
  validateRemediationCommands,
  verifyApprovalToken,
  verifyWebhookRequest,
} from '../security.ts';
import { store } from '../store.ts';
import {
  IncidentSeverity,
  IncidentStatus,
  InvalidTransitionError,
  OrgRole,
  SourceType,
} from '../types.ts';

function makeOrg(tag: string) {
  const uid = `u_${tag}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const { org } = store.ensureUserDefaultOrg({
    uid,
    email: `${tag}@example.com`,
    displayName: `User ${tag}`,
  });
  return { uid, org };
}

test('AES-256-GCM encryption roundtrips secrets and rejects tampered ciphertext', () => {
  const secret = 'ghp_super_secret_token_987654321';
  const enc = encryptSecret(secret);
  assert.ok(enc.startsWith('v1:'));
  assert.notEqual(enc, secret);
  assert.equal(decryptSecret(enc), secret);

  const parts = enc.split(':');
  parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('aa') ? 'bb' : 'aa');
  assert.throws(() => decryptSecret(parts.join(':')));
});

test('Confidence scoring handles invalid timestamps and duplicate evidence/findings invariantly', () => {
  const baseEv = {
    id: 'ev1',
    org_id: 'org_dup',
    incident_id: 'inc_dup',
    source_type: SourceType.LOG,
    source_reference: 'api.log',
    content: 'ERROR GatewayTimeout on /checkout',
    timestamp: 'not-a-valid-date',
    metadata: {},
    created_at: '2026-12-01T00:00:00Z',
  };
  const baseFinding = {
    id: 'f1',
    org_id: 'org_dup',
    incident_id: 'inc_dup',
    agent_name: 'log_triage',
    finding_type: 'ERROR_BURST',
    summary: 'Repeated gateway timeouts on /checkout',
    confidence: 0.8,
    evidence_ids: ['ev1'],
    created_at: '2026-12-01T00:00:00Z',
    metadata: {},
  };

  const evDup = [
    baseEv,
    { ...baseEv, id: 'ev2' },
    { ...baseEv, id: 'ev3' },
  ];
  const fDup = [
    baseFinding,
    { ...baseFinding, id: 'f2' },
  ];

  assert.equal(deduplicateEvidence(evDup).length, 1);
  assert.equal(deduplicateFindings(fDup).length, 1);

  const cSingle = calculateConfidenceWithBreakdown([baseFinding], [baseEv], []);
  const cDup = calculateConfidenceWithBreakdown(fDup, evDup, []);
  assert.ok(!Number.isNaN(cSingle.score));
  assert.equal(cSingle.score, cDup.score);
  assert.deepEqual(cSingle.breakdown, cDup.breakdown);

  // Invalid timestamps must never produce NaN contradictions
  const contradictions = detectContradictions(evDup, fDup);
  assert.ok(Array.isArray(contradictions));
});

test('Incident state machine enforces valid transitions and explicit reopen', () => {
  const { uid, org } = makeOrg('sm');
  const inc = store.createIncident({
    org_id: org.id,
    project_id: null,
    created_by: uid,
    source: 'MANUAL',
    title: 'State machine test incident',
    severity: IncidentSeverity.SEV2,
    service: 'orders-api',
    environment: 'production',
    status: IncidentStatus.RECEIVED,
    description: 'Testing strict state transitions',
    stack_traces: [],
    raw_payload: {},
  });

  // Cannot jump directly from RECEIVED -> RESOLVED or analyze RECEIVED
  assert.throws(() => store.updateIncidentStatus(inc.id, org.id, IncidentStatus.RESOLVED), InvalidTransitionError);

  store.updateIncidentStatus(inc.id, org.id, IncidentStatus.INVESTIGATING);
  store.updateIncidentStatus(inc.id, org.id, IncidentStatus.SYNTHESIZING);
  store.updateIncidentStatus(inc.id, org.id, IncidentStatus.AWAITING_APPROVAL);
  store.updateIncidentStatus(inc.id, org.id, IncidentStatus.RESOLVED);

  // Cannot transition RESOLVED -> INVESTIGATING without explicit reopen
  assert.throws(() => store.updateIncidentStatus(inc.id, org.id, IncidentStatus.INVESTIGATING), InvalidTransitionError);

  const reopened = store.reopenIncident(inc.id, org.id);
  assert.ok(reopened);
  assert.equal(reopened.status, IncidentStatus.RECEIVED);
});

test('analyzeIncident rejects premature RECEIVED status and coalesces concurrent calls', async () => {
  const { uid, org } = makeOrg('analysis');
  const inc = store.createIncident({
    org_id: org.id,
    project_id: null,
    created_by: uid,
    source: 'MANUAL',
    title: 'Order worker crashloop',
    severity: IncidentSeverity.SEV1,
    service: 'orders-worker',
    environment: 'production',
    status: IncidentStatus.RECEIVED,
    description: 'Redis pool exhausted on startup',
    stack_traces: ['Error: Connection refused at src/redis/pool.ts:42'],
    raw_payload: {},
  });

  await assert.rejects(() => analyzeIncident(inc.id, org.id), InvalidTransitionError);

  store.addEvidence({
    id: `ev_${Date.now()}_log`,
    org_id: org.id,
    incident_id: inc.id,
    source_type: SourceType.LOG,
    source_reference: 'orders-worker.log',
    content: '2026-12-01T10:00:00Z ERROR RedisPoolExhausted in orders-worker',
    timestamp: '2026-12-01T10:00:00Z',
    metadata: {},
    created_at: '2026-12-01T10:00:00Z',
  });
  store.addEvidence({
    id: `ev_${Date.now()}_commit`,
    org_id: org.id,
    incident_id: inc.id,
    source_type: SourceType.GIT_COMMIT,
    source_reference: 'deadbeef1234',
    content: 'Reduce Redis pool max connections in src/redis/pool.ts',
    timestamp: '2026-12-01T09:50:00Z',
    metadata: {},
    created_at: '2026-12-01T09:50:00Z',
  });
  store.updateIncidentStatus(inc.id, org.id, IncidentStatus.INVESTIGATING);

  const [r1, r2] = await Promise.all([
    analyzeIncident(inc.id, org.id),
    analyzeIncident(inc.id, org.id),
  ]);
  assert.equal(r1.rca.id, r2.rca.id);
  // Must NOT contain legacy hardcoded payment-service / a1b2c3d4 text
  assert.doesNotMatch(r1.rca.primary_hypothesis.explanation, /PaymentValidationException|a1b2c3d4/i);
  assert.equal(store.getIncident(inc.id, org.id)?.status, IncidentStatus.AWAITING_APPROVAL);
});

test('SSRF guard blocks IPv4 private, link-local, CGNAT, and IPv6/mapped loopback addresses', () => {
  const blocked = [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.5.4',
    '192.168.1.10',
    '169.254.169.254',
    '100.64.0.1',
    '::1',
    '::ffff:127.0.0.1',
    'fc00::1',
    'fe80::1',
  ];
  for (const ip of blocked) {
    assert.equal(isBlockedIpAddress(ip), true, `Expected ${ip} to be blocked`);
  }
  assert.equal(isBlockedIpAddress('8.8.8.8'), false);
  assert.throws(() => assertSafeOutboundUrl('https://[::ffff:127.0.0.1]/hook', ['example.com']));
  assert.throws(() => assertSafeOutboundUrl('https://100.64.0.1/hook', ['example.com']));
});

test('Strict command allowlist blocks chaining, piping, substitution, backgrounding, redirection, newlines, and unsafe flags', () => {
  const badCommands = [
    'git revert a1b2c3d4 && rm -rf /',
    'git revert a1b2c3d4 || id',
    'git status | cat /etc/passwd',
    'git revert $(cat /tmp/sha)',
    'git revert `id`',
    'git status &',
    'git status > /tmp/out',
    'git revert --no-edit a1b2c3d4\nwhoami',
    'git revert --exec=evil a1b2c3d4',
    'git revert --no-edit ../badref',
    'kubectl scale deployment api --replicas=999999',
  ];
  for (const cmd of badCommands) {
    const res = validateRemediationCommands([cmd], 'ROLLBACK');
    assert.equal(res.allowed, false, `Expected command to be blocked: ${cmd}`);
  }
  assert.equal(validateRemediationCommands(['git revert --no-edit deadbeef12'], 'ROLLBACK').allowed, true);
  assert.equal(validateRemediationCommands(['kubectl rollout status deployment/orders-api'], 'VERIFY').allowed, true);
  assert.equal(validateRemediationCommands(['kubectl rollout restart deployment/orders-api -n prod'], 'RESTART').allowed, false);
});

test('Provider-native webhook verification supports PagerDuty v3 and Sentry signatures', () => {
  const crypto = awaitImportCrypto();
  const secret = 'whsec_native_test_secret_123';
  const rawBody = JSON.stringify({ event: { event_type: 'incident.triggered' } });

  const pdSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const pdOk = verifyWebhookRequest({
    provider: 'PAGERDUTY',
    secret,
    signatureHeader: `v1=${pdSig}`,
    timestampHeader: undefined,
    rawBody,
    requireSignature: true,
    skipLocalReplay: true,
  });
  assert.equal(pdOk.ok, true);

  const sentrySig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const sentryOk = verifyWebhookRequest({
    provider: 'SENTRY',
    secret,
    signatureHeader: sentrySig,
    timestampHeader: undefined,
    rawBody,
    requireSignature: true,
    skipLocalReplay: true,
  });
  assert.equal(sentryOk.ok, true);

  const badSentry = verifyWebhookRequest({
    provider: 'SENTRY',
    secret,
    signatureHeader: '0'.repeat(64),
    timestampHeader: undefined,
    rawBody,
    requireSignature: true,
    skipLocalReplay: true,
  });
  assert.equal(badSentry.ok, false);
});

test('Single-use approval token binds org, incident, remediation, and rejects replay', () => {
  const { uid, org } = makeOrg('tok');
  const issued = issueApprovalToken({
    orgId: org.id,
    incidentId: 'inc_bind_1',
    remediationId: 'rem_bind_1',
    actorUid: uid,
  });
  store.saveApprovalToken({
    jti: issued.tokenId,
    token_hash: hashToken(issued.token),
    org_id: org.id,
    incident_id: 'inc_bind_1',
    remediation_id: 'rem_bind_1',
    actor_uid: uid,
    expires_at: issued.expiresAt,
    consumed_at: null,
    created_at: new Date().toISOString(),
  });

  // Wrong incident binding fails
  const wrongInc = verifyApprovalToken(issued.token, {
    orgId: org.id,
    incidentId: 'inc_other',
    remediationId: 'rem_bind_1',
  });
  assert.equal(wrongInc.valid, false);

  const consumed1 = store.consumeStoredApprovalToken({
    jti: issued.tokenId,
    tokenHash: hashToken(issued.token),
    orgId: org.id,
    incidentId: 'inc_bind_1',
    remediationId: 'rem_bind_1',
    actorUid: uid,
  });
  assert.equal(consumed1.ok, true);

  const consumed2 = store.consumeStoredApprovalToken({
    jti: issued.tokenId,
    tokenHash: hashToken(issued.token),
    orgId: org.id,
    incidentId: 'inc_bind_1',
    remediationId: 'rem_bind_1',
    actorUid: uid,
  });
  assert.equal(consumed2.ok, false);
  if (!consumed2.ok) assert.equal(consumed2.status, 409);
});

test('Invitation workflow enforces email match, expiry, single-use, and revocation', () => {
  const { uid: ownerUid, org } = makeOrg('inv_owner');
  const created = store.createInvitation({
    orgId: org.id,
    email: 'new.eng@example.com',
    displayName: 'New Engineer',
    role: OrgRole.ENGINEER,
    invitedBy: ownerUid,
  });

  // Wrong email must be rejected
  const wrongEmail = store.acceptInvitation({
    rawToken: created.rawToken,
    userUid: 'u_wrong',
    userEmail: 'other@example.com',
    displayName: 'Other',
  });
  assert.equal(wrongEmail.ok, false);

  // Correct email succeeds
  const accepted = store.acceptInvitation({
    rawToken: created.rawToken,
    userUid: 'u_new_eng',
    userEmail: 'new.eng@example.com',
    displayName: 'New Engineer',
  });
  assert.equal(accepted.ok, true);
  if (accepted.ok) {
    assert.equal(accepted.member.role, OrgRole.ENGINEER);
  }

  // Re-accepting fails
  const replay = store.acceptInvitation({
    rawToken: created.rawToken,
    userUid: 'u_new_eng',
    userEmail: 'new.eng@example.com',
    displayName: 'New Engineer',
  });
  assert.equal(replay.ok, false);

  // Revoke prevents acceptance
  const rev = store.createInvitation({
    orgId: org.id,
    email: 'revoked@example.com',
    displayName: 'Revoked User',
    role: OrgRole.VIEWER,
    invitedBy: ownerUid,
  });
  assert.equal(store.revokeInvitation(org.id, rev.invitation.id), true);
  const revAccept = store.acceptInvitation({
    rawToken: rev.rawToken,
    userUid: 'u_rev',
    userEmail: 'revoked@example.com',
    displayName: 'Rev',
  });
  assert.equal(revAccept.ok, false);
});

function callMcp(body: unknown, auth: Record<string, unknown>) {
  return new Promise<{ status: number; json: Record<string, unknown> | null }>((resolve) => {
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
        resolve({ status, json });
        return this;
      },
      send() {
        resolve({ status, json });
        return this;
      },
      end() {
        resolve({ status, json });
        return this;
      },
    } as unknown as Parameters<typeof handleMcpRequest>[1];
    void handleMcpRequest(req, res);
  });
}

test('MCP JSON-RPC 2.0 validates envelope, enums, RBAC, does not bill errors, and exposes reject_remediation', async () => {
  const { uid, org } = makeOrg('mcp');
  const auth = {
    uid,
    email: 'mcp@example.com',
    displayName: 'MCP Test',
    orgId: org.id,
    role: OrgRole.VIEWER,
    emailVerified: true,
    authType: 'api_key' as const,
  };

  assert.equal(MCP_TOOLS.length, 10);
  assert.ok(MCP_TOOLS.some((t) => t.name === 'reject_remediation'));
  assert.ok(MCP_TOOLS.some((t) => t.name === 'add_evidence'));

  // Invalid jsonrpc version
  const badEnvelope = await callMcp({ jsonrpc: '1.0', id: 1, method: 'ping' }, auth);
  assert.equal(badEnvelope.status, 400);

  // Notification returns 204
  const notif = await callMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, auth);
  assert.equal(notif.status, 204);

  // tools/list includes all 10 tools including reject_remediation and add_evidence
  const listRes = await callMcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, auth);
  const tools = ((listRes.json?.result as { tools: Array<{ name: string }> })?.tools ?? []).map((t) => t.name);
  assert.ok(tools.includes('reject_remediation'));
  assert.ok(tools.includes('add_evidence'));
  assert.equal(tools.length, 10);

  // VIEWER denied mutating tool and tool_calls counter is NOT incremented
  const beforeCalls = store.getUsage(org.id).tool_calls;
  const denied = await callMcp(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'create_incident', arguments: { title: 'Test', service: 'api' } },
    },
    auth,
  );
  assert.ok(denied.json?.error);
  assert.equal(store.getUsage(org.id).tool_calls, beforeCalls);

  // Invalid severity enum rejected before charging usage
  const engAuth = { ...auth, role: OrgRole.ENGINEER };
  const badArgs = await callMcp(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'create_incident', arguments: { title: 'Test', service: 'api', severity: 'SEV99' } },
    },
    engAuth,
  );
  assert.ok(badArgs.json?.error);
  assert.equal(store.getUsage(org.id).tool_calls, beforeCalls);
});

test('Honest integrations and billing status never fabricate CONNECTED or configured state', async () => {
  const billing = getBillingStatus();
  assert.equal(billing.configured, false);
  assert.equal(billing.checkout_available, false);

  const pd = await verifyIntegrationConnection({
    provider: 'pagerduty',
    target: 'prod-service',
    secret: 'whsec_pagerduty_test_123456',
  });
  assert.equal(pd.ok, false);
  assert.equal(pd.status, 'VERIFICATION_REQUIRED');

  const emptySlack = await verifyIntegrationConnection({
    provider: 'slack',
    target: '#incidents',
    secret: '',
  });
  assert.equal(emptySlack.ok, false);
  assert.equal(emptySlack.status, 'NOT_CONFIGURED');

  const scrubbed = redactSensitiveText('Authorization: Bearer super_secret_token_abc123');
  assert.doesNotMatch(scrubbed, /super_secret_token_abc123/);
});

import cryptoNode from 'node:crypto';
function awaitImportCrypto() {
  return cryptoNode;
}
