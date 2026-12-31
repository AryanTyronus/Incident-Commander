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
} from './types.ts';
import { store, type MultiTenantStore } from './store.ts';

export type ConsumeTokenResult =
  | { ok: true; record: ApprovalTokenRecord }
  | { ok: false; status: number; reason: string };

export type AcceptInvitationResult =
  | { ok: true; member: OrgMemberRecord; org: OrganizationRecord }
  | { ok: false; status: number; reason: string };

export interface IncidentRepository {
  readonly mode: 'postgres' | 'dev-memory';
  ping(): Promise<{ ok: boolean; latencyMs?: number; error?: string }>;
  close(): Promise<void>;

  // Organizations & Users
  ensureUserDefaultOrg(params: { uid: string; email: string; displayName: string; emailVerified?: boolean }): Promise<{
    org: OrganizationRecord;
    role: OrgRole;
  }>;
  getOrganization(orgId: string): Promise<OrganizationRecord | null>;
  updateOrganization(
    orgId: string,
    patch: { name?: string; retention_days?: number; plan?: PlanTier },
  ): Promise<OrganizationRecord | null>;
  getWebhookSecret(orgId: string): Promise<string | null>;
  rotateWebhookSecret(orgId: string): Promise<string | null>;
  getUserOrgs(uid: string): Promise<Array<{ org: OrganizationRecord; role: OrgRole }>>;

  // Members & Invitations
  getMember(orgId: string, userId: string): Promise<OrgMemberRecord | null>;
  listMembers(orgId: string): Promise<OrgMemberRecord[]>;
  updateMemberRole(orgId: string, userId: string, role: OrgRole): Promise<OrgMemberRecord | null>;
  removeMember(orgId: string, userId: string): Promise<boolean>;

  createInvitation(params: {
    orgId: string;
    email: string;
    displayName: string;
    role: Exclude<OrgRole, 'OWNER'>;
    invitedBy: string;
    ttlHours?: number;
  }): Promise<{ invitation: Omit<InvitationRecord, 'token_hash'>; rawToken: string }>;
  listInvitations(orgId: string): Promise<Array<Omit<InvitationRecord, 'token_hash'>>>;
  revokeInvitation(orgId: string, invitationId: string): Promise<boolean>;
  acceptInvitation(params: {
    rawToken: string;
    userUid: string;
    userEmail: string;
    displayName: string;
  }): Promise<AcceptInvitationResult>;

  // Projects
  createProject(data: Omit<ProjectRecord, 'id' | 'created_at' | 'updated_at'>): Promise<ProjectRecord>;
  listProjects(orgId: string): Promise<ProjectRecord[]>;

  // API Keys
  saveApiKey(record: ApiKeyRecord): Promise<void>;
  lookupApiKey(rawKey: string): Promise<ApiKeyRecord | null>;
  listApiKeys(orgId: string): Promise<Array<Omit<ApiKeyRecord, 'key_hash'>>>;
  revokeApiKey(orgId: string, keyId: string): Promise<boolean>;

  // Integrations
  upsertIntegration(record: IntegrationRecord, rawSecret?: string): Promise<IntegrationRecord>;
  getIntegration(orgId: string, provider: IntegrationProvider): Promise<IntegrationRecord | null>;
  getIntegrationSecret(orgId: string, provider: IntegrationProvider): Promise<string | null>;
  listIntegrations(orgId: string): Promise<IntegrationRecord[]>;

