import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateConfidenceWithBreakdown, detectContradictions } from '../analysis.ts';
import { evaluateUsageQuota } from '../commercial.ts';
import {
  assertSafeOutboundUrl,
  computeWebhookSignature,
  consumeApprovalToken,
  createRateLimiter,
  generateApiKey,
  issueApprovalToken,
  redactForLog,
  validateRemediationCommands,
  verifyApprovalToken,
  verifyWebhookRequest,
} from '../security.ts';
import { store } from '../store.ts';
import { RemediationRisk, SourceType } from '../types.ts';

test('HMAC webhook verification accepts valid fresh signature and rejects invalid, stale, and replayed requests', () => {
  const secret = 'whsec_test_secret_value_123456';
  const rawBody = JSON.stringify({ event: 'incident.triggered' });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = computeWebhookSignature(secret, ts, rawBody);

  const okRes = verifyWebhookRequest({
    secret,
    signatureHeader: `sha256=${sig}`,
    timestampHeader: ts,
    rawBody,
    requireSignature: true,
  });
  assert.equal(okRes.ok, true);

  // Replay of same timestamp + signature must fail with 409
  const replayRes = verifyWebhookRequest({
    secret,
    signatureHeader: `sha256=${sig}`,
    timestampHeader: ts,
    rawBody,
    requireSignature: true,
  });
  assert.equal(replayRes.ok, false);
  if (!replayRes.ok) assert.equal(replayRes.status, 409);

  // Invalid signature
  const badSigRes = verifyWebhookRequest({
    secret,
    signatureHeader: `sha256=${'0'.repeat(64)}`,
    timestampHeader: ts,
    rawBody,
    requireSignature: true,
  });
  assert.equal(badSigRes.ok, false);
  if (!badSigRes.ok) assert.equal(badSigRes.status, 401);

  // Stale timestamp (>5 min)
  const staleTs = String(Math.floor((Date.now() - 10 * 60 * 1000) / 1000));
  const staleSig = computeWebhookSignature(secret, staleTs, rawBody);
  const staleRes = verifyWebhookRequest({
    secret,
    signatureHeader: staleSig,
    timestampHeader: staleTs,
    rawBody,
    requireSignature: true,
  });
  assert.equal(staleRes.ok, false);
  if (!staleRes.ok) assert.equal(staleRes.status, 401);
});

test('Remediation command allowlist permits valid git revert SHA and blocks unsafe commands', () => {
  const safe = validateRemediationCommands(['git revert --no-edit a1b2c3d4e5f6'], 'ROLLBACK');
  assert.equal(safe.allowed, true);
  assert.equal(safe.risk_level, RemediationRisk.HIGH);

  const badRm = validateRemediationCommands(['rm -rf /'], 'ROLLBACK');
  assert.equal(badRm.allowed, false);
  assert.equal(badRm.risk_level, RemediationRisk.CRITICAL);

  const badPipe = validateRemediationCommands(['kubectl logs pod-1 | sh'], 'PATCH');
  assert.equal(badPipe.allowed, false);

  const badSub = validateRemediationCommands(['git status $(whoami)'], 'PATCH');
  assert.equal(badSub.allowed, false);

  const badSha = validateRemediationCommands(['git revert --no-edit HEAD~1;id'], 'ROLLBACK');
  assert.equal(badSha.allowed, false);

  const badNonHex = validateRemediationCommands(['git revert --no-edit not-a-sha!'], 'ROLLBACK');
  assert.equal(badNonHex.allowed, false);
});

test('Signed approval tokens verify once and reject replay or tampering', () => {
  const issued = issueApprovalToken({
    orgId: 'org_alpha',
    remediationId: 'rem_1',
    actorUid: 'user_1',
  });
  const firstCheck = verifyApprovalToken(issued.token);
  assert.equal(firstCheck.valid, true);
  assert.equal(firstCheck.orgId, 'org_alpha');
  assert.equal(firstCheck.remediationId, 'rem_1');

  consumeApprovalToken(firstCheck.jti!);
  const replayCheck = verifyApprovalToken(issued.token);
  assert.equal(replayCheck.valid, false);
  assert.match(replayCheck.reason ?? '', /already consumed/i);

  const tampered = `${issued.token.slice(0, -2)}xx`;
  const tamperedCheck = verifyApprovalToken(tampered);
  assert.equal(tamperedCheck.valid, false);
});

test('API key hashing, lookup, and revocation work safely', () => {
  const generated = generateApiKey();
  assert.ok(generated.rawKey.startsWith('ic_'));
  store.saveApiKey({
    id: 'key_test_1',
    org_id: 'org_api_test',
    label: 'CI Test Key',
    prefix: generated.prefix,
    key_hash: generated.hash,
    role: 'ENGINEER',
    created_by: 'uid_owner',
    created_at: new Date().toISOString(),
    last_used_at: null,
    revoked_at: null,
  });

  const found = store.lookupApiKey(generated.rawKey);
  assert.equal(found?.org_id, 'org_api_test');

  const safeList = store.listApiKeys('org_api_test');
  assert.equal('key_hash' in safeList[0], false);

  assert.equal(store.revokeApiKey('org_api_test', 'key_test_1'), true);
  assert.equal(store.lookupApiKey(generated.rawKey), undefined);
});

