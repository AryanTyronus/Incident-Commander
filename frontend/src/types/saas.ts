export type OrgRole = 'OWNER' | 'ADMIN' | 'ENGINEER' | 'VIEWER';
export type PlanTier = 'FREE' | 'PRO' | 'TEAM' | 'ENTERPRISE';
export type IntegrationProvider = 'github' | 'gitlab' | 'sentry' | 'datadog' | 'slack' | 'pagerduty';

export interface Organization {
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

export interface OrgMember {
  user_id: string;
  org_id: string;
  email: string;
  display_name: string;
  role: OrgRole;
  created_at: string;
  updated_at: string;
}

export interface Project {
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

export interface ApiKeyInfo {
  id: string;
  org_id: string;
  label: string;
  prefix: string;
  role: OrgRole;
  created_by: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface IntegrationInfo {
  provider: IntegrationProvider;
  org_id: string;
  status: 'CONNECTED' | 'DISCONNECTED' | 'PENDING_CONFIG' | 'NOT_CONFIGURED' | 'VERIFICATION_REQUIRED' | 'ERROR';
  target: string;
  has_secret: boolean;
  secret_last4: string | null;
  last_checked_at: string | null;
  last_error: string | null;
  updated_by: string;
  updated_at: string;
}

export interface InvitationInfo {
  id: string;
  org_id: string;
  email: string;
  role: OrgRole;
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
  invited_by_uid: string;
  invited_by_email: string;
  expires_at: string;
  accepted_at: string | null;
  accepted_by_uid: string | null;
  created_at: string;
}

export interface BillingStatus {
  provider: string;
  configured: boolean;
  checkout_available: boolean;
  portal_available: boolean;
  webhook_configured: boolean;
  message: string;
}

export interface PlanEntitlement {
  tier: PlanTier;
  name: string;
  audience: string;
  monthly_price_note: string;
  max_investigations_per_month: number;
  max_members: number;
  max_integrations: number;
  retention_days: number;
  features: string[];
}

export interface UsageLedger {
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

export interface QuotaStatus {
  allowed: boolean;
  warning: string | null;
  percent_used: number;
  limit: number;
}

export interface AuditLogEntry {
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

export interface DashboardMetrics {
  total_incidents: number;
  active_incidents: number;
  completed_investigations: number;
  avg_investigation_seconds: number | null;
  avg_confidence: number | null;
  total_rcas: number;
  total_contradictions: number;
  pending_approvals: number;
  blocked_remediations: number;
  severity_breakdown: Record<string, number>;
  status_breakdown: Record<string, number>;
  usage: UsageLedger;
}

export interface MeResponse {
  user: {
    uid: string;
    email: string;
    display_name: string;
    email_verified: boolean;
    auth_type: string;
  };
  organization: Organization;
  role: OrgRole;
  organizations: Array<{ org: Organization; role: OrgRole }>;
  entitlement: PlanEntitlement;
  usage: UsageLedger;
  quota: QuotaStatus;
}
