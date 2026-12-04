CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  raw_description TEXT NOT NULL,
  structured_profile JSONB,
  scoring_config JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  original_filename TEXT NOT NULL,
  normalized_filename TEXT,
  blob_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size BIGINT NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'uploaded',
  error TEXT,
  retry_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_documents_job_sha ON public.documents(job_id, sha256);
CREATE INDEX IF NOT EXISTS idx_documents_job_status ON public.documents(job_id, status);

CREATE TABLE IF NOT EXISTS public.candidate_analyses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  candidate_profile JSONB NOT NULL,
  criterion_evaluation JSONB NOT NULL,
  score NUMERIC(6, 2) NOT NULL DEFAULT 0,
  must_have_coverage NUMERIC(6, 2) NOT NULL DEFAULT 0,
  relevant_experience NUMERIC(6, 2) NOT NULL DEFAULT 0,
  stability_score NUMERIC(6, 2),
  stability_level TEXT,
  stability_analysis JSONB,
  rank INT,
  reason_for_rank TEXT,
  model_used TEXT,
  prompt_version TEXT,
  scoring_version TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_doc_job_prompt UNIQUE(document_id, job_id, prompt_version)
);

ALTER TABLE public.candidate_analyses ADD COLUMN IF NOT EXISTS stability_score NUMERIC(6, 2);
ALTER TABLE public.candidate_analyses ADD COLUMN IF NOT EXISTS stability_level TEXT;
ALTER TABLE public.candidate_analyses ADD COLUMN IF NOT EXISTS stability_analysis JSONB;

CREATE INDEX IF NOT EXISTS idx_analyses_job_score ON public.candidate_analyses(job_id, score DESC);

CREATE TABLE IF NOT EXISTS public.analysis_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'draft',
  total_documents INT NOT NULL DEFAULT 0,
  processed_documents INT NOT NULL DEFAULT 0,
  failed_documents INT NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  error TEXT
);

CREATE TABLE IF NOT EXISTS public.audio_interviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  original_filename TEXT NOT NULL,
  blob_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size BIGINT NOT NULL,
  duration_seconds INT,
  status TEXT NOT NULL DEFAULT 'uploaded',
  error TEXT,
  candidate_name TEXT,
  evaluator_name TEXT,
  evaluation_date TEXT,
  transcription TEXT,
  pauta_text TEXT,
  interview_score NUMERIC(6, 2),
  competencies JSONB,
  guia_observacion JSONB,
  resumen_ejecutivo TEXT,
  recomendacion TEXT,
  rank INT,
  candidate_analysis_id TEXT,
  match_method TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.audio_interviews ADD COLUMN IF NOT EXISTS candidate_analysis_id TEXT;
ALTER TABLE public.audio_interviews ADD COLUMN IF NOT EXISTS match_method TEXT;

-- Keep applicant data inaccessible through the Supabase Data API.
ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidate_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analysis_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audio_interviews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.jobs, public.documents, public.candidate_analyses,
  public.analysis_runs, public.audio_interviews FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.jobs, public.documents, public.candidate_analyses,
      public.analysis_runs, public.audio_interviews FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.jobs, public.documents, public.candidate_analyses,
      public.analysis_runs, public.audio_interviews FROM authenticated;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON public.jobs, public.documents, public.candidate_analyses,
      public.analysis_runs, public.audio_interviews FROM service_role;
  END IF;
END
$$;
