import { ApiError } from "@/lib/api-response";
import type { AuthSession } from "@/lib/auth";
import { getCustomerFollowUp } from "@/lib/customer-follow-up";
import { queryWithCompanyContext } from "@/lib/db";
import {
  COMMISSIONS_ALL_READ_PERMISSION,
  COMMISSIONS_OWN_READ_PERMISSION,
  sessionAllows,
} from "@/lib/route-auth";
import { ensureVendorCommissionBackfill } from "@/lib/vendor-commissions";

export type CommissionSellerOption = { id: string; name: string };
export type VendorCommissionRow = {
  saleId: string;
  saleNumber: string;
  clientId: string;
  clientName: string;
  clientPhone: string;
  deliveredAt: string;
  cycleType: "nuevo" | "recuperado" | "continuidad";
  purchaseNumber: number;
  netBase: number;
  grossTotal: number;
  rate: number;
  commissionTotal: number;
  commissionAvailable: number;
  status: string;
};

export type VendorProfileDashboard = {
  seller: CommissionSellerOption;
  canSelectSeller: boolean;
  kpis: {
    closedClientsThisMonth: number;
    monthSales: number;
    monthSalesCount: number;
    ownClients: number;
    assignedClients: number;
    customersToRepurchase: number;
    assignedCustomersToClose: number;
    activeQuotes: number;
  };
  commission: {
    available: number;
    total: number;
    generatedThisMonth: number;
    releasedThisMonth: number;
  };
  commissionEntries: VendorCommissionRow[];
  unresolvedSales: number;
};

async function canReadAll(session: AuthSession) {
  return sessionAllows(session, [COMMISSIONS_ALL_READ_PERMISSION]);
}

export async function listCommissionSellers(session: AuthSession): Promise<CommissionSellerOption[]> {
  const all = await canReadAll(session);
  if (!all) {
    if (!(await sessionAllows(session, [COMMISSIONS_OWN_READ_PERMISSION]))) return [];
    return [{ id: session.userId, name: session.displayName || session.username }];
  }
  const result = await queryWithCompanyContext<{ id: string; name: string }>(
    session.companyId,
    `SELECT DISTINCT p.id::text AS id,
            COALESCE(NULLIF(BTRIM(p.full_name), ''), NULLIF(BTRIM(p.username), ''), 'Vendedor') AS name
       FROM usuario_empresa ue
       JOIN profiles p ON p.id = ue.id_usuario
      WHERE ue.empresa_id = $1 AND ue.activo = TRUE
      ORDER BY name, id`,
    [session.companyId],
  );
  return result.rows;
}

