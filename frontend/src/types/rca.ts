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
  confidence_reasoning?: string;
  supporting_evidence_ids?: string[];
  contradicting_evidence_ids?: string[];
  contributing_factors?: string[];
  created_at?: string;
  relevant_git_commit_shas?: string[];
  relevant_deployment_ids?: string[];
  relevant_time_window?: { start: string | null; end: string | null };
  assessment?: 'SUPPORTED_CANDIDATE' | 'INSUFFICIENT_EVIDENCE';
}

export interface InvestigationTimeline {
  deployments: Array<{
    deployment_id: string | null;
    version: string | null;
    started_at: string | null;
    completed_at: string | null;
    evidence_ids: string[];
    subsequent_to_first_error: boolean;
  }>;
  first_error_at: string | null;
  first_error_evidence_ids: string[];
  first_error_spike_at: string | null;
  investigation_started_at: string | null;
  relevant_subsequent_deployments: InvestigationTimeline['deployments'];
  deployment_to_first_error_gap_seconds: number | null;
  deployment_to_first_error_gap_display: string;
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

export interface RCA {
  id: string;
  org_id?: string;
  incident_id: string;
  primary_hypothesis: RootCauseHypothesis;
  alternative_hypotheses: RootCauseHypothesis[];
  ruled_out_hypotheses?: RuledOutHypothesis[];
  hypothesis_assessment_note?: string;
  narrative_summary?: string;
  timeline?: InvestigationTimeline;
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
