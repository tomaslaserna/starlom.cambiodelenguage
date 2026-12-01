ALTER TABLE public.sales_mission_completions
  ADD COLUMN resolution TEXT NOT NULL DEFAULT 'completed';

ALTER TABLE public.sales_mission_completions
  ADD CONSTRAINT sales_mission_completions_resolution_check
  CHECK (resolution IN ('completed', 'already_customer', 'service_rejected'));

CREATE INDEX sales_mission_completions_customer_resolution_idx
  ON public.sales_mission_completions
  (empresa_id, mission_key, completed_at DESC, id DESC)
  WHERE mission_kind = 'cliente';

COMMENT ON COLUMN public.sales_mission_completions.resolution IS
  'Auditable outcome: completed, current customer cycle closed, or service rejected.';
