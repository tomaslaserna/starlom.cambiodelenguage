BEGIN;

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS origin_seller_id uuid,
  ADD COLUMN IF NOT EXISTS assigned_seller_id uuid,
  ADD COLUMN IF NOT EXISTS origin_seller_assigned_at timestamptz;

ALTER TABLE public.usuario_empresa
  ADD COLUMN IF NOT EXISTS commission_eligible boolean NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS clients_empresa_origin_seller_idx ON public.clients (empresa_id, origin_seller_id);
CREATE INDEX IF NOT EXISTS clients_empresa_assigned_seller_idx ON public.clients (empresa_id, assigned_seller_id);

CREATE TABLE IF NOT EXISTS public.vendor_commission_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  effective_from date NOT NULL,
  recovery_days integer NOT NULL CHECK (recovery_days BETWEEN 1 AND 3650),
  new_first_rate numeric(5,2) NOT NULL CHECK (new_first_rate BETWEEN 0 AND 100),
  new_second_rate numeric(5,2) NOT NULL CHECK (new_second_rate BETWEEN 0 AND 100),
  new_recurring_rate numeric(5,2) NOT NULL CHECK (new_recurring_rate BETWEEN 0 AND 100),
  recovered_first_rate numeric(5,2) NOT NULL CHECK (recovered_first_rate BETWEEN 0 AND 100),
  recovered_second_rate numeric(5,2) NOT NULL CHECK (recovered_second_rate BETWEEN 0 AND 100),
  recovered_recurring_rate numeric(5,2) NOT NULL CHECK (recovered_recurring_rate BETWEEN 0 AND 100),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, effective_from)
);

CREATE TABLE IF NOT EXISTS public.vendor_commission_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL REFERENCES public.sales(id) ON DELETE RESTRICT,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  seller_id uuid NOT NULL,
  policy_id uuid NOT NULL REFERENCES public.vendor_commission_policies(id) ON DELETE RESTRICT,
  delivered_at timestamptz NOT NULL,
  ownership_cycle_started_at timestamptz NOT NULL,
  cycle_type text NOT NULL CHECK (cycle_type IN ('nuevo', 'recuperado', 'continuidad')),
  cycle_purchase_number integer NOT NULL CHECK (cycle_purchase_number > 0),
  net_base_snapshot numeric(14,2) NOT NULL DEFAULT 0,
  gross_total_snapshot numeric(14,2) NOT NULL DEFAULT 0,
  rate numeric(5,2) NOT NULL CHECK (rate BETWEEN 0 AND 100),
  generated_total numeric(14,2) NOT NULL DEFAULT 0,
  current_net_base numeric(14,2) NOT NULL DEFAULT 0,
  current_gross_total numeric(14,2) NOT NULL DEFAULT 0,
  available_current numeric(14,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'sin_cobrar'
    CHECK (status IN ('sin_cobrar', 'parcial', 'disponible', 'ajustada', 'revertida')),
  reconciled_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, sale_id)
);

CREATE INDEX IF NOT EXISTS vendor_commission_entries_seller_idx ON public.vendor_commission_entries (empresa_id, seller_id, delivered_at DESC);
CREATE INDEX IF NOT EXISTS vendor_commission_entries_client_idx ON public.vendor_commission_entries (empresa_id, client_id, delivered_at, sale_id);
CREATE INDEX IF NOT EXISTS vendor_commission_entries_policy_idx ON public.vendor_commission_entries (policy_id);
CREATE INDEX IF NOT EXISTS vendor_commission_entries_client_fk_idx ON public.vendor_commission_entries (client_id);
CREATE INDEX IF NOT EXISTS vendor_commission_entries_sale_fk_idx ON public.vendor_commission_entries (sale_id);