  // Usage, Audit, Webhook Replay
  getUsage(orgId: string, period?: string): Promise<UsageLedgerRecord>;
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
  ): Promise<UsageLedgerRecord>;
  logAudit(entry: Omit<AuditLogRecord, 'id' | 'created_at'>): Promise<AuditLogRecord>;
  listAuditLogs(orgId: string, limit?: number): Promise<AuditLogRecord[]>;
  claimWebhookReplay(replayKey: string, orgId: string | null, provider: string, ttlMs: number): Promise<boolean>;

  // Incidents
  createIncident(
    data: Omit<IncidentRecord, 'id' | 'created_at' | 'updated_at' | 'resolved_at'> &
      Partial<Pick<IncidentRecord, 'id' | 'created_at' | 'updated_at' | 'resolved_at'>>,
  ): Promise<IncidentRecord>;
  getIncident(id: string, orgId: string): Promise<IncidentRecord | null>;
  listIncidents(orgId: string, limit?: number, offset?: number): Promise<{ incidents: IncidentRecord[]; total: number }>;
  findByExternalEvent(orgId: string, source: string, externalEventId: string): Promise<IncidentRecord | null>;
  updateIncidentStatus(
    id: string,
    orgId: string,
    nextStatus: string,
    options?: { allowSame?: boolean },
  ): Promise<IncidentRecord | null>;
  reopenIncident(id: string, orgId: string): Promise<IncidentRecord | null>;

  // Evidence & Findings
  addEvidence(record: EvidenceRecord): Promise<{ record: EvidenceRecord; inserted: boolean }>;
  listEvidence(incidentId: string, orgId: string): Promise<EvidenceRecord[]>;
  listAllOrgEvidence(orgId: string, limit?: number): Promise<EvidenceRecord[]>;

  addFinding(record: FindingRecord): Promise<FindingRecord>;
  listFindings(incidentId: string, orgId: string): Promise<FindingRecord[]>;

  // Investigations & Jobs
  saveInvestigation(record: InvestigationRecord): Promise<InvestigationRecord>;
  getInvestigation(incidentId: string, orgId: string): Promise<InvestigationRecord | null>;
  createInvestigationJob(orgId: string, incidentId: string): Promise<InvestigationJobRecord>;
  updateInvestigationJob(
    jobId: string,
    patch: Partial<InvestigationJobRecord>,
  ): Promise<InvestigationJobRecord | null>;

  // RCA, Remediations, Approvals, Tokens
  runWithIncidentAnalysisLock<T>(orgId: string, incidentId: string, operation: () => Promise<T>): Promise<T>;
  saveRCA(rca: RootCauseAnalysis): Promise<RootCauseAnalysis>;
  getRCA(incidentId: string, orgId: string): Promise<RootCauseAnalysis | null>;
  listAllOrgRCAs(orgId: string): Promise<RootCauseAnalysis[]>;

  addRemediation(proposal: RemediationProposal): Promise<RemediationProposal>;
  listRemediations(incidentId: string, orgId: string): Promise<RemediationProposal[]>;
  listAllOrgRemediations(orgId: string): Promise<RemediationProposal[]>;
  getRemediation(id: string, orgId: string): Promise<RemediationProposal | null>;
  updateRemediationStatus(id: string, orgId: string, status: RemediationStatus): Promise<void>;

  saveApproval(approval: ApprovalRecord): Promise<ApprovalRecord>;
  getApprovalByRemediation(remediationId: string, orgId: string): Promise<ApprovalRecord | null>;
  decideApproval(params: {
    orgId: string;
    remediationId: string;
    status: Exclude<ApprovalStatus, 'PENDING'>;
    remediationStatus: RemediationStatus;
    approvedBy: string;
    approvedByUid: string;
    decisionReason: string | null;
    tokenRecord?: ApprovalTokenRecord;
  }): Promise<{ ok: true; approval: ApprovalRecord } | { ok: false; status: number; reason: string }>;

  saveApprovalToken(record: ApprovalTokenRecord): Promise<ApprovalTokenRecord>;
  consumeApprovalToken(params: {
    jti: string;
    tokenHash: string;
    orgId: string;
    incidentId: string;
    remediationId: string;
    actorUid: string;
  }): Promise<ConsumeTokenResult>;

  // Events & local subscriptions
  publishEvent(params: {
    org_id: string;
    incident_id: string;
    event_type: string;
    agent_name?: string | null;
    source?: string | null;
    payload?: Record<string, unknown>;
  }): Promise<IncidentEventRecord>;
  listEvents(incidentId: string, orgId: string): Promise<IncidentEventRecord[]>;
  subscribe(incidentId: string, listener: (event: IncidentEventRecord) => void): () => void;
}

export class MemoryRepository implements IncidentRepository {
  readonly mode = 'dev-memory' as const;
  private readonly mem: MultiTenantStore;

  constructor(backingStore: MultiTenantStore = store) {
    this.mem = backingStore;
  }

  async ping(): Promise<{ ok: boolean; error?: string }> {
    return { ok: false, error: 'Running explicit development in-memory store (no PostgreSQL configured)' };
  }

  async close(): Promise<void> {
    // No external handles to close.
  }

  async ensureUserDefaultOrg(params: { uid: string; email: string; displayName: string; emailVerified?: boolean }) {
    return this.mem.ensureUserDefaultOrg(params);
  }

  async getOrganization(orgId: string) {
    return this.mem.orgs.get(orgId) ?? null;
  }

  async updateOrganization(orgId: string, patch: { name?: string; retention_days?: number; plan?: PlanTier }) {
    return this.mem.updateOrg(orgId, patch) ?? null;
  }

  async getWebhookSecret(orgId: string) {
    return this.mem.webhookSecrets.get(orgId) ?? null;
  }

  async rotateWebhookSecret(orgId: string) {
    return this.mem.rotateWebhookSecret(orgId);
  }

  async getUserOrgs(uid: string) {
    return this.mem.getUserOrgs(uid);
  }