export async function getVendorProfileDashboard(
  session: AuthSession,
  requestedSellerId?: string,
): Promise<VendorProfileDashboard> {
  const sellerId = requestedSellerId?.trim() || session.userId;
  const all = await canReadAll(session);
  if (sellerId !== session.userId && !all) {
    throw new ApiError(403, "No tenés permiso para ver las comisiones de otro vendedor");
  }
  if (!all && !(await sessionAllows(session, [COMMISSIONS_OWN_READ_PERMISSION]))) {
    throw new ApiError(403, "No tenés permiso para ver comisiones");
  }

  await ensureVendorCommissionBackfill(session.companyId);

  const sellerResult = await queryWithCompanyContext<{ id: string; name: string }>(
    session.companyId,
    `SELECT p.id::text AS id,
            COALESCE(NULLIF(BTRIM(p.full_name), ''), NULLIF(BTRIM(p.username), ''), 'Vendedor') AS name
       FROM profiles p JOIN usuario_empresa ue ON ue.id_usuario = p.id
      WHERE p.id = $2::uuid AND ue.empresa_id = $1 AND ue.activo = TRUE LIMIT 1`,
    [session.companyId, sellerId],
  );
  const seller = sellerResult.rows[0];
  if (!seller) throw new ApiError(404, "Vendedor no encontrado");

  const [metricsResult, commissionResult, clientsResult, unresolvedResult, releasesResult] = await Promise.all([
    queryWithCompanyContext<{
      closed_clients: string; month_sales: string; month_sales_count: string;
      own_clients: string; assigned_clients: string; active_quotes: string; assigned_to_close: string;
    }>(session.companyId, `
      SELECT
        (SELECT COUNT(DISTINCT vce.client_id) FROM vendor_commission_entries vce
          WHERE vce.empresa_id = $1 AND vce.seller_id = $2::uuid
            AND vce.cycle_type IN ('nuevo','recuperado') AND vce.cycle_purchase_number = 1
            AND vce.delivered_at >= date_trunc('month', CURRENT_DATE))::text AS closed_clients,
        (SELECT COALESCE(SUM(vce.current_net_base), 0) FROM vendor_commission_entries vce
          WHERE vce.empresa_id = $1 AND vce.seller_id = $2::uuid
            AND vce.delivered_at >= date_trunc('month', CURRENT_DATE))::text AS month_sales,
        (SELECT COUNT(*) FROM vendor_commission_entries vce
          WHERE vce.empresa_id = $1 AND vce.seller_id = $2::uuid
            AND vce.delivered_at >= date_trunc('month', CURRENT_DATE))::text AS month_sales_count,
        (SELECT COUNT(DISTINCT c.id) FROM clients c
          WHERE c.empresa_id = $1 AND c.origin_seller_id = $2::uuid)::text AS own_clients,
        (SELECT COUNT(DISTINCT c.id) FROM clients c
          WHERE c.empresa_id = $1 AND c.assigned_seller_id = $2::uuid)::text AS assigned_clients,
        (SELECT COUNT(*) FROM quotes q
          WHERE q.empresa_id = $1 AND q.seller_id = $2::uuid AND q.status = 'pendiente'
            AND q.created_at::date + q.validity_days >= CURRENT_DATE)::text AS active_quotes,
        (SELECT COUNT(DISTINCT q.client_id) FROM quotes q
          WHERE q.empresa_id = $1 AND q.seller_id = $2::uuid AND q.client_id IS NOT NULL
            AND q.status = 'pendiente' AND q.created_at::date + q.validity_days >= CURRENT_DATE)::text AS assigned_to_close
    `, [session.companyId, sellerId]),
    queryWithCompanyContext<{
      sale_id: string; sale_number: string; client_id: string; client_name: string; client_phone: string;
      delivered_at: string; cycle_type: "nuevo" | "recuperado" | "continuidad"; cycle_purchase_number: string;
      current_net_base: string; current_gross_total: string; rate: string; generated_total: string;
      available_current: string; status: string;
    }>(session.companyId, `
      SELECT vce.sale_id::text, COALESCE(s.sale_number, '') AS sale_number,
             vce.client_id::text, COALESCE(c.display_name, c.legal_name, s.client_name, '') AS client_name,
             COALESCE(c.phone, '') AS client_phone, vce.delivered_at::text,
             vce.cycle_type, vce.cycle_purchase_number::text, vce.current_net_base::text,
             vce.current_gross_total::text, vce.rate::text, vce.generated_total::text,
             vce.available_current::text, vce.status
        FROM vendor_commission_entries vce
        JOIN sales s ON s.id = vce.sale_id AND s.empresa_id = vce.empresa_id
        LEFT JOIN clients c ON c.id = vce.client_id AND c.empresa_id = vce.empresa_id
       WHERE vce.empresa_id = $1 AND vce.seller_id = $2::uuid
       ORDER BY vce.delivered_at DESC, vce.sale_id DESC
    `, [session.companyId, sellerId]),
    queryWithCompanyContext<{ id: string }>(session.companyId, `
      SELECT c.id::text FROM clients c
       WHERE c.empresa_id = $1
         AND (c.origin_seller_id = $2::uuid OR c.assigned_seller_id = $2::uuid)
    `, [session.companyId, sellerId]),
    queryWithCompanyContext<{ count: string }>(session.companyId, `
      SELECT COUNT(*)::text AS count FROM sales s
       WHERE s.empresa_id = $1 AND s.seller_id IS NULL
         AND COALESCE(s.order_status::text, s.status::text, '') = 'entregado'
         AND COALESCE(s.sale_date, s.created_at::date) >= DATE '2026-12-01'
    `, [session.companyId]),
    queryWithCompanyContext<{ released: string }>(session.companyId, `
      SELECT COALESCE(SUM(GREATEST(event.available_delta, 0)), 0)::text AS released
        FROM vendor_commission_events event
       WHERE event.empresa_id = $1 AND event.seller_id = $2::uuid
         AND event.occurred_at >= date_trunc('month', CURRENT_DATE)
    `, [session.companyId, sellerId]),
  ]);

  const commissionEntries: VendorCommissionRow[] = commissionResult.rows.map((row) => ({
    saleId: row.sale_id, saleNumber: row.sale_number, clientId: row.client_id,
    clientName: row.client_name, clientPhone: row.client_phone, deliveredAt: row.delivered_at,
    cycleType: row.cycle_type, purchaseNumber: Number(row.cycle_purchase_number),
    netBase: Number(row.current_net_base), grossTotal: Number(row.current_gross_total), rate: Number(row.rate),
    commissionTotal: Number(row.generated_total), commissionAvailable: Number(row.available_current), status: row.status,
  }));
  const total = commissionEntries.reduce((sum, row) => sum + row.commissionTotal, 0);
  const available = commissionEntries.reduce((sum, row) => sum + row.commissionAvailable, 0);
  const monthEntries = commissionEntries.filter((row) => {
    const delivered = new Date(row.deliveredAt);
    const now = new Date();
    return delivered.getFullYear() === now.getFullYear() && delivered.getMonth() === now.getMonth();
  });

  const customerIds = new Set(clientsResult.rows.map((row) => row.id));
  const followUp = await getCustomerFollowUp(session.companyId);
  const repurchaseIds = new Set<string>();
  for (const key of ["contactar", "riesgo"] as const) {
    for (const item of (followUp.groups[key] ?? []) as Array<{ customerId?: unknown }>) {
      const id = String(item.customerId ?? "");
      if (customerIds.has(id)) repurchaseIds.add(id);
    }
  }
  const metric = metricsResult.rows[0];
  return {
    seller,
    canSelectSeller: all,
    kpis: {
      closedClientsThisMonth: Number(metric?.closed_clients ?? 0),
      monthSales: Number(metric?.month_sales ?? 0),
      monthSalesCount: Number(metric?.month_sales_count ?? 0),
      ownClients: Number(metric?.own_clients ?? 0),
      assignedClients: Number(metric?.assigned_clients ?? 0),
      customersToRepurchase: repurchaseIds.size,
      assignedCustomersToClose: Number(metric?.assigned_to_close ?? 0),
      activeQuotes: Number(metric?.active_quotes ?? 0),
    },
    commission: {
      available,
      total,
      generatedThisMonth: monthEntries.reduce((sum, row) => sum + row.commissionTotal, 0),
      releasedThisMonth: Number(releasesResult.rows[0]?.released ?? 0),
    },
    commissionEntries,
    unresolvedSales: Number(unresolvedResult.rows[0]?.count ?? 0),
  };
}
