import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { decryptSecret, encryptSecret } from './crypto.ts';
import { buildPgPool, runMigrations } from './migrate.ts';
import type {
  AcceptInvitationResult,
  ConsumeTokenResult,
  IncidentRepository,
} from '../repository.ts';
import {
  generateInvitationToken,
  generateWebhookSecret,
  hashApiKey,
  hashContent,
  hashToken,
} from '../security.ts';
import {
  canTransitionIncidentStatus,
  IncidentStatus,
  InvalidTransitionError,
  REOPENABLE_STATUSES,
} from '../types.ts';
import type {
  ApiKeyRecord,
  ApprovalRecord,
  ApprovalStatus,
  ApprovalTokenRecord,
  AuditLogRecord,
  EvidenceRecord,
  FindingRecord,
  IncidentEventRecord,
  IncidentRecord,
  IntegrationProvider,
  IntegrationRecord,
  InvestigationJobRecord,
  InvestigationRecord,
  InvitationRecord,
  OrgMemberRecord,
  OrgRole,
  OrganizationRecord,
  PlanTier,
  ProjectRecord,
  RemediationProposal,
  RemediationStatus,
  RootCauseAnalysis,
  UsageLedgerRecord,
} from '../types.ts';

type EventListener = (event: IncidentEventRecord) => void;

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function toIsoOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return toIso(value);
}

function currentPeriod(): string {
  return new Date().toISOString().slice(0, 7);
}

function mapOrg(r: Record<string, unknown>): OrganizationRecord {
  return {
    id: String(r.id),
    name: String(r.name),
    slug: String(r.slug),
    owner_id: String(r.owner_id),
    plan: String(r.plan) as PlanTier,
    retention_days: Number(r.retention_days),
    webhook_secret_last4: r.webhook_secret_last4 ? String(r.webhook_secret_last4) : null,
    created_at: toIso(r.created_at),
    updated_at: toIso(r.updated_at),
  };
}

function mapMember(r: Record<string, unknown>): OrgMemberRecord {
  return {
    user_id: String(r.user_id),
    org_id: String(r.org_id),
    email: String(r.email),
    display_name: String(r.display_name),
    role: String(r.role) as OrgRole,
    created_at: toIso(r.created_at),
    updated_at: toIso(r.updated_at),
  };
}

function mapIncident(r: Record<string, unknown>): IncidentRecord {
  return {
    id: String(r.id),
    org_id: String(r.org_id),
    project_id: r.project_id ? String(r.project_id) : null,
    created_by: String(r.created_by),
    source: String(r.source),
    title: String(r.title),
    severity: String(r.severity),
    service: String(r.service),
    environment: String(r.environment),
    status: String(r.status),
    description: String(r.description ?? ''),
    stack_traces: Array.isArray(r.stack_traces) ? r.stack_traces.map(String) : [],
    raw_payload:
      r.raw_payload && typeof r.raw_payload === 'object'
        ? (r.raw_payload as Record<string, unknown>)
        : {},
    external_event_id: r.external_event_id ? String(r.external_event_id) : null,
    created_at: toIso(r.created_at),
    updated_at: toIso(r.updated_at),
    resolved_at: toIsoOrNull(r.resolved_at),
  };
}

function mapEvidence(r: Record<string, unknown>): EvidenceRecord {
  return {
    id: String(r.id),
    org_id: String(r.org_id),
    incident_id: String(r.incident_id),
    source_type: String(r.source_type),
    source_reference: String(r.source_reference),
    content: String(r.content),
    content_hash: r.content_hash ? String(r.content_hash) : undefined,
    timestamp: toIsoOrNull(r.timestamp),
    metadata:
      r.metadata && typeof r.metadata === 'object'
        ? (r.metadata as Record<string, unknown>)
        : {},
    created_at: toIso(r.created_at),
  };
}

function mapFinding(r: Record<string, unknown>): FindingRecord {
  return {
    id: String(r.id),
    org_id: String(r.org_id),
    incident_id: String(r.incident_id),
    agent_name: String(r.agent_name),
    finding_type: String(r.finding_type),
    summary: String(r.summary),
    dedup_key: r.dedup_key ? String(r.dedup_key) : undefined,
    confidence: Number(r.confidence),
    evidence_ids: Array.isArray(r.evidence_ids) ? r.evidence_ids.map(String) : [],
    metadata:
      r.metadata && typeof r.metadata === 'object'
        ? (r.metadata as Record<string, unknown>)
        : {},
    created_at: toIso(r.created_at),
  };
}

function mapRemediation(r: Record<string, unknown>): RemediationProposal {
  const rawStrategy = r.strategy_assessment && typeof r.strategy_assessment === 'object'
    ? r.strategy_assessment as Record<string, unknown>
    : {};
  const rawVerification = r.verification && typeof r.verification === 'object'
    ? r.verification as Record<string, unknown>
    : {};
  const strategyAssessment: RemediationProposal['strategy_assessment'] =
    typeof rawStrategy.preferred === 'string' && typeof rawStrategy.rationale === 'string'
      ? rawStrategy as unknown as RemediationProposal['strategy_assessment']
      : {
          preferred: 'INVESTIGATE',
          rationale: 'Legacy proposal has no recorded contextual strategy assessment.',
          incident_severity: 'UNKNOWN',
          severity_consideration: 'Severity context was not recorded when this proposal was created.',
          suspected_cause: 'Unavailable',
          deployment_history_available: false,
          known_good_previous_state_available: false,
          compatibility_risk: 'UNKNOWN: legacy proposal has no compatibility assessment.',
          database_migration_impact: 'UNKNOWN: legacy proposal has no migration assessment.',
          rollback_impact: 'Unavailable for legacy proposal.',
          roll_forward_impact: 'Unavailable for legacy proposal.',
          rollback_considerations: [],
          roll_forward_considerations: [],
        };
  const verification: RemediationProposal['verification'] =
    Array.isArray(rawVerification.commands) && typeof rawVerification.expected_result === 'string'
      ? rawVerification as unknown as RemediationProposal['verification']
      : {
          commands: [],
          expected_result: 'No verification guidance was recorded for this legacy proposal.',
          unavailable_context: ['Verify service-specific health and deployment state manually.'],
        };
  return {
    id: String(r.id),
    org_id: String(r.org_id),
    incident_id: String(r.incident_id),
    rca_id: String(r.rca_id),
    type: String(r.type) as RemediationProposal['type'],
    risk_level: String(r.risk_level) as RemediationProposal['risk_level'],
    safety_status: String(r.safety_status) as RemediationProposal['safety_status'],
    safety_reasons: Array.isArray(r.safety_reasons) ? r.safety_reasons.map(String) : [],
    title: String(r.title),
    description: String(r.description),
    rationale: String(r.rationale),
    expected_effect: String(r.expected_effect),
    risks: Array.isArray(r.risks) ? r.risks.map(String) : [],
    prerequisites: Array.isArray(r.prerequisites) ? r.prerequisites.map(String) : [],
    preconditions: Array.isArray(r.preconditions) ? r.preconditions.map(String) : [],
    commands: Array.isArray(r.commands) ? r.commands.map(String) : [],
    patch_summary: String(r.patch_summary ?? ''),
    evidence_ids: Array.isArray(r.evidence_ids) ? r.evidence_ids.map(String) : [],
    requires_approval: Boolean(r.requires_approval),
    idempotency_key: String(r.idempotency_key ?? `legacy_${String(r.id)}`),
    reversibility: String(r.reversibility_class ?? 'UNKNOWN') as RemediationProposal['reversibility'],
    snapshot_requirements: Array.isArray(r.snapshot_requirements) && r.snapshot_requirements.length > 0
      ? r.snapshot_requirements as RemediationProposal['snapshot_requirements']
      : String(r.type) === 'INVESTIGATION'
        ? [{ type: 'No change snapshot required', required: false, status: 'NOT_REQUIRED', reference: null }]
        : [{ type: 'Current repository and deployment state', required: true, status: 'UNAVAILABLE', reference: null }],
    strategy_assessment: strategyAssessment,
    verification,
    required_approval_level: String(r.required_approval_level ?? 'ENGINEER') as RemediationProposal['required_approval_level'],
    execution_enabled: false,
    status: String(r.status) as RemediationStatus,
    created_at: toIso(r.created_at),
  };
}

function mapApproval(r: Record<string, unknown>): ApprovalRecord {
  return {
    id: String(r.id),
    org_id: String(r.org_id),
    remediation_id: String(r.remediation_id),
    incident_id: String(r.incident_id),
    status: String(r.status) as ApprovalStatus,
    approved_by: r.approved_by ? String(r.approved_by) : null,
    approved_by_uid: r.approved_by_uid ? String(r.approved_by_uid) : null,
    decision_reason: r.decision_reason ? String(r.decision_reason) : null,
    approval_token_id: r.approval_token_id ? String(r.approval_token_id) : null,
    approval_token_expires_at: toIsoOrNull(r.approval_token_expires_at),
    decided_at: toIsoOrNull(r.decided_at),
    created_at: toIso(r.created_at),
  };
}

