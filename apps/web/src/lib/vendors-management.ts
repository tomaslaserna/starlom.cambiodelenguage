import { queryWithCompanyContext } from "@/lib/db";
import { normalizedOrderStatusSql } from "@/lib/order-status";
import { canonicalSalesSourceSql } from "@/lib/sales-source-sql";
import { adjustedSalesAmountSql } from "@/lib/sales-vat";
import { reconcileVendorCommissions } from "@/lib/vendor-commissions";

export async function getVendorManagement(companyId: number) {
  await reconcileVendorCommissions(companyId);
  const result = await queryWithCompanyContext<{
    seller_id: string; vendor: string; clients: string; sales_count: string; sales_total: string;
    quotes_count: string; accepted_quotes: string; goal_sales: string; goal_clients: string;
    commission_total: string; commission_available: string;
  }>(companyId, `
    WITH vendors AS (
      SELECT DISTINCT p.id AS seller_id,
             COALESCE(NULLIF(BTRIM(p.full_name), ''), NULLIF(BTRIM(p.username), ''), p.email) AS vendor
        FROM usuario_empresa ue JOIN profiles p ON p.id = ue.id_usuario
       WHERE ue.empresa_id = $1 AND ue.activo = TRUE
    ), clients AS (
      SELECT seller_id, COUNT(DISTINCT client_id) AS clients FROM (
        SELECT origin_seller_id AS seller_id, id AS client_id FROM clients WHERE empresa_id = $1 AND origin_seller_id IS NOT NULL
        UNION
        SELECT assigned_seller_id, id FROM clients WHERE empresa_id = $1 AND assigned_seller_id IS NOT NULL
      ) ownership GROUP BY seller_id
    ), sales AS (
      SELECT s.seller_id, COUNT(*) AS sales_count,
             COALESCE(SUM(${adjustedSalesAmountSql("s.total_amount", "s")}), 0) AS sales_total
        FROM sales s
       WHERE s.empresa_id = $1 AND s.seller_id IS NOT NULL AND ${canonicalSalesSourceSql("s")}
         AND s.sale_date >= date_trunc('month', CURRENT_DATE)::date
         AND s.sale_date < (date_trunc('month', CURRENT_DATE) + INTERVAL '1 month')::date
         AND ${normalizedOrderStatusSql("s")} = 'entregado'
       GROUP BY s.seller_id
    ), quotes AS (
      SELECT q.seller_id, COUNT(*) AS quotes_count,
             COUNT(*) FILTER (WHERE q.status = 'aceptada') AS accepted_quotes
        FROM quotes q WHERE q.empresa_id = $1 AND q.seller_id IS NOT NULL GROUP BY q.seller_id
    ), goals AS (
      SELECT UPPER(BTRIM(vendor)) AS vendor, goal_sales, goal_clients FROM vendor_goals
       WHERE empresa_id = $1 AND period = date_trunc('month', CURRENT_DATE)::date
    ), commissions AS (
      SELECT seller_id, COALESCE(SUM(generated_total), 0) AS commission_total,
             COALESCE(SUM(available_current), 0) AS commission_available
        FROM vendor_commission_entries WHERE empresa_id = $1 GROUP BY seller_id
    )
    SELECT v.seller_id::text, v.vendor, COALESCE(c.clients, 0)::text AS clients,
           COALESCE(s.sales_count, 0)::text AS sales_count, COALESCE(s.sales_total, 0)::text AS sales_total,
           COALESCE(q.quotes_count, 0)::text AS quotes_count, COALESCE(q.accepted_quotes, 0)::text AS accepted_quotes,
           COALESCE(g.goal_sales, 0)::text AS goal_sales, COALESCE(g.goal_clients, 0)::text AS goal_clients,
           COALESCE(cm.commission_total, 0)::text AS commission_total,
           COALESCE(cm.commission_available, 0)::text AS commission_available
      FROM vendors v LEFT JOIN clients c ON c.seller_id = v.seller_id
      LEFT JOIN sales s ON s.seller_id = v.seller_id LEFT JOIN quotes q ON q.seller_id = v.seller_id
      LEFT JOIN goals g ON g.vendor = UPPER(BTRIM(v.vendor)) LEFT JOIN commissions cm ON cm.seller_id = v.seller_id
     WHERE COALESCE(v.vendor, '') <> '' ORDER BY v.vendor
  `, [companyId]);

  const unresolved = await queryWithCompanyContext<{ count: string }>(companyId, `
    SELECT COUNT(*)::text AS count FROM sales
     WHERE empresa_id = $1 AND seller_id IS NULL
       AND COALESCE(order_status::text, status::text, '') = 'entregado'
       AND COALESCE(sale_date, created_at::date) >= DATE '2026-12-01'
  `, [companyId]);
  const vendors = result.rows.map((row) => {
    const quotes = Number(row.quotes_count); const accepted = Number(row.accepted_quotes);
    return {
      sellerId: row.seller_id, vendor: row.vendor, clients: Number(row.clients),
      salesCount: Number(row.sales_count), salesTotal: Number(row.sales_total), quotes,
      acceptedQuotes: accepted, closeRate: quotes > 0 ? accepted / quotes * 100 : 0,
      goalSales: Number(row.goal_sales), goalClients: Number(row.goal_clients),
      commissionTotal: Number(row.commission_total), commissionAvailable: Number(row.commission_available),
    };
  });
  return {
    vendors,
    meta: {
      count: vendors.length, clients: vendors.reduce((sum, item) => sum + item.clients, 0),
      salesTotal: vendors.reduce((sum, item) => sum + item.salesTotal, 0),
      commissionTotal: vendors.reduce((sum, item) => sum + item.commissionTotal, 0),
      commissionAvailable: vendors.reduce((sum, item) => sum + item.commissionAvailable, 0),
      unresolvedSales: Number(unresolved.rows[0]?.count ?? 0),
    },
  };
}
