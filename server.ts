import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import { drainActiveInvestigations, startInvestigation } from './server/agents.ts';
import { analyzeIncident } from './server/analysis.ts';
import { authenticateWsToken, requireAuth, requireRole } from './server/auth.ts';
import {
  evaluateUsageQuota,
  getBillingStatus,
  PLAN_ENTITLEMENTS,
  verifyIntegrationConnection,
} from './server/commercial.ts';
import { buildPgPool } from './server/db/migrate.ts';
import { PostgresStore } from './server/db/postgresStore.ts';
import { createRedisCoordinator, setCoordinator } from './server/db/redis.ts';
import { runPostgresRetentionCleanup } from './server/db/retention.ts';
import { createDemoIncident } from './server/demo.ts';
import { handleMcpRequest } from './server/mcp.ts';
import { getRepository, setRepository } from './server/repository.ts';
import {
  generateApiKey,
  hashToken,
  isValidGitCommitHash,
  issueApprovalToken,
  redactForLog,
  validateProductionSecrets,
  verifyApprovalToken,
  verifyWebhookRequest,
} from './server/security.ts';
import {
  ApprovalStatus,
  IncidentSource,
  IncidentStatus,
  IntegrationProvider,
  InvalidTransitionError,
  InvestigationStage,
  OrgRole,
  RemediationStatus,
  SourceType,
} from './server/types.ts';
import { normalizePagerDuty, normalizeSentry } from './server/webhooks.ts';

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const isProduction = process.env.NODE_ENV === 'production';
const STORAGE_MODE = (process.env.STORAGE_MODE || (isProduction ? 'postgres' : 'dev-memory')).trim().toLowerCase();
const REQUIRE_WEBHOOK_SIGNATURE = process.env.WEBHOOK_REQUIRE_SIGNATURE !== 'false';
const RETENTION_INTERVAL_MS = 6 * 60 * 60 * 1000;
const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

const coordinator = createRedisCoordinator();
setCoordinator(coordinator);
let activePgStore: PostgresStore | null = null;
let retentionTimer: ReturnType<typeof setInterval> | null = null;

const wsConnectionsByOrg = new Map<string, number>();
const MAX_WS_PER_ORG = 20;

function paramStr(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

function parseTrustProxy(raw: string | undefined): boolean | number | string {
  if (!raw || raw.trim() === '' || raw.trim().toLowerCase() === 'false') return false;
  if (raw.trim().toLowerCase() === 'true') return 1; // Never blindly trust unbounded X-Forwarded-For chains
  const num = Number(raw);
  if (Number.isInteger(num) && num >= 0 && num <= 10) return num;
  return raw.trim();
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

// Security headers & request ID
app.use((req, res, next) => {
  const reqId =
    (typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id'].slice(0, 80)) || randomUUID();
  req.requestId = reqId;
  res.setHeader('X-Request-Id', reqId);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (isProduction) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  // Explicit CORS allowlist (same-origin requests work without wildcard Access-Control-Allow-Origin)
  const origin = req.headers.origin;
  if (typeof origin === 'string' && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization,Content-Type,X-Org-Id,X-Request-Id,X-IC-Signature,X-IC-Timestamp,X-PagerDuty-Signature,Sentry-Hook-Signature',
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
  }
  next();
});

// Capture raw body for webhook HMAC verification
app.use(
  express.json({
    limit: '2mb',
    verify: (req, _res, buf) => {
      (req as express.Request).rawBody = buf.toString('utf8');
    },
  }),
);

// Redacted structured logging for API calls
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/')) {
    next();
    return;
  }
  const start = Date.now();
  res.on('finish', () => {
    if (res.statusCode >= 400 || req.method !== 'GET') {
      const logEntry = redactForLog({
        request_id: req.requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        ms: Date.now() - start,
        org_id: req.auth?.orgId,
      });
      console.log(JSON.stringify(logEntry));
    }
  });
  next();
});

// Zod schemas
const CreateIncidentSchema = z.object({
  title: z.string().trim().min(1).max(200),
  service: z.string().trim().min(1).max(120),
  environment: z.enum(['production', 'staging', 'development']).optional().default('production'),
  severity: z.enum(['SEV1', 'SEV2', 'SEV3', 'SEV4']).optional().default('SEV2'),
  source: z.enum(['PAGERDUTY', 'SENTRY', 'GITHUB', 'DATADOG', 'MANUAL', 'RAW']).optional().default('MANUAL'),
  project_id: z.string().trim().max(80).nullable().optional(),
  description: z.string().max(4000).optional().default(''),
  stack_traces: z.array(z.string().max(10_000)).max(20).optional().default([]),
  logs: z.string().max(100_000).optional(),
  commit_hash: z.string().trim().regex(/^[a-f0-9]{7,40}$/i).optional(),
  commit_diff: z.string().max(50_000).optional(),
  raw_payload: z.record(z.string(), z.unknown()).optional().default({}),
});

const AddEvidenceSchema = z.object({
  source_type: z.enum(['LOG', 'GIT_COMMIT', 'GIT_DIFF', 'STACK_TRACE', 'RUNBOOK', 'POSTMORTEM']),
  source_reference: z.string().trim().min(1).max(240),
  content: z.string().min(1).max(100_000),
  timestamp: z.string().datetime().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
});

const UpdateOrgSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  retention_days: z.number().int().min(7).max(3650).optional(),
});

const CreateInvitationSchema = z.object({
  email: z.string().email().max(200),
  display_name: z.string().trim().min(1).max(120),
  role: z.enum(['ADMIN', 'ENGINEER', 'VIEWER']),
  ttl_hours: z.number().int().min(1).max(336).optional().default(72),
});

const AcceptInvitationSchema = z.object({
  token: z.string().trim().min(10).max(200),
});

const UpdateMemberRoleSchema = z.object({
  role: z.enum(['ADMIN', 'ENGINEER', 'VIEWER']),
});

const CreateProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  service_name: z.string().trim().min(1).max(120),
  environment: z.enum(['production', 'staging', 'development']).optional().default('production'),
  repo_url: z.string().trim().max(300).optional().default(''),
});

const CreateApiKeySchema = z.object({
  label: z.string().trim().min(2).max(80),
  role: z.enum(['VIEWER', 'ENGINEER', 'ADMIN']).optional().default('ENGINEER'),
  expires_in_days: z.number().int().min(1).max(365).nullable().optional(),
});

const UpsertIntegrationSchema = z.object({
  target: z.string().trim().max(300).optional().default(''),
  secret: z.string().trim().max(500).optional(),
});

const DecisionBodySchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

const ConsumeTokenSchema = z.object({
  token: z.string().trim().min(10).max(1200),
});

const UpdateStatusSchema = z.object({
  status: z.enum([
    'RECEIVED',
    'TRIAGING',
    'INVESTIGATING',
    'SYNTHESIZING',
    'AWAITING_APPROVAL',
    'RESOLVED',
    'CLOSED',
    'FAILED',
  ]),
});

// Public health, readiness & commercial routes
app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/ready', async (_req, res) => {
  const repo = getRepository();
  const runbookDir = path.resolve(process.env.RUNBOOK_DIRECTORY || 'fixtures/runbooks');
  const pgCheck = repo.mode === 'postgres' ? await repo.ping() : { ok: false, error: 'Running dev-memory mode' };
  const redisCheck = await coordinator.ping();
  const billing = getBillingStatus();
  const secretCheck = validateProductionSecrets();

  const checks = {
    engine: 'ok',
    storage_mode: repo.mode,
    postgres: pgCheck.ok ? 'ok' : pgCheck.error ?? 'unavailable',
    redis: redisCheck.ok ? 'ok' : redisCheck.error ?? 'unavailable',
    runbooks: fs.existsSync(runbookDir) ? 'ok' : 'missing',
    production_secrets: secretCheck.ok ? 'configured' : `missing: ${secretCheck.missing.join(', ')}`,
    billing_configured: billing.configured,
  };

  if (isProduction) {
    const ready = repo.mode === 'postgres' && pgCheck.ok && redisCheck.ok && secretCheck.ok;
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
      checks,
    });
    return;
  }

  res.json({
    status: 'ready',
    warning:
      repo.mode !== 'postgres'
        ? 'Running explicit development in-memory store (data does not persist across restarts).'
        : undefined,
    checks,
  });
});

app.get('/api/plans', (_req, res) => {
  res.json({ plans: Object.values(PLAN_ENTITLEMENTS), billing: getBillingStatus() });
});

