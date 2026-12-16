CREATE TABLE public.admin_monthly_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id),
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  report_version integer NOT NULL CHECK (report_version > 0),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  generated_by uuid NOT NULL REFERENCES public.profiles(id),
  generated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, period),
  UNIQUE (empresa_id, id)
);

CREATE INDEX admin_monthly_reports_company_generated_idx
  ON public.admin_monthly_reports (empresa_id, generated_at DESC);
CREATE INDEX admin_monthly_reports_generated_by_idx ON public.admin_monthly_reports (generated_by);

ALTER TABLE public.admin_monthly_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_monthly_reports FROM PUBLIC, anon, authenticated, service_role, starlim_app;
GRANT SELECT, INSERT ON TABLE public.admin_monthly_reports TO starlim_app;

CREATE POLICY admin_monthly_reports_company_context
  ON public.admin_monthly_reports FOR ALL TO starlim_app
  USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
  WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);

COMMENT ON TABLE public.admin_monthly_reports IS
  'Snapshot inmutable del reporte administrativo mensual. Los reportes parciales no se archivan.';
