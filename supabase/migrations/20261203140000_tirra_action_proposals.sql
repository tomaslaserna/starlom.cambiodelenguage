CREATE TABLE IF NOT EXISTS public.tirra_action_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  action_type text NOT NULL CHECK (action_type IN ('calendar_reminder', 'prospect_create')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'cancelled', 'expired', 'failed')),
  transcript text NOT NULL CHECK (char_length(transcript) BETWEEN 1 AND 4000),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  result jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(result) = 'object'),
  error_message text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + INTERVAL '15 minutes'),
  purge_after timestamptz NOT NULL DEFAULT (now() + INTERVAL '90 days'),
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, user_id, id),
  CHECK (expires_at <= purge_after),
  CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL)),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS tirra_action_proposals_company_user_status_idx
  ON public.tirra_action_proposals (empresa_id, user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS tirra_action_proposals_purge_idx
  ON public.tirra_action_proposals (purge_after);
CREATE INDEX IF NOT EXISTS tirra_action_proposals_user_fk_idx
  ON public.tirra_action_proposals (user_id);

ALTER TABLE public.tirra_action_proposals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tirra_action_proposals_starlim_app_tenant ON public.tirra_action_proposals;
CREATE POLICY tirra_action_proposals_starlim_app_tenant
  ON public.tirra_action_proposals
  FOR ALL TO starlim_app
  USING (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint)
  WITH CHECK (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint);

REVOKE ALL ON TABLE public.tirra_action_proposals FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tirra_action_proposals TO starlim_app;

