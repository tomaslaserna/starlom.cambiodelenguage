CREATE SCHEMA IF NOT EXISTS app_private;
CREATE TABLE app_private.tirra_shortcut_devices (
  id uuid PRIMARY KEY,
  empresa_id bigint NOT NULL REFERENCES public.empresas(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  label text NOT NULL CHECK (length(label) BETWEEN 2 AND 80),
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash)=64),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz,
  window_start timestamptz,
  window_count integer NOT NULL DEFAULT 0,
  day_start date,
  day_count integer NOT NULL DEFAULT 0
);
CREATE INDEX tirra_shortcut_devices_owner_idx ON app_private.tirra_shortcut_devices(empresa_id,user_id);
REVOKE ALL ON app_private.tirra_shortcut_devices FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA app_private TO starlim_app;
GRANT SELECT,INSERT,UPDATE ON app_private.tirra_shortcut_devices TO starlim_app;
ALTER TABLE app_private.tirra_shortcut_devices ENABLE ROW LEVEL SECURITY;
-- Authentication must locate a hash before a company context exists. Only the
-- server runtime reaches this private table; ownership is enforced in handlers.
CREATE POLICY shortcut_runtime_access ON app_private.tirra_shortcut_devices
  FOR ALL TO starlim_app USING (true) WITH CHECK (true);
CREATE INDEX audit_tirra_shortcut_source_idx ON public.audit_log
  (empresa_id,actor_id,entity_id,(new_data->>'shortcutDeviceId'),(new_data->>'shortcutSourceHash'))
  WHERE action='tirra.capture.confirmed' AND new_data ? 'shortcutSourceHash';