test('Multi-tenant store strictly isolates incidents and evidence between organizations', () => {
  const orgA = store.ensureUserDefaultOrg({
    uid: 'user_a_isolation_1',
    email: 'a@example.com',
    displayName: 'Org A',
  });
  const orgB = store.ensureUserDefaultOrg({
    uid: 'user_b_isolation_2',
    email: 'b@example.com',
    displayName: 'Org B',
  });

  const incA = store.createIncident({
    org_id: orgA.org.id,
    project_id: null,
    created_by: 'user_a_isolation_1',
    source: 'MANUAL',
    title: 'Org A Secret Incident',
    severity: 'SEV1',
    service: 'billing',
    environment: 'production',
    status: 'RECEIVED',
    description: 'Confidential to Org A',
    stack_traces: [],
    raw_payload: {},
  });

  assert.ok(store.getIncident(incA.id, orgA.org.id));
  assert.equal(store.getIncident(incA.id, orgB.org.id), undefined);
  assert.equal(store.listIncidents(orgB.org.id).incidents.some((i) => i.id === incA.id), false);

  store.addEvidence({
    id: 'ev_tenant_a_1',
    org_id: orgA.org.id,
    incident_id: incA.id,
    source_type: SourceType.LOG,
    source_reference: 'billing/app.log',
    content: 'ERROR secret failure',
    timestamp: new Date().toISOString(),
    metadata: {},
    created_at: new Date().toISOString(),
  });

  assert.equal(store.listEvidence(incA.id, orgA.org.id).length, 1);
  assert.equal(store.listEvidence(incA.id, orgB.org.id).length, 0);
});

test('Rate limiter, SSRF guard, and log redaction enforce security boundaries', () => {
  const limiter = createRateLimiter(2, 1000);
  assert.equal(limiter('k1'), true);
  assert.equal(limiter('k1'), true);
  assert.equal(limiter('k1'), false);

  const okUrl = assertSafeOutboundUrl('https://hooks.slack.com/services/T0/B0/XX', ['hooks.slack.com']);
  assert.equal(okUrl.hostname, 'hooks.slack.com');
  assert.throws(() => assertSafeOutboundUrl('http://hooks.slack.com/services/T0', ['hooks.slack.com']));
  assert.throws(() => assertSafeOutboundUrl('https://127.0.0.1/internal', ['hooks.slack.com']));
  assert.throws(() => assertSafeOutboundUrl('https://evil.example.com/hook', ['hooks.slack.com']));

  const redacted = redactForLog({
    authorization: 'Bearer eyJhbGc',
    api_key: 'ic_secret',
    nested: { token: 'ghp_12345', ok: 'payment-service' },
  }) as Record<string, unknown>;
  assert.equal(redacted.authorization, '[REDACTED]');
  assert.equal(redacted.api_key, '[REDACTED]');
  assert.equal((redacted.nested as Record<string, unknown>).token, '[REDACTED]');
  assert.equal((redacted.nested as Record<string, unknown>).ok, 'payment-service');
});

test('Deterministic confidence scoring and contradiction detection remain invariant', () => {
  const evidence = [
    {
      id: 'e1',
      org_id: 'org_calc',
      incident_id: 'i1',
      source_type: SourceType.LOG,
      source_reference: 'app.log',
      content: 'ERROR PaymentValidationException',
      timestamp: '2026-08-21T10:00:00Z',
      metadata: {},
      created_at: '2026-08-21T10:00:00Z',
    },
    {
      id: 'e2',
      org_id: 'org_calc',
      incident_id: 'i1',
      source_type: SourceType.GIT_COMMIT,
      source_reference: 'abc1234',
      content: 'Deploy after error',
      timestamp: '2026-08-21T10:20:00Z',
      metadata: {},
      created_at: '2026-08-21T10:20:00Z',
    },
  ];
  const findings = [
    {
      id: 'f1',
      org_id: 'org_calc',
      incident_id: 'i1',
      agent_name: 'log_triage',
      finding_type: 'ERROR_BURST',
      summary: 'Error burst',
      confidence: 0.85,
      evidence_ids: ['e1'],
      created_at: '2026-08-21T10:00:00Z',
      metadata: {},
    },
  ];
  const contradictions = detectContradictions(evidence, findings);
  assert.equal(contradictions.length, 1);
  assert.equal(contradictions[0].severity, 'MEDIUM');

  const { score, breakdown } = calculateConfidenceWithBreakdown(findings, evidence, contradictions);
  assert.ok(score >= 0 && score <= 1);
  assert.equal(breakdown.contradiction_penalty, 0.15);

  const quota = evaluateUsageQuota('FREE', {
    org_id: 'org_calc',
    period: '2026-12',
    investigations_run: 20,
    inference_tokens: 0,
    tool_calls: 0,
    search_requests: 0,
    data_bytes_processed: 0,
    storage_bytes: 0,
    updated_at: '2026-12-01T00:00:00Z',
  });
  assert.equal(quota.allowed, false);
});
