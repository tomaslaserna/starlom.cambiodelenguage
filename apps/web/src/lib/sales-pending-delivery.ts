import { queryWithCompanyContext } from "@/lib/db";
import { normalizedOrderStatusSql } from "@/lib/order-status";
import { canonicalSalesSourceSql } from "@/lib/sales-source-sql";

export async function getPendingDeliveryTotal(companyId: number) {
  const result = await queryWithCompanyContext<{ total: string }>(
    companyId,
    `
      SELECT COALESCE(SUM(COALESCE(s.total_amount, 0)), 0)::text AS total
      FROM sales s
      WHERE s.empresa_id = $1
        AND ${canonicalSalesSourceSql("s")}
        AND ${normalizedOrderStatusSql("s")} IN ('cargado', 'confirmado')
    `,
    [companyId],
  );

  const total = Number(result.rows[0]?.total ?? 0);
  return Number.isFinite(total) ? total : 0;
}
