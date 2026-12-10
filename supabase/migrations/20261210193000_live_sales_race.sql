BEGIN;

CREATE TABLE IF NOT EXISTS public.sales_team_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  period date NOT NULL,
  goal_amount numeric(16,2) NOT NULL CHECK (goal_amount >= 0),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'rollover', 'seed')),
  updated_by_profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, period)
);

CREATE TABLE IF NOT EXISTS public.sales_team_goal_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  goal_id uuid NOT NULL REFERENCES public.sales_team_goals(id) ON DELETE CASCADE,
  period date NOT NULL,
  previous_amount numeric(16,2),
  new_amount numeric(16,2) NOT NULL CHECK (new_amount >= 0),
  event_type text NOT NULL CHECK (event_type IN ('created', 'updated', 'rollover')),
  actor_profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sales_race_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  display_order integer NOT NULL DEFAULT 0,
  color text NOT NULL DEFAULT '#1769E0',
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, profile_id)
);

CREATE INDEX IF NOT EXISTS sales_team_goals_period_idx ON public.sales_team_goals (empresa_id, period DESC);
CREATE INDEX IF NOT EXISTS sales_team_goal_events_period_idx ON public.sales_team_goal_events (empresa_id, period DESC, occurred_at DESC);
CREATE INDEX IF NOT EXISTS sales_race_participants_order_idx ON public.sales_race_participants (empresa_id, enabled, display_order, profile_id);

ALTER TABLE public.sales_team_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_team_goal_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_race_participants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sales_team_goals_starlim_app_tenant ON public.sales_team_goals;
CREATE POLICY sales_team_goals_starlim_app_tenant ON public.sales_team_goals FOR ALL TO starlim_app
USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);

DROP POLICY IF EXISTS sales_team_goal_events_starlim_app_tenant ON public.sales_team_goal_events;
CREATE POLICY sales_team_goal_events_starlim_app_tenant ON public.sales_team_goal_events FOR ALL TO starlim_app
USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);

DROP POLICY IF EXISTS sales_race_participants_starlim_app_tenant ON public.sales_race_participants;
CREATE POLICY sales_race_participants_starlim_app_tenant ON public.sales_race_participants FOR ALL TO starlim_app
USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);

REVOKE ALL ON TABLE public.sales_team_goals, public.sales_team_goal_events, public.sales_race_participants FROM anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sales_team_goals, public.sales_team_goal_events, public.sales_race_participants TO starlim_app;

WITH inserted AS (
  INSERT INTO public.sales_team_goals (empresa_id, period, goal_amount, source)
  SELECT id, DATE '2026-12-01', 30000000, 'seed' FROM public.empresas
  ON CONFLICT (empresa_id, period) DO NOTHING
  RETURNING id, empresa_id, period, goal_amount
)
INSERT INTO public.sales_team_goal_events (empresa_id, goal_id, period, new_amount, event_type)
SELECT empresa_id, id, period, goal_amount, 'created' FROM inserted;

WITH desired(name, display_order, color) AS (
  VALUES
    ('Augusto Finocchietti', 1, '#1769E0'),
    ('Lucas La Serna', 2, '#F59E0B'),
    ('Matias Ferrer', 3, '#10B981'),
    ('Francisco Valdes', 4, '#8B5CF6')
), matched AS (
  SELECT ue.empresa_id, p.id AS profile_id, d.display_order, d.color
  FROM public.profiles p
  JOIN public.usuario_empresa ue ON ue.id_usuario = p.id AND ue.activo = true
  JOIN desired d ON regexp_replace(translate(lower(coalesce(p.full_name, p.username, '')), 'áéíóúüñ', 'aeiouun'), '[^a-z0-9]', '', 'g')
    = regexp_replace(translate(lower(d.name), 'áéíóúüñ', 'aeiouun'), '[^a-z0-9]', '', 'g')
)
INSERT INTO public.sales_race_participants (empresa_id, profile_id, display_order, color)
SELECT empresa_id, profile_id, display_order, color FROM matched
ON CONFLICT (empresa_id, profile_id) DO UPDATE
SET display_order = EXCLUDED.display_order, color = EXCLUDED.color, enabled = true, updated_at = now();

COMMIT;
