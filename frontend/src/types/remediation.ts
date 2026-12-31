export interface RemediationProposal {
  id: string;
  org_id?: string;
  incident_id?: string;
  rca_id?: string;
  type: string;
  risk_level?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  safety_status?: 'ALLOWED_FOR_REVIEW' | 'BLOCKED';
  safety_reasons?: string[];
  title: string;
  description: string;
  rationale: string;
  expected_effect: string;
  risks: string[];
  prerequisites: string[];
  preconditions?: string[];
  commands: string[];
  idempotency_key?: string;
  reversibility?: 'REVERSIBLE' | 'IRREVERSIBLE' | 'UNKNOWN';
  snapshot_requirements?: Array<{
    type: string;
    required: boolean;
    status: 'AVAILABLE' | 'UNAVAILABLE' | 'NOT_REQUIRED';
    reference: string | null;
  }>;
  strategy_assessment?: {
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
  verification?: { commands: string[]; expected_result: string; unavailable_context: string[] };
  required_approval_level?: 'ENGINEER' | 'ADMIN' | 'OWNER';
  patch_summary: string;
  evidence_ids?: string[];
  status: string;
  requires_approval: boolean;
  execution_enabled?: boolean;
  created_at: string;
  approval?: Approval | null;
  incident_title?: string;
}

export interface Approval {
  id: string;
  status: string;
  approved_by: string | null;
  approved_by_uid?: string | null;
  decision_reason?: string | null;
  approval_token_id?: string | null;
  approval_token_expires_at?: string | null;
  decided_at: string | null;
  created_at: string;
}