app.get('/api/billing/status', (_req, res) => {
  res.json(getBillingStatus());
});

// Authenticated webhook ingestion with provider-native HMAC-SHA256 verification + replay protection
async function handleWebhookIngestion(
  provider: 'PAGERDUTY' | 'SENTRY',
  req: express.Request,
  res: express.Response,
): Promise<void> {
  const repo = getRepository();
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  const allowed = await coordinator.checkRateLimit(`wh:${provider}:${clientIp}`, 60, 60_000);
  if (!allowed) {
    res.status(429).json({ error: 'RATE_LIMITED', detail: 'Webhook rate limit exceeded.' });
    return;
  }

  const orgId =
    (typeof req.query.org_id === 'string' && req.query.org_id.trim()) ||
    (typeof req.headers['x-org-id'] === 'string' && req.headers['x-org-id'].trim()) ||
    '';

  if (!orgId || !(await repo.getOrganization(orgId))) {
    res.status(400).json({ error: 'INVALID_ORG', detail: 'Valid org_id query parameter or X-Org-Id header is required.' });
    return;
  }

  const secret = (await repo.getWebhookSecret(orgId)) || process.env.WEBHOOK_SECRET;
  const sigHeader =
    (provider === 'PAGERDUTY' && typeof req.headers['x-pagerduty-signature'] === 'string'
      ? req.headers['x-pagerduty-signature']
      : undefined) ||
    (provider === 'SENTRY' && typeof req.headers['sentry-hook-signature'] === 'string'
      ? req.headers['sentry-hook-signature']
      : undefined) ||
    (typeof req.headers['x-ic-signature'] === 'string' ? req.headers['x-ic-signature'] : undefined);
  const tsHeader = typeof req.headers['x-ic-timestamp'] === 'string' ? req.headers['x-ic-timestamp'] : undefined;

  const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});
  const check = verifyWebhookRequest({
    provider,
    secret,
    signatureHeader: sigHeader,
    timestampHeader: tsHeader,
    rawBody,
    requireSignature: REQUIRE_WEBHOOK_SIGNATURE,
    skipLocalReplay: true,
  });

  if (!check.ok) {
    res.status(check.status).json({ error: 'WEBHOOK_AUTH_FAILED', detail: check.reason });
    return;
  }

  const claimedRedis = await coordinator.claimWebhookReplay(check.replayKey, 5 * 60_000);
  const claimedDb = claimedRedis ? await repo.claimWebhookReplay(check.replayKey, orgId, provider, 5 * 60_000) : false;
  if (!claimedRedis || !claimedDb) {
    res.status(409).json({ error: 'WEBHOOK_REPLAY', detail: 'Duplicate webhook delivery (replay detected).' });
    return;
  }

  const payload = req.body as Record<string, unknown> | undefined;
  if (!payload || typeof payload !== 'object' || Object.keys(payload).length === 0) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: 'Empty or invalid JSON payload.' });
    return;
  }

  const normalized =
    provider === 'PAGERDUTY' ? normalizePagerDuty(payload, rawBody) : normalizeSentry(payload, rawBody);
  const existing = await repo.findByExternalEvent(orgId, provider, normalized.external_event_id);
  if (existing) {
    res.json({
      incident_id: existing.id,
      status: existing.status,
      message: 'Duplicate webhook - returning existing incident',
    });
    return;
  }

  const incident = await repo.createIncident({
    org_id: orgId,
    project_id: null,
    created_by: `webhook:${provider.toLowerCase()}`,
    source: provider === 'PAGERDUTY' ? IncidentSource.PAGERDUTY : IncidentSource.SENTRY,
    external_event_id: normalized.external_event_id,
    title: normalized.title,
    severity: normalized.severity,
    service: normalized.service,
    environment: normalized.environment,
    status: IncidentStatus.RECEIVED,
    description: normalized.description,
    stack_traces: normalized.stack_traces,
    raw_payload: normalized.sanitized_payload,
  });

  // Persist webhook stack traces (e.g. Sentry) as deduplicated STACK_TRACE evidence records.
  if (normalized.stack_traces.length > 0) {
    const now = new Date().toISOString();
    for (let i = 0; i < normalized.stack_traces.length; i += 1) {
      const trace = normalized.stack_traces[i];
      if (!trace || !trace.trim()) continue;
      const { record: evidence, inserted } = await repo.addEvidence({
        id: randomUUID(),
        org_id: orgId,
        incident_id: incident.id,
        source_type: SourceType.STACK_TRACE,
        source_reference: `${normalized.service}/${provider.toLowerCase()}-stacktrace-${i + 1}.txt`,
        content: trace,
        timestamp: now,
        metadata: {
          provider,
          external_event_id: normalized.external_event_id,
          channel: 'webhook',
          trace_index: i,
        },
        created_at: now,
      });
      if (inserted) {
        const ev = await repo.publishEvent({
          org_id: orgId,
          incident_id: incident.id,
          event_type: 'EVIDENCE_ADDED',
          source: provider,
          payload: {
            source_type: evidence.source_type,
            source_reference: evidence.source_reference,
            evidence_id: evidence.id,
            channel: 'webhook',
          },
        });
        void coordinator.publishIncidentEvent(ev).catch(() => {});
      }
    }
  }

  // Promote PagerDuty integration status only after a real signed delivery arrives.
  if (provider === 'PAGERDUTY') {
    const pd = await repo.getIntegration(orgId, IntegrationProvider.PAGERDUTY);
    if (pd && pd.status === 'VERIFICATION_REQUIRED') {
      const now = new Date().toISOString();
      await repo.upsertIntegration({
        ...pd,
        status: 'CONNECTED',
        last_checked_at: now,
        last_error: null,
        updated_at: now,
      });
    }
  }

  const event = await repo.publishEvent({
    org_id: orgId,
    incident_id: incident.id,
    event_type: 'INCIDENT_CREATED',
    source: provider,
    payload: { external_event_id: normalized.external_event_id },
  });
  void coordinator.publishIncidentEvent(event);

  await repo.logAudit({
    org_id: orgId,
    actor_uid: `webhook:${provider.toLowerCase()}`,
    actor_email: `${provider.toLowerCase()}@webhook.local`,
    action: 'incident.ingested_webhook',
    resource_type: 'incident',
    resource_id: incident.id,
    metadata: { provider, external_event_id: normalized.external_event_id },
  });

  res.status(201).json({
    incident_id: incident.id,
    status: incident.status,
    message: `Incident created from ${provider} webhook`,
  });
}

app.post('/api/webhooks/pagerduty', (req, res, next) => {
  void handleWebhookIngestion('PAGERDUTY', req, res).catch(next);
});
app.post('/api/webhooks/sentry', (req, res, next) => {
  void handleWebhookIngestion('SENTRY', req, res).catch(next);
});

// All remaining /api/* routes require valid Firebase ID token or org API key
app.use('/api', requireAuth, async (req, res, next) => {
  const key = req.auth?.orgId ?? req.ip ?? 'unknown';
  try {
    const allowed = await coordinator.checkRateLimit(`api:${key}`, 240, 60_000);
    if (!allowed) {
      res.status(429).json({ error: 'RATE_LIMITED', detail: 'Too many requests. Please slow down.' });
      return;
    }
  } catch (err) {
    console.error('Rate limiter error:', err instanceof Error ? err.message : String(err));
    if (isProduction) {
      res.status(503).json({ error: 'SERVICE_UNAVAILABLE', detail: 'Rate limiter unavailable.' });
      return;
    }
  }
  next();
});

// Identity, orgs & RBAC
app.get('/api/me', async (req, res) => {
  const repo = getRepository();
  const auth = req.auth!;
  const org = await repo.getOrganization(auth.orgId);
  const usage = await repo.getUsage(auth.orgId);
  const plan = org?.plan ?? 'FREE';
  const quota = evaluateUsageQuota(plan, usage);
  res.json({
    user: {
      uid: auth.uid,
      email: auth.email,
      display_name: auth.displayName,
      email_verified: auth.emailVerified,
      auth_type: auth.authType,
    },
    organization: org,
    role: auth.role,
    organizations: await repo.getUserOrgs(auth.uid),
    entitlement: PLAN_ENTITLEMENTS[plan],
    usage,
    quota,
    billing: getBillingStatus(),
  });
});

app.get('/api/orgs', async (req, res) => {
  const repo = getRepository();
  const auth = req.auth!;
  const org = await repo.getOrganization(auth.orgId);
  res.json({
    current: org,
    role: auth.role,
    organizations: await repo.getUserOrgs(auth.uid),
  });
});

