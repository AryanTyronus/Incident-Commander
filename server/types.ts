export const IncidentSource = {
  PAGERDUTY: 'PAGERDUTY',
  SENTRY: 'SENTRY',
  GITHUB: 'GITHUB',
  DATADOG: 'DATADOG',
  MANUAL: 'MANUAL',
  RAW: 'RAW',
} as const;
export type IncidentSource = (typeof IncidentSource)[keyof typeof IncidentSource];

export const IncidentSeverity = {
  SEV1: 'SEV1',
  SEV2: 'SEV2',
  SEV3: 'SEV3',
  SEV4: 'SEV4',
} as const;
export type IncidentSeverity = (typeof IncidentSeverity)[keyof typeof IncidentSeverity];

export const IncidentEnvironment = {
  PRODUCTION: 'production',
  STAGING: 'staging',
  DEVELOPMENT: 'development',
} as const;
export type IncidentEnvironment = (typeof IncidentEnvironment)[keyof typeof IncidentEnvironment];

export const IncidentStatus = {
  RECEIVED: 'RECEIVED',
  TRIAGING: 'TRIAGING',
  INVESTIGATING: 'INVESTIGATING',
  SYNTHESIZING: 'SYNTHESIZING',
  AWAITING_APPROVAL: 'AWAITING_APPROVAL',
  RESOLVED: 'RESOLVED',
  CLOSED: 'CLOSED',
  FAILED: 'FAILED',
} as const;
export type IncidentStatus = (typeof IncidentStatus)[keyof typeof IncidentStatus];

/**
 * Centralized incident state machine.
 * - RESOLVED and CLOSED cannot silently transition back to INVESTIGATING; use explicit
 *   authorized reopen endpoint (transition to RECEIVED / TRIAGING with audit log).
 * - RECEIVED cannot jump directly to AWAITING_APPROVAL without investigation/synthesis.
 */
export const VALID_TRANSITIONS: Record<IncidentStatus, Set<IncidentStatus>> = {
  RECEIVED: new Set([IncidentStatus.TRIAGING, IncidentStatus.INVESTIGATING, IncidentStatus.CLOSED]),
  TRIAGING: new Set([IncidentStatus.INVESTIGATING, IncidentStatus.FAILED, IncidentStatus.CLOSED]),
  INVESTIGATING: new Set([
    IncidentStatus.SYNTHESIZING,
    IncidentStatus.FAILED,
  ]),
  SYNTHESIZING: new Set([IncidentStatus.AWAITING_APPROVAL, IncidentStatus.FAILED]),
  AWAITING_APPROVAL: new Set([IncidentStatus.RESOLVED, IncidentStatus.FAILED, IncidentStatus.CLOSED]),
  RESOLVED: new Set([IncidentStatus.CLOSED]),
  CLOSED: new Set(),
  FAILED: new Set([IncidentStatus.CLOSED]),
};

export const REOPENABLE_STATUSES = new Set<IncidentStatus>([
  IncidentStatus.RESOLVED,
  IncidentStatus.CLOSED,
  IncidentStatus.FAILED,
]);

export function canTransitionIncidentStatus(from: IncidentStatus, to: IncidentStatus): boolean {
  const allowed = VALID_TRANSITIONS[from];
  return Boolean(allowed && allowed.has(to));
}

export class InvalidTransitionError extends Error {
  readonly status = 409;
  readonly code = 'INVALID_STATE_TRANSITION';
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTransitionError';
  }
}

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const InvestigationStage = {
  NOT_STARTED: 'NOT_STARTED',
  PLANNING: 'PLANNING',
  EXECUTING: 'EXECUTING',
  AGGREGATING: 'AGGREGATING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
} as const;
export type InvestigationStage = (typeof InvestigationStage)[keyof typeof InvestigationStage];

export const ACTIVE_STAGES = new Set<string>([
  InvestigationStage.PLANNING,
  InvestigationStage.EXECUTING,
  InvestigationStage.AGGREGATING,
]);

export const AgentRunStatus = {
  PENDING: 'PENDING',
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
} as const;
export type AgentRunStatus = (typeof AgentRunStatus)[keyof typeof AgentRunStatus];

