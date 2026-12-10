ALTER TABLE public.tirra_action_proposals DROP CONSTRAINT tirra_action_proposals_action_type_check;
ALTER TABLE public.tirra_action_proposals ADD CONSTRAINT tirra_action_proposals_action_type_check CHECK(action_type IN ('calendar_reminder','prospect_create','prospect_assign'));
ALTER TABLE app_private.tirra_shortcut_devices ADD COLUMN capabilities text[] NOT NULL DEFAULT ARRAY['customer_notes']::text[];
ALTER TABLE app_private.tirra_shortcut_devices ADD CONSTRAINT tirra_shortcut_capabilities_check CHECK(capabilities @> ARRAY['customer_notes']::text[] AND capabilities <@ ARRAY['customer_notes','prospects']::text[]);
