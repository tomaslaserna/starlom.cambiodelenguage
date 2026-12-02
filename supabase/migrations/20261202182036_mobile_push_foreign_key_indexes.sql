-- Keep every push foreign-key lookup covered by a leading index column.
-- This avoids full-table scans during profile cleanup and delivery cascades.

CREATE INDEX push_subscriptions_user_idx
  ON public.push_subscriptions (user_id);

CREATE INDEX push_notification_deliveries_user_idx
  ON public.push_notification_deliveries (user_id);

CREATE INDEX push_notification_deliveries_subscription_tenant_idx
  ON public.push_notification_deliveries (subscription_id, empresa_id, user_id);