app.patch('/api/orgs', requireRole(OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const parsed = UpdateOrgSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: parsed.error.issues[0]?.message });
    return;
  }
  const updated = await repo.updateOrganization(req.auth!.orgId, parsed.data);
  if (!updated) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Organization not found' });
    return;
  }
  await repo.logAudit({
    org_id: req.auth!.orgId,
    actor_uid: req.auth!.uid,
    actor_email: req.auth!.email,
    action: 'org.updated',
    resource_type: 'organization',
    resource_id: updated.id,
    metadata: parsed.data,
  });
  res.json({ organization: updated });
});

app.post('/api/orgs/rotate-webhook-secret', requireRole(OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const newSecret = await repo.rotateWebhookSecret(req.auth!.orgId);
  if (!newSecret) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Organization not found' });
    return;
  }
  await repo.logAudit({
    org_id: req.auth!.orgId,
    actor_uid: req.auth!.uid,
    actor_email: req.auth!.email,
    action: 'org.webhook_secret_rotated',
    resource_type: 'organization',
    resource_id: req.auth!.orgId,
    metadata: { last4: newSecret.slice(-4) },
  });
  res.json({ webhook_secret: newSecret, last4: newSecret.slice(-4) });
});

// Members & Real Expiring Invitations
app.get('/api/orgs/members', async (req, res) => {
  res.json({ members: await getRepository().listMembers(req.auth!.orgId) });
});

app.post('/api/orgs/members', requireRole(OrgRole.ADMIN, OrgRole.OWNER), (_req, res) => {
  res.status(400).json({
    error: 'USE_INVITATIONS',
    detail:
      'Direct synthetic member creation is disabled. Use POST /api/orgs/invitations to issue an expiring invitation token.',
  });
});

app.get('/api/orgs/invitations', requireRole(OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  res.json({ invitations: await getRepository().listInvitations(req.auth!.orgId) });
});

app.post('/api/orgs/invitations', requireRole(OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const parsed = CreateInvitationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: parsed.error.issues[0]?.message });
    return;
  }
  const orgId = req.auth!.orgId;
  const org = await repo.getOrganization(orgId);
  const currentMembers = await repo.listMembers(orgId);
  const pendingInvites = (await repo.listInvitations(orgId)).filter((i) => i.status === 'PENDING');
  const maxMembers = PLAN_ENTITLEMENTS[org?.plan ?? 'FREE'].max_members;

  if (currentMembers.length + pendingInvites.length >= maxMembers) {
    res.status(403).json({
      error: 'QUOTA_EXCEEDED',
      detail: `Member and pending invitation limit reached for ${org?.plan ?? 'FREE'} plan (${maxMembers} seats).`,
    });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  if (currentMembers.some((m) => m.email.toLowerCase() === normalizedEmail)) {
    res.status(409).json({ error: 'ALREADY_MEMBER', detail: 'User with this email is already an organization member.' });
    return;
  }

  const { invitation, rawToken } = await repo.createInvitation({
    orgId,
    email: normalizedEmail,
    displayName: parsed.data.display_name,
    role: parsed.data.role,
    invitedBy: req.auth!.uid,
    ttlHours: parsed.data.ttl_hours,
  });

  await repo.logAudit({
    org_id: orgId,
    actor_uid: req.auth!.uid,
    actor_email: req.auth!.email,
    action: 'invitation.created',
    resource_type: 'invitation',
    resource_id: invitation.id,
    metadata: { email: invitation.email, role: invitation.role, expires_at: invitation.expires_at },
  });

  // Raw token is returned once and never retrievable again (stored as SHA-256 hash only).
  res.status(201).json({ invitation, invitation_token: rawToken });
});

app.delete('/api/orgs/invitations/:invitationId', requireRole(OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const invitationId = paramStr(req.params.invitationId);
  const ok = await repo.revokeInvitation(req.auth!.orgId, invitationId);
  if (!ok) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Pending invitation not found.' });
    return;
  }
  await repo.logAudit({
    org_id: req.auth!.orgId,
    actor_uid: req.auth!.uid,
    actor_email: req.auth!.email,
    action: 'invitation.revoked',
    resource_type: 'invitation',
    resource_id: invitationId,
    metadata: {},
  });
  res.json({ revoked: true });
});

app.post('/api/invitations/accept', async (req, res) => {
  const repo = getRepository();
  const parsed = AcceptInvitationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: parsed.error.issues[0]?.message });
    return;
  }
  const auth = req.auth!;
  if (auth.authType === 'api_key') {
    res.status(403).json({ error: 'FORBIDDEN', detail: 'API keys cannot accept user invitations.' });
    return;
  }
  const result = await repo.acceptInvitation({
    rawToken: parsed.data.token,
    userUid: auth.uid,
    userEmail: auth.email,
    displayName: auth.displayName,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: 'INVITATION_REJECTED', detail: result.reason });
    return;
  }
  await repo.logAudit({
    org_id: result.org.id,
    actor_uid: auth.uid,
    actor_email: auth.email,
    action: 'invitation.accepted',
    resource_type: 'member',
    resource_id: result.member.user_id,
    metadata: { role: result.member.role },
  });
  res.json({ member: result.member, organization: result.org });
});

app.patch('/api/orgs/members/:userId', requireRole(OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const parsed = UpdateMemberRoleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: parsed.error.issues[0]?.message });
    return;
  }
  const userId = paramStr(req.params.userId);
  const existing = await repo.getMember(req.auth!.orgId, userId);
  if (!existing) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Member not found' });
    return;
  }
  const org = await repo.getOrganization(req.auth!.orgId);
  if (org?.owner_id === existing.user_id || existing.role === OrgRole.OWNER) {
    res.status(403).json({ error: 'FORBIDDEN', detail: 'Cannot modify organization owner role.' });
    return;
  }
  if (req.auth!.role === OrgRole.ADMIN && existing.role === OrgRole.ADMIN) {
    res.status(403).json({ error: 'FORBIDDEN', detail: 'Only organization owner can modify another admin.' });
    return;
  }
  const updated = await repo.updateMemberRole(req.auth!.orgId, userId, parsed.data.role);
  await repo.logAudit({
    org_id: req.auth!.orgId,
    actor_uid: req.auth!.uid,
    actor_email: req.auth!.email,
    action: 'member.role_updated',
    resource_type: 'member',
    resource_id: userId,
    metadata: { role: parsed.data.role },
  });
  res.json({ member: updated });
});

app.delete('/api/orgs/members/:userId', requireRole(OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const userId = paramStr(req.params.userId);
  const existing = await repo.getMember(req.auth!.orgId, userId);
  if (!existing) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Member not found.' });
    return;
  }
  const org = await repo.getOrganization(req.auth!.orgId);
  if (org?.owner_id === userId || existing.role === OrgRole.OWNER) {
    res.status(403).json({ error: 'FORBIDDEN', detail: 'Cannot remove organization owner.' });
    return;
  }
  if (req.auth!.role === OrgRole.ADMIN && existing.role === OrgRole.ADMIN) {
    res.status(403).json({ error: 'FORBIDDEN', detail: 'Only organization owner can remove another admin.' });
    return;
  }
  await repo.removeMember(req.auth!.orgId, userId);
  await repo.logAudit({
    org_id: req.auth!.orgId,
    actor_uid: req.auth!.uid,
    actor_email: req.auth!.email,
    action: 'member.removed',
    resource_type: 'member',
    resource_id: userId,
    metadata: {},
  });
  res.json({ deleted: true });
});

// Projects / services
app.get('/api/projects', async (req, res) => {
  res.json({ projects: await getRepository().listProjects(req.auth!.orgId) });
});

app.post('/api/projects', requireRole(OrgRole.ENGINEER, OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const parsed = CreateProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: parsed.error.issues[0]?.message });
    return;
  }
  const project = await repo.createProject({
    org_id: req.auth!.orgId,
    ...parsed.data,
    created_by: req.auth!.uid,
  });
  await repo.logAudit({
    org_id: req.auth!.orgId,
    actor_uid: req.auth!.uid,
    actor_email: req.auth!.email,
    action: 'project.created',
    resource_type: 'project',
    resource_id: project.id,
    metadata: { name: project.name, service_name: project.service_name },
  });
  res.status(201).json({ project });
});

// API keys for MCP / Agent Skill (with optional expiration)
app.get('/api/api-keys', requireRole(OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  res.json({ api_keys: await getRepository().listApiKeys(req.auth!.orgId) });
});

