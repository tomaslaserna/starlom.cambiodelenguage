BEGIN;

CREATE INDEX IF NOT EXISTS vendor_commission_entries_client_fk_idx
  ON public.vendor_commission_entries (client_id);
CREATE INDEX IF NOT EXISTS vendor_commission_entries_sale_fk_idx
  ON public.vendor_commission_entries (sale_id);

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

ALTER FUNCTION public.sync_client_seller_ids() SET search_path = public, pg_temp;

COMMIT;
