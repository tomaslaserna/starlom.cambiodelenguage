-- Company-scoped recurring contracts and immutable supplier E-cheq allocations.
CREATE UNIQUE INDEX suppliers_company_id_uidx ON public.suppliers (empresa_id, id);
CREATE UNIQUE INDEX purchases_company_supplier_id_uidx ON public.purchases (empresa_id, supplier_id, id);
CREATE UNIQUE INDEX admin_treasury_accounts_company_id_currency_uidx
  ON public.admin_treasury_accounts (empresa_id, id, currency);

CREATE TABLE public.admin_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas (id),
  name text NOT NULL CHECK (btrim(name) <> ''),
  kind text NOT NULL CHECK (kind IN ('rental', 'loan', 'service', 'insurance', 'other')),
  counterparty text NOT NULL DEFAULT '',
  supplier_id uuid,
  start_date date NOT NULL,
  first_due_date date NOT NULL CHECK (first_due_date >= start_date),
  end_date date CHECK (end_date >= first_due_date),
  installment_count integer CHECK (installment_count > 0),
  due_day integer NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  next_unpaid_number integer NOT NULL DEFAULT 1 CHECK (next_unpaid_number > 0),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  principal_cents bigint NOT NULL CHECK (principal_cents >= 0),
  interest_cents bigint NOT NULL CHECK (interest_cents >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  result_category text NOT NULL CHECK (btrim(result_category) <> ''),
  treatment text NOT NULL CHECK (treatment IN ('expense', 'debt_amortization', 'financial_only')),
  planned_account_id bigint,
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'completed', 'cancelled')),
  created_by uuid NOT NULL REFERENCES public.profiles (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.profiles (id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid REFERENCES public.profiles (id),
  cancelled_at timestamptz,
  cancel_reason text,
  UNIQUE (empresa_id, id),
  UNIQUE (empresa_id, id, currency, treatment),
  CHECK (installment_count IS NOT NULL OR end_date IS NOT NULL),
  CHECK (next_unpaid_number <= installment_count),
  CHECK (amount_cents - principal_cents = interest_cents),
  CHECK (kind <> 'loan' OR treatment = 'debt_amortization'),
  FOREIGN KEY (empresa_id, supplier_id) REFERENCES public.suppliers (empresa_id, id),
  FOREIGN KEY (empresa_id, planned_account_id, currency)
    REFERENCES public.admin_treasury_accounts (empresa_id, id, currency)
);

CREATE INDEX admin_contracts_company_status_idx ON public.admin_contracts (empresa_id, status);
CREATE INDEX admin_contracts_supplier_idx ON public.admin_contracts (empresa_id, supplier_id);
CREATE INDEX admin_contracts_account_idx ON public.admin_contracts (empresa_id, planned_account_id, currency);
CREATE INDEX admin_contracts_created_by_idx ON public.admin_contracts (created_by);
CREATE INDEX admin_contracts_updated_by_idx ON public.admin_contracts (updated_by);
CREATE INDEX admin_contracts_cancelled_by_idx ON public.admin_contracts (cancelled_by);

CREATE TABLE public.admin_contract_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas (id),
  contract_id uuid NOT NULL,
  effective_installment_number integer NOT NULL CHECK (effective_installment_number > 0),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  principal_cents bigint NOT NULL CHECK (principal_cents >= 0),
  interest_cents bigint NOT NULL CHECK (interest_cents >= 0),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  created_by uuid NOT NULL REFERENCES public.profiles (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, contract_id, id),
  CHECK (amount_cents - principal_cents = interest_cents),
  FOREIGN KEY (empresa_id, contract_id) REFERENCES public.admin_contracts (empresa_id, id)
);

CREATE INDEX admin_contract_revisions_effective_idx
  ON public.admin_contract_revisions (empresa_id, contract_id, effective_installment_number DESC, created_at DESC, id DESC);
CREATE INDEX admin_contract_revisions_created_by_idx ON public.admin_contract_revisions (created_by);

