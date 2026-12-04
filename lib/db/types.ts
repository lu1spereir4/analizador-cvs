export type DocumentStatus =
  | 'uploaded'
  | 'queued'
  | 'processing'
  | 'completed'
  | 'retrying'
  | 'failed'
  | 'needs_review'
  | 'duplicate';

export type JobStatus =
  | 'draft'
  | 'uploading'
  | 'ready'
  | 'processing'
  | 'ranking'
  | 'completed'
  | 'partial_failure'
  | 'failed';

export interface CriterionDefinition {
  id: string;
  label: string;
  description: string;
  category: 'must_have' | 'nice_to_have' | 'experience' | 'education' | 'language' | 'other';
  weight?: number;
}

export interface StructuredJobProfile {
  jobTitle: string;
  mustHave: CriterionDefinition[];
  niceToHave: CriterionDefinition[];
  experienceRequirements: {
    minYears: number;
    description: string;
  };
  educationRequirements: string[];
  languageRequirements: Array<{
    language: string;
    minLevel: string;
  }>;
  responsibilities: string[];
  contextualRequirements: string[];
}

export interface ScoringWeightsConfig {
  mustHaveCoverage: number;       // default 40
  relevantExperience: number;     // default 20
  careerStability?: number;       // default 10 (Saltos y estabilidad laboral en el CV)
  niceToHaveSkills: number;       // default 15
  relevantResponsibilities: number; // default 10
  educationCertifications: number; // default 5
  relevantProjects: number;       // default 0
}

export interface ScoringMatchMultipliers {
  VERIFIED_MATCH: number;   // 1.0
  PARTIAL_MATCH: number;    // 0.6
  RELATED_MATCH: number;    // 0.35
  NOT_EVIDENCED: number;    // 0.0
  CONTRADICTED: number;     // 0.0
}

export interface ScoringConfig {
  version: string;
  weights: ScoringWeightsConfig;
  multipliers: ScoringMatchMultipliers;
  topCandidatesCount?: number;
  ignoreManagersForAnalystRoles?: boolean;
}

export interface JobRecord {
  id: string;
  title: string;
  raw_description: string;
  structured_profile: StructuredJobProfile | null;
  scoring_config: ScoringConfig;
  created_at: string;
  updated_at: string;
}

export interface DocumentRecord {
  id: string;
  job_id: string;
  original_filename: string;
  normalized_filename: string | null;
  blob_path: string;
  mime_type: string;
  file_size: number;
  sha256: string;
  status: DocumentStatus;
  error: string | null;
  retry_count: number;
  created_at: string;
  updated_at: string;
}

export type MatchStatus =
  | 'VERIFIED_MATCH'
  | 'PARTIAL_MATCH'
  | 'RELATED_MATCH'
  | 'NOT_EVIDENCED'
  | 'CONTRADICTED';

export interface CriterionEvaluationItem {
  criterionId: string;
  status: MatchStatus;
  confidence: number;
  evidence: string[];
  notes: string;
}

export interface CandidateProfile {
  fullName: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  location: string | null;
  currentRole: string | null;
  estimatedSeniority: string | null;
  totalExperienceYears: number | null;
  relevantExperienceYears: number | null;
  education: Array<{
    institution: string;
    degree: string;
    field?: string;
    startYear?: number;
    endYear?: number;
  }>;
  experience: Array<{
    company: string;
    role: string;
    startDate?: string;
    endDate?: string;
    isCurrent?: boolean;
    description?: string;
    technologies?: string[];
  }>;
  technicalSkills: string[];
  certifications: string[];
  languages: Array<{
    language: string;
    level: string;
  }>;
  projects: Array<{
    name: string;
    description: string;
  }>;
}

export interface InterviewGuideQuestion {
  id: string;
  category:
    | 'brecha_critica'
    | 'validacion_parcial'
    | 'estabilidad_trayectoria'
    | 'competencia_conductual';
  targetGap: string;
  question: string;
  whatToLookFor: string;
}

