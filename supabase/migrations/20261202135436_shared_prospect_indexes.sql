CREATE INDEX IF NOT EXISTS crm_prospect_contacts_contacted_by_idx
  ON public.crm_prospect_contacts (contacted_by);

CREATE INDEX IF NOT EXISTS crm_prospect_rounds_created_by_idx
  ON public.crm_prospect_rounds (created_by)
  WHERE created_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS crm_prospect_states_excluded_by_idx
  ON public.crm_prospect_states (excluded_by)
  WHERE excluded_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS crm_prospect_states_restored_by_idx
  ON public.crm_prospect_states (restored_by)
  WHERE restored_by IS NOT NULL;