app.post('/api/api-keys', requireRole(OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const parsed = CreateApiKeySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: parsed.error.issues[0]?.message });
    return;
  }
  const generated = generateApiKey();
  const expiresAt = parsed.data.expires_in_days
    ? new Date(Date.now() + parsed.data.expires_in_days * 24 * 60 * 60 * 1000).toISOString()
    : null;
  const record = {
    id: `key_${randomUUID().slice(0, 10)}`,
    org_id: req.auth!.orgId,
    label: parsed.data.label,
    prefix: generated.prefix,
    key_hash: generated.hash,
    role: parsed.data.role,
    created_by: req.auth!.uid,
    created_at: new Date().toISOString(),
    last_used_at: null,
    expires_at: expiresAt,
    revoked_at: null,
  };
  await repo.saveApiKey(record);
  await repo.logAudit({
    org_id: req.auth!.orgId,
    actor_uid: req.auth!.uid,
    actor_email: req.auth!.email,
    action: 'api_key.created',
    resource_type: 'api_key',
    resource_id: record.id,
    metadata: { label: record.label, prefix: record.prefix, role: record.role, expires_at: expiresAt },
  });
  const { key_hash: _drop, ...safeRecord } = record;
  res.status(201).json({ api_key: safeRecord, raw_key: generated.rawKey });
});

app.delete('/api/api-keys/:keyId', requireRole(OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const keyId = paramStr(req.params.keyId);
  const ok = await repo.revokeApiKey(req.auth!.orgId, keyId);
  if (!ok) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'API key not found' });
    return;
  }
  await repo.logAudit({
    org_id: req.auth!.orgId,
    actor_uid: req.auth!.uid,
    actor_email: req.auth!.email,
    action: 'api_key.revoked',
    resource_type: 'api_key',
    resource_id: keyId,
    metadata: {},
  });
  res.json({ revoked: true });
});

// Real server-side integrations with plan quota enforcement
const VALID_PROVIDERS = new Set<string>(Object.values(IntegrationProvider));

app.get('/api/integrations', async (req, res) => {
  res.json({ integrations: await getRepository().listIntegrations(req.auth!.orgId) });
});

app.put('/api/integrations/:provider', requireRole(OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const provider = paramStr(req.params.provider);
  if (!VALID_PROVIDERS.has(provider)) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: 'Unsupported integration provider.' });
    return;
  }
  const parsed = UpsertIntegrationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: parsed.error.issues[0]?.message });
    return;
  }

  const orgId = req.auth!.orgId;
  const typedProvider = provider as IntegrationProvider;
  const existing = await repo.getIntegration(orgId, typedProvider);

  if (!existing) {
    const org = await repo.getOrganization(orgId);
    const maxIntegrations = PLAN_ENTITLEMENTS[org?.plan ?? 'FREE'].max_integrations;
    const currentCount = (await repo.listIntegrations(orgId)).length;
    if (currentCount >= maxIntegrations) {
      res.status(403).json({
        error: 'QUOTA_EXCEEDED',
        detail: `Integration limit reached for ${org?.plan ?? 'FREE'} plan (${maxIntegrations}).`,
      });
      return;
    }
  }

  const secretToVerify =
    parsed.data.secret?.trim() || (await repo.getIntegrationSecret(orgId, typedProvider)) || undefined;
  const check = await verifyIntegrationConnection({
    provider: typedProvider,
    target: parsed.data.target,
    secret: secretToVerify,
  });

  const now = new Date().toISOString();
  const record = await repo.upsertIntegration(
    {
      provider: typedProvider,
      org_id: orgId,
      status: check.status,
      target: parsed.data.target,
      has_secret: Boolean(secretToVerify),
      secret_last4: existing?.secret_last4 ?? null,
      last_checked_at: now,
      last_error: check.error ?? null,
      updated_by: req.auth!.uid,
      updated_at: now,
    },
    parsed.data.secret,
  );

  await repo.logAudit({
    org_id: orgId,
    actor_uid: req.auth!.uid,
    actor_email: req.auth!.email,
    action: 'integration.updated',
    resource_type: 'integration',
    resource_id: typedProvider,
    metadata: { status: record.status, target: record.target },
  });

  res.json({ integration: record, verified: check.ok });
});

app.post('/api/integrations/:provider/test', requireRole(OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const provider = paramStr(req.params.provider) as IntegrationProvider;
  if (!VALID_PROVIDERS.has(provider)) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: 'Unsupported integration provider.' });
    return;
  }
  const existing = await repo.getIntegration(req.auth!.orgId, provider);
  if (!existing) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Integration not configured.' });
    return;
  }
  const secret = (await repo.getIntegrationSecret(req.auth!.orgId, provider)) ?? undefined;
  const check = await verifyIntegrationConnection({ provider, target: existing.target, secret });
  const now = new Date().toISOString();
  const updated = await repo.upsertIntegration({
    ...existing,
    status: check.status,
    last_checked_at: now,
    last_error: check.error ?? null,
    updated_at: now,
  });
  res.json({ integration: updated, verified: check.ok });
});

// Usage, Audit Logs, Real Computed Dashboard Metrics
app.get('/api/usage', async (req, res) => {
  const repo = getRepository();
  const org = await repo.getOrganization(req.auth!.orgId);
  const plan = org?.plan ?? 'FREE';
  const usage = await repo.getUsage(req.auth!.orgId);
  res.json({
    plan,
    entitlement: PLAN_ENTITLEMENTS[plan],
    usage,
    quota: evaluateUsageQuota(plan, usage),
    billing: getBillingStatus(),
  });
});

app.get('/api/audit-logs', requireRole(OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const limit = Math.max(1, Math.min(200, Number(req.query.limit ?? 50) || 50));
  res.json({ logs: await getRepository().listAuditLogs(req.auth!.orgId, limit) });
});

app.get('/api/dashboard/metrics', async (req, res) => {
  const repo = getRepository();
  const orgId = req.auth!.orgId;
  const [{ incidents }, rcas, remediations, usage] = await Promise.all([
    repo.listIncidents(orgId, 500, 0),
    repo.listAllOrgRCAs(orgId),
    repo.listAllOrgRemediations(orgId),
    repo.getUsage(orgId),
  ]);

  const activeCount = incidents.filter(
    (i) =>
      i.status !== IncidentStatus.RESOLVED &&
      i.status !== IncidentStatus.CLOSED &&
      i.status !== IncidentStatus.FAILED,
  ).length;
  const awaitingApprovalCount = remediations.filter((r) => r.status === RemediationStatus.PROPOSED).length;
  const blockedCount = remediations.filter((r) => r.status === RemediationStatus.BLOCKED).length;

  const avgConfidence =
    rcas.length > 0 ? Number((rcas.reduce((sum, r) => sum + r.confidence, 0) / rcas.length).toFixed(4)) : null;

  const severityCounts: Record<string, number> = { SEV1: 0, SEV2: 0, SEV3: 0, SEV4: 0 };
  const statusCounts: Record<string, number> = {};
  for (const inc of incidents) {
    severityCounts[inc.severity] = (severityCounts[inc.severity] ?? 0) + 1;
    statusCounts[inc.status] = (statusCounts[inc.status] ?? 0) + 1;
  }

  let investigationDurationSumMs = 0;
  let completedInvestigations = 0;
  for (const inc of incidents) {
    const inv = await repo.getInvestigation(inc.id, orgId);
    if (inv?.state.started_at && inv.state.completed_at) {
      investigationDurationSumMs +=
        new Date(inv.state.completed_at).getTime() - new Date(inv.state.started_at).getTime();
      completedInvestigations += 1;
    }
  }
  const avgInvestigationSeconds =
    completedInvestigations > 0 ? Number((investigationDurationSumMs / completedInvestigations / 1000).toFixed(2)) : null;

  const totalContradictions = rcas.reduce((acc, r) => acc + r.contradictions.length, 0);

  res.json({
    total_incidents: incidents.length,
    active_incidents: activeCount,
    completed_investigations: completedInvestigations,
    avg_investigation_seconds: avgInvestigationSeconds,
    avg_confidence: avgConfidence,
    total_rcas: rcas.length,
    total_contradictions: totalContradictions,
    pending_approvals: awaitingApprovalCount,
    blocked_remediations: blockedCount,
    severity_breakdown: severityCounts,
    status_breakdown: statusCounts,
    usage,
  });
});

