import { stockBalanceJoinsSql, stockMovementDeltaSql } from "@/lib/stock-balance-sql";
import { normalizedOrderStatusSql } from "@/lib/order-status";
import { canonicalSalesSourceSql } from "@/lib/sales-source-sql";

export const replenishmentInputSql = `
WITH delivery_dates AS (
 SELECT datos->>'id' AS sale_id,MIN(created_at::date) AS date
 FROM eventos_integracion WHERE empresa_id=$1 AND tipo='pedido.entregado' GROUP BY datos->>'id'
), returns AS (
 SELECT COALESCE(doc.sale_id,dd.sale_id) AS sale_id, entry->>'id' AS product_id,
   SUM((entry->>'quantity')::numeric) AS quantity
 FROM sales_internal_documents doc
 LEFT JOIN delivery_documents dd ON dd.id=doc.delivery_id AND dd.empresa_id=doc.empresa_id
 CROSS JOIN LATERAL jsonb_array_elements(doc.detail_json) entry
 WHERE doc.empresa_id=$1 AND doc.class_name='NC' AND (doc.fiscal=false OR doc.operational_document_id IS NULL)
   AND doc.stock_adjusted=true AND doc.issue_date < $2::date
 GROUP BY COALESCE(doc.sale_id,dd.sale_id),entry->>'id'
), delivered AS (
 SELECT si.product_id,s.id AS sale_id,s.client_id,GREATEST(s.sale_date::date,dd.date) AS date,
   GREATEST(0,SUM(si.quantity)-COALESCE(MAX(r.quantity),0)) AS quantity,
   COALESCE(MAX(r.quantity),0) AS returned_quantity
 FROM sale_items si JOIN sales s ON s.id=si.sale_id AND s.empresa_id=si.empresa_id
 LEFT JOIN delivery_dates dd ON dd.sale_id=s.id::text
 LEFT JOIN returns r ON r.sale_id=s.id AND r.product_id=si.product_id::text
 WHERE si.empresa_id=$1 AND si.product_id IS NOT NULL
   AND ${normalizedOrderStatusSql("s")}='entregado' AND ${canonicalSalesSourceSql("s")}
   AND s.sale_date >= $2::date - 180 AND s.sale_date < $2::date
   AND (dd.date IS NULL OR dd.date < $2::date)
 GROUP BY si.product_id,s.id,s.client_id,s.sale_date,dd.date
), history AS (
 SELECT product_id,jsonb_agg(jsonb_build_object('saleId',sale_id::text,'clientId',client_id::text,
   'date',date::text,'quantity',quantity) ORDER BY date,sale_id) AS events,
   SUM(returned_quantity) AS returned_quantity FROM delivered GROUP BY product_id
), ledger_daily AS (
 SELECT sm.product_id,sm.movement_date::date AS date,SUM(${stockMovementDeltaSql()}) AS delta
 FROM stock_movements sm WHERE sm.empresa_id=$1 AND sm.movement_date < $2::date
 GROUP BY sm.product_id,sm.movement_date::date
), ledger_intervals AS (
 SELECT product_id,date,SUM(delta) OVER(PARTITION BY product_id ORDER BY date) AS balance,
   LEAD(date,1,$2::date) OVER(PARTITION BY product_id ORDER BY date) AS next_date FROM ledger_daily
), stockouts AS (
 SELECT product_id,SUM(GREATEST(0,LEAST(next_date,$2::date)-GREATEST(date,$2::date-90)))
   FILTER(WHERE balance<=0) AS days FROM ledger_intervals GROUP BY product_id
)
SELECT p.id::text AS product_id,p.supplier_id::text,p.sku,p.name,supplier.display_name AS supplier,
 COALESCE(p.cost,0)::text AS unit_cost,stock_balance.physical::text AS current_stock,
 stock_balance.reserved::text AS reserved_stock,stock_balance.incoming::text AS pending_purchase,
 COALESCE(p.minimum_stock,0)::text AS minimum_stock,
 GREATEST(1,COALESCE(p.presentation_units,1))::text AS presentation_units,
 GREATEST(0,COALESCE(p.replenishment_days,0))::text AS replenishment_days,
 COALESCE(h.events,'[]'::jsonb) AS events,COALESCE(h.returned_quantity,0)::text AS returned_quantity,
 COALESCE(so.days,0)::int AS stockout_days
FROM products p LEFT JOIN suppliers supplier ON supplier.id=p.supplier_id AND supplier.empresa_id=p.empresa_id
${stockBalanceJoinsSql()}
LEFT JOIN history h ON h.product_id=p.id LEFT JOIN stockouts so ON so.product_id=p.id
WHERE p.empresa_id=$1 AND COALESCE(p.active,true)=true ORDER BY p.name,p.id`;