function mapRcaReport(value: unknown): RootCauseAnalysis {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const mapHypothesis = (value: unknown): RootCauseAnalysis['primary_hypothesis'] => {
    const hypothesis = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const support = Array.isArray(hypothesis.supporting_evidence_ids) ? hypothesis.supporting_evidence_ids.map(String) : [];
    const contradiction = Array.isArray(hypothesis.contradicting_evidence_ids) ? hypothesis.contradicting_evidence_ids.map(String) : [];
    const timeWindow = hypothesis.relevant_time_window && typeof hypothesis.relevant_time_window === 'object'
      ? hypothesis.relevant_time_window as Record<string, unknown>
      : {};
    return {
      ...hypothesis,
      id: String(hypothesis.id ?? 'legacy-hypothesis'),
      title: String(hypothesis.title ?? 'Legacy hypothesis'),
      explanation: String(hypothesis.explanation ?? ''),
      confidence: Number(hypothesis.confidence ?? 0),
      confidence_reasoning: String(hypothesis.confidence_reasoning ?? 'Confidence reasoning was not recorded in this legacy RCA.'),
      supporting_evidence_ids: support,
      contradicting_evidence_ids: contradiction,
      contributing_factors: Array.isArray(hypothesis.contributing_factors) ? hypothesis.contributing_factors.map(String) : [],
      relevant_git_commit_shas: Array.isArray(hypothesis.relevant_git_commit_shas) ? hypothesis.relevant_git_commit_shas.map(String) : [],
      relevant_deployment_ids: Array.isArray(hypothesis.relevant_deployment_ids) ? hypothesis.relevant_deployment_ids.map(String) : [],
      relevant_time_window: {
        start: typeof timeWindow.start === 'string' ? timeWindow.start : null,
        end: typeof timeWindow.end === 'string' ? timeWindow.end : null,
      },
      assessment: hypothesis.assessment === 'SUPPORTED_CANDIDATE' || hypothesis.assessment === 'INSUFFICIENT_EVIDENCE'
        ? hypothesis.assessment
        : support.length > 0 ? 'SUPPORTED_CANDIDATE' : 'INSUFFICIENT_EVIDENCE',
      created_at: String(hypothesis.created_at ?? raw.created_at ?? ''),
    } as RootCauseAnalysis['primary_hypothesis'];
  };
  const timeline = raw.timeline && typeof raw.timeline === 'object' ? raw.timeline as Record<string, unknown> : {};
  const deployments = Array.isArray(timeline.deployments) ? timeline.deployments : [];
  const firstErrorIds = Array.isArray(timeline.first_error_evidence_ids) ? timeline.first_error_evidence_ids.map(String) : [];
  const subsequent = Array.isArray(timeline.relevant_subsequent_deployments) ? timeline.relevant_subsequent_deployments : [];
  return {
    ...raw,
    id: String(raw.id ?? 'legacy-rca'),
    org_id: String(raw.org_id ?? ''),
    incident_id: String(raw.incident_id ?? ''),
    primary_hypothesis: mapHypothesis(raw.primary_hypothesis),
    alternative_hypotheses: Array.isArray(raw.alternative_hypotheses) ? raw.alternative_hypotheses.map(mapHypothesis) : [],
    ruled_out_hypotheses: Array.isArray(raw.ruled_out_hypotheses) ? raw.ruled_out_hypotheses as RootCauseAnalysis['ruled_out_hypotheses'] : [],
    hypothesis_assessment_note: String(raw.hypothesis_assessment_note ?? 'This legacy RCA did not record a ruled-out hypothesis assessment.'),
    narrative_summary: String(raw.narrative_summary ?? ''),
    timeline: {
      deployments: deployments as RootCauseAnalysis['timeline']['deployments'],
      first_error_at: typeof timeline.first_error_at === 'string' ? timeline.first_error_at : null,
      first_error_evidence_ids: firstErrorIds,
      first_error_spike_at: typeof timeline.first_error_spike_at === 'string' ? timeline.first_error_spike_at : null,
      investigation_started_at: typeof timeline.investigation_started_at === 'string' ? timeline.investigation_started_at : null,
      relevant_subsequent_deployments: subsequent as RootCauseAnalysis['timeline']['deployments'],
      deployment_to_first_error_gap_seconds: typeof timeline.deployment_to_first_error_gap_seconds === 'number' ? timeline.deployment_to_first_error_gap_seconds : null,
      deployment_to_first_error_gap_display: String(timeline.deployment_to_first_error_gap_display ?? 'Unavailable (legacy RCA has no deployment timeline).'),
    },
  } as RootCauseAnalysis;
}

function mapApprovalToken(r: Record<string, unknown>): ApprovalTokenRecord {
  return {
    jti: String(r.jti),
    org_id: String(r.org_id),
    incident_id: String(r.incident_id),
    remediation_id: String(r.remediation_id),
    actor_uid: String(r.actor_uid),
    token_hash: String(r.token_hash),
    expires_at: toIso(r.expires_at),
    consumed_at: toIsoOrNull(r.consumed_at),
    consumed_by_uid: r.consumed_by_uid ? String(r.consumed_by_uid) : null,
    created_at: toIso(r.created_at),
  };
}

function mapEvent(r: Record<string, unknown>): IncidentEventRecord {
  return {
    id: String(r.id),
    org_id: String(r.org_id),
    incident_id: String(r.incident_id),
    event_type: String(r.event_type),
    agent_name: r.agent_name ? String(r.agent_name) : null,
    source: r.source ? String(r.source) : null,
    payload:
      r.payload && typeof r.payload === 'object' ? (r.payload as Record<string, unknown>) : {},
    sequence: Number(r.sequence),
    timestamp: toIso(r.timestamp),
    created_at: toIso(r.created_at),
  };
}

/**
 * Production PostgreSQL persistence repository implementing the complete IncidentRepository contract.
 * Uses parameterized SQL queries, transactions with row-level locks (FOR UPDATE), AES-256-GCM
 * encrypted secrets at rest, unique-index deduplication, strict tenant isolation, and mandatory
 * actor-bound single-use approval token consumption.
 */
export class PostgresStore implements IncidentRepository {
  readonly mode = 'postgres' as const;
  readonly pool: Pool;
  readonly analysisLockPool: Pool;
  private readonly subscribers = new Map<string, Set<EventListener>>();

  constructor(pool?: Pool, analysisLockPool?: Pool) {
    this.pool = pool ?? buildPgPool();
    // Keep session-level advisory locks off the query pool. A held lock must
    // not consume a connection needed by the locked operation itself.
    this.analysisLockPool = analysisLockPool ?? (pool
      ? pool
      : buildPgPool(Number(process.env.PG_ANALYSIS_LOCK_POOL_MAX || 15)));
  }

  async init(): Promise<void> {
    await runMigrations(this.pool);
  }

