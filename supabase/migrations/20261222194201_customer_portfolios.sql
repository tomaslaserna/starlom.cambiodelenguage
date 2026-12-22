-- Commercial portfolio is independent of tax status, business segment and price list.
-- Existing explicitly Minorista customers start in that portfolio; retain every ID/history.
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS portfolio text;
UPDATE public.clients
SET portfolio = CASE WHEN lower(btrim(COALESCE(price_list_name, ''))) = 'minorista'
  THEN 'minorista' ELSE 'mayorista' END
WHERE portfolio IS NULL;
ALTER TABLE public.clients ALTER COLUMN portfolio SET DEFAULT 'mayorista';
ALTER TABLE public.clients ALTER COLUMN portfolio SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.clients'::regclass AND conname = 'clients_portfolio_check') THEN
    ALTER TABLE public.clients ADD CONSTRAINT clients_portfolio_check
      CHECK (portfolio IN ('mayorista', 'minorista'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS clients_company_portfolio_name_idx
  ON public.clients (empresa_id, portfolio, display_name, id);
