ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS payer_account varchar(240) NOT NULL DEFAULT '';
