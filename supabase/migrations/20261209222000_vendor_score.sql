BEGIN;

CREATE TABLE IF NOT EXISTS public.vendor_score_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  effective_from date NOT NULL,
  acquisition_weight numeric(5,2) NOT NULL DEFAULT 25,
  reactivation_weight numeric(5,2) NOT NULL DEFAULT 20,
  development_weight numeric(5,2) NOT NULL DEFAULT 30,
  collections_weight numeric(5,2) NOT NULL DEFAULT 25,
  score_window_days integer NOT NULL DEFAULT 90,
  soft_reactivation_days integer NOT NULL DEFAULT 60,
  commission_reactivation_days integer NOT NULL DEFAULT 90,
  comparable_coverage_min numeric(5,4) NOT NULL DEFAULT 0.70,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, effective_from),
  CHECK (acquisition_weight + reactivation_weight + development_weight + collections_weight = 100)
);

CREATE TABLE IF NOT EXISTS public.vendor_portfolio_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  seller_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN ('acquisition','reactivation_score','reactivation_commission','ownership_transfer')),
  occurred_at timestamptz NOT NULL,
  evidence_sale_id uuid REFERENCES public.sales(id) ON DELETE RESTRICT,
  inactivity_days integer,
  score_units numeric(6,2) NOT NULL DEFAULT 0,
  commission_eligible boolean NOT NULL DEFAULT FALSE,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, seller_id, client_id, event_type, evidence_sale_id)
);

CREATE TABLE IF NOT EXISTS public.vendor_score_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  seller_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  policy_id uuid NOT NULL REFERENCES public.vendor_score_policies(id) ON DELETE RESTRICT,
  period_start date NOT NULL,
  period_end date NOT NULL,
  score numeric(6,2),
  status text NOT NULL CHECK (status IN ('consolidated','provisional','insufficient')),
  acquisition_score numeric(6,2),
  reactivation_score numeric(6,2),
  development_score numeric(6,2),
  collections_score numeric(6,2),
  comparable_coverage numeric(6,4),
  development_estimated boolean NOT NULL DEFAULT FALSE,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  calculated_at timestamptz NOT NULL DEFAULT now(),
  superseded_at timestamptz,
  superseded_by uuid REFERENCES public.vendor_score_snapshots(id) ON DELETE SET NULL,
  UNIQUE NULLS NOT DISTINCT (empresa_id, seller_id, period_end, superseded_at)
);

CREATE TABLE IF NOT EXISTS public.vendor_score_contributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  snapshot_id uuid NOT NULL REFERENCES public.vendor_score_snapshots(id) ON DELETE CASCADE,
  component text NOT NULL CHECK (component IN ('acquisition','reactivation','development','collections')),
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  sale_id uuid REFERENCES public.sales(id) ON DELETE SET NULL,
  contribution numeric(12,4) NOT NULL DEFAULT 0,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vendor_portfolio_events_seller_idx ON public.vendor_portfolio_events (empresa_id, seller_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS vendor_score_snapshots_seller_idx ON public.vendor_score_snapshots (empresa_id, seller_id, period_end DESC) WHERE superseded_at IS NULL;
CREATE INDEX IF NOT EXISTS vendor_score_snapshots_policy_idx ON public.vendor_score_snapshots (policy_id);
CREATE INDEX IF NOT EXISTS vendor_score_contributions_snapshot_idx ON public.vendor_score_contributions (snapshot_id, component);

ALTER TABLE public.vendor_score_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_portfolio_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_score_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_score_contributions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vendor_score_policies_starlim_app_tenant ON public.vendor_score_policies;
CREATE POLICY vendor_score_policies_starlim_app_tenant ON public.vendor_score_policies FOR ALL TO starlim_app
USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);
DROP POLICY IF EXISTS vendor_portfolio_events_starlim_app_tenant ON public.vendor_portfolio_events;
CREATE POLICY vendor_portfolio_events_starlim_app_tenant ON public.vendor_portfolio_events FOR ALL TO starlim_app
USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);
DROP POLICY IF EXISTS vendor_score_snapshots_starlim_app_tenant ON public.vendor_score_snapshots;
CREATE POLICY vendor_score_snapshots_starlim_app_tenant ON public.vendor_score_snapshots FOR ALL TO starlim_app
USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);
DROP POLICY IF EXISTS vendor_score_contributions_starlim_app_tenant ON public.vendor_score_contributions;
CREATE POLICY vendor_score_contributions_starlim_app_tenant ON public.vendor_score_contributions FOR ALL TO starlim_app
USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);

REVOKE ALL ON TABLE public.vendor_score_policies, public.vendor_portfolio_events, public.vendor_score_snapshots, public.vendor_score_contributions FROM anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.vendor_score_policies, public.vendor_portfolio_events, public.vendor_score_snapshots, public.vendor_score_contributions TO starlim_app;

INSERT INTO public.vendor_score_policies (empresa_id, effective_from)
SELECT id, DATE '2026-12-01' FROM public.empresas
ON CONFLICT (empresa_id, effective_from) DO NOTHING;

COMMIT;