  async getMember(orgId: string, userId: string) {
    return this.mem.getMember(orgId, userId) ?? null;
  }

  async listMembers(orgId: string) {
    return this.mem.listMembers(orgId);
  }

  async updateMemberRole(orgId: string, userId: string, role: OrgRole) {
    return this.mem.updateMemberRole(orgId, userId, role) ?? null;
  }

  async removeMember(orgId: string, userId: string) {
    return this.mem.removeMember(orgId, userId);
  }

  async createInvitation(params: {
    orgId: string;
    email: string;
    displayName: string;
    role: Exclude<OrgRole, 'OWNER'>;
    invitedBy: string;
    ttlHours?: number;
  }) {
    return this.mem.createInvitation(params);
  }

  async listInvitations(orgId: string) {
    return this.mem.listInvitations(orgId);
  }

  async revokeInvitation(orgId: string, invitationId: string) {
    return this.mem.revokeInvitation(orgId, invitationId);
  }

  async acceptInvitation(params: {
    rawToken: string;
    userUid: string;
    userEmail: string;
    displayName: string;
  }) {
    return this.mem.acceptInvitation(params);
  }

  async createProject(data: Omit<ProjectRecord, 'id' | 'created_at' | 'updated_at'>) {
    return this.mem.createProject(data);
  }

  async listProjects(orgId: string) {
    return this.mem.listProjects(orgId);
  }

  async saveApiKey(record: ApiKeyRecord) {
    this.mem.saveApiKey(record);
  }

  async lookupApiKey(rawKey: string) {
    return this.mem.lookupApiKey(rawKey) ?? null;
  }

  async listApiKeys(orgId: string) {
    return this.mem.listApiKeys(orgId);
  }

  async revokeApiKey(orgId: string, keyId: string) {
    return this.mem.revokeApiKey(orgId, keyId);
  }

  async upsertIntegration(record: IntegrationRecord, rawSecret?: string) {
    return this.mem.upsertIntegration(record, rawSecret);
  }

  async getIntegration(orgId: string, provider: IntegrationProvider) {
    return this.mem.getIntegration(orgId, provider) ?? null;
  }

  async getIntegrationSecret(orgId: string, provider: IntegrationProvider) {
    return this.mem.getIntegrationSecret(orgId, provider) ?? null;
  }

  async listIntegrations(orgId: string) {
    return this.mem.listIntegrations(orgId);
  }

  async getUsage(orgId: string, period?: string) {
    return this.mem.getUsage(orgId, period);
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
  ) {
    return this.mem.recordUsage(orgId, delta);
  }

  async logAudit(entry: Omit<AuditLogRecord, 'id' | 'created_at'>) {
    return this.mem.logAudit(entry);
  }

  async listAuditLogs(orgId: string, limit = 50) {
    return this.mem.listAuditLogs(orgId, limit);
  }

  async claimWebhookReplay(replayKey: string, _orgId: string | null, _provider: string, ttlMs: number) {
    return this.mem.claimWebhookReplay(replayKey, ttlMs);
  }

  async createIncident(
    data: Omit<IncidentRecord, 'id' | 'created_at' | 'updated_at' | 'resolved_at'> &
      Partial<Pick<IncidentRecord, 'id' | 'created_at' | 'updated_at' | 'resolved_at'>>,
  ) {
    return this.mem.createIncident(data);
  }

  async getIncident(id: string, orgId: string) {
    return this.mem.getIncident(id, orgId) ?? null;
  }

  async listIncidents(orgId: string, limit = 50, offset = 0) {
    return this.mem.listIncidents(orgId, limit, offset);
  }

  async findByExternalEvent(orgId: string, source: string, externalEventId: string) {
    return this.mem.findByExternalEvent(orgId, source, externalEventId) ?? null;
  }

  async updateIncidentStatus(id: string, orgId: string, nextStatus: string, options?: { allowSame?: boolean }) {
    return this.mem.updateIncidentStatus(id, orgId, nextStatus, options) ?? null;
  }

  async reopenIncident(id: string, orgId: string) {
    return this.mem.reopenIncident(id, orgId) ?? null;
  }

  async addEvidence(record: EvidenceRecord) {
    const before = this.mem.listEvidence(record.incident_id, record.org_id).length;
    const stored = this.mem.addEvidence(record);
    const after = this.mem.listEvidence(record.incident_id, record.org_id).length;
    return { record: stored, inserted: after > before };
  }

  async listEvidence(incidentId: string, orgId: string) {
    return this.mem.listEvidence(incidentId, orgId);
  }

  async listAllOrgEvidence(orgId: string, limit = 100) {
    return this.mem.listAllOrgEvidence(orgId, limit);
  }

  async addFinding(record: FindingRecord) {
    return this.mem.addFinding(record);
  }

