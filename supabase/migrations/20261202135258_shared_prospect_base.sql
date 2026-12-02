BEGIN;

ALTER TABLE public.crm_leads
  ADD COLUMN IF NOT EXISTS address text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS website text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS source_key text,
  ADD COLUMN IF NOT EXISTS source_payload jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS crm_leads_empresa_source_key_unique
  ON public.crm_leads (empresa_id, source_key)
  WHERE source_key IS NOT NULL AND BTRIM(source_key) <> '';

CREATE TABLE IF NOT EXISTS public.crm_prospect_rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  round_number integer NOT NULL CHECK (round_number > 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, round_number),
  CHECK ((status = 'open' AND closed_at IS NULL) OR (status = 'closed' AND closed_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS crm_prospect_rounds_one_open_per_company
  ON public.crm_prospect_rounds (empresa_id)
  WHERE status = 'open';

CREATE TABLE IF NOT EXISTS public.crm_prospect_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  round_id uuid NOT NULL REFERENCES public.crm_prospect_rounds(id) ON DELETE CASCADE,
  prospect_key text NOT NULL CHECK (BTRIM(prospect_key) <> ''),
  contacted_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  contacted_by_name text NOT NULL CHECK (BTRIM(contacted_by_name) <> ''),
  contacted_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (round_id, prospect_key)
);

CREATE INDEX IF NOT EXISTS crm_prospect_contacts_company_round_idx
  ON public.crm_prospect_contacts (empresa_id, round_id, contacted_at DESC);

CREATE TABLE IF NOT EXISTS public.crm_prospect_states (
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  prospect_key text NOT NULL CHECK (BTRIM(prospect_key) <> ''),
  notes text NOT NULL DEFAULT '',
  excluded_reason text CHECK (excluded_reason IS NULL OR excluded_reason IN ('already_customer', 'service_rejected')),
  excluded_at timestamptz,
  excluded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  excluded_by_name text NOT NULL DEFAULT '',
  restored_at timestamptz,
  restored_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (empresa_id, prospect_key),
  CHECK (
    (excluded_reason IS NULL AND excluded_at IS NULL)
    OR (excluded_reason IS NOT NULL AND excluded_at IS NOT NULL)
  )
);

INSERT INTO public.crm_prospect_rounds (empresa_id, round_number, status)
SELECT id, 1, 'open'
  FROM public.empresas
ON CONFLICT (empresa_id, round_number) DO NOTHING;

ALTER TABLE public.crm_prospect_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_prospect_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_prospect_states ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.crm_prospect_rounds FROM anon, authenticated, service_role;
REVOKE ALL ON TABLE public.crm_prospect_contacts FROM anon, authenticated, service_role;
REVOKE ALL ON TABLE public.crm_prospect_states FROM anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.crm_prospect_rounds TO starlim_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.crm_prospect_contacts TO starlim_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.crm_prospect_states TO starlim_app;

CREATE POLICY crm_prospect_rounds_starlim_app_tenant
  ON public.crm_prospect_rounds
  FOR ALL TO starlim_app
  USING (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint)
  WITH CHECK (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint);

CREATE POLICY crm_prospect_contacts_starlim_app_tenant
  ON public.crm_prospect_contacts
  FOR ALL TO starlim_app
  USING (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint)
  WITH CHECK (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint);

CREATE POLICY crm_prospect_states_starlim_app_tenant
  ON public.crm_prospect_states
  FOR ALL TO starlim_app
  USING (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint)
  WITH CHECK (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint);

COMMIT;