// Org-wide RCA, Evidence & Remediation Explorers
app.get('/api/rcas', async (req, res) => {
  const repo = getRepository();
  const orgId = req.auth!.orgId;
  const rawRcas = await repo.listAllOrgRCAs(orgId);
  const rcas = await Promise.all(
    rawRcas.map(async (rca) => {
      const inc = await repo.getIncident(rca.incident_id, orgId);
      return {
        ...rca,
        incident_title: inc?.title ?? 'Unknown incident',
        incident_service: inc?.service ?? 'unknown',
        incident_severity: inc?.severity ?? 'SEV2',
      };
    }),
  );
  res.json({ rcas, total: rcas.length });
});

app.get('/api/evidence', async (req, res) => {
  const limit = Math.max(1, Math.min(200, Number(req.query.limit ?? 100) || 100));
  res.json({ evidence: await getRepository().listAllOrgEvidence(req.auth!.orgId, limit) });
});

app.get('/api/remediations', async (req, res) => {
  const repo = getRepository();
  const orgId = req.auth!.orgId;
  const rawProposals = await repo.listAllOrgRemediations(orgId);
  const proposals = await Promise.all(
    rawProposals.map(async (p) => ({
      ...p,
      approval: await repo.getApprovalByRemediation(p.id, orgId),
      incident_title: (await repo.getIncident(p.incident_id, orgId))?.title ?? 'Unknown incident',
    })),
  );
  res.json({ proposals, total: proposals.length });
});

// Incident & Investigation routes (tenant-isolated)
app.post('/api/demo/incidents', requireRole(OrgRole.ENGINEER, OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const orgId = req.auth!.orgId;
  const project = (await repo.listProjects(orgId))[0];
  const incident = await createDemoIncident(orgId, req.auth!.uid, project?.id ?? null);
  await repo.logAudit({
    org_id: orgId,
    actor_uid: req.auth!.uid,
    actor_email: req.auth!.email,
    action: 'incident.demo_created',
    resource_type: 'incident',
    resource_id: incident.id,
    metadata: { service: incident.service },
  });
  res.status(201).json(incident);
});

app.post('/api/incidents', requireRole(OrgRole.ENGINEER, OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const parsed = CreateIncidentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: parsed.error.issues[0]?.message });
    return;
  }
  const data = parsed.data;
  const orgId = req.auth!.orgId;
  const now = new Date().toISOString();

  const incident = await repo.createIncident({
    org_id: orgId,
    project_id: data.project_id ?? null,
    created_by: req.auth!.uid,
    source: data.source,
    title: data.title,
    severity: data.severity,
    service: data.service,
    environment: data.environment,
    status: IncidentStatus.RECEIVED,
    description: data.description,
    stack_traces: data.stack_traces,
    raw_payload: data.raw_payload,
  });

  if (data.logs && data.logs.trim()) {
    await repo.addEvidence({
      id: randomUUID(),
      org_id: orgId,
      incident_id: incident.id,
      source_type: SourceType.LOG,
      source_reference: `${data.service}/submitted.log`,
      content: data.logs,
      timestamp: now,
      metadata: { submitted_by: req.auth!.email },
      created_at: now,
    });
  }

  for (let i = 0; i < data.stack_traces.length; i += 1) {
    const trace = data.stack_traces[i];
    if (!trace.trim()) continue;
    await repo.addEvidence({
      id: randomUUID(),
      org_id: orgId,
      incident_id: incident.id,
      source_type: SourceType.STACK_TRACE,
      source_reference: `${data.service}/stacktrace-${i + 1}.txt`,
      content: trace,
      timestamp: now,
      metadata: { submitted_by: req.auth!.email, trace_index: i },
      created_at: now,
    });
  }

  if (data.commit_hash) {
    await repo.addEvidence({
      id: randomUUID(),
      org_id: orgId,
      incident_id: incident.id,
      source_type: data.commit_diff ? SourceType.GIT_DIFF : SourceType.GIT_COMMIT,
      source_reference: data.commit_hash,
      content: data.commit_diff || `commit ${data.commit_hash}\n`,
      timestamp: now,
      metadata: { commit_hash: data.commit_hash, files_changed: [] },
      created_at: now,
    });
  }

  const event = await repo.publishEvent({
    org_id: orgId,
    incident_id: incident.id,
    event_type: 'INCIDENT_CREATED',
    payload: {
      title: incident.title,
      severity: incident.severity,
      service: incident.service,
      environment: incident.environment,
    },
  });
  void coordinator.publishIncidentEvent(event);

  await repo.logAudit({
    org_id: orgId,
    actor_uid: req.auth!.uid,
    actor_email: req.auth!.email,
    action: 'incident.created',
    resource_type: 'incident',
    resource_id: incident.id,
    metadata: { severity: incident.severity, service: incident.service },
  });

  res.status(201).json(incident);
});

app.get('/api/incidents', async (req, res) => {
  const rawLimit = Number(req.query.limit ?? 50);
  const rawOffset = Number(req.query.offset ?? 0);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, rawLimit)) : 50;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;
  const { incidents, total } = await getRepository().listIncidents(req.auth!.orgId, limit, offset);
  res.json({ incidents, total, limit, offset });
});

app.get('/api/incidents/:incidentId', async (req, res) => {
  const incidentId = paramStr(req.params.incidentId);
  const incident = await getRepository().getIncident(incidentId, req.auth!.orgId);
  if (!incident) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Incident not found' });
    return;
  }
  res.json(incident);
});

app.patch('/api/incidents/:incidentId/status', requireRole(OrgRole.ENGINEER, OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const incidentId = paramStr(req.params.incidentId);
  const incident = await repo.getIncident(incidentId, req.auth!.orgId);
  if (!incident) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Incident not found' });
    return;
  }
  const parsed = UpdateStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: parsed.error.issues[0]?.message ?? 'Invalid status.' });
    return;
  }
  const currentStatus = incident.status;
  try {
    const updated = await repo.updateIncidentStatus(incident.id, req.auth!.orgId, parsed.data.status);
    const event = await repo.publishEvent({
      org_id: req.auth!.orgId,
      incident_id: incident.id,
      event_type: 'status_change',
      payload: { old_status: currentStatus, new_status: parsed.data.status, reason: 'manual_transition' },
    });
    void coordinator.publishIncidentEvent(event);
    await repo.logAudit({
      org_id: req.auth!.orgId,
      actor_uid: req.auth!.uid,
      actor_email: req.auth!.email,
      action: 'incident.status_changed',
      resource_type: 'incident',
      resource_id: incident.id,
      metadata: { old_status: currentStatus, new_status: parsed.data.status },
    });
    res.json(updated);
  } catch (err) {
    if (err instanceof InvalidTransitionError) {
      res.status(409).json({ error: err.code, detail: err.message });
      return;
    }
    throw err;
  }
});

app.post('/api/incidents/:incidentId/reopen', requireRole(OrgRole.ENGINEER, OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const incidentId = paramStr(req.params.incidentId);
  const auth = req.auth!;
  try {
    const updated = await repo.reopenIncident(incidentId, auth.orgId);
    if (!updated) {
      res.status(404).json({ error: 'NOT_FOUND', detail: 'Incident not found' });
      return;
    }
    const event = await repo.publishEvent({
      org_id: auth.orgId,
      incident_id: updated.id,
      event_type: 'INCIDENT_REOPENED',
      payload: { reopened_by: auth.email },
    });
    void coordinator.publishIncidentEvent(event);
    await repo.logAudit({
      org_id: auth.orgId,
      actor_uid: auth.uid,
      actor_email: auth.email,
      action: 'incident.reopened',
      resource_type: 'incident',
      resource_id: updated.id,
      metadata: { status: updated.status },
    });
    res.json(updated);
  } catch (err) {
    if (err instanceof InvalidTransitionError) {
      res.status(409).json({ error: err.code, detail: err.message });
      return;
    }
    throw err;
  }
});

