import { randomUUID } from 'node:crypto';
import { decryptSecret, encryptSecret } from './db/crypto.ts';
import { generateInvitationToken, generateWebhookSecret, hashApiKey, hashContent, hashToken } from './security.ts';
import {
  canTransitionIncidentStatus,
  IncidentStatus,
  InvalidTransitionError,
  REOPENABLE_STATUSES,
} from './types.ts';
import type {
  ApiKeyRecord,
  ApprovalRecord,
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
  RootCauseAnalysis,
  UsageLedgerRecord,
} from './types.ts';

type EventListener = (event: IncidentEventRecord) => void;

const MAX_AUDIT_LOGS_PER_ORG = 500;
const MAX_EVENTS_PER_INCIDENT = 500;

function currentPeriod(): string {
  return new Date().toISOString().slice(0, 7);
}

/**
 * Explicit development/test store enforcing the exact same tenant isolation,
 * state machine, deduplication, encryption-at-rest, invitation, and single-use
 * approval token invariants as PostgresStore.
 * Never used silently in production (NODE_ENV=production requires PostgreSQL).
 */
export class MultiTenantStore {
  readonly orgs = new Map<string, OrganizationRecord>();
  private readonly webhookSecretsEnc = new Map<string, string>(); // orgId -> AES-256-GCM envelope
  readonly webhookSecrets = {
    get: (orgId: string): string | undefined => {
      const enc = this.webhookSecretsEnc.get(orgId);
      return enc ? decryptSecret(enc) : undefined;
    },
    set: (orgId: string, secret: string): void => {
      this.webhookSecretsEnc.set(orgId, encryptSecret(secret));
    },
  };
  readonly membersByOrg = new Map<string, Map<string, OrgMemberRecord>>();
  readonly invitationsById = new Map<string, InvitationRecord>();
  readonly invitationsByTokenHash = new Map<string, InvitationRecord>();
  readonly projectsByOrg = new Map<string, Map<string, ProjectRecord>>();
  readonly apiKeysByHash = new Map<string, ApiKeyRecord>();
  readonly apiKeysByOrg = new Map<string, ApiKeyRecord[]>();
  readonly integrationsByOrg = new Map<string, Map<IntegrationProvider, IntegrationRecord>>();
  private readonly integrationSecretsEnc = new Map<string, string>(); // `${orgId}:${provider}` -> encrypted
  readonly usageByOrgPeriod = new Map<string, UsageLedgerRecord>();
  readonly auditLogsByOrg = new Map<string, AuditLogRecord[]>();

  readonly incidents = new Map<string, IncidentRecord>();
  readonly evidenceByIncident = new Map<string, EvidenceRecord[]>();
  private readonly evidenceDedupKeys = new Set<string>();
  readonly findingsByIncident = new Map<string, FindingRecord[]>();
  private readonly findingDedupKeys = new Set<string>();
  readonly investigationsByIncident = new Map<string, InvestigationRecord>();
  readonly jobsById = new Map<string, InvestigationJobRecord>();
  readonly rcaByIncident = new Map<string, RootCauseAnalysis>();
  readonly remediationsByIncident = new Map<string, RemediationProposal[]>();
  readonly remediationsById = new Map<string, RemediationProposal>();
  readonly approvalsByRemediation = new Map<string, ApprovalRecord>();
  readonly approvalTokensByJti = new Map<string, ApprovalTokenRecord>();
  readonly eventsByIncident = new Map<string, IncidentEventRecord[]>();
  private readonly webhookReplayKeys = new Map<string, number>();
  private readonly sequenceByIncident = new Map<string, number>();
  private readonly subscribers = new Map<string, Set<EventListener>>();

  ensureUserDefaultOrg(params: { uid: string; email: string; displayName: string }): {
    org: OrganizationRecord;
    role: OrgRole;
  } {
    for (const [orgId, members] of this.membersByOrg) {
      const m = members.get(params.uid);
      if (m) {
        const org = this.orgs.get(orgId);
        if (org) return { org, role: m.role };
      }
    }
    const slugBase = (params.email.split('@')[0] || 'workspace')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40);
    const orgId = `org_${params.uid.slice(0, 12)}`;
    const now = new Date().toISOString();
    const secret = generateWebhookSecret();
    const org: OrganizationRecord = {
      id: orgId,
      name: `${params.displayName}'s Organization`,
      slug: `${slugBase || 'org'}-${params.uid.slice(0, 6).toLowerCase()}`,
      owner_id: params.uid,
      plan: 'FREE',
      retention_days: 30,
      webhook_secret_last4: secret.slice(-4),
      created_at: now,
      updated_at: now,
    };
    this.orgs.set(orgId, org);
    this.webhookSecretsEnc.set(orgId, encryptSecret(secret));

