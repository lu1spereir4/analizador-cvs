CREATE TABLE IF NOT EXISTS public.job_preselections (
  job_id uuid PRIMARY KEY REFERENCES public.jobs(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.job_preselections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.job_preselections FROM PUBLIC;

DO $$
DECLARE
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON public.job_preselections FROM %I', api_role);
    END IF;
  END LOOP;

  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'talentrank_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public.job_preselections TO talentrank_app;
    IF NOT EXISTS (
      SELECT FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'job_preselections'
        AND policyname = 'app_job_preselections'
    ) THEN
      CREATE POLICY app_job_preselections ON public.job_preselections
        TO talentrank_app USING (true) WITH CHECK (true);
    END IF;
  END IF;
END
$$;