  async listFindings(incidentId: string, orgId: string) {
    return this.mem.listFindings(incidentId, orgId);
  }

  async saveInvestigation(record: InvestigationRecord) {
    return this.mem.saveInvestigation(record);
  }

  async getInvestigation(incidentId: string, orgId: string) {
    return this.mem.getInvestigation(incidentId, orgId) ?? null;
  }

  async createInvestigationJob(orgId: string, incidentId: string) {
    return this.mem.createInvestigationJob(orgId, incidentId);
  }

  async updateInvestigationJob(jobId: string, patch: Partial<InvestigationJobRecord>) {
    return this.mem.updateInvestigationJob(jobId, patch) ?? null;
  }

  async saveRCA(rca: RootCauseAnalysis) {
    return this.mem.saveRCA(rca);
  }

  async runWithIncidentAnalysisLock<T>(_orgId: string, _incidentId: string, operation: () => Promise<T>): Promise<T> {
    // Memory mode has one process and analyzeIncident coalesces same-process
    // calls. PostgreSQL provides the cross-process lock in production.
    return operation();
  }

  async getRCA(incidentId: string, orgId: string) {
    return this.mem.getRCA(incidentId, orgId) ?? null;
  }

  async listAllOrgRCAs(orgId: string) {
    return this.mem.listAllOrgRCAs(orgId);
  }

  async addRemediation(proposal: RemediationProposal) {
    return this.mem.addRemediation(proposal);
  }

  async listRemediations(incidentId: string, orgId: string) {
    return this.mem.listRemediations(incidentId, orgId);
  }

  async listAllOrgRemediations(orgId: string) {
    return this.mem.listAllOrgRemediations(orgId);
  }

  async getRemediation(id: string, orgId: string) {
    return this.mem.getRemediation(id, orgId) ?? null;
  }

  async updateRemediationStatus(id: string, orgId: string, status: RemediationStatus) {
    const p = this.mem.getRemediation(id, orgId);
    if (p) p.status = status;
  }

  async saveApproval(approval: ApprovalRecord) {
    return this.mem.saveApproval(approval);
  }

  async getApprovalByRemediation(remediationId: string, orgId: string) {
    return this.mem.getApprovalByRemediation(remediationId, orgId) ?? null;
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
  }) {
    const proposal = this.mem.getRemediation(params.remediationId, params.orgId);
    const approval = this.mem.getApprovalByRemediation(params.remediationId, params.orgId);
    if (!proposal || !approval) {
      return { ok: false as const, status: 404, reason: 'Approval not found.' };
    }
    if (!proposal.requires_approval) {
      return { ok: false as const, status: 403, reason: 'This proposal does not require approval.' };
    }
    if (params.status === 'APPROVED' && proposal.safety_status === 'BLOCKED') {
      return { ok: false as const, status: 403, reason: 'Blocked remediation proposals cannot be approved.' };
    }
    if (approval.status !== 'PENDING') {
      return { ok: false as const, status: 409, reason: `Approval already decided: ${approval.status}` };
    }
    const now = new Date().toISOString();
    if (params.tokenRecord) {
      this.mem.saveApprovalToken(params.tokenRecord);
      approval.approval_token_id = params.tokenRecord.jti;
      approval.approval_token_expires_at = params.tokenRecord.expires_at;
    }
    approval.status = params.status;
    approval.approved_by = params.approvedBy;
    approval.approved_by_uid = params.approvedByUid;
    approval.decision_reason = params.decisionReason;
    approval.decided_at = now;
    proposal.status = params.remediationStatus;
    return { ok: true as const, approval };
  }

  async saveApprovalToken(record: ApprovalTokenRecord) {
    return this.mem.saveApprovalToken(record);
  }

  async consumeApprovalToken(params: {
    jti: string;
    tokenHash: string;
    orgId: string;
    incidentId: string;
    remediationId: string;
    actorUid: string;
  }) {
    return this.mem.consumeStoredApprovalToken(params);
  }

  async publishEvent(params: {
    org_id: string;
    incident_id: string;
    event_type: string;
    agent_name?: string | null;
    source?: string | null;
    payload?: Record<string, unknown>;
  }) {
    return this.mem.publishEvent(params);
  }

  async listEvents(incidentId: string, orgId: string) {
    return this.mem.listEvents(incidentId, orgId);
  }

  subscribe(incidentId: string, listener: (event: IncidentEventRecord) => void) {
    return this.mem.subscribe(incidentId, listener);
  }
}

let activeRepository: IncidentRepository = new MemoryRepository(store);

export function getRepository(): IncidentRepository {
  return activeRepository;
}

export function setRepository(repo: IncidentRepository): void {
  activeRepository = repo;
}