CREATE TABLE IF NOT EXISTS public.vendor_commission_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  entry_id uuid NOT NULL REFERENCES public.vendor_commission_entries(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL REFERENCES public.sales(id) ON DELETE RESTRICT,
  seller_id uuid NOT NULL,
  event_type text NOT NULL,
  previous_available numeric(14,2) NOT NULL DEFAULT 0,
  new_available numeric(14,2) NOT NULL DEFAULT 0,
  available_delta numeric(14,2) NOT NULL DEFAULT 0,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_commission_events_seller_month_idx
  ON public.vendor_commission_events (empresa_id, seller_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS vendor_commission_events_entry_idx ON public.vendor_commission_events (entry_id);
CREATE INDEX IF NOT EXISTS vendor_commission_events_sale_idx ON public.vendor_commission_events (sale_id);

ALTER TABLE public.vendor_commission_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_commission_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_commission_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vendor_commission_policies_starlim_app_tenant ON public.vendor_commission_policies;
CREATE POLICY vendor_commission_policies_starlim_app_tenant ON public.vendor_commission_policies
  FOR ALL TO starlim_app
  USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
  WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);

DROP POLICY IF EXISTS vendor_commission_entries_starlim_app_tenant ON public.vendor_commission_entries;
CREATE POLICY vendor_commission_entries_starlim_app_tenant ON public.vendor_commission_entries
  FOR ALL TO starlim_app
  USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
  WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);

DROP POLICY IF EXISTS vendor_commission_events_starlim_app_tenant ON public.vendor_commission_events;
CREATE POLICY vendor_commission_events_starlim_app_tenant ON public.vendor_commission_events
  FOR ALL TO starlim_app
  USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
  WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);

REVOKE ALL ON TABLE public.vendor_commission_policies FROM anon, authenticated, service_role;
REVOKE ALL ON TABLE public.vendor_commission_entries FROM anon, authenticated, service_role;
REVOKE ALL ON TABLE public.vendor_commission_events FROM anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.vendor_commission_policies TO starlim_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.vendor_commission_entries TO starlim_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.vendor_commission_events TO starlim_app;

INSERT INTO public.vendor_commission_policies (
  empresa_id, effective_from, recovery_days,
  new_first_rate, new_second_rate, new_recurring_rate,
  recovered_first_rate, recovered_second_rate, recovered_recurring_rate
)
SELECT e.id, seed.effective_from, seed.recovery_days,
       seed.new_first_rate, seed.new_second_rate, seed.new_recurring_rate,
       seed.recovered_first_rate, seed.recovered_second_rate, seed.recovered_recurring_rate
FROM public.empresas e
CROSS JOIN (VALUES (DATE '2026-12-01', 90, 10, 50, 10, 10, 30, 10)) AS seed(
  effective_from, recovery_days, new_first_rate, new_second_rate, new_recurring_rate,
  recovered_first_rate, recovered_second_rate, recovered_recurring_rate
)
ON CONFLICT (empresa_id, effective_from) DO NOTHING;

INSERT INTO public.app_permissions (key, module, action, label, sensitive)
VALUES
  ('comisiones.ver_propia', 'comisiones', 'ver_propia', 'Ver comisión propia', FALSE),
  ('comisiones.ver_todas', 'comisiones', 'ver_todas', 'Ver comisiones de todo el equipo', TRUE)
ON CONFLICT (key) DO UPDATE
SET module = EXCLUDED.module, action = EXCLUDED.action, label = EXCLUDED.label, sensitive = EXCLUDED.sensitive;

INSERT INTO public.role_permissions (role, permission_key)
VALUES
  ('vendedor'::public.user_role, 'comisiones.ver_propia'),
  ('operador'::public.user_role, 'comisiones.ver_propia')
ON CONFLICT DO NOTHING;

WITH canonical(alias, canonical_name) AS (
  VALUES
    ('LUCAS', 'Lucas La Serna'), ('LUCAS LA SERNA', 'Lucas La Serna'), ('LUCASLASERNA', 'Lucas La Serna'),
    ('AUGUSTO', 'Augusto Finocchietti'), ('AUGUSTO FINOCCHIETTI', 'Augusto Finocchietti'),
    ('MATIAS', 'Matias Ferrer'), ('MATIAS FERRER', 'Matias Ferrer'),
    ('FRAN', 'Francisco Valdes'), ('FRANCISCO', 'Francisco Valdes'), ('FRANCISCO VALDES', 'Francisco Valdes')
)
UPDATE public.sales s SET seller_name = canonical.canonical_name
FROM canonical WHERE UPPER(BTRIM(COALESCE(s.seller_name, ''))) = canonical.alias;

