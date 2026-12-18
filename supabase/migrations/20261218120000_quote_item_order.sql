-- Older quotes keep their existing UUID order until edited and saved.
-- A nullable position is backward compatible with older application deployments.
ALTER TABLE public.quote_items
  ADD COLUMN IF NOT EXISTS sort_order integer CHECK (sort_order >= 0);