export const SourceType = {
  LOG: 'LOG',
  GIT_COMMIT: 'GIT_COMMIT',
  GIT_DIFF: 'GIT_DIFF',
  STACK_TRACE: 'STACK_TRACE',
  RUNBOOK: 'RUNBOOK',
  POSTMORTEM: 'POSTMORTEM',
} as const;
export type SourceType = (typeof SourceType)[keyof typeof SourceType];

export const FindingType = {
  ERROR_BURST: 'ERROR_BURST',
  LOG_ANOMALY: 'LOG_ANOMALY',
  CANDIDATE_CHANGE: 'CANDIDATE_CHANGE',
  RUNBOOK_MATCH: 'RUNBOOK_MATCH',
  GENERAL: 'GENERAL',
} as const;
export type FindingType = (typeof FindingType)[keyof typeof FindingType];

export const RemediationType = {
  ROLLBACK: 'ROLLBACK',
  PATCH: 'PATCH',
  INVESTIGATION: 'INVESTIGATION',
} as const;
export type RemediationType = (typeof RemediationType)[keyof typeof RemediationType];

export const RemediationStatus = {
  PROPOSED: 'PROPOSED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  BLOCKED: 'BLOCKED',
} as const;
export type RemediationStatus = (typeof RemediationStatus)[keyof typeof RemediationStatus];

export const RemediationRisk = {
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  CRITICAL: 'CRITICAL',
} as const;
export type RemediationRisk = (typeof RemediationRisk)[keyof typeof RemediationRisk];

export const ApprovalStatus = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
} as const;
export type ApprovalStatus = (typeof ApprovalStatus)[keyof typeof ApprovalStatus];

export const ConfidenceBand = {
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  VERY_HIGH: 'VERY_HIGH',
} as const;
export type ConfidenceBand = (typeof ConfidenceBand)[keyof typeof ConfidenceBand];

export const OrgRole = {
  OWNER: 'OWNER',
  ADMIN: 'ADMIN',
  ENGINEER: 'ENGINEER',
  VIEWER: 'VIEWER',
} as const;
export type OrgRole = (typeof OrgRole)[keyof typeof OrgRole];

export const PlanTier = {
  FREE: 'FREE',
  PRO: 'PRO',
  TEAM: 'TEAM',
  ENTERPRISE: 'ENTERPRISE',
} as const;
export type PlanTier = (typeof PlanTier)[keyof typeof PlanTier];

export const IntegrationProvider = {
  GITHUB: 'github',
  GITLAB: 'gitlab',
  SENTRY: 'sentry',
  DATADOG: 'datadog',
  SLACK: 'slack',
  PAGERDUTY: 'pagerduty',
} as const;
export type IntegrationProvider = (typeof IntegrationProvider)[keyof typeof IntegrationProvider];

export type IntegrationStatus =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'PENDING_CONFIG'
  | 'NOT_CONFIGURED'
  | 'VERIFICATION_REQUIRED'
  | 'ERROR';

export function computeConfidenceBand(score: number): ConfidenceBand {
  if (score < 0.4) return ConfidenceBand.LOW;
  if (score < 0.7) return ConfidenceBand.MEDIUM;
  if (score < 0.9) return ConfidenceBand.HIGH;
  return ConfidenceBand.VERY_HIGH;
}

export interface AuthContext {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  orgId: string;
  role: OrgRole;
  authType: 'firebase' | 'api_key';
}