WITH canonical(alias, canonical_name) AS (
  VALUES
    ('LUCAS', 'Lucas La Serna'), ('LUCAS LA SERNA', 'Lucas La Serna'), ('LUCASLASERNA', 'Lucas La Serna'),
    ('AUGUSTO', 'Augusto Finocchietti'), ('AUGUSTO FINOCCHIETTI', 'Augusto Finocchietti'),
    ('MATIAS', 'Matias Ferrer'), ('MATIAS FERRER', 'Matias Ferrer'),
    ('FRAN', 'Francisco Valdes'), ('FRANCISCO', 'Francisco Valdes'), ('FRANCISCO VALDES', 'Francisco Valdes')
)
UPDATE public.clients c SET seller_name = canonical.canonical_name
FROM canonical WHERE UPPER(BTRIM(COALESCE(c.seller_name, ''))) = canonical.alias;

WITH canonical(alias, canonical_name) AS (
  VALUES
    ('LUCAS', 'Lucas La Serna'), ('LUCAS LA SERNA', 'Lucas La Serna'), ('LUCASLASERNA', 'Lucas La Serna'),
    ('AUGUSTO', 'Augusto Finocchietti'), ('AUGUSTO FINOCCHIETTI', 'Augusto Finocchietti'),
    ('MATIAS', 'Matias Ferrer'), ('MATIAS FERRER', 'Matias Ferrer'),
    ('FRAN', 'Francisco Valdes'), ('FRANCISCO', 'Francisco Valdes'), ('FRANCISCO VALDES', 'Francisco Valdes')
)
UPDATE public.clients c SET assigned_seller = canonical.canonical_name
FROM canonical WHERE UPPER(BTRIM(COALESCE(c.assigned_seller, ''))) = canonical.alias;

WITH canonical(alias, canonical_name) AS (
  VALUES
    ('LUCAS', 'Lucas La Serna'), ('LUCAS LA SERNA', 'Lucas La Serna'), ('LUCASLASERNA', 'Lucas La Serna'),
    ('AUGUSTO', 'Augusto Finocchietti'), ('AUGUSTO FINOCCHIETTI', 'Augusto Finocchietti'),
    ('MATIAS', 'Matias Ferrer'), ('MATIAS FERRER', 'Matias Ferrer'),
    ('FRAN', 'Francisco Valdes'), ('FRANCISCO', 'Francisco Valdes'), ('FRANCISCO VALDES', 'Francisco Valdes')
)
UPDATE public.profiles p SET full_name = canonical.canonical_name
FROM canonical
WHERE UPPER(BTRIM(COALESCE(NULLIF(p.full_name, ''), p.username, ''))) = canonical.alias;

UPDATE public.usuario_empresa ue
SET commission_eligible = CASE
  WHEN UPPER(BTRIM(COALESCE(NULLIF(p.full_name, ''), p.username, ''))) IN
       ('MATIAS FERRER', 'FRANCISCO VALDES') THEN TRUE
  ELSE FALSE
END
FROM public.profiles p
WHERE p.id = ue.id_usuario;

WITH canonical(alias, canonical_name) AS (
  VALUES
    ('LUCAS', 'Lucas La Serna'), ('LUCAS LA SERNA', 'Lucas La Serna'), ('LUCASLASERNA', 'Lucas La Serna'),
    ('AUGUSTO', 'Augusto Finocchietti'), ('AUGUSTO FINOCCHIETTI', 'Augusto Finocchietti'),
    ('MATIAS', 'Matias Ferrer'), ('MATIAS FERRER', 'Matias Ferrer'),
    ('FRAN', 'Francisco Valdes'), ('FRANCISCO', 'Francisco Valdes'), ('FRANCISCO VALDES', 'Francisco Valdes')
)
UPDATE public.vendor_goals goal SET vendor = canonical.canonical_name
FROM canonical
WHERE UPPER(BTRIM(goal.vendor)) = canonical.alias
  AND NOT EXISTS (
    SELECT 1 FROM public.vendor_goals existing
    WHERE existing.empresa_id = goal.empresa_id AND existing.period = goal.period
      AND UPPER(BTRIM(existing.vendor)) = UPPER(canonical.canonical_name) AND existing.id <> goal.id
  );