app.post('/api/incidents/:incidentId/evidence', requireRole(OrgRole.ENGINEER, OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const incidentId = paramStr(req.params.incidentId);
  const incident = await repo.getIncident(incidentId, req.auth!.orgId);
  if (!incident) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Incident not found' });
    return;
  }
  const parsed = AddEvidenceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: parsed.error.issues[0]?.message });
    return;
  }
  const now = new Date().toISOString();
  const metadata: Record<string, unknown> = { ...parsed.data.metadata };
  if (metadata.commit_hash !== undefined && !isValidGitCommitHash(metadata.commit_hash)) {
    res.status(400).json({
      error: 'VALIDATION_ERROR',
      detail: 'Invalid commit_hash metadata: expected a 7-40 character hexadecimal git SHA.',
    });
    return;
  }
  if (
    (parsed.data.source_type === SourceType.GIT_COMMIT || parsed.data.source_type === SourceType.GIT_DIFF) &&
    !metadata.commit_hash &&
    isValidGitCommitHash(parsed.data.source_reference)
  ) {
    metadata.commit_hash = parsed.data.source_reference;
  }
  const { record: evidence } = await repo.addEvidence({
    id: randomUUID(),
    org_id: req.auth!.orgId,
    incident_id: incident.id,
    source_type: parsed.data.source_type,
    source_reference: parsed.data.source_reference,
    content: parsed.data.content,
    timestamp: parsed.data.timestamp ?? now,
    metadata,
    created_at: now,
  });
  const event = await repo.publishEvent({
    org_id: req.auth!.orgId,
    incident_id: incident.id,
    event_type: 'EVIDENCE_ADDED',
    payload: { source_type: evidence.source_type, source_reference: evidence.source_reference },
  });
  void coordinator.publishIncidentEvent(event);
  res.status(201).json(evidence);
});

app.post('/api/incidents/:incidentId/investigate', requireRole(OrgRole.ENGINEER, OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const incidentId = paramStr(req.params.incidentId);
  const orgId = req.auth!.orgId;
  const incident = await repo.getIncident(incidentId, orgId);
  if (!incident) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Incident not found' });
    return;
  }
  if (incident.status === IncidentStatus.RESOLVED || incident.status === IncidentStatus.CLOSED) {
    res.status(409).json({
      error: 'INVALID_STATE_TRANSITION',
      detail: `Cannot investigate incident in status '${incident.status}'. Reopen it first.`,
    });
    return;
  }
  const org = await repo.getOrganization(orgId);
  const quota = evaluateUsageQuota(org?.plan ?? 'FREE', await repo.getUsage(orgId));
  if (!quota.allowed) {
    res.status(403).json({ error: 'QUOTA_EXCEEDED', detail: quota.warning });
    return;
  }
  const started = await startInvestigation(incidentId, orgId);
  if (!started.ok) {
    res.status(started.status).json({ error: started.error, detail: started.detail });
    return;
  }

  res.status(202).json({
    incident_id: incidentId,
    job_id: started.jobId,
    investigation_status: started.stage,
    message: 'Investigation accepted and running in the background',
    quota_warning: quota.warning,
  });
});

app.post('/api/incidents/:incidentId/ws-ticket', async (req, res) => {
  const repo = getRepository();
  const auth = req.auth!;
  const incidentId = paramStr(req.params.incidentId);
  const incident = await repo.getIncident(incidentId, auth.orgId);
  if (!incident) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Incident not found' });
    return;
  }
  const ttlMs = 60_000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  const ticket = `wst_${randomBytes(24).toString('hex')}`;
  try {
    await coordinator.storeWsTicket(
      hashToken(ticket),
      {
        uid: auth.uid,
        email: auth.email,
        orgId: auth.orgId,
        incidentId,
        expiresAt,
      },
      ttlMs,
    );
  } catch (err) {
    console.error('Failed to issue WebSocket ticket:', err instanceof Error ? err.message : String(err));
    res.status(503).json({
      error: 'COORDINATOR_UNAVAILABLE',
      detail: 'Live event coordinator is temporarily unavailable.',
    });
    return;
  }
  res.status(201).json({ ticket, expires_at: expiresAt });
});

app.get('/api/incidents/:incidentId/investigation', async (req, res) => {
  const repo = getRepository();
  const incidentId = paramStr(req.params.incidentId);
  if (!(await repo.getIncident(incidentId, req.auth!.orgId))) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Incident not found' });
    return;
  }
  const record = await repo.getInvestigation(incidentId, req.auth!.orgId);
  if (!record) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Investigation not found' });
    return;
  }
  res.json({
    incident_id: record.incident_id,
    investigation_id: record.id,
    stage: record.stage,
    state: record.state,
    created_at: record.created_at,
    updated_at: record.updated_at,
  });
});

app.get('/api/incidents/:incidentId/evidence', async (req, res) => {
  const repo = getRepository();
  const incidentId = paramStr(req.params.incidentId);
  if (!(await repo.getIncident(incidentId, req.auth!.orgId))) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Incident not found' });
    return;
  }
  const evidence = await repo.listEvidence(incidentId, req.auth!.orgId);
  res.json({ incident_id: incidentId, evidence, total: evidence.length });
});

app.get('/api/incidents/:incidentId/findings', async (req, res) => {
  const repo = getRepository();
  const incidentId = paramStr(req.params.incidentId);
  if (!(await repo.getIncident(incidentId, req.auth!.orgId))) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Incident not found' });
    return;
  }
  const findings = await repo.listFindings(incidentId, req.auth!.orgId);
  res.json({ incident_id: incidentId, findings, total: findings.length });
});

app.post('/api/incidents/:incidentId/analyze', requireRole(OrgRole.ENGINEER, OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const incidentId = paramStr(req.params.incidentId);
  try {
    const result = await analyzeIncident(incidentId, req.auth!.orgId);
    res.json({
      incident_id: incidentId,
      rca: result.rca,
      remediation_proposals: result.remediation_proposals,
      approvals: result.approvals,
    });
  } catch (err) {
    if (err instanceof InvalidTransitionError) {
      res.status(409).json({ error: err.code, detail: err.message });
      return;
    }
    const message = err instanceof Error ? err.message : 'Analysis failed';
    const status = message.includes('not found') ? 404 : 500;
    res.status(status).json({ error: status === 404 ? 'NOT_FOUND' : 'ANALYSIS_ERROR', detail: message });
  }
});

app.get('/api/incidents/:incidentId/rca', async (req, res) => {
  const repo = getRepository();
  const incidentId = paramStr(req.params.incidentId);
  if (!(await repo.getIncident(incidentId, req.auth!.orgId))) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Incident not found' });
    return;
  }
  const rca = await repo.getRCA(incidentId, req.auth!.orgId);
  if (!rca) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'RCA not found' });
    return;
  }
  res.json({ incident_id: incidentId, rca });
});

app.get('/api/incidents/:incidentId/remediation', async (req, res) => {
  const repo = getRepository();
  const incidentId = paramStr(req.params.incidentId);
  if (!(await repo.getIncident(incidentId, req.auth!.orgId))) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Incident not found' });
    return;
  }
  const proposals = await repo.listRemediations(incidentId, req.auth!.orgId);
  res.json({ incident_id: incidentId, proposals, total: proposals.length });
});

// Human-in-the-loop approvals: actor-bound single-use signed approval tokens (never executes commands)
app.post('/api/remediations/:remediationId/approve', requireRole(OrgRole.ENGINEER, OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const remediationId = paramStr(req.params.remediationId);
  const auth = req.auth!;
  const parsed = DecisionBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: parsed.error.issues[0]?.message });
    return;
  }

  const proposal = await repo.getRemediation(remediationId, auth.orgId);
  if (!proposal) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Approval not found' });
    return;
  }

  const issued = issueApprovalToken({
    orgId: auth.orgId,
    incidentId: proposal.incident_id,
    remediationId,
    actorUid: auth.uid,
  });
  const now = new Date().toISOString();
  const decided = await repo.decideApproval({
    orgId: auth.orgId,
    remediationId,
    status: ApprovalStatus.APPROVED,
    remediationStatus: RemediationStatus.APPROVED,
    approvedBy: auth.email,
    approvedByUid: auth.uid,
    decisionReason: parsed.data.reason ?? null,
    tokenRecord: {
      jti: issued.tokenId,
      org_id: auth.orgId,
      incident_id: proposal.incident_id,
      remediation_id: remediationId,
      actor_uid: auth.uid,
      token_hash: issued.tokenHash,
      expires_at: issued.expiresAt,
      consumed_at: null,
      consumed_by_uid: null,
      created_at: now,
    },
  });

  if (!decided.ok) {
    const errorCode = decided.status === 403 ? 'SAFETY_BLOCKED' : decided.status === 409 ? 'CONFLICT' : 'NOT_FOUND';
    res.status(decided.status).json({ error: errorCode, detail: decided.reason, reasons: proposal.safety_reasons });
    return;
  }

  const event = await repo.publishEvent({
    org_id: auth.orgId,
    incident_id: proposal.incident_id,
    event_type: 'REMEDIATION_APPROVED',
    payload: {
      remediation_id: remediationId,
      approved_by: auth.email,
      approval_token_id: issued.tokenId,
    },
  });
  void coordinator.publishIncidentEvent(event);

  await repo.logAudit({
    org_id: auth.orgId,
    actor_uid: auth.uid,
    actor_email: auth.email,
    action: 'remediation.approved',
    resource_type: 'remediation',
    resource_id: remediationId,
    metadata: {
      incident_id: proposal.incident_id,
      approval_token_id: issued.tokenId,
      execution_enabled: false,
    },
  });

  // Raw approval_token is returned once so the same authorized actor can verify & consume it.
  res.json({
    approval_id: decided.approval.id,
    remediation_id: remediationId,
    status: decided.approval.status,
    approved_by: decided.approval.approved_by,
    decision_reason: decided.approval.decision_reason,
    approval_token: issued.token,
    approval_token_id: issued.tokenId,
    approval_token_expires_at: issued.expiresAt,
    execution_enabled: false,
    decided_at: decided.approval.decided_at,
    message:
      'Remediation decision recorded with actor-bound single-use signed approval token. NOTE: No execution has occurred.',
  });
});