export interface OrganizationRecord {
  id: string;
  name: string;
  slug: string;
  owner_id: string;
  plan: PlanTier;
  retention_days: number;
  webhook_secret_last4: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrgMemberRecord {
  user_id: string;
  org_id: string;
  email: string;
  display_name: string;
  role: OrgRole;
  created_at: string;
  updated_at: string;
}

export interface InvitationRecord {
  id: string;
  org_id: string;
  email: string;
  display_name: string;
  role: Exclude<OrgRole, 'OWNER'>;
  token_hash: string;
  invited_by: string;
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
  expires_at: string;
  accepted_by: string | null;
  accepted_at: string | null;
  created_at: string;
}

export interface ProjectRecord {
  id: string;
  org_id: string;
  name: string;
  service_name: string;
  environment: 'production' | 'staging' | 'development';
  repo_url: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ApiKeyRecord {
  id: string;
  org_id: string;
  label: string;
  prefix: string;
  key_hash: string;
  role: Exclude<OrgRole, 'OWNER'>;
  created_by: string;
  created_at: string;
  last_used_at: string | null;
  expires_at?: string | null;
  revoked_at: string | null;
}

export interface IntegrationRecord {
  provider: IntegrationProvider;
  org_id: string;
  status: IntegrationStatus;
  target: string;
  has_secret: boolean;
  secret_last4: string | null;
  last_checked_at: string | null;
  last_error: string | null;
  updated_by: string;
  updated_at: string;
}

export interface UsageLedgerRecord {
  org_id: string;
  period: string;
  investigations_run: number;
  inference_tokens: number;
  tool_calls: number;
  search_requests: number;
  data_bytes_processed: number;
  storage_bytes: number;
  updated_at: string;
}

export interface AuditLogRecord {
  id: string;
  org_id: string;
  actor_uid: string;
  actor_email: string;
  action: string;
  resource_type: string;
  resource_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface ContradictionRecord {
  evidence_a_id: string;
  evidence_b_id: string;
  description: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  impact_on_confidence: number;
}

export interface IncidentRecord {
  id: string;
  org_id: string;
  project_id: string | null;
  created_by: string;
  source: string;
  title: string;
  severity: string;
  service: string;
  environment: string;
  status: string;
  description: string;
  stack_traces: string[];
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  raw_payload: Record<string, unknown>;
  external_event_id?: string | null;
}

export interface EvidenceRecord {
  id: string;
  org_id: string;
  incident_id: string;
  source_type: string;
  source_reference: string;
  content: string;
  content_hash?: string;
  timestamp: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface FindingRecord {
  id: string;
  org_id: string;
  incident_id: string;
  agent_name: string;
  finding_type: string;
  summary: string;
  dedup_key?: string;
  confidence: number;
  evidence_ids: string[];
  created_at: string;
  metadata: Record<string, unknown>;
}

export interface AgentRunRecord {
  id: string;
  incident_id: string;
  agent_name: string;
  status: AgentRunStatus;
  started_at: string | null;
  completed_at: string | null;
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
  error: string | null;
}

export interface InvestigationState {
  incident_id: string;
  status: InvestigationStage;
  current_stage: InvestigationStage;
  active_runs: AgentRunRecord[];
  completed_runs: AgentRunRecord[];
  failed_runs: AgentRunRecord[];
  findings: Record<string, unknown>[];
  errors: string[];
  started_at: string | null;
  completed_at: string | null;
  timeline?: InvestigationTimeline;
}

export interface DeploymentTimelineEntry {
  deployment_id: string | null;
  version: string | null;
  started_at: string | null;
  completed_at: string | null;
  evidence_ids: string[];
  subsequent_to_first_error: boolean;
}

export interface InvestigationTimeline {
  deployments: DeploymentTimelineEntry[];
  first_error_at: string | null;
  first_error_evidence_ids: string[];
  first_error_spike_at: string | null;
  investigation_started_at: string | null;
  relevant_subsequent_deployments: DeploymentTimelineEntry[];
  deployment_to_first_error_gap_seconds: number | null;
  deployment_to_first_error_gap_display: string;
}

export interface InvestigationRecord {
  id: string;
  org_id: string;
  incident_id: string;
  stage: string;
  state: InvestigationState;
  created_at: string;
  updated_at: string;
}

export interface InvestigationJobRecord {
  id: string;
  org_id: string;
  incident_id: string;
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  attempts: number;
  locked_by: string | null;
  locked_until: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface RootCauseHypothesis {
  id: string;
  title: string;
  explanation: string;
  confidence: number;
  confidence_reasoning: string;
  supporting_evidence_ids: string[];
  contradicting_evidence_ids: string[];
  contributing_factors: string[];
  relevant_git_commit_shas: string[];
  relevant_deployment_ids: string[];
  relevant_time_window: { start: string | null; end: string | null };
  assessment: 'SUPPORTED_CANDIDATE' | 'INSUFFICIENT_EVIDENCE';
  created_at: string;
}

export interface RuledOutHypothesis {
  id: string;
  description: string;
  evidence_evaluated_ids: string[];
  reason_for_exclusion: string;
  contradicting_evidence_ids: string[];
  exclusion_confidence: number | null;
  assessment: 'DISPROVEN' | 'UNLIKELY';
}

export interface ConfidenceBreakdown {
  support: number;
  temporal: number;
  correlation: number;
  documentation: number;
  contradiction_penalty: number;
  missing_data_penalty: number;
}

export interface RootCauseAnalysis {
  id: string;
  org_id: string;
  incident_id: string;
  primary_hypothesis: RootCauseHypothesis;
  alternative_hypotheses: RootCauseHypothesis[];
  ruled_out_hypotheses: RuledOutHypothesis[];
  hypothesis_assessment_note: string;
  narrative_summary: string;
  timeline: InvestigationTimeline;
  confidence: number;
  confidence_band: string;
  confidence_breakdown: ConfidenceBreakdown;
  contradictions: ContradictionRecord[];
  supporting_evidence_ids: string[];
  contradicting_evidence_ids: string[];
  observed_facts: string[];
  inferred_facts: string[];
  uncertainties: string[];
  created_at: string;
}

export interface RemediationProposal {
  id: string;
  org_id: string;
  incident_id: string;
  rca_id: string;
  type: RemediationType;
  risk_level: RemediationRisk;
  safety_status: 'ALLOWED_FOR_REVIEW' | 'BLOCKED';
  safety_reasons: string[];
  title: string;
  description: string;
  rationale: string;
  expected_effect: string;
  risks: string[];
  prerequisites: string[];
  preconditions: string[];
  commands: string[];
  idempotency_key: string;
  reversibility: 'REVERSIBLE' | 'IRREVERSIBLE' | 'UNKNOWN';
  snapshot_requirements: Array<{
    type: string;
    required: boolean;
    status: 'AVAILABLE' | 'UNAVAILABLE' | 'NOT_REQUIRED';
    reference: string | null;
  }>;
  strategy_assessment: {
    preferred: 'ROLLBACK' | 'ROLL_FORWARD' | 'INVESTIGATE';
    rationale: string;
    incident_severity: string;
    severity_consideration: string;
    suspected_cause: string;
    deployment_history_available: boolean;
    known_good_previous_state_available: boolean;
    compatibility_risk: string;
    database_migration_impact: string;
    rollback_impact: string;
    roll_forward_impact: string;
    rollback_considerations: string[];
    roll_forward_considerations: string[];
  };
  verification: {
    commands: string[];
    expected_result: string;
    unavailable_context: string[];
  };
  required_approval_level: 'ENGINEER' | 'ADMIN' | 'OWNER';
  patch_summary: string;
  evidence_ids: string[];
  requires_approval: boolean;
  execution_enabled: boolean;
  status: RemediationStatus;
  created_at: string;
}

export interface ApprovalRecord {
  id: string;
  org_id: string;
  remediation_id: string;
  incident_id: string;
  status: ApprovalStatus;
  approved_by: string | null;
  approved_by_uid: string | null;
  decision_reason?: string | null;
  approval_token_id: string | null;
  approval_token_expires_at: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface ApprovalTokenRecord {
  jti: string;
  org_id: string;
  incident_id: string;
  remediation_id: string;
  actor_uid: string;
  token_hash: string;
  expires_at: string;
  consumed_at: string | null;
  consumed_by_uid?: string | null;
  created_at: string;
}

export interface IncidentEventRecord {
  id: string;
  org_id: string;
  incident_id: string;
  event_type: string;
  timestamp: string;
  created_at: string;
  agent_name: string | null;
  source: string | null;
  payload: Record<string, unknown>;
  sequence: number;
}