WITH canonical(alias, canonical_name) AS (
  VALUES
    ('LUCAS', 'Lucas La Serna'), ('LUCAS LA SERNA', 'Lucas La Serna'), ('LUCASLASERNA', 'Lucas La Serna'),
    ('AUGUSTO', 'Augusto Finocchietti'), ('AUGUSTO FINOCCHIETTI', 'Augusto Finocchietti'),
    ('MATIAS', 'Matias Ferrer'), ('MATIAS FERRER', 'Matias Ferrer'),
    ('FRAN', 'Francisco Valdes'), ('FRANCISCO', 'Francisco Valdes'), ('FRANCISCO VALDES', 'Francisco Valdes')
)
UPDATE public.vendor_commissions commission SET vendor = canonical.canonical_name
FROM canonical
WHERE UPPER(BTRIM(commission.vendor)) = canonical.alias
  AND NOT EXISTS (
    SELECT 1 FROM public.vendor_commissions existing
    WHERE existing.empresa_id = commission.empresa_id
      AND UPPER(BTRIM(existing.vendor)) = UPPER(canonical.canonical_name) AND existing.id <> commission.id
  );

WITH candidate_profiles AS (
  SELECT ue.empresa_id, UPPER(BTRIM(value.alias)) AS alias,
         (array_agg(DISTINCT p.id))[1] AS profile_id
  FROM public.usuario_empresa ue
  JOIN public.profiles p ON p.id = ue.id_usuario
  CROSS JOIN LATERAL (VALUES
    (COALESCE(p.username, '')), (COALESCE(p.full_name, '')),
    (CASE LOWER(COALESCE(p.username, ''))
       WHEN 'lucaslaserna' THEN 'Lucas La Serna' WHEN 'augusto' THEN 'Augusto Finocchietti'
       WHEN 'matias' THEN 'Matias Ferrer' WHEN 'fran' THEN 'Francisco Valdes'
       ELSE COALESCE(p.full_name, '') END)
  ) value(alias)
  WHERE ue.activo = TRUE AND BTRIM(value.alias) <> ''
  GROUP BY ue.empresa_id, UPPER(BTRIM(value.alias))
  HAVING COUNT(DISTINCT p.id) = 1
)
UPDATE public.sales s SET seller_id = candidate_profiles.profile_id
FROM candidate_profiles
WHERE s.empresa_id = candidate_profiles.empresa_id
  AND UPPER(BTRIM(COALESCE(s.seller_name, ''))) = candidate_profiles.alias AND s.seller_id IS NULL;

WITH candidate_profiles AS (
  SELECT ue.empresa_id, UPPER(BTRIM(value.alias)) AS alias,
         (array_agg(DISTINCT p.id))[1] AS profile_id
  FROM public.usuario_empresa ue JOIN public.profiles p ON p.id = ue.id_usuario
  CROSS JOIN LATERAL (VALUES (COALESCE(p.username, '')), (COALESCE(p.full_name, ''))) value(alias)
  WHERE ue.activo = TRUE AND BTRIM(value.alias) <> ''
  GROUP BY ue.empresa_id, UPPER(BTRIM(value.alias)) HAVING COUNT(DISTINCT p.id) = 1
)
UPDATE public.clients c SET origin_seller_id = candidate_profiles.profile_id
FROM candidate_profiles
WHERE c.empresa_id = candidate_profiles.empresa_id
  AND UPPER(BTRIM(COALESCE(c.seller_name, ''))) = candidate_profiles.alias AND c.origin_seller_id IS NULL;