app.post('/api/remediations/:remediationId/consume-token', requireRole(OrgRole.ENGINEER, OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const remediationId = paramStr(req.params.remediationId);
  const auth = req.auth!;
  const parsed = ConsumeTokenSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: parsed.error.issues[0]?.message });
    return;
  }
  const proposal = await repo.getRemediation(remediationId, auth.orgId);
  if (!proposal) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Remediation proposal not found.' });
    return;
  }

  // H-2: Enforce strict actor binding strictly derived from authenticated identity (req.auth.uid).
  const verified = verifyApprovalToken(parsed.data.token, {
    orgId: auth.orgId,
    incidentId: proposal.incident_id,
    remediationId,
    actorUid: auth.uid,
  });
  if (!verified.valid || !verified.jti) {
    await repo.logAudit({
      org_id: auth.orgId,
      actor_uid: auth.uid,
      actor_email: auth.email,
      action: 'remediation.token_consume_denied',
      resource_type: 'remediation',
      resource_id: remediationId,
      metadata: { reason: verified.reason ?? 'Invalid token', status: verified.status ?? 401 },
    });
    res.status(verified.status ?? 401).json({
      error: verified.status === 403 ? 'FORBIDDEN' : 'INVALID_APPROVAL_TOKEN',
      detail: verified.reason ?? 'Invalid token.',
    });
    return;
  }

  // Persistent atomic consume is authoritative (PostgreSQL UPDATE ... WHERE actor_uid = $6 AND consumed_at IS NULL AND expires_at > NOW()).
  const consumed = await repo.consumeApprovalToken({
    jti: verified.jti,
    tokenHash: hashToken(parsed.data.token),
    orgId: auth.orgId,
    incidentId: proposal.incident_id,
    remediationId,
    actorUid: auth.uid,
  });
  if (!consumed.ok) {
    await repo.logAudit({
      org_id: auth.orgId,
      actor_uid: auth.uid,
      actor_email: auth.email,
      action: 'remediation.token_consume_denied',
      resource_type: 'remediation',
      resource_id: remediationId,
      metadata: { jti: verified.jti, reason: consumed.reason, status: consumed.status },
    });
    res.status(consumed.status).json({ error: 'TOKEN_CONSUMPTION_FAILED', detail: consumed.reason });
    return;
  }

  // Best-effort distributed replay marker in Redis after authoritative atomic DB commit.
  const remainingTtlMs = verified.exp ? Math.max(1000, verified.exp - Date.now()) : 15 * 60_000;
  try {
    await coordinator.claimApprovalReplay(verified.jti, remainingTtlMs);
  } catch (err) {
    console.error('Redis approval replay marker warning:', err instanceof Error ? err.message : String(err));
  }

  await repo.logAudit({
    org_id: auth.orgId,
    actor_uid: auth.uid,
    actor_email: auth.email,
    action: 'remediation.token_consumed',
    resource_type: 'remediation',
    resource_id: remediationId,
    metadata: { jti: verified.jti, consumed_by_uid: auth.uid, execution_enabled: false },
  });

  res.json({
    consumed: true,
    jti: verified.jti,
    remediation_id: remediationId,
    incident_id: proposal.incident_id,
    approved_by_uid: consumed.record.actor_uid,
    consumed_by_uid: consumed.record.consumed_by_uid ?? auth.uid,
    consumed_at: consumed.record.consumed_at,
    execution_enabled: false,
    message: 'Approval token verified and marked consumed. No command was executed by Incident Commander.',
  });
});

app.post('/api/remediations/:remediationId/reject', requireRole(OrgRole.ENGINEER, OrgRole.ADMIN, OrgRole.OWNER), async (req, res) => {
  const repo = getRepository();
  const remediationId = paramStr(req.params.remediationId);
  const auth = req.auth!;
  const parsed = DecisionBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', detail: parsed.error.issues[0]?.message });
    return;
  }
  const proposal = await repo.getRemediation(remediationId, auth.orgId);
  if (!proposal) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Approval not found' });
    return;
  }
  const decided = await repo.decideApproval({
    orgId: auth.orgId,
    remediationId,
    status: ApprovalStatus.REJECTED,
    remediationStatus: RemediationStatus.REJECTED,
    approvedBy: auth.email,
    approvedByUid: auth.uid,
    decisionReason: parsed.data.reason ?? null,
  });
  if (!decided.ok) {
    res.status(decided.status).json({ error: decided.status === 409 ? 'CONFLICT' : 'NOT_FOUND', detail: decided.reason });
    return;
  }

  const event = await repo.publishEvent({
    org_id: auth.orgId,
    incident_id: proposal.incident_id,
    event_type: 'REMEDIATION_REJECTED',
    payload: {
      remediation_id: remediationId,
      rejected_by: auth.email,
      reason: decided.approval.decision_reason,
    },
  });
  void coordinator.publishIncidentEvent(event);

  await repo.logAudit({
    org_id: auth.orgId,
    actor_uid: auth.uid,
    actor_email: auth.email,
    action: 'remediation.rejected',
    resource_type: 'remediation',
    resource_id: remediationId,
    metadata: { incident_id: proposal.incident_id, reason: decided.approval.decision_reason },
  });

  res.json({
    approval_id: decided.approval.id,
    remediation_id: remediationId,
    status: decided.approval.status,
    approved_by: decided.approval.approved_by,
    decision_reason: decided.approval.decision_reason,
    decided_at: decided.approval.decided_at,
    message: 'Remediation rejected.',
  });
});

app.get('/api/incidents/:incidentId/events', async (req, res) => {
  const repo = getRepository();
  const incidentId = paramStr(req.params.incidentId);
  if (!(await repo.getIncident(incidentId, req.auth!.orgId))) {
    res.status(404).json({ error: 'NOT_FOUND', detail: 'Incident not found' });
    return;
  }
  const events = await repo.listEvents(incidentId, req.auth!.orgId);
  res.json({ incident_id: incidentId, events, total: events.length });
});

// Shared MCP JSON-RPC 2.0 endpoint (stateless POST-only Streamable HTTP)
app.post('/api/mcp', (req, res, next) => {
  void handleMcpRequest(req, res).catch(next);
});

// Unknown /api/* routes ALWAYS return JSON 404 (never fall through to SPA HTML 200)
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'NOT_FOUND', detail: 'API endpoint not found.' });
});

// Safe global error handler (handles oversized & malformed JSON bodies without leaking stack traces)
app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const errObj = err && typeof err === 'object' ? (err as { type?: string; status?: number; statusCode?: number }) : {};
  if (errObj.type === 'entity.too.large' || errObj.status === 413 || errObj.statusCode === 413) {
    res.status(413).json({
      error: 'PAYLOAD_TOO_LARGE',
      detail: 'Request body exceeds the maximum allowed size of 2 MB.',
      request_id: req.requestId,
    });
    return;
  }
  if (errObj.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'INVALID_JSON', detail: 'Malformed JSON request body.', request_id: req.requestId });
    return;
  }
  console.error('Unhandled API error:', err instanceof Error ? err.message : String(err));
  if (!res.headersSent) {
    res.status(500).json({
      error: 'INTERNAL_ERROR',
      detail: 'An unexpected server error occurred.',
      request_id: req.requestId,
    });
  }
});

