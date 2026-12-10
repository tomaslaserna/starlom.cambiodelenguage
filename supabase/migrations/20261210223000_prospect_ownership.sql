BEGIN;

ALTER TABLE public.crm_prospect_states
  ADD COLUMN IF NOT EXISTS assigned_seller_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_seller_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS assigned_at timestamptz,
  ADD COLUMN IF NOT EXISTS assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS crm_prospect_states_assigned_seller_idx
  ON public.crm_prospect_states (empresa_id, assigned_seller_id, assigned_at DESC)
  WHERE assigned_seller_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.crm_prospect_assignment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  prospect_key text NOT NULL CHECK (BTRIM(prospect_key) <> ''),
  previous_seller_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  previous_seller_name text NOT NULL DEFAULT '',
  assigned_seller_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  assigned_seller_name text NOT NULL CHECK (BTRIM(assigned_seller_name) <> ''),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name text NOT NULL DEFAULT '',
  event_type text NOT NULL CHECK (event_type IN ('claimed', 'assigned', 'transferred', 'backfilled')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS crm_prospect_assignment_events_seller_idx
  ON public.crm_prospect_assignment_events (empresa_id, assigned_seller_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS crm_prospect_assignment_events_prospect_idx
  ON public.crm_prospect_assignment_events (empresa_id, prospect_key, occurred_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS crm_prospect_assignment_events_backfill_unique
  ON public.crm_prospect_assignment_events (empresa_id, prospect_key, event_type, occurred_at)
  WHERE event_type = 'backfilled';

ALTER TABLE public.crm_prospect_assignment_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.crm_prospect_assignment_events FROM anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.crm_prospect_assignment_events TO starlim_app;

DROP POLICY IF EXISTS crm_prospect_assignment_events_starlim_app_tenant
  ON public.crm_prospect_assignment_events;
CREATE POLICY crm_prospect_assignment_events_starlim_app_tenant
  ON public.crm_prospect_assignment_events
  FOR ALL TO starlim_app
  USING (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint)
  WITH CHECK (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint);

WITH ranked_contacts AS (
  SELECT c.empresa_id, c.prospect_key, c.contacted_by, c.contacted_by_name, c.contacted_at,
         ROW_NUMBER() OVER (
           PARTITION BY c.empresa_id, c.prospect_key
           ORDER BY c.contacted_at DESC, c.id DESC
         ) AS position
    FROM public.crm_prospect_contacts c
), latest_contacts AS (
  SELECT * FROM ranked_contacts WHERE position = 1
)
INSERT INTO public.crm_prospect_states (
  empresa_id, prospect_key, assigned_seller_id, assigned_seller_name,
  assigned_at, assigned_by, updated_at
)
SELECT empresa_id, prospect_key, contacted_by, contacted_by_name,
       contacted_at, contacted_by, now()
  FROM latest_contacts
ON CONFLICT (empresa_id, prospect_key) DO UPDATE
  SET assigned_seller_id = EXCLUDED.assigned_seller_id,
      assigned_seller_name = EXCLUDED.assigned_seller_name,
      assigned_at = EXCLUDED.assigned_at,
      assigned_by = EXCLUDED.assigned_by,
      updated_at = now()
  WHERE crm_prospect_states.assigned_seller_id IS NULL;

WITH ranked_contacts AS (
  SELECT c.empresa_id, c.prospect_key, c.contacted_by, c.contacted_by_name, c.contacted_at,
         ROW_NUMBER() OVER (
           PARTITION BY c.empresa_id, c.prospect_key
           ORDER BY c.contacted_at DESC, c.id DESC
         ) AS position
    FROM public.crm_prospect_contacts c
), latest_contacts AS (
  SELECT * FROM ranked_contacts WHERE position = 1
)
INSERT INTO public.crm_prospect_assignment_events (
  empresa_id, prospect_key, assigned_seller_id, assigned_seller_name,
  actor_id, actor_name, event_type, occurred_at
)
SELECT latest.empresa_id, latest.prospect_key, latest.contacted_by, latest.contacted_by_name,
       latest.contacted_by, latest.contacted_by_name, 'backfilled', latest.contacted_at
  FROM latest_contacts latest
  JOIN public.crm_prospect_states state
    ON state.empresa_id = latest.empresa_id
   AND state.prospect_key = latest.prospect_key
   AND state.assigned_seller_id = latest.contacted_by
ON CONFLICT DO NOTHING;

COMMIT;
