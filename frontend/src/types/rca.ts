export interface Contradiction {
  evidence_a_id: string;
  evidence_b_id: string;
  description: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  impact_on_confidence: number;
}

export interface ConfidenceBreakdown {
  support: number;
  temporal: number;
  correlation: number;
  documentation: number;
  contradiction_penalty: number;
  missing_data_penalty: number;
}

export interface RootCauseHypothesis {
  id: string;
  title: string;
  explanation: string;
  confidence: number;
  supporting_evidence_ids?: string[];
  contradicting_evidence_ids?: string[];
  contributing_factors?: string[];
  created_at?: string;
}

export interface RCA {
  id: string;
  org_id?: string;
  incident_id: string;
  primary_hypothesis: RootCauseHypothesis;
  alternative_hypotheses: RootCauseHypothesis[];
  confidence: number;
  confidence_band: string;
  confidence_breakdown?: ConfidenceBreakdown;
  contradictions?: Contradiction[];
  supporting_evidence_ids?: string[];
  contradicting_evidence_ids?: string[];
  observed_facts: string[];
  inferred_facts: string[];
  uncertainties: string[];
  created_at: string;
  incident_title?: string;
  incident_service?: string;
  incident_severity?: string;
}
