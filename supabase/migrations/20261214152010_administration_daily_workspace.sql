-- Add expense metadata and instrument links without rewriting financial history.
CREATE UNIQUE INDEX admin_treasury_movements_company_id_uidx
  ON public.admin_treasury_movements (empresa_id, id);
CREATE UNIQUE INDEX admin_treasury_accounts_company_id_uidx
  ON public.admin_treasury_accounts (empresa_id, id);

CREATE TABLE public.admin_occasional_expenses (
  empresa_id bigint NOT NULL REFERENCES public.empresas(id),
  request_id uuid NOT NULL,
  cost_id text NOT NULL CHECK (btrim(cost_id) <> ''),
  expense_date date NOT NULL,
  detail text NOT NULL CHECK (btrim(detail) <> ''),
  gross_cents bigint NOT NULL CHECK (gross_cents > 0),
  net_cents bigint NOT NULL CHECK (net_cents > 0),
  vat_cents bigint NOT NULL CHECK (vat_cents >= 0),
  vat_recoverable boolean NOT NULL,
  settlement_state text NOT NULL,
  obligation_id uuid,
  movement_id bigint,
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (empresa_id, request_id),
  UNIQUE (empresa_id, cost_id),
  CONSTRAINT admin_occasional_expenses_amounts_check
    CHECK (gross_cents - net_cents = vat_cents),
  CONSTRAINT admin_occasional_expenses_settlement_check CHECK (
    (settlement_state = 'pending' AND obligation_id IS NOT NULL AND movement_id IS NULL)
    OR (settlement_state = 'paid' AND movement_id IS NOT NULL AND obligation_id IS NULL)
  ),
  FOREIGN KEY (empresa_id, obligation_id) REFERENCES public.admin_cost_obligations (empresa_id, id),
  FOREIGN KEY (empresa_id, movement_id) REFERENCES public.admin_treasury_movements (empresa_id, id)
);

CREATE INDEX admin_occasional_expenses_company_date_idx
  ON public.admin_occasional_expenses (empresa_id, expense_date);
CREATE UNIQUE INDEX admin_occasional_expenses_obligation_uidx
  ON public.admin_occasional_expenses (empresa_id, obligation_id) WHERE obligation_id IS NOT NULL;
CREATE UNIQUE INDEX admin_occasional_expenses_movement_uidx
  ON public.admin_occasional_expenses (empresa_id, movement_id) WHERE movement_id IS NOT NULL;
CREATE INDEX admin_occasional_expenses_created_by_idx ON public.admin_occasional_expenses (created_by);

ALTER TABLE public.admin_occasional_expenses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_occasional_expenses FROM PUBLIC, anon, authenticated, service_role, starlim_app;
GRANT SELECT, INSERT ON TABLE public.admin_occasional_expenses TO starlim_app;

CREATE POLICY admin_occasional_expenses_company_context
  ON public.admin_occasional_expenses FOR ALL TO starlim_app
  USING (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint)
  WITH CHECK (empresa_id = NULLIF((SELECT current_setting('app.current_empresa_id', true)), '')::bigint);

ALTER TABLE public.admin_outgoing_echeqs
  ADD COLUMN source_type text,
  ADD COLUMN source_id uuid,
  ADD CONSTRAINT admin_outgoing_echeqs_source_pair_check CHECK (
    (source_type IS NULL AND source_id IS NULL)
    OR (source_type IS NOT NULL AND source_type = 'cost_obligation' AND source_id IS NOT NULL)
  ),
  ADD CONSTRAINT admin_outgoing_echeqs_source_obligation_fk
    FOREIGN KEY (empresa_id, source_id) REFERENCES public.admin_cost_obligations (empresa_id, id),
  -- Validate the account on new writes without changing legacy E-cheqs.
  ADD CONSTRAINT admin_outgoing_echeqs_company_account_fk
    FOREIGN KEY (empresa_id, account_id) REFERENCES public.admin_treasury_accounts (empresa_id, id) NOT VALID;

CREATE INDEX admin_outgoing_echeqs_company_account_idx
  ON public.admin_outgoing_echeqs (empresa_id, account_id);
CREATE INDEX admin_outgoing_echeqs_source_idx
  ON public.admin_outgoing_echeqs (empresa_id, source_id) WHERE source_id IS NOT NULL;
CREATE UNIQUE INDEX admin_outgoing_echeqs_active_source_uidx
  ON public.admin_outgoing_echeqs (empresa_id, source_id)
  WHERE source_id IS NOT NULL AND status IN ('issued', 'accepted');

CREATE POLICY admin_outgoing_echeqs_source_actor
  ON public.admin_outgoing_echeqs AS RESTRICTIVE FOR INSERT TO starlim_app
  WITH CHECK (source_id IS NULL OR created_by IS NOT NULL);

-- Replace the table's default runtime grants with only the operations this workflow uses.
REVOKE ALL ON TABLE public.admin_outgoing_echeqs FROM starlim_app;
GRANT SELECT, INSERT ON TABLE public.admin_outgoing_echeqs TO starlim_app;
GRANT UPDATE (status, cleared_on, updated_at) ON TABLE public.admin_outgoing_echeqs TO starlim_app;

COMMENT ON TABLE public.admin_occasional_expenses IS
  'Datos fiscales y origen del gasto ocasional. El costo, la obligación y el egreso conservan su propio registro.';
COMMENT ON COLUMN public.admin_occasional_expenses.settlement_state IS
  'Forma de liquidación al registrar el gasto. Para pendientes, consultar el estado actual de la obligación vinculada.';
COMMENT ON COLUMN public.admin_outgoing_echeqs.source_type IS
  'Tipo de obligación instrumentada. Nulo para E-cheqs sin vínculo de origen.';
COMMENT ON COLUMN public.admin_outgoing_echeqs.source_id IS
  'Obligación de costo de la misma empresa. El vínculo se conserva después de liquidar el E-cheq.';