UPDATE public.clients
SET origin_seller_assigned_at = TIMESTAMPTZ '2026-12-01 00:00:00+00'
WHERE origin_seller_id IS NOT NULL AND origin_seller_assigned_at IS NULL;

WITH candidate_profiles AS (
  SELECT ue.empresa_id, UPPER(BTRIM(value.alias)) AS alias,
         (array_agg(DISTINCT p.id))[1] AS profile_id
  FROM public.usuario_empresa ue JOIN public.profiles p ON p.id = ue.id_usuario
  CROSS JOIN LATERAL (VALUES (COALESCE(p.username, '')), (COALESCE(p.full_name, ''))) value(alias)
  WHERE ue.activo = TRUE AND BTRIM(value.alias) <> ''
  GROUP BY ue.empresa_id, UPPER(BTRIM(value.alias)) HAVING COUNT(DISTINCT p.id) = 1
)
UPDATE public.clients c SET assigned_seller_id = candidate_profiles.profile_id
FROM candidate_profiles
WHERE c.empresa_id = candidate_profiles.empresa_id
  AND UPPER(BTRIM(COALESCE(c.assigned_seller, ''))) = candidate_profiles.alias AND c.assigned_seller_id IS NULL;

INSERT INTO public.audit_log (actor_id, action, entity_table, entity_id, new_data, empresa_id)
SELECT NULL, 'vendor_identity.unresolved', 'sales', s.id::text,
       jsonb_build_object('sellerName', s.seller_name), s.empresa_id
FROM public.sales s
WHERE COALESCE(BTRIM(s.seller_name), '') <> '' AND s.seller_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.audit_log a WHERE a.empresa_id = s.empresa_id
      AND a.action = 'vendor_identity.unresolved' AND a.entity_table = 'sales' AND a.entity_id = s.id::text
  );

CREATE OR REPLACE FUNCTION public.sync_client_seller_ids()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.seller_name IS DISTINCT FROM OLD.seller_name OR NEW.origin_seller_id IS NULL THEN
    SELECT candidate.id INTO NEW.origin_seller_id
    FROM (
      SELECT p.id
      FROM public.usuario_empresa ue
      JOIN public.profiles p ON p.id = ue.id_usuario
      WHERE ue.empresa_id = NEW.empresa_id AND ue.activo = TRUE
        AND UPPER(BTRIM(COALESCE(NULLIF(p.full_name, ''), p.username, ''))) = UPPER(BTRIM(COALESCE(NEW.seller_name, '')))
      ORDER BY p.id LIMIT 1
    ) candidate;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.origin_seller_id IS NOT NULL AND NEW.origin_seller_assigned_at IS NULL THEN
      NEW.origin_seller_assigned_at := now();
    END IF;
  ELSIF NEW.origin_seller_id IS DISTINCT FROM OLD.origin_seller_id THEN
    NEW.origin_seller_assigned_at := CASE WHEN NEW.origin_seller_id IS NULL THEN NULL ELSE now() END;
  END IF;
  IF TG_OP = 'INSERT' OR NEW.assigned_seller IS DISTINCT FROM OLD.assigned_seller OR NEW.assigned_seller_id IS NULL THEN
    SELECT candidate.id INTO NEW.assigned_seller_id
    FROM (
      SELECT p.id
      FROM public.usuario_empresa ue
      JOIN public.profiles p ON p.id = ue.id_usuario
      WHERE ue.empresa_id = NEW.empresa_id AND ue.activo = TRUE
        AND UPPER(BTRIM(COALESCE(NULLIF(p.full_name, ''), p.username, ''))) = UPPER(BTRIM(COALESCE(NEW.assigned_seller, '')))
      ORDER BY p.id LIMIT 1
    ) candidate;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS clients_sync_seller_ids ON public.clients;
CREATE TRIGGER clients_sync_seller_ids
BEFORE INSERT OR UPDATE OF seller_name, assigned_seller, origin_seller_id, assigned_seller_id, origin_seller_assigned_at
ON public.clients FOR EACH ROW EXECUTE FUNCTION public.sync_client_seller_ids();

COMMIT;
