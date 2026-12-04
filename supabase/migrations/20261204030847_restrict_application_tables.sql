-- Provision the login password separately and keep it out of Git and migration history.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'talentrank_app') THEN
    CREATE ROLE talentrank_app NOLOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO talentrank_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.jobs, public.audio_interviews TO talentrank_app;
GRANT SELECT, INSERT, UPDATE ON public.documents, public.candidate_analyses,
  public.analysis_runs TO talentrank_app;

CREATE POLICY app_jobs ON public.jobs TO talentrank_app USING (true) WITH CHECK (true);
CREATE POLICY app_documents ON public.documents TO talentrank_app USING (true) WITH CHECK (true);
CREATE POLICY app_candidate_analyses ON public.candidate_analyses TO talentrank_app USING (true) WITH CHECK (true);
CREATE POLICY app_analysis_runs ON public.analysis_runs TO talentrank_app USING (true) WITH CHECK (true);
CREATE POLICY app_audio_interviews ON public.audio_interviews TO talentrank_app USING (true) WITH CHECK (true);
