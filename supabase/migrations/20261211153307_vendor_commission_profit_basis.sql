BEGIN;

ALTER TABLE public.vendor_commission_entries
  ADD COLUMN IF NOT EXISTS profit_base_snapshot numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS current_profit_base numeric(14,2) NOT NULL DEFAULT 0;

-- Two entries were created before commercial ownership was corrected. Preserve the
-- reason in the audit trail and remove them so reconciliation cannot keep attributing
-- commissions to Francisco for CASA FRAN VALDES or the score-only LA CRIOLLA event.
INSERT INTO public.audit_log (actor_id, action, entity_table, entity_id, new_data, empresa_id)
SELECT NULL,
       'vendor_commission.invalid_attribution_removed',
       'vendor_commission_entries',
       entry.id::text,
       jsonb_build_object(
         'saleNumber', sale.sale_number,
         'client', COALESCE(client.display_name, client.legal_name, sale.client_name),
         'reason', 'commercial ownership corrected before profit-basis recalculation'
       ),
       entry.empresa_id
  FROM public.vendor_commission_entries entry
  JOIN public.sales sale ON sale.id = entry.sale_id AND sale.empresa_id = entry.empresa_id
  LEFT JOIN public.clients client ON client.id = entry.client_id AND client.empresa_id = entry.empresa_id
 WHERE (sale.sale_number = 'P-0392' AND UPPER(COALESCE(client.display_name, client.legal_name, sale.client_name, '')) = 'CASA FRAN VALDES')
    OR (sale.sale_number = 'P-0396' AND UPPER(COALESCE(client.display_name, client.legal_name, sale.client_name, '')) = 'LA CRIOLLA');

DELETE FROM public.vendor_commission_entries entry
USING public.sales sale, public.clients client
 WHERE sale.id = entry.sale_id
   AND sale.empresa_id = entry.empresa_id
   AND client.id = entry.client_id
   AND client.empresa_id = entry.empresa_id
   AND (
     (sale.sale_number = 'P-0392' AND UPPER(COALESCE(client.display_name, client.legal_name, sale.client_name, '')) = 'CASA FRAN VALDES')
     OR (sale.sale_number = 'P-0396' AND UPPER(COALESCE(client.display_name, client.legal_name, sale.client_name, '')) = 'LA CRIOLLA')
   );

