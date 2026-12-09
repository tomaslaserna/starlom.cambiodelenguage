ALTER TABLE public.push_subscriptions
  ADD COLUMN IF NOT EXISTS sales_enabled boolean NOT NULL DEFAULT true;

ALTER TABLE public.push_subscriptions
  DROP CONSTRAINT IF EXISTS push_subscriptions_one_preference;

ALTER TABLE public.push_subscriptions
  ADD CONSTRAINT push_subscriptions_one_preference
  CHECK (collections_enabled OR sales_enabled OR calendar_enabled);

ALTER TABLE public.push_notification_deliveries
  DROP CONSTRAINT IF EXISTS push_notification_deliveries_category_check;

ALTER TABLE public.push_notification_deliveries
  ADD CONSTRAINT push_notification_deliveries_category_check
  CHECK (category IN ('collections', 'sales', 'calendar'));
