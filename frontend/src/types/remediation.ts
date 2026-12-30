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
  commands: string[];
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