    const members = new Map<string, OrgMemberRecord>();
    members.set(params.uid, {
      user_id: params.uid,
      org_id: orgId,
      email: params.email,
      display_name: params.displayName,
      role: 'OWNER',
      created_at: now,
      updated_at: now,
    });
    this.membersByOrg.set(orgId, members);

    // Seed default neutral service project
    this.createProject({
      org_id: orgId,
      name: 'Primary Service',
      service_name: 'api-service',
      environment: 'production',
      repo_url: '',
      created_by: params.uid,
    });

    return { org, role: 'OWNER' };
  }

  hasAnyOrg(uid: string): boolean {
    for (const members of this.membersByOrg.values()) {
      if (members.has(uid)) return true;
    }
    return false;
  }

  getMember(orgId: string, userId: string): OrgMemberRecord | undefined {
    return this.membersByOrg.get(orgId)?.get(userId);
  }

  listMembers(orgId: string): OrgMemberRecord[] {
    return Array.from(this.membersByOrg.get(orgId)?.values() ?? []);
  }

  upsertMember(orgId: string, member: OrgMemberRecord): OrgMemberRecord {
    const map = this.membersByOrg.get(orgId) ?? new Map<string, OrgMemberRecord>();
    map.set(member.user_id, member);
    this.membersByOrg.set(orgId, map);
    return member;
  }

  removeMember(orgId: string, userId: string): boolean {
    const org = this.orgs.get(orgId);
    if (!org || org.owner_id === userId) return false;
    return this.membersByOrg.get(orgId)?.delete(userId) ?? false;
  }

  updateMemberRole(orgId: string, userId: string, role: OrgRole): OrgMemberRecord | undefined {
    const member = this.getMember(orgId, userId);
    if (!member) return undefined;
    member.role = role;
    member.updated_at = new Date().toISOString();
    return member;
  }

  getUserOrgs(uid: string): Array<{ org: OrganizationRecord; role: OrgRole }> {
    const out: Array<{ org: OrganizationRecord; role: OrgRole }> = [];
    for (const [orgId, members] of this.membersByOrg) {
      const m = members.get(uid);
      const org = this.orgs.get(orgId);
      if (m && org) out.push({ org, role: m.role });
    }
    return out;
  }

  // Real expiring invitation workflow (never creates unusable synthetic member accounts)
  createInvitation(params: {
    orgId: string;
    email: string;
    displayName: string;
    role: Exclude<OrgRole, 'OWNER'>;
    invitedBy: string;
    ttlHours?: number;
  }): { invitation: Omit<InvitationRecord, 'token_hash'>; rawToken: string } {
    const generated = generateInvitationToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + (params.ttlHours ?? 72) * 3600 * 1000).toISOString();
    const record: InvitationRecord = {
      id: `inv_${randomUUID().slice(0, 10)}`,
      org_id: params.orgId,
      email: params.email.toLowerCase(),
      display_name: params.displayName,
      role: params.role,
      token_hash: generated.hash,
      invited_by: params.invitedBy,
      status: 'PENDING',
      expires_at: expiresAt,
      accepted_by: null,
      accepted_at: null,
      created_at: now.toISOString(),
    };
    this.invitationsById.set(record.id, record);
    this.invitationsByTokenHash.set(record.token_hash, record);
    const { token_hash: _drop, ...safe } = record;
    return { invitation: safe, rawToken: generated.rawToken };
  }

  listInvitations(orgId: string): Array<Omit<InvitationRecord, 'token_hash'>> {
    const now = Date.now();
    const out: Array<Omit<InvitationRecord, 'token_hash'>> = [];
    for (const inv of this.invitationsById.values()) {
      if (inv.org_id !== orgId) continue;
      if (inv.status === 'PENDING' && new Date(inv.expires_at).getTime() < now) {
        inv.status = 'EXPIRED';
      }
      const { token_hash: _drop, ...safe } = inv;
      out.push(safe);
    }
    return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  revokeInvitation(orgId: string, invitationId: string): boolean {
    const inv = this.invitationsById.get(invitationId);
    if (!inv || inv.org_id !== orgId || inv.status !== 'PENDING') return false;
    inv.status = 'REVOKED';
    return true;
  }

  acceptInvitation(params: {
    rawToken: string;
    userUid: string;
    userEmail: string;
    displayName: string;
  }): { ok: true; member: OrgMemberRecord; org: OrganizationRecord } | { ok: false; status: number; reason: string } {
    const hash = hashToken(params.rawToken.trim());
    const inv = this.invitationsByTokenHash.get(hash);
    if (!inv) {
      return { ok: false, status: 404, reason: 'Invitation token not found.' };
    }
    if (inv.status !== 'PENDING') {
      return { ok: false, status: 409, reason: `Invitation is already ${inv.status.toLowerCase()}.` };
    }
    if (Date.now() > new Date(inv.expires_at).getTime()) {
      inv.status = 'EXPIRED';
      return { ok: false, status: 410, reason: 'Invitation token has expired.' };
    }
    if (inv.email.toLowerCase() !== params.userEmail.toLowerCase()) {
      return { ok: false, status: 403, reason: 'Invitation email does not match your authenticated account.' };
    }
    const org = this.orgs.get(inv.org_id);
    if (!org) {
      return { ok: false, status: 404, reason: 'Target organization no longer exists.' };
    }
    const now = new Date().toISOString();
    inv.status = 'ACCEPTED';
    inv.accepted_by = params.userUid;
    inv.accepted_at = now;
    const member = this.upsertMember(inv.org_id, {
      user_id: params.userUid,
      org_id: inv.org_id,
      email: params.userEmail.toLowerCase(),
      display_name: params.displayName || inv.display_name,
      role: inv.role,
      created_at: now,
      updated_at: now,
    });
    return { ok: true, member, org };
  }

  rotateWebhookSecret(orgId: string): string | null {
    const org = this.orgs.get(orgId);
    if (!org) return null;
    const secret = generateWebhookSecret();
    this.webhookSecretsEnc.set(orgId, encryptSecret(secret));
    org.webhook_secret_last4 = secret.slice(-4);
    org.updated_at = new Date().toISOString();
    return secret;
  }

  updateOrg(orgId: string, patch: { name?: string; retention_days?: number; plan?: PlanTier }): OrganizationRecord | undefined {
    const org = this.orgs.get(orgId);
    if (!org) return undefined;
    if (patch.name) org.name = patch.name.slice(0, 120);
    if (typeof patch.retention_days === 'number') {
      org.retention_days = Math.max(7, Math.min(3650, Math.round(patch.retention_days)));
    }
    if (patch.plan) org.plan = patch.plan;
    org.updated_at = new Date().toISOString();
    return org;
  }

  createProject(data: Omit<ProjectRecord, 'id' | 'created_at' | 'updated_at'>): ProjectRecord {
    const now = new Date().toISOString();
    const record: ProjectRecord = {
      ...data,
      id: `proj_${randomUUID().slice(0, 8)}`,
      created_at: now,
      updated_at: now,
    };
    const map = this.projectsByOrg.get(data.org_id) ?? new Map<string, ProjectRecord>();
    map.set(record.id, record);
    this.projectsByOrg.set(data.org_id, map);
    return record;
  }

  listProjects(orgId: string): ProjectRecord[] {
    return Array.from(this.projectsByOrg.get(orgId)?.values() ?? []);
  }

  saveApiKey(record: ApiKeyRecord): void {
    this.apiKeysByHash.set(record.key_hash, record);
    const list = this.apiKeysByOrg.get(record.org_id) ?? [];
    list.push(record);
    this.apiKeysByOrg.set(record.org_id, list);
  }

  lookupApiKey(rawKey: string): ApiKeyRecord | undefined {
    const hash = hashApiKey(rawKey);
    const found = this.apiKeysByHash.get(hash);
    if (!found || found.revoked_at) return undefined;
    if (found.expires_at && Date.now() > Date.parse(found.expires_at)) return undefined;
    found.last_used_at = new Date().toISOString();
    return found;
  }

  listApiKeys(orgId: string): Array<Omit<ApiKeyRecord, 'key_hash'>> {
    return (this.apiKeysByOrg.get(orgId) ?? []).map(({ key_hash: _drop, ...safe }) => safe);
  }

  revokeApiKey(orgId: string, keyId: string): boolean {
    const list = this.apiKeysByOrg.get(orgId) ?? [];
    const target = list.find((k) => k.id === keyId);
    if (!target || target.revoked_at) return false;
    target.revoked_at = new Date().toISOString();
    return true;
  }

  upsertIntegration(record: IntegrationRecord, secret?: string): IntegrationRecord {
    const map = this.integrationsByOrg.get(record.org_id) ?? new Map<IntegrationProvider, IntegrationRecord>();
    if (secret !== undefined && secret.trim()) {
      const clean = secret.trim();
      this.integrationSecretsEnc.set(`${record.org_id}:${record.provider}`, encryptSecret(clean));
      record.has_secret = true;
      record.secret_last4 = clean.slice(-4);
    }
    map.set(record.provider, record);
    this.integrationsByOrg.set(record.org_id, map);
    return record;
  }

  getIntegration(orgId: string, provider: IntegrationProvider): IntegrationRecord | undefined {
    return this.integrationsByOrg.get(orgId)?.get(provider);
  }

  getIntegrationSecret(orgId: string, provider: IntegrationProvider): string | undefined {
    const enc = this.integrationSecretsEnc.get(`${orgId}:${provider}`);
    return enc ? decryptSecret(enc) : undefined;
  }

  listIntegrations(orgId: string): IntegrationRecord[] {
    return Array.from(this.integrationsByOrg.get(orgId)?.values() ?? []);
  }

  getUsage(orgId: string, period = currentPeriod()): UsageLedgerRecord {
    const key = `${orgId}:${period}`;
    let rec = this.usageByOrgPeriod.get(key);
    if (!rec) {
      rec = {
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
      this.usageByOrgPeriod.set(key, rec);
    }
    return rec;
  }

  recordUsage(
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
  ): UsageLedgerRecord {
    const rec = this.getUsage(orgId);
    rec.investigations_run += delta.investigations_run ?? 0;
    rec.inference_tokens += delta.inference_tokens ?? 0;
    rec.tool_calls += delta.tool_calls ?? 0;
    rec.search_requests += delta.search_requests ?? 0;
    rec.data_bytes_processed += delta.data_bytes_processed ?? 0;
    rec.storage_bytes += delta.storage_bytes ?? 0;
    rec.updated_at = new Date().toISOString();
    return rec;
  }

  logAudit(entry: Omit<AuditLogRecord, 'id' | 'created_at'>): AuditLogRecord {
    const record: AuditLogRecord = {
      ...entry,
      id: randomUUID(),
      created_at: new Date().toISOString(),
    };
    const list = this.auditLogsByOrg.get(entry.org_id) ?? [];
    list.unshift(record);
    if (list.length > MAX_AUDIT_LOGS_PER_ORG) list.length = MAX_AUDIT_LOGS_PER_ORG;
    this.auditLogsByOrg.set(entry.org_id, list);
    return record;
  }

  listAuditLogs(orgId: string, limit = 50): AuditLogRecord[] {
    return (this.auditLogsByOrg.get(orgId) ?? []).slice(0, limit);
  }

  claimWebhookReplay(replayKey: string, ttlMs: number): boolean {
    const now = Date.now();
    for (const [k, exp] of this.webhookReplayKeys) {
      if (exp <= now) this.webhookReplayKeys.delete(k);
    }
    if (this.webhookReplayKeys.has(replayKey)) return false;
    this.webhookReplayKeys.set(replayKey, now + ttlMs);
    return true;
  }

  // Tenant-scoped incidents
  createIncident(
    data: Omit<IncidentRecord, 'id' | 'created_at' | 'updated_at' | 'resolved_at'> &
      Partial<Pick<IncidentRecord, 'id' | 'created_at' | 'updated_at' | 'resolved_at'>>,
  ): IncidentRecord {
    const now = new Date().toISOString();
    const record: IncidentRecord = {
      id: data.id ?? randomUUID(),
      org_id: data.org_id,
      project_id: data.project_id ?? null,
      created_by: data.created_by,
      source: data.source,
      title: data.title,
      severity: data.severity,
      service: data.service,
      environment: data.environment,
      status: data.status,
      description: data.description ?? '',
      stack_traces: data.stack_traces ?? [],
      raw_payload: data.raw_payload ?? {},
      external_event_id: data.external_event_id ?? null,
      created_at: data.created_at ?? now,
      updated_at: data.updated_at ?? now,
      resolved_at: data.resolved_at ?? null,
    };
    this.incidents.set(record.id, record);
    return record;
  }

  getIncident(id: string, orgId: string): IncidentRecord | undefined {
    const inc = this.incidents.get(id);
    if (!inc || inc.org_id !== orgId) return undefined;
    return inc;
  }

  listIncidents(orgId: string, limit = 50, offset = 0): { incidents: IncidentRecord[]; total: number } {
    const all = Array.from(this.incidents.values())
      .filter((i) => i.org_id === orgId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return {
      incidents: all.slice(offset, offset + limit),
      total: all.length,
    };
  }

  findByExternalEvent(orgId: string, source: string, externalEventId: string): IncidentRecord | undefined {
    if (!externalEventId) return undefined;
    for (const inc of this.incidents.values()) {
      if (inc.org_id === orgId && inc.source === source && inc.external_event_id === externalEventId) {
        return inc;
      }
    }
    return undefined;
  }

  /**
   * Centralized, validated state transition. Never allows bypassing VALID_TRANSITIONS.
   */
  updateIncidentStatus(id: string, orgId: string, nextStatus: string, options?: { allowSame?: boolean }): IncidentRecord | undefined {
    const inc = this.getIncident(id, orgId);
    if (!inc) return undefined;
    const current = inc.status as IncidentStatus;
    const target = nextStatus as IncidentStatus;
    if (options?.allowSame && current === target) {
      return inc;
    }
    if (!canTransitionIncidentStatus(current, target)) {
      throw new InvalidTransitionError(`Invalid incident status transition: ${current} -> ${target}`);
    }
    inc.status = target;
    inc.updated_at = new Date().toISOString();
    if (target === IncidentStatus.RESOLVED && !inc.resolved_at) {
      inc.resolved_at = inc.updated_at;
    }
    return inc;
  }

  /**
   * Explicit authorized reopen operation for RESOLVED/CLOSED/FAILED incidents.
   * Resets status to RECEIVED and clears resolved_at so a fresh investigation can run.
   */
  reopenIncident(id: string, orgId: string): IncidentRecord | undefined {
    const inc = this.getIncident(id, orgId);
    if (!inc) return undefined;
    const current = inc.status as IncidentStatus;
    if (!REOPENABLE_STATUSES.has(current)) {
      throw new InvalidTransitionError(`Cannot reopen incident in status '${current}'.`);
    }
    inc.status = IncidentStatus.RECEIVED;
    inc.resolved_at = null;
    inc.updated_at = new Date().toISOString();
    return inc;
  }

  addEvidence(record: EvidenceRecord): EvidenceRecord {
    const hash = record.content_hash ?? hashContent(record.content.trim());
    const dedupKey = `${record.org_id}:${record.incident_id}:${record.source_type}:${record.source_reference}:${hash}`;
    const list = this.evidenceByIncident.get(record.incident_id) ?? [];
    if (this.evidenceDedupKeys.has(dedupKey)) {
      const existing = list.find(
        (e) =>
          e.org_id === record.org_id &&
          e.source_type === record.source_type &&
          e.source_reference === record.source_reference &&
          (e.content_hash ?? hashContent(e.content.trim())) === hash,
      );
      if (existing) return existing;
    }
    const stored: EvidenceRecord = { ...record, content_hash: hash };
    this.evidenceDedupKeys.add(dedupKey);
    list.push(stored);
    this.evidenceByIncident.set(record.incident_id, list);
    this.recordUsage(record.org_id, {
      storage_bytes: Buffer.byteLength(record.content, 'utf8'),
      data_bytes_processed: Buffer.byteLength(record.content, 'utf8'),
    });
    return stored;
  }

  listEvidence(incidentId: string, orgId: string): EvidenceRecord[] {
    return (this.evidenceByIncident.get(incidentId) ?? []).filter((e) => e.org_id === orgId);
  }

  listAllOrgEvidence(orgId: string, limit = 100): EvidenceRecord[] {
    const out: EvidenceRecord[] = [];
    for (const list of this.evidenceByIncident.values()) {
      for (const e of list) {
        if (e.org_id === orgId) out.push(e);
      }
    }
    return out
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit);
  }

  addFinding(record: FindingRecord): FindingRecord {
    const dedupKey = record.dedup_key ?? hashContent(`${record.agent_name}:${record.finding_type}:${record.summary}`);
    const fullKey = `${record.org_id}:${record.incident_id}:${record.agent_name}:${dedupKey}`;
    const list = this.findingsByIncident.get(record.incident_id) ?? [];
    if (this.findingDedupKeys.has(fullKey)) {
      const existing = list.find(
        (f) => f.org_id === record.org_id && f.agent_name === record.agent_name && f.dedup_key === dedupKey,
      );
      if (existing) return existing;
    }
    const stored: FindingRecord = { ...record, dedup_key: dedupKey };
    this.findingDedupKeys.add(fullKey);
    list.push(stored);
    this.findingsByIncident.set(record.incident_id, list);
    return stored;
  }

  listFindings(incidentId: string, orgId: string): FindingRecord[] {
    return (this.findingsByIncident.get(incidentId) ?? []).filter((f) => f.org_id === orgId);
  }

  saveInvestigation(record: InvestigationRecord): InvestigationRecord {
    this.investigationsByIncident.set(record.incident_id, record);
    return record;
  }

  getInvestigation(incidentId: string, orgId: string): InvestigationRecord | undefined {
    const rec = this.investigationsByIncident.get(incidentId);
    if (!rec || rec.org_id !== orgId) return undefined;
    return rec;
  }

  createInvestigationJob(orgId: string, incidentId: string): InvestigationJobRecord {
    const now = new Date().toISOString();
    const job: InvestigationJobRecord = {
      id: `job_${randomUUID().slice(0, 10)}`,
      org_id: orgId,
      incident_id: incidentId,
      status: 'QUEUED',
      attempts: 0,
      locked_by: null,
      locked_until: null,
      last_error: null,
      created_at: now,
      updated_at: now,
      completed_at: null,
    };
    this.jobsById.set(job.id, job);
    return job;
  }

  updateInvestigationJob(jobId: string, patch: Partial<InvestigationJobRecord>): InvestigationJobRecord | undefined {
    const job = this.jobsById.get(jobId);
    if (!job) return undefined;
    Object.assign(job, patch, { updated_at: new Date().toISOString() });
    return job;
  }

  saveRCA(rca: RootCauseAnalysis): RootCauseAnalysis {
    this.rcaByIncident.set(rca.incident_id, rca);
    return rca;
  }

  getRCA(incidentId: string, orgId: string): RootCauseAnalysis | undefined {
    const rec = this.rcaByIncident.get(incidentId);
    if (!rec || rec.org_id !== orgId) return undefined;
    return rec;
  }

  listAllOrgRCAs(orgId: string): RootCauseAnalysis[] {
    return Array.from(this.rcaByIncident.values())
      .filter((r) => r.org_id === orgId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  addRemediation(proposal: RemediationProposal): RemediationProposal {
    if (proposal.execution_enabled) throw new Error('Remediation execution is disabled by design.');
    if (!proposal.requires_approval) throw new Error('Every remediation proposal requires human approval.');
    const existing = Array.from(this.remediationsById.values()).find(
      (item) => item.org_id === proposal.org_id && item.idempotency_key === proposal.idempotency_key,
    );
    if (existing) return existing;
    const list = this.remediationsByIncident.get(proposal.incident_id) ?? [];
    list.push(proposal);
    this.remediationsByIncident.set(proposal.incident_id, list);
    this.remediationsById.set(proposal.id, proposal);
    return proposal;
  }

  listRemediations(incidentId: string, orgId: string): RemediationProposal[] {
    return (this.remediationsByIncident.get(incidentId) ?? []).filter((p) => p.org_id === orgId);
  }

  listAllOrgRemediations(orgId: string): RemediationProposal[] {
    return Array.from(this.remediationsById.values())
      .filter((p) => p.org_id === orgId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  getRemediation(id: string, orgId: string): RemediationProposal | undefined {
    const p = this.remediationsById.get(id);
    if (!p || p.org_id !== orgId) return undefined;
    return p;
  }

  saveApproval(approval: ApprovalRecord): ApprovalRecord {
    const proposal = this.remediationsById.get(approval.remediation_id);
    if (!proposal || proposal.org_id !== approval.org_id) throw new Error('Approval proposal not found in organization.');
    if (!proposal.requires_approval) throw new Error('Approval cannot be recorded for a proposal without an approval requirement.');
    const existing = this.approvalsByRemediation.get(approval.remediation_id);
    if (existing) return existing;
    this.approvalsByRemediation.set(approval.remediation_id, approval);
    return approval;
  }

  getApprovalByRemediation(remediationId: string, orgId: string): ApprovalRecord | undefined {
    const a = this.approvalsByRemediation.get(remediationId);
    if (!a || a.org_id !== orgId) return undefined;
    return a;
  }

  saveApprovalToken(record: ApprovalTokenRecord): ApprovalTokenRecord {
    this.approvalTokensByJti.set(record.jti, record);
    return record;
  }

  consumeStoredApprovalToken(params: {
    jti: string;
    tokenHash: string;
    orgId: string;
    incidentId: string;
    remediationId: string;
    actorUid: string;
  }): { ok: true; record: ApprovalTokenRecord } | { ok: false; status: number; reason: string } {
    if (!params.actorUid || !params.actorUid.trim()) {
      return { ok: false, status: 403, reason: 'Authenticated actor identity is required to consume an approval token.' };
    }
    const rec = this.approvalTokensByJti.get(params.jti);
    if (!rec) return { ok: false, status: 404, reason: 'Approval token not found.' };
    if (rec.org_id !== params.orgId) return { ok: false, status: 403, reason: 'Approval token organization mismatch.' };
    if (rec.incident_id !== params.incidentId) {
      return { ok: false, status: 403, reason: 'Approval token incident mismatch.' };
    }
    if (rec.remediation_id !== params.remediationId) {
      return { ok: false, status: 403, reason: 'Approval token proposal mismatch.' };
    }
    if (rec.actor_uid !== params.actorUid) {
      return { ok: false, status: 403, reason: 'Approval token actor mismatch.' };
    }
    if (rec.token_hash !== params.tokenHash) {
      return { ok: false, status: 401, reason: 'Approval token hash mismatch.' };
    }
    if (rec.consumed_at) {
      return { ok: false, status: 409, reason: 'Approval token already consumed.' };
    }
    if (Date.now() > new Date(rec.expires_at).getTime()) {
      return { ok: false, status: 410, reason: 'Approval token expired.' };
    }
    rec.consumed_at = new Date().toISOString();
    rec.consumed_by_uid = params.actorUid;
    return { ok: true, record: rec };
  }

  listEvents(incidentId: string, orgId: string): IncidentEventRecord[] {
    return (this.eventsByIncident.get(incidentId) ?? []).filter((e) => e.org_id === orgId);
  }

  publishEvent(params: {
    org_id: string;
    incident_id: string;
    event_type: string;
    agent_name?: string | null;
    source?: string | null;
    payload?: Record<string, unknown>;
  }): IncidentEventRecord {
    const seq = (this.sequenceByIncident.get(params.incident_id) ?? 0) + 1;
    this.sequenceByIncident.set(params.incident_id, seq);
    const now = new Date().toISOString();
    const event: IncidentEventRecord = {
      id: randomUUID(),
      org_id: params.org_id,
      incident_id: params.incident_id,
      event_type: params.event_type,
      timestamp: now,
      created_at: now,
      agent_name: params.agent_name ?? null,
      source: params.source ?? null,
      payload: params.payload ?? {},
      sequence: seq,
    };
    const list = this.eventsByIncident.get(params.incident_id) ?? [];
    list.push(event);
    if (list.length > MAX_EVENTS_PER_INCIDENT) {
      list.splice(0, list.length - MAX_EVENTS_PER_INCIDENT);
    }
    this.eventsByIncident.set(params.incident_id, list);

    const subs = this.subscribers.get(params.incident_id);
    if (subs) {
      for (const listener of subs) {
        try {
          listener(event);
        } catch {
          // Subscriber errors must never disrupt investigations.
        }
      }
    }
    return event;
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

export const store = new MultiTenantStore();
