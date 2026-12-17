ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS created_by_profile_id uuid
  REFERENCES public.profiles(id) ON DELETE SET NULL;

-- Los presupuestos históricos no distinguían autor de vendedor asignado.
-- Conservar seller_id como respaldo mantiene como mínimo el acceso previo.
UPDATE public.quotes
SET created_by_profile_id = seller_id
WHERE created_by_profile_id IS NULL
  AND seller_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS quotes_creator_company_created_idx
  ON public.quotes (created_by_profile_id, empresa_id, created_at DESC)
  WHERE created_by_profile_id IS NOT NULL;

COMMENT ON COLUMN public.quotes.created_by_profile_id IS
  'Perfil que creó el presupuesto; independiente del vendedor comercial asignado.';