  async ping(): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
    const start = Date.now();
    try {
      await this.pool.query('SELECT 1');
      return { ok: true, latencyMs: Date.now() - start };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'PostgreSQL ping failed' };
    }
  }

  async close(): Promise<void> {
    this.subscribers.clear();
    if (this.analysisLockPool === this.pool) {
      await this.pool.end();
      return;
    }
    await Promise.all([this.pool.end(), this.analysisLockPool.end()]);
  }

  async runWithIncidentAnalysisLock<T>(orgId: string, incidentId: string, operation: () => Promise<T>): Promise<T> {
    const client = await this.analysisLockPool.connect();
    const lockKey = JSON.stringify([orgId, incidentId]);
    let acquired = false;
    try {
      await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [lockKey]);
      acquired = true;
      return await operation();
    } finally {
      if (!acquired) {
        // The server may have acquired the lock even if the response was lost.
        // Destroying this session guarantees PostgreSQL releases that lock.
        client.release(true);
      } else {
        try {
          const result = await client.query(
            'SELECT pg_advisory_unlock(hashtextextended($1, 0)) AS unlocked',
            [lockKey],
          );
          if (result.rows[0]?.unlocked !== true) throw new Error('Incident analysis advisory lock was not held at release.');
        } catch (error) {
          client.release(true);
          throw error;
        }
        client.release();
      }
    }
  }

  private async withTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async ensureUserDefaultOrg(params: {
    uid: string;
    email: string;
    displayName: string;
    emailVerified?: boolean;
  }): Promise<{ org: OrganizationRecord; role: OrgRole }> {
    return this.withTx(async (client) => {
      await client.query(
        `INSERT INTO users (uid, email, display_name, email_verified)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (uid) DO UPDATE SET
           email = EXCLUDED.email,
           display_name = EXCLUDED.display_name,
           email_verified = EXCLUDED.email_verified,
           updated_at = NOW()`,
        [params.uid, params.email.toLowerCase(), params.displayName, Boolean(params.emailVerified)],
      );

      const existing = await client.query(
        `SELECT o.*, m.role
         FROM org_members m
         JOIN organizations o ON o.id = m.org_id
         WHERE m.user_id = $1
         ORDER BY o.created_at ASC
         LIMIT 1`,
        [params.uid],
      );
      if (existing.rows[0]) {
        return {
          org: mapOrg(existing.rows[0] as Record<string, unknown>),
          role: String(existing.rows[0].role) as OrgRole,
        };
      }

      const slugBase = (params.email.split('@')[0] || 'workspace')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40);
      const orgId = `org_${params.uid.slice(0, 12)}`;
      const slug = `${slugBase || 'org'}-${params.uid.slice(0, 6).toLowerCase()}`;
      const secret = generateWebhookSecret();
      const encSecret = encryptSecret(secret);
      const last4 = secret.slice(-4);

      const orgRes = await client.query(
        `INSERT INTO organizations (id, name, slug, owner_id, plan, retention_days, webhook_secret_enc, webhook_secret_last4)
         VALUES ($1, $2, $3, $4, 'FREE', 30, $5, $6)
         ON CONFLICT (id) DO UPDATE SET updated_at = organizations.updated_at
         RETURNING *`,
        [orgId, `${params.displayName}'s Organization`.slice(0, 120), slug, params.uid, encSecret, last4],
      );

      await client.query(
        `INSERT INTO org_members (org_id, user_id, email, display_name, role)
         VALUES ($1, $2, $3, $4, 'OWNER')
         ON CONFLICT (org_id, user_id) DO NOTHING`,
        [orgId, params.uid, params.email.toLowerCase(), params.displayName],
      );

      const projCount = await client.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM projects WHERE org_id = $1`,
        [orgId],
      );
      if (Number(projCount.rows[0]?.cnt ?? 0) === 0) {
        await client.query(
          `INSERT INTO projects (id, org_id, name, service_name, environment, repo_url, created_by)
           VALUES ($1, $2, 'Primary Service', 'api-service', 'production', '', $3)`,
          [`proj_${randomUUID().slice(0, 8)}`, orgId, params.uid],
        );
      }

      return {
        org: mapOrg(orgRes.rows[0] as Record<string, unknown>),
        role: 'OWNER' as OrgRole,
      };
    });
  }

  async getOrganization(orgId: string): Promise<OrganizationRecord | null> {
    const { rows } = await this.pool.query(
      `SELECT id, name, slug, owner_id, plan, retention_days, webhook_secret_last4, created_at, updated_at
       FROM organizations WHERE id = $1`,
      [orgId],
    );
    return rows[0] ? mapOrg(rows[0] as Record<string, unknown>) : null;
  }

  async updateOrganization(
    orgId: string,
    patch: { name?: string; retention_days?: number; plan?: PlanTier },
  ): Promise<OrganizationRecord | null> {
    const current = await this.getOrganization(orgId);
    if (!current) return null;
    const nextName = patch.name ? patch.name.slice(0, 120) : current.name;
    const nextRetention =
      typeof patch.retention_days === 'number'
        ? Math.max(7, Math.min(3650, Math.round(patch.retention_days)))
        : current.retention_days;
    const nextPlan = patch.plan ?? current.plan;
    const { rows } = await this.pool.query(
      `UPDATE organizations
       SET name = $2, retention_days = $3, plan = $4, updated_at = NOW()
       WHERE id = $1
       RETURNING id, name, slug, owner_id, plan, retention_days, webhook_secret_last4, created_at, updated_at`,
      [orgId, nextName, nextRetention, nextPlan],
    );
    return rows[0] ? mapOrg(rows[0] as Record<string, unknown>) : null;
  }

  async getWebhookSecret(orgId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ webhook_secret_enc: string | null }>(
      `SELECT webhook_secret_enc FROM organizations WHERE id = $1`,
      [orgId],
    );
    const enc = rows[0]?.webhook_secret_enc;
    return enc ? decryptSecret(enc) : null;
  }

  async rotateWebhookSecret(orgId: string): Promise<string | null> {
    const secret = generateWebhookSecret();
    const enc = encryptSecret(secret);
    const last4 = secret.slice(-4);
    const res = await this.pool.query(
      `UPDATE organizations
       SET webhook_secret_enc = $2, webhook_secret_last4 = $3, updated_at = NOW()
       WHERE id = $1`,
      [orgId, enc, last4],
    );
    return (res.rowCount ?? 0) === 1 ? secret : null;
  }

  async getUserOrgs(uid: string): Promise<Array<{ org: OrganizationRecord; role: OrgRole }>> {
    const { rows } = await this.pool.query(
      `SELECT o.id, o.name, o.slug, o.owner_id, o.plan, o.retention_days, o.webhook_secret_last4, o.created_at, o.updated_at, m.role
       FROM org_members m
       JOIN organizations o ON o.id = m.org_id
       WHERE m.user_id = $1
       ORDER BY o.created_at ASC`,
      [uid],
    );
    return rows.map((r) => ({
      org: mapOrg(r as Record<string, unknown>),
      role: String(r.role) as OrgRole,
    }));
  }

  async getMember(orgId: string, userId: string): Promise<OrgMemberRecord | null> {
    const { rows } = await this.pool.query(
      `SELECT user_id, org_id, email, display_name, role, created_at, updated_at
       FROM org_members WHERE org_id = $1 AND user_id = $2`,
      [orgId, userId],
    );
    return rows[0] ? mapMember(rows[0] as Record<string, unknown>) : null;
  }

  async listMembers(orgId: string): Promise<OrgMemberRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT user_id, org_id, email, display_name, role, created_at, updated_at
       FROM org_members WHERE org_id = $1 ORDER BY created_at ASC`,
      [orgId],
    );
    return rows.map((r) => mapMember(r as Record<string, unknown>));
  }

  async updateMemberRole(orgId: string, userId: string, role: OrgRole): Promise<OrgMemberRecord | null> {
    const { rows } = await this.pool.query(
      `UPDATE org_members SET role = $3, updated_at = NOW()
       WHERE org_id = $1 AND user_id = $2
       RETURNING user_id, org_id, email, display_name, role, created_at, updated_at`,
      [orgId, userId, role],
    );
    return rows[0] ? mapMember(rows[0] as Record<string, unknown>) : null;
  }

  async removeMember(orgId: string, userId: string): Promise<boolean> {
    const res = await this.pool.query(
      `DELETE FROM org_members m
       USING organizations o
       WHERE m.org_id = o.id
         AND m.org_id = $1
         AND m.user_id = $2
         AND o.owner_id <> $2`,
      [orgId, userId],
    );
    return (res.rowCount ?? 0) === 1;
  }

  async createInvitation(params: {
    orgId: string;
    email: string;
    displayName: string;
    role: Exclude<OrgRole, 'OWNER'>;
    invitedBy: string;
    ttlHours?: number;
  }): Promise<{ invitation: Omit<InvitationRecord, 'token_hash'>; rawToken: string }> {
    const generated = generateInvitationToken();
    const id = `inv_${randomUUID().slice(0, 10)}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + (params.ttlHours ?? 72) * 3600 * 1000).toISOString();
    await this.pool.query(
      `INSERT INTO invitations (id, org_id, email, display_name, role, token_hash, invited_by, status, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING', $8)`,
      [id, params.orgId, params.email.toLowerCase(), params.displayName, params.role, generated.hash, params.invitedBy, expiresAt],
    );
    return {
      invitation: {
        id,
        org_id: params.orgId,
        email: params.email.toLowerCase(),
        display_name: params.displayName,
        role: params.role,
        invited_by: params.invitedBy,
        status: 'PENDING',
        expires_at: expiresAt,
        accepted_by: null,
        accepted_at: null,
        created_at: now.toISOString(),
      },
      rawToken: generated.rawToken,
    };
  }

  async listInvitations(orgId: string): Promise<Array<Omit<InvitationRecord, 'token_hash'>>> {
    await this.pool.query(
      `UPDATE invitations SET status = 'EXPIRED'
       WHERE org_id = $1 AND status = 'PENDING' AND expires_at < NOW()`,
      [orgId],
    );
    const { rows } = await this.pool.query(
      `SELECT id, org_id, email, display_name, role, invited_by, status, expires_at, accepted_by, accepted_at, created_at
       FROM invitations WHERE org_id = $1 ORDER BY created_at DESC`,
      [orgId],
    );
    return rows.map((r) => ({
      id: String(r.id),
      org_id: String(r.org_id),
      email: String(r.email),
      display_name: String(r.display_name),
      role: String(r.role) as Exclude<OrgRole, 'OWNER'>,
      invited_by: String(r.invited_by),
      status: String(r.status) as InvitationRecord['status'],
      expires_at: toIso(r.expires_at),
      accepted_by: r.accepted_by ? String(r.accepted_by) : null,
      accepted_at: toIsoOrNull(r.accepted_at),
      created_at: toIso(r.created_at),
    }));
  }

  async revokeInvitation(orgId: string, invitationId: string): Promise<boolean> {
    const res = await this.pool.query(
      `UPDATE invitations SET status = 'REVOKED'
       WHERE org_id = $1 AND id = $2 AND status = 'PENDING'`,
      [orgId, invitationId],
    );
    return (res.rowCount ?? 0) === 1;
  }

  async acceptInvitation(params: {
    rawToken: string;
    userUid: string;
    userEmail: string;
    displayName: string;
  }): Promise<AcceptInvitationResult> {
    const hash = hashToken(params.rawToken.trim());
    return this.withTx(async (client) => {
      const invRes = await client.query(
        `SELECT * FROM invitations WHERE token_hash = $1 FOR UPDATE`,
        [hash],
      );
      const inv = invRes.rows[0] as Record<string, unknown> | undefined;
      if (!inv) {
        return { ok: false as const, status: 404, reason: 'Invitation token not found.' };
      }
      if (inv.status !== 'PENDING') {
        return { ok: false as const, status: 409, reason: `Invitation is already ${String(inv.status).toLowerCase()}.` };
      }
      if (Date.now() > new Date(toIso(inv.expires_at)).getTime()) {
        await client.query(`UPDATE invitations SET status = 'EXPIRED' WHERE id = $1`, [inv.id]);
        return { ok: false as const, status: 410, reason: 'Invitation token has expired.' };
      }
      if (String(inv.email).toLowerCase() !== params.userEmail.toLowerCase()) {
        return { ok: false as const, status: 403, reason: 'Invitation email does not match your authenticated account.' };
      }
      const orgRes = await client.query(
        `SELECT id, name, slug, owner_id, plan, retention_days, webhook_secret_last4, created_at, updated_at
         FROM organizations WHERE id = $1`,
        [inv.org_id],
      );
      if (!orgRes.rows[0]) {
        return { ok: false as const, status: 404, reason: 'Target organization no longer exists.' };
      }
      await client.query(
        `INSERT INTO users (uid, email, display_name, email_verified)
         VALUES ($1, $2, $3, TRUE)
         ON CONFLICT (uid) DO UPDATE SET
           email = EXCLUDED.email,
           display_name = EXCLUDED.display_name,
           updated_at = NOW()`,
        [params.userUid, params.userEmail.toLowerCase(), params.displayName || String(inv.display_name)],
      );
      await client.query(
        `UPDATE invitations SET status = 'ACCEPTED', accepted_by = $2, accepted_at = NOW() WHERE id = $1`,
        [inv.id, params.userUid],
      );
      const memberRes = await client.query(
        `INSERT INTO org_members (org_id, user_id, email, display_name, role)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (org_id, user_id) DO UPDATE SET
           role = EXCLUDED.role,
           updated_at = NOW()
         RETURNING user_id, org_id, email, display_name, role, created_at, updated_at`,
        [inv.org_id, params.userUid, params.userEmail.toLowerCase(), params.displayName || String(inv.display_name), inv.role],
      );
      return {
        ok: true as const,
        member: mapMember(memberRes.rows[0] as Record<string, unknown>),
        org: mapOrg(orgRes.rows[0] as Record<string, unknown>),
      };
    });
  }

  async createProject(data: Omit<ProjectRecord, 'id' | 'created_at' | 'updated_at'>): Promise<ProjectRecord> {
    const id = `proj_${randomUUID().slice(0, 8)}`;
    const { rows } = await this.pool.query(
      `INSERT INTO projects (id, org_id, name, service_name, environment, repo_url, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING *`,
      [id, data.org_id, data.name, data.service_name, data.environment, data.repo_url, data.created_by],
    );
    const r = rows[0] as Record<string, unknown>;
    return {
      id: String(r.id),
      org_id: String(r.org_id),
      name: String(r.name),
      service_name: String(r.service_name),
      environment: String(r.environment) as ProjectRecord['environment'],
      repo_url: String(r.repo_url ?? ''),
      created_by: String(r.created_by),
      created_at: toIso(r.created_at),
      updated_at: toIso(r.updated_at),
    };
  }

  async listProjects(orgId: string): Promise<ProjectRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM projects WHERE org_id = $1 ORDER BY created_at ASC`,
      [orgId],
    );
    return rows.map((r) => ({
      id: String(r.id),
      org_id: String(r.org_id),
      name: String(r.name),
      service_name: String(r.service_name),
      environment: String(r.environment) as ProjectRecord['environment'],
      repo_url: String(r.repo_url ?? ''),
      created_by: String(r.created_by),
      created_at: toIso(r.created_at),
      updated_at: toIso(r.updated_at),
    }));
  }

  async saveApiKey(record: ApiKeyRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO api_keys (id, org_id, label, prefix, key_hash, role, created_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        record.id,
        record.org_id,
        record.label,
        record.prefix,
        record.key_hash,
        record.role,
        record.created_by,
        record.expires_at ?? null,
      ],
    );
  }

  async lookupApiKey(rawKey: string): Promise<ApiKeyRecord | null> {
    const hash = hashApiKey(rawKey);
    const { rows } = await this.pool.query(
      `UPDATE api_keys
       SET last_used_at = NOW()
       WHERE key_hash = $1
         AND revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at > NOW())
       RETURNING *`,
      [hash],
    );
    if (!rows[0]) return null;
    const r = rows[0] as Record<string, unknown>;
    return {
      id: String(r.id),
      org_id: String(r.org_id),
      label: String(r.label),
      prefix: String(r.prefix),
      key_hash: String(r.key_hash),
      role: String(r.role) as Exclude<OrgRole, 'OWNER'>,
      created_by: String(r.created_by),
      created_at: toIso(r.created_at),
      last_used_at: toIsoOrNull(r.last_used_at),
      expires_at: toIsoOrNull(r.expires_at),
      revoked_at: toIsoOrNull(r.revoked_at),
    };
  }

  async listApiKeys(orgId: string): Promise<Array<Omit<ApiKeyRecord, 'key_hash'>>> {
    const { rows } = await this.pool.query(
      `SELECT id, org_id, label, prefix, role, created_by, created_at, last_used_at, expires_at, revoked_at
       FROM api_keys WHERE org_id = $1 ORDER BY created_at DESC`,
      [orgId],
    );
    return rows.map((r) => ({
      id: String(r.id),
      org_id: String(r.org_id),
      label: String(r.label),
      prefix: String(r.prefix),
      role: String(r.role) as Exclude<OrgRole, 'OWNER'>,
      created_by: String(r.created_by),
      created_at: toIso(r.created_at),
      last_used_at: toIsoOrNull(r.last_used_at),
      expires_at: toIsoOrNull(r.expires_at),
      revoked_at: toIsoOrNull(r.revoked_at),
    }));
  }

  async revokeApiKey(orgId: string, keyId: string): Promise<boolean> {
    const res = await this.pool.query(
      `UPDATE api_keys SET revoked_at = NOW() WHERE org_id = $1 AND id = $2 AND revoked_at IS NULL`,
      [orgId, keyId],
    );
    return (res.rowCount ?? 0) === 1;
  }

  async upsertIntegration(record: IntegrationRecord, rawSecret?: string): Promise<IntegrationRecord> {
    const cleanSecret = rawSecret?.trim();
    const enc = cleanSecret ? encryptSecret(cleanSecret) : null;
    const { rows } = await this.pool.query(
      `INSERT INTO integrations (org_id, provider, status, target, secret_enc, has_secret, secret_last4, last_checked_at, last_error, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
       ON CONFLICT (org_id, provider) DO UPDATE SET
         status = EXCLUDED.status,
         target = EXCLUDED.target,
         secret_enc = COALESCE(EXCLUDED.secret_enc, integrations.secret_enc),
         has_secret = integrations.has_secret OR EXCLUDED.has_secret,
         secret_last4 = COALESCE(EXCLUDED.secret_last4, integrations.secret_last4),
         last_checked_at = EXCLUDED.last_checked_at,
         last_error = EXCLUDED.last_error,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()
       RETURNING org_id, provider, status, target, has_secret, secret_last4, last_checked_at, last_error, updated_by, updated_at`,
      [
        record.org_id,
        record.provider,
        record.status,
        record.target,
        enc,
        Boolean(enc || record.has_secret),
        cleanSecret ? cleanSecret.slice(-4) : record.secret_last4,
        record.last_checked_at,
        record.last_error,
        record.updated_by,
      ],
    );
    const r = rows[0] as Record<string, unknown>;
    return {
      provider: String(r.provider) as IntegrationProvider,
      org_id: String(r.org_id),
      status: String(r.status) as IntegrationRecord['status'],
      target: String(r.target ?? ''),
      has_secret: Boolean(r.has_secret),
      secret_last4: r.secret_last4 ? String(r.secret_last4) : null,
      last_checked_at: toIsoOrNull(r.last_checked_at),
      last_error: r.last_error ? String(r.last_error) : null,
      updated_by: String(r.updated_by),
      updated_at: toIso(r.updated_at),
    };
  }

  async getIntegration(orgId: string, provider: IntegrationProvider): Promise<IntegrationRecord | null> {
    const { rows } = await this.pool.query(
      `SELECT org_id, provider, status, target, has_secret, secret_last4, last_checked_at, last_error, updated_by, updated_at
       FROM integrations WHERE org_id = $1 AND provider = $2`,
      [orgId, provider],
    );
    if (!rows[0]) return null;
    const r = rows[0] as Record<string, unknown>;
    return {
      provider: String(r.provider) as IntegrationProvider,
      org_id: String(r.org_id),
      status: String(r.status) as IntegrationRecord['status'],
      target: String(r.target ?? ''),
      has_secret: Boolean(r.has_secret),
      secret_last4: r.secret_last4 ? String(r.secret_last4) : null,
      last_checked_at: toIsoOrNull(r.last_checked_at),
      last_error: r.last_error ? String(r.last_error) : null,
      updated_by: String(r.updated_by),
      updated_at: toIso(r.updated_at),
    };
  }

  async getIntegrationSecret(orgId: string, provider: IntegrationProvider): Promise<string | null> {
    const { rows } = await this.pool.query<{ secret_enc: string | null }>(
      `SELECT secret_enc FROM integrations WHERE org_id = $1 AND provider = $2`,
      [orgId, provider],
    );
    const enc = rows[0]?.secret_enc;
    return enc ? decryptSecret(enc) : null;
  }

  async listIntegrations(orgId: string): Promise<IntegrationRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT org_id, provider, status, target, has_secret, secret_last4, last_checked_at, last_error, updated_by, updated_at
       FROM integrations WHERE org_id = $1 ORDER BY provider ASC`,
      [orgId],
    );
    return rows.map((r) => ({
      provider: String(r.provider) as IntegrationProvider,
      org_id: String(r.org_id),
      status: String(r.status) as IntegrationRecord['status'],
      target: String(r.target ?? ''),
      has_secret: Boolean(r.has_secret),
      secret_last4: r.secret_last4 ? String(r.secret_last4) : null,
      last_checked_at: toIsoOrNull(r.last_checked_at),
      last_error: r.last_error ? String(r.last_error) : null,
      updated_by: String(r.updated_by),
      updated_at: toIso(r.updated_at),
    }));
  }

  async getUsage(orgId: string, period = currentPeriod()): Promise<UsageLedgerRecord> {
    const { rows } = await this.pool.query(
      `SELECT * FROM usage_ledger WHERE org_id = $1 AND period = $2`,
      [orgId, period],
    );
    if (!rows[0]) {
      return {
        org_id: orgId,
        period,
        investigations_run: 0,
        inference_tokens: 0,
        tool_calls: 0,
        search_requests: 0,
        data_bytes_processed: 0,
        storage_bytes: 0,
        updated_at: new Date().toISOString(),
      };
    }
    const r = rows[0] as Record<string, unknown>;
    return {
      org_id: String(r.org_id),
      period: String(r.period),
      investigations_run: Number(r.investigations_run),
      inference_tokens: Number(r.inference_tokens),
      tool_calls: Number(r.tool_calls),
      search_requests: Number(r.search_requests),
      data_bytes_processed: Number(r.data_bytes_processed),
      storage_bytes: Number(r.storage_bytes),
      updated_at: toIso(r.updated_at),
    };
  }

  async recordUsage(
    orgId: string,
    delta: Partial<
      Pick<
        UsageLedgerRecord,
        | 'investigations_run'
        | 'inference_tokens'
        | 'tool_calls'
        | 'search_requests'
        | 'data_bytes_processed'
        | 'storage_bytes'
      >
    >,
  ): Promise<UsageLedgerRecord> {
    const period = currentPeriod();
    const { rows } = await this.pool.query(
      `INSERT INTO usage_ledger (org_id, period, investigations_run, inference_tokens, tool_calls, search_requests, data_bytes_processed, storage_bytes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (org_id, period) DO UPDATE SET
         investigations_run = usage_ledger.investigations_run + EXCLUDED.investigations_run,
         inference_tokens = usage_ledger.inference_tokens + EXCLUDED.inference_tokens,
         tool_calls = usage_ledger.tool_calls + EXCLUDED.tool_calls,
         search_requests = usage_ledger.search_requests + EXCLUDED.search_requests,
         data_bytes_processed = usage_ledger.data_bytes_processed + EXCLUDED.data_bytes_processed,
         storage_bytes = usage_ledger.storage_bytes + EXCLUDED.storage_bytes,
         updated_at = NOW()
       RETURNING *`,
      [
        orgId,
        period,
        delta.investigations_run ?? 0,
        delta.inference_tokens ?? 0,
        delta.tool_calls ?? 0,
        delta.search_requests ?? 0,
        delta.data_bytes_processed ?? 0,
        delta.storage_bytes ?? 0,
      ],
    );
    const r = rows[0] as Record<string, unknown>;
    return {
      org_id: String(r.org_id),
      period: String(r.period),
      investigations_run: Number(r.investigations_run),
      inference_tokens: Number(r.inference_tokens),
      tool_calls: Number(r.tool_calls),
      search_requests: Number(r.search_requests),
      data_bytes_processed: Number(r.data_bytes_processed),
      storage_bytes: Number(r.storage_bytes),
      updated_at: toIso(r.updated_at),
    };
  }

  async logAudit(entry: Omit<AuditLogRecord, 'id' | 'created_at'>): Promise<AuditLogRecord> {
    const id = randomUUID();
    const { rows } = await this.pool.query(
      `INSERT INTO audit_logs (id, org_id, actor_uid, actor_email, action, resource_type, resource_id, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
       RETURNING *`,
      [
        id,
        entry.org_id,
        entry.actor_uid,
        entry.actor_email,
        entry.action,
        entry.resource_type,
        entry.resource_id,
        JSON.stringify(entry.metadata ?? {}),
      ],
    );
    const r = rows[0] as Record<string, unknown>;
    return {
      id: String(r.id),
      org_id: String(r.org_id),
      actor_uid: String(r.actor_uid),
      actor_email: String(r.actor_email),
      action: String(r.action),
      resource_type: String(r.resource_type),
      resource_id: String(r.resource_id),
      metadata:
        r.metadata && typeof r.metadata === 'object' ? (r.metadata as Record<string, unknown>) : {},
      created_at: toIso(r.created_at),
    };
  }

  async listAuditLogs(orgId: string, limit = 50): Promise<AuditLogRecord[]> {
    const safeLimit = Math.max(1, Math.min(500, limit));
    const { rows } = await this.pool.query(
      `SELECT * FROM audit_logs WHERE org_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [orgId, safeLimit],
    );
    return rows.map((r) => ({
      id: String(r.id),
      org_id: String(r.org_id),
      actor_uid: String(r.actor_uid),
      actor_email: String(r.actor_email),
      action: String(r.action),
      resource_type: String(r.resource_type),
      resource_id: String(r.resource_id),
      metadata:
        r.metadata && typeof r.metadata === 'object' ? (r.metadata as Record<string, unknown>) : {},
      created_at: toIso(r.created_at),
    }));
  }

  async claimWebhookReplay(
    replayKey: string,
    orgId: string | null,
    provider: string,
    ttlMs: number,
  ): Promise<boolean> {
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    const res = await this.pool.query(
      `INSERT INTO webhook_replays (replay_key, org_id, provider, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (replay_key) DO NOTHING`,
      [replayKey, orgId, provider, expiresAt],
    );
    return (res.rowCount ?? 0) === 1;
  }

  async createIncident(
    data: Omit<IncidentRecord, 'id' | 'created_at' | 'updated_at' | 'resolved_at'> &
      Partial<Pick<IncidentRecord, 'id' | 'created_at' | 'updated_at' | 'resolved_at'>>,
  ): Promise<IncidentRecord> {
    const id = data.id ?? randomUUID();
    const { rows } = await this.pool.query(
      `INSERT INTO incidents (id, org_id, project_id, created_by, source, title, severity, service, environment, status, description, stack_traces, raw_payload, external_event_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14)
       RETURNING *`,
      [
        id,
        data.org_id,
        data.project_id ?? null,
        data.created_by,
        data.source,
        data.title,
        data.severity,
        data.service,
        data.environment,
        data.status,
        data.description ?? '',
        JSON.stringify(data.stack_traces ?? []),
        JSON.stringify(data.raw_payload ?? {}),
        data.external_event_id ?? null,
      ],
    );
    return mapIncident(rows[0] as Record<string, unknown>);
  }

  async getIncident(id: string, orgId: string): Promise<IncidentRecord | null> {
    const { rows } = await this.pool.query(
      `SELECT * FROM incidents WHERE id = $1 AND org_id = $2`,
      [id, orgId],
    );
    return rows[0] ? mapIncident(rows[0] as Record<string, unknown>) : null;
  }

  async listIncidents(
    orgId: string,
    limit = 50,
    offset = 0,
  ): Promise<{ incidents: IncidentRecord[]; total: number }> {
    const safeLimit = Math.max(1, Math.min(500, limit));
    const safeOffset = Math.max(0, offset);
    const [dataRes, countRes] = await Promise.all([
      this.pool.query(
        `SELECT * FROM incidents WHERE org_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
        [orgId, safeLimit, safeOffset],
      ),
      this.pool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM incidents WHERE org_id = $1`, [orgId]),
    ]);
    return {
      incidents: dataRes.rows.map((r) => mapIncident(r as Record<string, unknown>)),
      total: Number(countRes.rows[0]?.cnt ?? 0),
    };
  }

  async findByExternalEvent(
    orgId: string,
    source: string,
    externalEventId: string,
  ): Promise<IncidentRecord | null> {
    if (!externalEventId) return null;
    const { rows } = await this.pool.query(
      `SELECT * FROM incidents WHERE org_id = $1 AND source = $2 AND external_event_id = $3 LIMIT 1`,
      [orgId, source, externalEventId],
    );
    return rows[0] ? mapIncident(rows[0] as Record<string, unknown>) : null;
  }

  async updateIncidentStatus(
    id: string,
    orgId: string,
    nextStatus: string,
    options?: { allowSame?: boolean },
  ): Promise<IncidentRecord | null> {
    return this.withTx(async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM incidents WHERE id = $1 AND org_id = $2 FOR UPDATE`,
        [id, orgId],
      );
      if (!rows[0]) return null;
      const current = String(rows[0].status) as IncidentStatus;
      const target = nextStatus as IncidentStatus;
      if (options?.allowSame && current === target) {
        return mapIncident(rows[0] as Record<string, unknown>);
      }
      if (!canTransitionIncidentStatus(current, target)) {
        throw new InvalidTransitionError(`Invalid incident status transition: ${current} -> ${target}`);
      }
      const updated = await client.query(
        `UPDATE incidents
         SET status = $3,
             resolved_at = CASE WHEN $3 = 'RESOLVED' THEN COALESCE(resolved_at, NOW()) ELSE resolved_at END,
             updated_at = NOW()
         WHERE id = $1 AND org_id = $2
         RETURNING *`,
        [id, orgId, target],
      );
      return mapIncident(updated.rows[0] as Record<string, unknown>);
    });
  }

  async reopenIncident(id: string, orgId: string): Promise<IncidentRecord | null> {
    return this.withTx(async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM incidents WHERE id = $1 AND org_id = $2 FOR UPDATE`,
        [id, orgId],
      );
      if (!rows[0]) return null;
      const current = String(rows[0].status) as IncidentStatus;
      if (!REOPENABLE_STATUSES.has(current)) {
        throw new InvalidTransitionError(`Cannot reopen incident in status '${current}'.`);
      }
      const updated = await client.query(
        `UPDATE incidents SET status = 'RECEIVED', resolved_at = NULL, updated_at = NOW()
         WHERE id = $1 AND org_id = $2 RETURNING *`,
        [id, orgId],
      );
      return mapIncident(updated.rows[0] as Record<string, unknown>);
    });
  }

  async addEvidence(record: EvidenceRecord): Promise<{ record: EvidenceRecord; inserted: boolean }> {
    const hash = record.content_hash ?? hashContent(record.content.trim());
    const insertRes = await this.pool.query(
      `INSERT INTO evidence (id, org_id, incident_id, source_type, source_reference, content, content_hash, timestamp, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
       ON CONFLICT (org_id, incident_id, source_type, source_reference, content_hash) DO NOTHING
       RETURNING *`,
      [
        record.id,
        record.org_id,
        record.incident_id,
        record.source_type,
        record.source_reference,
        record.content,
        hash,
        record.timestamp,
        JSON.stringify(record.metadata ?? {}),
      ],
    );
    if (insertRes.rows[0]) {
      const byteLen = Buffer.byteLength(record.content, 'utf8');
      await this.recordUsage(record.org_id, {
        storage_bytes: byteLen,
        data_bytes_processed: byteLen,
      });
      return { record: mapEvidence(insertRes.rows[0] as Record<string, unknown>), inserted: true };
    }
    const existing = await this.pool.query(
      `SELECT * FROM evidence
       WHERE org_id = $1 AND incident_id = $2 AND source_type = $3 AND source_reference = $4 AND content_hash = $5
       LIMIT 1`,
      [record.org_id, record.incident_id, record.source_type, record.source_reference, hash],
    );
    return {
      record: existing.rows[0]
        ? mapEvidence(existing.rows[0] as Record<string, unknown>)
        : { ...record, content_hash: hash },
      inserted: false,
    };
  }

  async listEvidence(incidentId: string, orgId: string): Promise<EvidenceRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM evidence WHERE incident_id = $1 AND org_id = $2 ORDER BY created_at ASC`,
      [incidentId, orgId],
    );
    return rows.map((r) => mapEvidence(r as Record<string, unknown>));
  }

  async listAllOrgEvidence(orgId: string, limit = 100): Promise<EvidenceRecord[]> {
    const safeLimit = Math.max(1, Math.min(500, limit));
    const { rows } = await this.pool.query(
      `SELECT * FROM evidence WHERE org_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [orgId, safeLimit],
    );
    return rows.map((r) => mapEvidence(r as Record<string, unknown>));
  }

  async addFinding(record: FindingRecord): Promise<FindingRecord> {
    const dedup =
      record.dedup_key ?? hashContent(`${record.agent_name}:${record.finding_type}:${record.summary}`);
    const insertRes = await this.pool.query(
      `INSERT INTO agent_findings (id, org_id, incident_id, agent_name, finding_type, summary, dedup_key, confidence, evidence_ids, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb)
       ON CONFLICT (org_id, incident_id, agent_name, dedup_key) DO NOTHING
       RETURNING *`,
      [
        record.id,
        record.org_id,
        record.incident_id,
        record.agent_name,
        record.finding_type,
        record.summary,
        dedup,
        record.confidence,
        JSON.stringify(record.evidence_ids),
        JSON.stringify(record.metadata ?? {}),
      ],
    );
    if (insertRes.rows[0]) {
      return mapFinding(insertRes.rows[0] as Record<string, unknown>);
    }
    const existing = await this.pool.query(
      `SELECT * FROM agent_findings
       WHERE org_id = $1 AND incident_id = $2 AND agent_name = $3 AND dedup_key = $4
       LIMIT 1`,
      [record.org_id, record.incident_id, record.agent_name, dedup],
    );
    return existing.rows[0]
      ? mapFinding(existing.rows[0] as Record<string, unknown>)
      : { ...record, dedup_key: dedup };
  }

  async listFindings(incidentId: string, orgId: string): Promise<FindingRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM agent_findings WHERE incident_id = $1 AND org_id = $2 ORDER BY created_at ASC`,
      [incidentId, orgId],
    );
    return rows.map((r) => mapFinding(r as Record<string, unknown>));
  }

  async saveInvestigation(record: InvestigationRecord): Promise<InvestigationRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO investigations (id, org_id, incident_id, stage, state, version)
       VALUES ($1,$2,$3,$4,$5::jsonb,1)
       ON CONFLICT (incident_id) DO UPDATE SET
         stage = EXCLUDED.stage,
         state = EXCLUDED.state,
         version = investigations.version + 1,
         updated_at = NOW()
       RETURNING *`,
      [record.id, record.org_id, record.incident_id, record.stage, JSON.stringify(record.state)],
    );
    const r = rows[0] as Record<string, unknown>;
    return {
      id: String(r.id),
      org_id: String(r.org_id),
      incident_id: String(r.incident_id),
      stage: String(r.stage),
      state: r.state as InvestigationRecord['state'],
      created_at: toIso(r.created_at),
      updated_at: toIso(r.updated_at),
    };
  }

  async getInvestigation(incidentId: string, orgId: string): Promise<InvestigationRecord | null> {
    const { rows } = await this.pool.query(
      `SELECT * FROM investigations WHERE incident_id = $1 AND org_id = $2`,
      [incidentId, orgId],
    );
    if (!rows[0]) return null;
    const r = rows[0] as Record<string, unknown>;
    return {
      id: String(r.id),
      org_id: String(r.org_id),
      incident_id: String(r.incident_id),
      stage: String(r.stage),
      state: r.state as InvestigationRecord['state'],
      created_at: toIso(r.created_at),
      updated_at: toIso(r.updated_at),
    };
  }

  async createInvestigationJob(orgId: string, incidentId: string): Promise<InvestigationJobRecord> {
    const id = `job_${randomUUID().slice(0, 10)}`;
    const { rows } = await this.pool.query(
      `INSERT INTO investigation_jobs (id, org_id, incident_id, status, attempts)
       VALUES ($1, $2, $3, 'QUEUED', 0)
       RETURNING *`,
      [id, orgId, incidentId],
    );
    const r = rows[0] as Record<string, unknown>;
    return {
      id: String(r.id),
      org_id: String(r.org_id),
      incident_id: String(r.incident_id),
      status: String(r.status) as InvestigationJobRecord['status'],
      attempts: Number(r.attempts),
      locked_by: r.locked_by ? String(r.locked_by) : null,
      locked_until: toIsoOrNull(r.locked_until),
      last_error: r.last_error ? String(r.last_error) : null,
      created_at: toIso(r.created_at),
      updated_at: toIso(r.updated_at),
      completed_at: toIsoOrNull(r.completed_at),
    };
  }

  async updateInvestigationJob(
    jobId: string,
    patch: Partial<InvestigationJobRecord>,
  ): Promise<InvestigationJobRecord | null> {
    const { rows } = await this.pool.query(
      `UPDATE investigation_jobs
       SET status = COALESCE($2, status),
           attempts = COALESCE($3, attempts),
           locked_by = COALESCE($4, locked_by),
           locked_until = COALESCE($5, locked_until),
           last_error = COALESCE($6, last_error),
           completed_at = COALESCE($7, completed_at),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        jobId,
        patch.status ?? null,
        patch.attempts ?? null,
        patch.locked_by ?? null,
        patch.locked_until ?? null,
        patch.last_error ?? null,
        patch.completed_at ?? null,
      ],
    );
    if (!rows[0]) return null;
    const r = rows[0] as Record<string, unknown>;
    return {
      id: String(r.id),
      org_id: String(r.org_id),
      incident_id: String(r.incident_id),
      status: String(r.status) as InvestigationJobRecord['status'],
      attempts: Number(r.attempts),
      locked_by: r.locked_by ? String(r.locked_by) : null,
      locked_until: toIsoOrNull(r.locked_until),
      last_error: r.last_error ? String(r.last_error) : null,
      created_at: toIso(r.created_at),
      updated_at: toIso(r.updated_at),
      completed_at: toIsoOrNull(r.completed_at),
    };
  }

  async saveRCA(rca: RootCauseAnalysis): Promise<RootCauseAnalysis> {
    const insertRes = await this.pool.query(
      `INSERT INTO rca_reports (id, org_id, incident_id, report, confidence, confidence_band)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6)
       ON CONFLICT (incident_id) DO NOTHING
       RETURNING report`,
      [rca.id, rca.org_id, rca.incident_id, JSON.stringify(rca), rca.confidence, rca.confidence_band],
    );
    if (insertRes.rows[0]) {
      return mapRcaReport(insertRes.rows[0].report);
    }
    const existing = await this.getRCA(rca.incident_id, rca.org_id);
    return existing ?? rca;
  }

  async getRCA(incidentId: string, orgId: string): Promise<RootCauseAnalysis | null> {
    const { rows } = await this.pool.query(
      `SELECT report FROM rca_reports WHERE incident_id = $1 AND org_id = $2`,
      [incidentId, orgId],
    );
    return rows[0] ? mapRcaReport(rows[0].report) : null;
  }

  async listAllOrgRCAs(orgId: string): Promise<RootCauseAnalysis[]> {
    const { rows } = await this.pool.query(
      `SELECT report FROM rca_reports WHERE org_id = $1 ORDER BY created_at DESC`,
      [orgId],
    );
    return rows.map((r) => mapRcaReport(r.report));
  }

  async addRemediation(proposal: RemediationProposal): Promise<RemediationProposal> {
    if (proposal.execution_enabled) throw new Error('Remediation execution is disabled by design.');
    if (!proposal.requires_approval) throw new Error('Every remediation proposal requires human approval.');
    const { rows } = await this.pool.query(
      `INSERT INTO remediation_proposals (
         id, org_id, incident_id, rca_id, type, risk_level, safety_status, safety_reasons,
         title, description, rationale, expected_effect, risks, prerequisites, commands,
         patch_summary, evidence_ids, requires_approval, execution_enabled, status,
         idempotency_key, reversibility_class, snapshot_requirements, strategy_assessment,
         verification, required_approval_level, preconditions
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16,$17::jsonb,$18,FALSE,$19,$20,$21,$22::jsonb,$23::jsonb,$24::jsonb,$25,$26::jsonb)
       ON CONFLICT (org_id, idempotency_key) DO NOTHING
       RETURNING *`,
      [
        proposal.id,
        proposal.org_id,
        proposal.incident_id,
        proposal.rca_id,
        proposal.type,
        proposal.risk_level,
        proposal.safety_status,
        JSON.stringify(proposal.safety_reasons),
        proposal.title,
        proposal.description,
        proposal.rationale,
        proposal.expected_effect,
        JSON.stringify(proposal.risks),
        JSON.stringify(proposal.prerequisites),
        JSON.stringify(proposal.commands),
        proposal.patch_summary,
        JSON.stringify(proposal.evidence_ids),
        proposal.requires_approval,
        proposal.status,
        proposal.idempotency_key,
        proposal.reversibility,
        JSON.stringify(proposal.snapshot_requirements),
        JSON.stringify(proposal.strategy_assessment),
        JSON.stringify(proposal.verification),
        proposal.required_approval_level,
        JSON.stringify(proposal.preconditions),
      ],
    );
    if (rows[0]) return mapRemediation(rows[0] as Record<string, unknown>);
    const existing = await this.pool.query(
      'SELECT * FROM remediation_proposals WHERE org_id = $1 AND idempotency_key = $2',
      [proposal.org_id, proposal.idempotency_key],
    );
    if (!existing.rows[0]) throw new Error('Idempotent remediation insert conflicted without an existing proposal.');
    return mapRemediation(existing.rows[0] as Record<string, unknown>);
  }

  async listRemediations(incidentId: string, orgId: string): Promise<RemediationProposal[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM remediation_proposals WHERE incident_id = $1 AND org_id = $2 ORDER BY created_at ASC`,
      [incidentId, orgId],
    );
    return rows.map((r) => mapRemediation(r as Record<string, unknown>));
  }

  async listAllOrgRemediations(orgId: string): Promise<RemediationProposal[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM remediation_proposals WHERE org_id = $1 ORDER BY created_at DESC`,
      [orgId],
    );
    return rows.map((r) => mapRemediation(r as Record<string, unknown>));
  }

  async getRemediation(id: string, orgId: string): Promise<RemediationProposal | null> {
    const { rows } = await this.pool.query(
      `SELECT * FROM remediation_proposals WHERE id = $1 AND org_id = $2`,
      [id, orgId],
    );
    return rows[0] ? mapRemediation(rows[0] as Record<string, unknown>) : null;
  }

  async updateRemediationStatus(id: string, orgId: string, status: RemediationStatus): Promise<void> {
    await this.pool.query(
      `UPDATE remediation_proposals SET status = $3 WHERE id = $1 AND org_id = $2`,
      [id, orgId, status],
    );
  }

  async saveApproval(approval: ApprovalRecord): Promise<ApprovalRecord> {
    const proposal = await this.pool.query(
      'SELECT requires_approval FROM remediation_proposals WHERE id = $1 AND org_id = $2',
      [approval.remediation_id, approval.org_id],
    );
    if (!proposal.rows[0]) throw new Error('Approval proposal not found in organization.');
    if (proposal.rows[0].requires_approval !== true) {
      throw new Error('Approval cannot be recorded for a proposal without an approval requirement.');
    }
    const { rows } = await this.pool.query(
      `INSERT INTO approvals (id, org_id, remediation_id, incident_id, status, approved_by, approved_by_uid, decision_reason, approval_token_id, approval_token_expires_at, decided_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (remediation_id) DO NOTHING
       RETURNING *`,
      [
        approval.id,
        approval.org_id,
        approval.remediation_id,
        approval.incident_id,
        approval.status,
        approval.approved_by,
        approval.approved_by_uid,
        approval.decision_reason ?? null,
        approval.approval_token_id,
        approval.approval_token_expires_at,
        approval.decided_at,
      ],
    );
    if (rows[0]) return mapApproval(rows[0] as Record<string, unknown>);
    const existing = await this.pool.query(
      'SELECT * FROM approvals WHERE remediation_id = $1 AND org_id = $2',
      [approval.remediation_id, approval.org_id],
    );
    if (!existing.rows[0]) throw new Error('Idempotent approval insert conflicted without an existing approval.');
    return mapApproval(existing.rows[0] as Record<string, unknown>);
  }

  async getApprovalByRemediation(remediationId: string, orgId: string): Promise<ApprovalRecord | null> {
    const { rows } = await this.pool.query(
      `SELECT * FROM approvals WHERE remediation_id = $1 AND org_id = $2`,
      [remediationId, orgId],
    );
    return rows[0] ? mapApproval(rows[0] as Record<string, unknown>) : null;
  }

  async decideApproval(params: {
    orgId: string;
    remediationId: string;
    status: Exclude<ApprovalStatus, 'PENDING'>;
    remediationStatus: RemediationStatus;
    approvedBy: string;
    approvedByUid: string;
    decisionReason: string | null;
    tokenRecord?: ApprovalTokenRecord;
  }): Promise<{ ok: true; approval: ApprovalRecord } | { ok: false; status: number; reason: string }> {
    return this.withTx(async (client) => {
      const propRes = await client.query(
        `SELECT * FROM remediation_proposals WHERE id = $1 AND org_id = $2 FOR UPDATE`,
        [params.remediationId, params.orgId],
      );
      const appRes = await client.query(
        `SELECT * FROM approvals WHERE remediation_id = $1 AND org_id = $2 FOR UPDATE`,
        [params.remediationId, params.orgId],
      );
      if (!propRes.rows[0] || !appRes.rows[0]) {
        return { ok: false as const, status: 404, reason: 'Approval not found.' };
      }
      if (propRes.rows[0].requires_approval !== true) {
        return { ok: false as const, status: 403, reason: 'This proposal does not require approval.' };
      }
      if (params.status === 'APPROVED' && propRes.rows[0].safety_status === 'BLOCKED') {
        return { ok: false as const, status: 403, reason: 'Blocked remediation proposals cannot be approved.' };
      }
      if (appRes.rows[0].status !== 'PENDING') {
        return {
          ok: false as const,
          status: 409,
          reason: `Approval already decided: ${String(appRes.rows[0].status)}`,
        };
      }
      if (params.tokenRecord) {
        await client.query(
          `INSERT INTO approval_tokens (jti, org_id, incident_id, remediation_id, actor_uid, token_hash, expires_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            params.tokenRecord.jti,
            params.tokenRecord.org_id,
            params.tokenRecord.incident_id,
            params.tokenRecord.remediation_id,
            params.tokenRecord.actor_uid,
            params.tokenRecord.token_hash,
            params.tokenRecord.expires_at,
          ],
        );
      }
      const updatedApp = await client.query(
        `UPDATE approvals
         SET status = $3,
             approved_by = $4,
             approved_by_uid = $5,
             decision_reason = $6,
             approval_token_id = COALESCE($7, approval_token_id),
             approval_token_expires_at = COALESCE($8, approval_token_expires_at),
             decided_at = NOW()
         WHERE remediation_id = $1 AND org_id = $2
         RETURNING *`,
        [
          params.remediationId,
          params.orgId,
          params.status,
          params.approvedBy,
          params.approvedByUid,
          params.decisionReason,
          params.tokenRecord?.jti ?? null,
          params.tokenRecord?.expires_at ?? null,
        ],
      );
      await client.query(
        `UPDATE remediation_proposals SET status = $3 WHERE id = $1 AND org_id = $2`,
        [params.remediationId, params.orgId, params.remediationStatus],
      );
      return { ok: true as const, approval: mapApproval(updatedApp.rows[0] as Record<string, unknown>) };
    });
  }

  async saveApprovalToken(token: ApprovalTokenRecord): Promise<ApprovalTokenRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO approval_tokens (jti, org_id, incident_id, remediation_id, actor_uid, token_hash, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING *`,
      [token.jti, token.org_id, token.incident_id, token.remediation_id, token.actor_uid, token.token_hash, token.expires_at],
    );
    return mapApprovalToken(rows[0] as Record<string, unknown>);
  }

  async consumeApprovalToken(params: {
    jti: string;
    tokenHash: string;
    orgId: string;
    incidentId: string;
    remediationId: string;
    actorUid: string;
  }): Promise<ConsumeTokenResult> {
    if (!params.actorUid || !params.actorUid.trim()) {
      return {
        ok: false,
        status: 403,
        reason: 'Authenticated actor identity is required to consume an approval token.',
      };
    }

    // Attempt atomic single-statement update enforcing org, incident, remediation, actor, hash, unconsumed, unexpired.
    const res = await this.pool.query(
      `UPDATE approval_tokens
       SET consumed_at = NOW(), consumed_by_uid = $6
       WHERE jti = $1
         AND token_hash = $2
         AND org_id = $3
         AND incident_id = $4
         AND remediation_id = $5
         AND actor_uid = $6
         AND consumed_at IS NULL
         AND expires_at > NOW()
       RETURNING *`,
      [params.jti, params.tokenHash, params.orgId, params.incidentId, params.remediationId, params.actorUid],
    );
    if (res.rows[0]) {
      return { ok: true, record: mapApprovalToken(res.rows[0] as Record<string, unknown>) };
    }

    // Diagnose exact failure reason accurately without leaking cross-tenant metadata.
    const lookup = await this.pool.query(`SELECT * FROM approval_tokens WHERE jti = $1`, [params.jti]);
    const rec = lookup.rows[0] as Record<string, unknown> | undefined;
    if (!rec) return { ok: false, status: 404, reason: 'Approval token not found.' };
    if (String(rec.org_id) !== params.orgId) {
      return { ok: false, status: 403, reason: 'Approval token organization mismatch.' };
    }
    if (String(rec.incident_id) !== params.incidentId) {
      return { ok: false, status: 403, reason: 'Approval token incident mismatch.' };
    }
    if (String(rec.remediation_id) !== params.remediationId) {
      return { ok: false, status: 403, reason: 'Approval token proposal mismatch.' };
    }
    if (String(rec.actor_uid) !== params.actorUid) {
      return { ok: false, status: 403, reason: 'Approval token actor mismatch.' };
    }
    if (String(rec.token_hash) !== params.tokenHash) {
      return { ok: false, status: 401, reason: 'Approval token hash mismatch.' };
    }
    if (rec.consumed_at) {
      return { ok: false, status: 409, reason: 'Approval token already consumed.' };
    }
    return { ok: false, status: 410, reason: 'Approval token expired.' };
  }

  async publishEvent(params: {
    org_id: string;
    incident_id: string;
    event_type: string;
    agent_name?: string | null;
    source?: string | null;
    payload?: Record<string, unknown>;
  }): Promise<IncidentEventRecord> {
    const id = randomUUID();
    const event = await this.withTx(async (client) => {
      await client.query(`SELECT id FROM incidents WHERE id = $1 FOR UPDATE`, [params.incident_id]);
      const seqRes = await client.query<{ next_seq: string }>(
        `SELECT (COALESCE(MAX(sequence), 0) + 1)::text AS next_seq FROM incident_events WHERE incident_id = $1`,
        [params.incident_id],
      );
      const nextSeq = Number(seqRes.rows[0]?.next_seq ?? 1);
      const { rows } = await client.query(
        `INSERT INTO incident_events (id, org_id, incident_id, event_type, agent_name, source, payload, sequence)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
         RETURNING *`,
        [
          id,
          params.org_id,
          params.incident_id,
          params.event_type,
          params.agent_name ?? null,
          params.source ?? null,
          JSON.stringify(params.payload ?? {}),
          nextSeq,
        ],
      );
      return mapEvent(rows[0] as Record<string, unknown>);
    });

    const subs = this.subscribers.get(params.incident_id);
    if (subs) {
      for (const listener of subs) {
        try {
          listener(event);
        } catch {
          // Isolate subscriber failures
        }
      }
    }
    return event;
  }

  async listEvents(incidentId: string, orgId: string): Promise<IncidentEventRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM incident_events WHERE incident_id = $1 AND org_id = $2 ORDER BY sequence ASC`,
      [incidentId, orgId],
    );
    return rows.map((r) => mapEvent(r as Record<string, unknown>));
  }

  subscribe(incidentId: string, listener: EventListener): () => void {
    let subs = this.subscribers.get(incidentId);
    if (!subs) {
      subs = new Set();
      this.subscribers.set(incidentId, subs);
    }
    subs.add(listener);
    return () => {
      subs?.delete(listener);
      if (subs && subs.size === 0) {
        this.subscribers.delete(incidentId);
      }
    };
  }
}

export function createPostgresStoreIfConfigured(): PostgresStore | null {
  const mode = (process.env.STORAGE_MODE ?? '').trim().toLowerCase();
  const hasPgConfig = Boolean(process.env.DATABASE_URL?.trim() || process.env.SQL_HOST?.trim());
  if (mode === 'postgres' || (process.env.NODE_ENV === 'production' && hasPgConfig)) {
    return new PostgresStore();
  }
  return null;
}

export function newRequestId(): string {
  return randomUUID();
}