async function initRuntime(): Promise<void> {
  if (isProduction) {
    const errors: string[] = [];
    if (STORAGE_MODE !== 'postgres') {
      errors.push(`STORAGE_MODE must be "postgres" in production (received "${STORAGE_MODE}").`);
    }
    if (!process.env.DATABASE_URL?.trim() && !process.env.SQL_HOST?.trim()) {
      errors.push('DATABASE_URL (or SQL_HOST) is required in production.');
    }
    if (!process.env.REDIS_URL?.trim()) {
      errors.push('REDIS_URL is required in production for distributed rate limiting, replay defense, and pub/sub.');
    }
    const secretCheck = validateProductionSecrets();
    if (!secretCheck.ok) {
      errors.push(`Missing/weak required secrets: ${secretCheck.missing.join(', ')}`);
    }
    if (errors.length > 0) {
      throw new Error(`Production startup aborted (fail-closed):\n- ${errors.join('\n- ')}`);
    }
  }

  if (STORAGE_MODE === 'postgres') {
    const pgStore = new PostgresStore(buildPgPool());
    await pgStore.init();
    const pgPing = await pgStore.ping();
    if (!pgPing.ok) {
      await pgStore.close().catch(() => {});
      throw new Error(`PostgreSQL connectivity check failed: ${pgPing.error ?? 'unknown error'}`);
    }
    if (isProduction) {
      const redisPing = await coordinator.ping();
      if (!redisPing.ok) {
        await pgStore.close().catch(() => {});
        throw new Error(`Redis connectivity check failed: ${redisPing.error ?? 'unknown error'}`);
      }
    }
    activePgStore = pgStore;
    setRepository(pgStore);
    console.log('Incident Commander storage initialized: PostgreSQL (migrations applied).');

    // Schedule periodic retention & expired-token cleanup (unreferenced so process exits cleanly).
    retentionTimer = setInterval(() => {
      void runPostgresRetentionCleanup(pgStore.pool).catch((err) => {
        console.error('Retention cleanup error:', err instanceof Error ? err.message : String(err));
      });
    }, RETENTION_INTERVAL_MS);
    retentionTimer.unref();
  } else {
    console.warn(
      'Incident Commander running with explicit development in-memory store (STORAGE_MODE=dev-memory). Data does not persist across restarts.',
    );
  }
}

async function start(): Promise<void> {
  await initRuntime();

  const server = http.createServer(app);

  // Authenticated WebSocket streaming multiplexed onto port 3000
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    socket.on('error', () => {
      // Prevent uncaught socket errors on abrupt disconnects during upgrade
    });
    let slotAcquiredForOrg: string | null = null;
    const releaseUpgradeSlot = () => {
      if (!slotAcquiredForOrg) return;
      const orgKey = slotAcquiredForOrg;
      slotAcquiredForOrg = null;
      const remaining = Math.max(0, (wsConnectionsByOrg.get(orgKey) ?? 1) - 1);
      if (remaining === 0) wsConnectionsByOrg.delete(orgKey);
      else wsConnectionsByOrg.set(orgKey, remaining);
    };

    void (async () => {
      try {
        const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
        const match = url.pathname.match(/^\/api\/incidents\/([^/]+)\/stream$/);
        if (!match) {
          socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
          socket.destroy();
          return;
        }
        const incidentId = decodeURIComponent(match[1]);

        if (coordinator.enabled) {
          const redisPing = await coordinator.ping();
          if (!redisPing.ok) {
            socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
            socket.destroy();
            return;
          }
        }

        const ticket = url.searchParams.get('ticket');
        const token = url.searchParams.get('token');
        const requestedOrgId = url.searchParams.get('org_id') ?? undefined;
        let orgId: string | null = null;

        if (ticket) {
          const consumed = await coordinator.consumeWsTicket(hashToken(ticket));
          if (!consumed || consumed.incidentId !== incidentId) {
            socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
            socket.destroy();
            return;
          }
          if (requestedOrgId && requestedOrgId !== consumed.orgId) {
            socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
            socket.destroy();
            return;
          }
          orgId = consumed.orgId;
        } else {
          const auth = await authenticateWsToken(token, requestedOrgId);
          if (!auth) {
            socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
            socket.destroy();
            return;
          }
          orgId = auth.orgId;
        }

        if (!(await getRepository().getIncident(incidentId, orgId))) {
          socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
          socket.destroy();
          return;
        }
        const currentWsCount = wsConnectionsByOrg.get(orgId) ?? 0;
        if (currentWsCount >= MAX_WS_PER_ORG) {
          socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
          socket.destroy();
          return;
        }
        wsConnectionsByOrg.set(orgId, currentWsCount + 1);
        slotAcquiredForOrg = orgId;
        wss.handleUpgrade(request, socket, head, (ws) => {
          const handoffOrg = slotAcquiredForOrg;
          slotAcquiredForOrg = null; // Ownership transferred to connection handler
          wss.emit('connection', ws, incidentId, handoffOrg ?? orgId);
        });
      } catch (err) {
        releaseUpgradeSlot();
        console.error('[ws] upgrade error:', err instanceof Error ? err.message : String(err));
        try {
          if (!socket.destroyed) {
            socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
            socket.destroy();
          }
        } catch {
          // Socket already closed
        }
      }
    })();
  });

  wss.on('connection', (ws: WebSocket, incidentId: string, orgId: string) => {
    const repo = getRepository();
    const sentIds = new Set<string>();
    let closed = false;
    let slotReleased = false;

    const releaseSlot = () => {
      if (slotReleased) return;
      slotReleased = true;
      const remaining = Math.max(0, (wsConnectionsByOrg.get(orgId) ?? 1) - 1);
      if (remaining === 0) wsConnectionsByOrg.delete(orgId);
      else wsConnectionsByOrg.set(orgId, remaining);
    };

    const sendUnique = (event: { id: string; org_id: string }) => {
      if (closed || event.org_id !== orgId || ws.readyState !== WebSocket.OPEN || sentIds.has(event.id)) return;
      sentIds.add(event.id);
      try {
        ws.send(JSON.stringify(event));
      } catch {
        // Ignore send errors on closing sockets
      }
    };

    void repo
      .listEvents(incidentId, orgId)
      .then((events) => {
        for (const event of events) {
          sendUnique(event);
        }
      })
      .catch((err) => {
        console.error('[ws] replay listEvents failed:', err instanceof Error ? err.message : String(err));
      });

    const unsubscribeLocal = repo.subscribe(incidentId, sendUnique);
    let unsubscribeRedis: (() => Promise<void>) | null = null;
    if (coordinator.enabled) {
      void coordinator
        .subscribeIncidentEvents(incidentId, sendUnique)
        .then((unsub) => {
          if (closed) {
            void unsub().catch(() => {});
          } else {
            unsubscribeRedis = unsub;
          }
        })
        .catch((err) => {
          console.error('[ws] Redis subscribe failed:', err instanceof Error ? err.message : String(err));
          if (!closed && ws.readyState === WebSocket.OPEN) {
            ws.close(1011, 'Event coordinator unavailable');
          }
        });
    }

    const cleanup = () => {
      if (closed) return;
      closed = true;
      unsubscribeLocal();
      if (unsubscribeRedis) {
        const fn = unsubscribeRedis;
        unsubscribeRedis = null;
        void fn().catch(() => {});
      }
      releaseSlot();
    };

    ws.on('message', (data) => {
      if (data.toString() === 'ping' && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'pong' }));
      }
    });

    ws.on('error', () => {
      cleanup();
    });

    ws.on('close', () => {
      cleanup();
    });
  });

  if (isProduction) {
    const distDir = path.resolve('dist');
    app.use(express.static(distDir));
    app.get('{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    // HMR is disabled in this environment; intercept /@vite/client before Vite
    // middleware so Vite 8 never opens failing HMR WebSockets to port 24678.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export class ErrorOverlay extends HTMLElement {}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url.startsWith('.') && !url.startsWith('/')) return url;
  const [pathPart, hashPart] = url.split('#');
  const [pathname, search] = pathPart.split('?');
  return pathname + '?' + queryToInject + (search ? '&' + search : '') + (hashPart ? '#' + hashPart : '');
}
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  if (style.textContent !== content) style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve('frontend/vite.config.ts'),
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}; shutting down gracefully...`);
    if (retentionTimer) clearInterval(retentionTimer);
    wss.close();
    server.close();
    await drainActiveInvestigations(10_000);
    await Promise.allSettled([
      coordinator.close(),
      activePgStore ? activePgStore.close() : Promise.resolve(),
    ]);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  server.listen(PORT, HOST, () => {
    console.log(`Incident Commander listening on http://${HOST}:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start Incident Commander server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