export interface CandidateInterviewGuide {
  generatedAt: string;
  mode: 'ai' | 'deterministic';
  introSummary: string;
  questions: InterviewGuideQuestion[];
}

export interface CandidateEvaluationResult {
  criteria: CriterionEvaluationItem[];
  strengths: string[];
  gaps: string[];
  notEvidenced: string[];
  interviewGuide?: CandidateInterviewGuide | null;
  documentMeta?: Pick<CandidateDocumentMeta, 'extractionConfidence' | 'needsManualReview'>;
  analysisContextKey?: string;
}

export interface CandidateDocumentMeta {
  extractionConfidence: number;
  needsManualReview: boolean;
  notes?: string;
}

export interface CareerStabilityAnalysis {
  score: number; // 0 - 100
  level: 'Alta Estabilidad' | 'Estabilidad Media' | 'Saltos Frecuentes';
  averageTenureYears: number;
  shortTenureCount: number; // roles < 12 months (non-current)
  totalRoles: number;
  longestTenureYears: number;
  summary: string;
  tenureBreakdown: Array<{
    company: string;
    role: string;
    period: string;
    months: number;
    years: number;
    isCurrent: boolean;
    isShortStint: boolean;
  }>;
}

export interface CandidateAnalysisRecord {
  id: string;
  document_id: string;
  job_id: string;
  candidate_profile: CandidateProfile;
  criterion_evaluation: CandidateEvaluationResult;
  score: number;
  must_have_coverage: number;
  relevant_experience: number;
  stability_score?: number;
  stability_level?: string;
  stability_analysis?: CareerStabilityAnalysis;
  interview_guide?: CandidateInterviewGuide | null;
  rank: number | null;
  reason_for_rank: string | null;
  model_used: string;
  prompt_version: string;
  scoring_version: string;
  created_at: string;
  updated_at: string;
}

export interface AnalysisRunRecord {
  id: string;
  job_id: string;
  status: JobStatus;
  total_documents: number;
  document_ids?: string[] | null;
  processed_documents: number;
  failed_documents: number;
  started_at: string;
  completed_at: string | null;
  error: string | null;
}

export type AudioInterviewStatus =
  | 'uploaded'
  | 'transcribing'
  | 'analyzing'
  | 'completed'
  | 'failed';

export interface AudioCompetencyEvaluation {
  numero: number;
  nombre: string;
  pregunta: string;
  situacion_tarea: string;
  accion: string;
  resultado: string;
  puntuacion: 'INSUFICIENTE' | 'CON OPORTUNIDADES DE MEJORA' | 'SATISFACTORIO' | 'EXCEPCIONAL';
  justificacion: string;
  score_num: number; // 25, 50, 75, 100
}

export interface AudioInterviewRecord {
  id: string;
  job_id: string;
  original_filename: string;
  blob_path: string;
  mime_type: string;
  file_size: number;
  duration_seconds?: number | null;
  status: AudioInterviewStatus;
  error?: string | null;
  candidate_name?: string | null;
  evaluator_name?: string | null;
  evaluation_date?: string | null;
  transcription?: string | null;
  pauta_text: string | null; // Texto formateado listo para copiar y pegar directamente
  interview_score?: number | null; // 0 a 100
  competencies?: AudioCompetencyEvaluation[];
  guia_observacion?: {
    comunicacion_impacto: string;
    area_cognitiva: string;
    area_emocional: string;
    area_relacional: string;
  };
  resumen_ejecutivo?: string | null;
  recomendacion?: string | null; // ej: "AVANZA a Test Thomas PPA", "NO AVANZA"
  rank?: number | null;
  candidate_analysis_id?: string | null; // Vinculación con análisis de CV del candidato
  match_method?: 'auto' | 'manual' | null;
  created_at: string;
  updated_at: string;
}