WITH adjustment AS (
  SELECT sid.sale_id,
         COALESCE(SUM(CASE sid.class_name WHEN 'ND' THEN sid.amount ELSE -sid.amount END), 0) AS gross_delta,
         COALESCE(SUM(
           CASE
             WHEN COALESCE(s.fiscal_status, 'no_enviado') = 'aprobado'
              AND COALESCE(s.cae, '') NOT IN ('', 'manual')
              AND COALESCE(s.fiscal_receipt_type, s.receipt_type, 0) IN (1, 2, 3, 6, 7, 8)
              AND COALESCE(s.vat_rate, 0) > 0
             THEN (CASE sid.class_name WHEN 'ND' THEN sid.amount ELSE -sid.amount END)
                  / (1 + COALESCE(s.vat_rate, 0) / 100)
             ELSE CASE sid.class_name WHEN 'ND' THEN sid.amount ELSE -sid.amount END
           END
           - CASE sid.class_name WHEN 'ND' THEN note_cost.item_cost ELSE -note_cost.item_cost END
         ), 0) AS profit_delta
    FROM public.sales_internal_documents sid
    JOIN public.sales s ON s.id = sid.sale_id AND s.empresa_id = sid.empresa_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM((item->>'quantity')::numeric * COALESCE(
        NULLIF(item->>'unitCost', '')::numeric,
        (SELECT MAX(original.unit_cost_snapshot)
           FROM public.sale_items original
          WHERE original.sale_id = s.id
            AND original.empresa_id = s.empresa_id
            AND original.product_id = NULLIF(item->>'id', '')::uuid),
        product.cost,
        0
      )), 0) AS item_cost
        FROM jsonb_array_elements(COALESCE(sid.detail_json, '[]'::jsonb)) item
        LEFT JOIN public.products product
          ON product.id = NULLIF(item->>'id', '')::uuid
         AND product.empresa_id = sid.empresa_id
    ) note_cost ON true
   WHERE sid.fiscal = false OR sid.operational_document_id IS NULL
   GROUP BY sid.sale_id
), sale_profit AS (
  SELECT item.sale_id,
         COALESCE(SUM(COALESCE(
           item.gross_profit_snapshot,
           item.total_amount - item.quantity * COALESCE(item.unit_cost_snapshot, product.cost, 0)
         )), 0) AS original_profit
    FROM public.sale_items item
    LEFT JOIN public.products product
      ON product.id = item.product_id AND product.empresa_id = item.empresa_id
   GROUP BY item.sale_id
), eligible_collection AS (
  SELECT movement.sale_id,
         GREATEST(COALESCE(SUM(movement.credit - movement.debit), 0), 0) AS collected
    FROM public.current_account_movements movement
    JOIN public.payments payment
      ON payment.id = movement.payment_id AND payment.empresa_id = movement.empresa_id
   WHERE movement.sale_id IS NOT NULL
     AND payment.status::text = 'registrado'
     AND (
       LOWER(payment.method) NOT IN ('echeck', 'echeq', 'cheque')
       OR EXISTS (
         SELECT 1 FROM public.admin_echeqs echeq
          WHERE echeq.empresa_id = payment.empresa_id
            AND echeq.payment_id = payment.id
            AND echeq.status = 'cleared'
       )
     )
   GROUP BY movement.sale_id
), basis AS (
  SELECT entry.id,
         COALESCE(
           sale.source_net_amount - sale.source_cost_amount,
           sale_profit.original_profit,
           0
         ) AS original_profit,
         COALESCE(
           sale.source_net_amount - sale.source_cost_amount,
           sale_profit.original_profit,
           0
         ) + COALESCE(adjustment.profit_delta, 0) AS current_profit,
         GREATEST(COALESCE(sale.total_amount, 0) + COALESCE(adjustment.gross_delta, 0), 0) AS current_gross,
         LEAST(
           GREATEST(COALESCE(eligible_collection.collected, 0), 0),
           GREATEST(COALESCE(sale.total_amount, 0) + COALESCE(adjustment.gross_delta, 0), 0)
         ) AS collected
    FROM public.vendor_commission_entries entry
    JOIN public.sales sale ON sale.id = entry.sale_id AND sale.empresa_id = entry.empresa_id
    LEFT JOIN adjustment ON adjustment.sale_id = sale.id
    LEFT JOIN sale_profit ON sale_profit.sale_id = sale.id
    LEFT JOIN eligible_collection ON eligible_collection.sale_id = sale.id
), recalculated AS (
  SELECT basis.*,
         ROUND(GREATEST(basis.current_profit, 0) * entry.rate / 100, 2) AS commission_total
    FROM basis
    JOIN public.vendor_commission_entries entry ON entry.id = basis.id
)
UPDATE public.vendor_commission_entries entry
   SET profit_base_snapshot = ROUND(recalculated.original_profit, 2),
       current_profit_base = ROUND(recalculated.current_profit, 2),
       generated_total = recalculated.commission_total,
       current_gross_total = ROUND(recalculated.current_gross, 2),
       available_current = ROUND(
         recalculated.commission_total
         * CASE WHEN recalculated.current_gross > 0
             THEN LEAST(recalculated.collected / recalculated.current_gross, 1)
             ELSE 0 END,
         2
       ),
       status = CASE
         WHEN entry.current_net_base <= 0.005 THEN 'revertida'
         WHEN recalculated.commission_total <= 0.005 THEN 'sin_cobrar'
         WHEN recalculated.collected <= 0.005 THEN 'sin_cobrar'
         WHEN recalculated.collected + 0.005 >= recalculated.current_gross THEN 'disponible'
         ELSE 'parcial'
       END,
       reconciled_at = now(),
       updated_at = now()
  FROM recalculated
 WHERE entry.id = recalculated.id;

-- New commercial policy approved on 2026-12-11. It is prospective: the
-- reconciler chooses the policy version that was effective on delivery date.
INSERT INTO public.vendor_commission_policies (
  empresa_id, effective_from, recovery_days,
  new_first_rate, new_second_rate, new_recurring_rate,
  recovered_first_rate, recovered_second_rate, recovered_recurring_rate
)
SELECT company.id, DATE '2026-12-11', 90,
       20, 50, 20,
       20, 30, 20
  FROM public.empresas company
ON CONFLICT (empresa_id, effective_from) DO UPDATE
SET recovery_days = EXCLUDED.recovery_days,
    new_first_rate = EXCLUDED.new_first_rate,
    new_second_rate = EXCLUDED.new_second_rate,
    new_recurring_rate = EXCLUDED.new_recurring_rate,
    recovered_first_rate = EXCLUDED.recovered_first_rate,
    recovered_second_rate = EXCLUDED.recovered_second_rate,
    recovered_recurring_rate = EXCLUDED.recovered_recurring_rate;

COMMIT;