CREATE TABLE public.admin_contract_installments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id bigint NOT NULL REFERENCES public.empresas (id),
  contract_id uuid NOT NULL,
  revision_id uuid,
  obligation_id uuid NOT NULL,
  installment_number integer NOT NULL CHECK (installment_number > 0),
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  due_date date NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  principal_cents bigint NOT NULL CHECK (principal_cents >= 0),
  interest_cents bigint NOT NULL CHECK (interest_cents >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  treatment text NOT NULL CHECK (treatment IN ('expense', 'debt_amortization', 'financial_only')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'partially_paid', 'instrumented', 'paid', 'cancelled', 'replaced')),
  created_by uuid NOT NULL REFERENCES public.profiles (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.profiles (id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_contract_installments_identity_key UNIQUE (empresa_id, contract_id, installment_number),
  CONSTRAINT admin_contract_installments_obligation_key UNIQUE (empresa_id, obligation_id),
  CHECK (amount_cents - principal_cents = interest_cents),
  FOREIGN KEY (empresa_id, contract_id, currency, treatment)
    REFERENCES public.admin_contracts (empresa_id, id, currency, treatment),
  FOREIGN KEY (empresa_id, contract_id, revision_id) REFERENCES public.admin_contract_revisions (empresa_id, contract_id, id),
  FOREIGN KEY (empresa_id, obligation_id) REFERENCES public.admin_cost_obligations (empresa_id, id)
);

CREATE INDEX admin_contract_installments_company_due_idx ON public.admin_contract_installments (empresa_id, due_date);
CREATE INDEX admin_contract_installments_contract_terms_idx
  ON public.admin_contract_installments (empresa_id, contract_id, currency, treatment);
CREATE INDEX admin_contract_installments_revision_idx ON public.admin_contract_installments (empresa_id, contract_id, revision_id);
CREATE INDEX admin_contract_installments_created_by_idx ON public.admin_contract_installments (created_by);
CREATE INDEX admin_contract_installments_updated_by_idx ON public.admin_contract_installments (updated_by);

CREATE FUNCTION public.admin_reject_paid_contract_installment_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Una cuota pagada se corrige mediante una reversión auditada' USING ERRCODE = '23514';
END;
$$;

REVOKE ALL ON FUNCTION public.admin_reject_paid_contract_installment_update()
  FROM PUBLIC, anon, authenticated, service_role, starlim_app;

CREATE TRIGGER admin_contract_installments_paid_immutable
  BEFORE UPDATE ON public.admin_contract_installments
  FOR EACH ROW WHEN (OLD.status = 'paid')
  EXECUTE FUNCTION public.admin_reject_paid_contract_installment_update();

-- Retain the existing source API and enforce a tenant-scoped FK for each source type.
ALTER TABLE public.admin_outgoing_echeqs
  DROP CONSTRAINT admin_outgoing_echeqs_source_pair_check,
  DROP CONSTRAINT admin_outgoing_echeqs_source_obligation_fk,
  ADD COLUMN obligation_source_id uuid GENERATED ALWAYS AS (
    CASE WHEN source_type = 'cost_obligation' THEN source_id END
  ) STORED,
  ADD COLUMN supplier_source_id uuid GENERATED ALWAYS AS (
    CASE WHEN source_type = 'supplier' THEN source_id END
  ) STORED,
  ADD COLUMN currency text CHECK (currency ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT admin_outgoing_echeqs_source_pair_check CHECK (
    (source_type IS NULL AND source_id IS NULL)
    OR (source_type IS NOT NULL AND source_type IN ('cost_obligation', 'supplier') AND source_id IS NOT NULL)
  ),
  -- Purchases in the current ERP carry ARS balances and have no currency column.
  ADD CONSTRAINT admin_outgoing_echeqs_supplier_currency_check CHECK (
    source_type IS DISTINCT FROM 'supplier' OR currency IS NOT DISTINCT FROM 'ARS'
  ),
  ADD CONSTRAINT admin_outgoing_echeqs_source_obligation_fk
    FOREIGN KEY (empresa_id, obligation_source_id) REFERENCES public.admin_cost_obligations (empresa_id, id),
  ADD CONSTRAINT admin_outgoing_echeqs_source_supplier_fk
    FOREIGN KEY (empresa_id, supplier_source_id) REFERENCES public.suppliers (empresa_id, id),
  ADD CONSTRAINT admin_outgoing_echeqs_account_currency_fk
    FOREIGN KEY (empresa_id, account_id, currency) REFERENCES public.admin_treasury_accounts (empresa_id, id, currency);

CREATE UNIQUE INDEX admin_outgoing_echeqs_company_supplier_currency_uidx
  ON public.admin_outgoing_echeqs (empresa_id, id, supplier_source_id, currency);
CREATE INDEX admin_outgoing_echeqs_obligation_source_idx
  ON public.admin_outgoing_echeqs (empresa_id, obligation_source_id);
CREATE INDEX admin_outgoing_echeqs_supplier_source_idx
  ON public.admin_outgoing_echeqs (empresa_id, supplier_source_id);
CREATE INDEX admin_outgoing_echeqs_account_currency_idx
  ON public.admin_outgoing_echeqs (empresa_id, account_id, currency);

DROP INDEX public.admin_outgoing_echeqs_active_source_uidx;
CREATE UNIQUE INDEX admin_outgoing_echeqs_active_source_uidx
  ON public.admin_outgoing_echeqs (empresa_id, source_id)
  WHERE source_type = 'cost_obligation' AND status IN ('issued', 'accepted');

COMMENT ON COLUMN public.admin_outgoing_echeqs.source_type IS
  'Origen del instrumento: cost_obligation o supplier. Puede ser nulo en un E-cheq sin vínculo.';
COMMENT ON COLUMN public.admin_outgoing_echeqs.source_id IS
  'Identificador de la obligación o del proveedor de la misma empresa, según source_type.';

CREATE TABLE public.admin_outgoing_echeq_allocations (
  empresa_id bigint NOT NULL REFERENCES public.empresas (id),
  echeq_id bigint NOT NULL,
  purchase_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  currency text NOT NULL CHECK (currency = 'ARS'),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  created_by uuid NOT NULL REFERENCES public.profiles (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (empresa_id, echeq_id, purchase_id),
  FOREIGN KEY (empresa_id, echeq_id, supplier_id, currency)
    REFERENCES public.admin_outgoing_echeqs (empresa_id, id, supplier_source_id, currency),
  FOREIGN KEY (empresa_id, supplier_id, purchase_id) REFERENCES public.purchases (empresa_id, supplier_id, id)
);

CREATE INDEX admin_outgoing_echeq_allocations_echeq_idx
  ON public.admin_outgoing_echeq_allocations (empresa_id, echeq_id, supplier_id, currency);
CREATE INDEX admin_outgoing_echeq_allocations_purchase_idx
  ON public.admin_outgoing_echeq_allocations (empresa_id, supplier_id, purchase_id);
CREATE INDEX admin_outgoing_echeq_allocations_created_by_idx ON public.admin_outgoing_echeq_allocations (created_by);

ALTER TABLE public.admin_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_contract_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_contract_installments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_outgoing_echeq_allocations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.admin_contracts, public.admin_contract_revisions,
  public.admin_contract_installments, public.admin_outgoing_echeq_allocations
  FROM PUBLIC, anon, authenticated, service_role, starlim_app;
GRANT SELECT, INSERT ON TABLE public.admin_contracts, public.admin_contract_revisions,
  public.admin_contract_installments, public.admin_outgoing_echeq_allocations TO starlim_app;
GRANT UPDATE (name, counterparty, supplier_id, result_category, planned_account_id, notes, status,
              updated_by, updated_at, cancelled_by, cancelled_at, cancel_reason)
  ON TABLE public.admin_contracts TO starlim_app;
GRANT UPDATE (status, updated_by, updated_at) ON TABLE public.admin_contract_installments TO starlim_app;

CREATE POLICY admin_contracts_company_context ON public.admin_contracts FOR ALL TO starlim_app
  USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
  WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);

CREATE POLICY admin_contract_revisions_company_context ON public.admin_contract_revisions FOR ALL TO starlim_app
  USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
  WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);

CREATE POLICY admin_contract_installments_company_context ON public.admin_contract_installments FOR ALL TO starlim_app
  USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
  WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);

CREATE POLICY admin_outgoing_echeq_allocations_company_context ON public.admin_outgoing_echeq_allocations FOR ALL TO starlim_app
  USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
  WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);
