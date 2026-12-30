export interface Incident {
  id: string;
  org_id?: string;
  project_id?: string | null;
  created_by?: string;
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
  resolved_at?: string | null;
  raw_payload: Record<string, unknown>;
}

export interface IncidentListResponse {
  incidents: Incident[];
  total: number;
  limit: number;
  offset: number;
}
