-- Web Push subscriptions are server-only. The browser reaches them through
-- authenticated Next.js routes; the Node runtime scopes every query by company.

CREATE TABLE public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint text NOT NULL CHECK (endpoint ~ '^https://'),
  p256dh text NOT NULL CHECK (length(p256dh) BETWEEN 20 AND 512),
  auth text NOT NULL CHECK (length(auth) BETWEEN 8 AND 256),
  collections_enabled boolean NOT NULL DEFAULT true,
  calendar_enabled boolean NOT NULL DEFAULT true,
  user_agent text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT push_subscriptions_endpoint_unique UNIQUE (endpoint),
  CONSTRAINT push_subscriptions_identity_unique UNIQUE (id, empresa_id, user_id),
  CONSTRAINT push_subscriptions_one_preference CHECK (collections_enabled OR calendar_enabled)
);

CREATE INDEX push_subscriptions_recipient_idx
  ON public.push_subscriptions (empresa_id, user_id, updated_at DESC);

CREATE TABLE public.push_notification_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL,
  empresa_id bigint NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  event_key text NOT NULL CHECK (btrim(event_key) <> ''),
  category text NOT NULL CHECK (category IN ('collections', 'calendar')),
  reserved_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  last_error text NOT NULL DEFAULT '',
  CONSTRAINT push_notification_deliveries_subscription_fk
    FOREIGN KEY (subscription_id, empresa_id, user_id)
    REFERENCES public.push_subscriptions (id, empresa_id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT push_notification_deliveries_event_unique UNIQUE (subscription_id, event_key)
);

CREATE INDEX push_notification_deliveries_tenant_idx
  ON public.push_notification_deliveries (empresa_id, user_id, reserved_at DESC);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_notification_deliveries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.push_subscriptions FROM anon, authenticated, service_role;
REVOKE ALL ON TABLE public.push_notification_deliveries FROM anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.push_subscriptions TO starlim_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.push_notification_deliveries TO starlim_app;

CREATE POLICY push_subscriptions_starlim_app_tenant
  ON public.push_subscriptions
  FOR ALL TO starlim_app
  USING (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint)
  WITH CHECK (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint);

CREATE POLICY push_notification_deliveries_starlim_app_tenant
  ON public.push_notification_deliveries
  FOR ALL TO starlim_app
  USING (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint)
  WITH CHECK (empresa_id = NULLIF(current_setting('app.current_empresa_id', true), '')::bigint);
