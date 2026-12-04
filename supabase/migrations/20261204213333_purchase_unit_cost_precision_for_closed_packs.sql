-- A purchase can be received in retail units while invoiced in closed packs.
-- Preserve unit-cost precision so rounded line totals reconcile to the invoice.
-- Existing two-decimal values remain unchanged.
ALTER TABLE public.purchase_items
  ALTER COLUMN unit_cost TYPE numeric(18,6);
