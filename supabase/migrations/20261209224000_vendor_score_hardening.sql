BEGIN;
CREATE INDEX IF NOT EXISTS vendor_score_snapshots_policy_idx ON public.vendor_score_snapshots (policy_id);
CREATE INDEX IF NOT EXISTS vendor_portfolio_events_client_idx ON public.vendor_portfolio_events (client_id);
CREATE INDEX IF NOT EXISTS vendor_portfolio_events_sale_idx ON public.vendor_portfolio_events (evidence_sale_id) WHERE evidence_sale_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS vendor_score_snapshots_superseded_by_idx ON public.vendor_score_snapshots (superseded_by) WHERE superseded_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS vendor_score_contributions_client_idx ON public.vendor_score_contributions (client_id) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS vendor_score_contributions_sale_idx ON public.vendor_score_contributions (sale_id) WHERE sale_id IS NOT NULL;
COMMIT;
