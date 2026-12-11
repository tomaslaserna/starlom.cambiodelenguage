import { ApiError } from "@/lib/api-response";
import type { AuthSession } from "@/lib/auth";
import { buildCrmMissions } from "@/lib/crm-missions";
import { queryWithCompanyContext } from "@/lib/db";
import { normalizedOrderStatusSql } from "@/lib/order-status";
import {
  COMMISSIONS_ALL_READ_PERMISSION,
  COMMISSIONS_OWN_READ_PERMISSION,
  sessionAllows,
} from "@/lib/route-auth";
import { ensureVendorCommissionBackfill } from "@/lib/vendor-commissions";
import { ensureVendorScoreSnapshot } from "@/lib/vendor-score";
import { getSalesMissionStates } from "@/lib/sales-missions";
import { canonicalSalesSourceSql } from "@/lib/sales-source-sql";
import { adjustedSalesAmountSql } from "@/lib/sales-vat";
import { localDateIso } from "@/lib/timezone";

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
  profitBase: number;
  grossTotal: number;
  rate: number;
  commissionTotal: number;
  commissionAvailable: number;
  status: string;
};

export type VendorOwnSaleRow = {
  saleId: string;
  saleNumber: string;
  clientId: string;
  clientName: string;
  deliveredOn: string;
  grossTotal: number;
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
  ownSalesThisMonth: VendorOwnSaleRow[];
  commission: {
    available: number;
    total: number;
    generatedThisMonth: number;
    releasedThisMonth: number;
  };
  commissionEntries: VendorCommissionRow[];
  unresolvedSales: number;
  score: {
    value: number | null; status: "consolidated" | "provisional" | "insufficient";
    components: { acquisition: number | null; reactivation: number | null; development: number | null; collections: number | null };
    estimatedDevelopment: boolean; evidence: Record<string, number>;
  };
  scoreHistory: Array<{ periodEnd: string; score: number | null; status: string }>;
  scoreDrivers: Array<{ clientName: string; eventType: string; occurredAt: string; inactivityDays: number | null; units: number }>;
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

  const sellerResult = await queryWithCompanyContext<{ id: string; name: string; username: string; email: string; role: string }>(
    session.companyId,
    `SELECT p.id::text AS id,
            COALESCE(NULLIF(BTRIM(p.full_name), ''), NULLIF(BTRIM(p.username), ''), 'Vendedor') AS name,
            COALESCE(p.username, '') AS username, COALESCE(p.email, '') AS email, ue.role::text AS role
       FROM profiles p JOIN usuario_empresa ue ON ue.id_usuario = p.id
      WHERE p.id = $2::uuid AND ue.empresa_id = $1 AND ue.activo = TRUE LIMIT 1`,
    [session.companyId, sellerId],
  );
  const seller = sellerResult.rows[0];
  if (!seller) throw new ApiError(404, "Vendedor no encontrado");
  await ensureVendorScoreSnapshot(session.companyId, sellerId);

  // Importacion diferida: crm.ts consume este dashboard para el resumen del motor.
  // Al resolverla dentro de la funcion evitamos un ciclo de inicializacion y usamos
  // exactamente el mismo alcance de cartera que ve el vendedor en Misiones.
  const { getVendorClients } = await import("@/lib/crm");
  const targetSellerSession: AuthSession = sellerId === session.userId ? session : {
    ...session,
    userId: seller.id,
    username: seller.username || seller.name,
    email: seller.email || "",
    displayName: seller.name,
    role: seller.role || "vendedor",
  };

  const [metricsResult, ownSalesResult, commissionResult, vendorClients, unresolvedResult, releasesResult, scoreResult, scoreHistoryResult, scoreDriversResult] = await Promise.all([
    queryWithCompanyContext<{
      closed_clients: string;
      own_clients: string; assigned_clients: string; active_quotes: string; assigned_to_close: string;
    }>(session.companyId, `
      SELECT
        (SELECT COUNT(DISTINCT closed.client_id) FROM (
          SELECT s.client_id
            FROM sales s JOIN clients c ON c.id = s.client_id AND c.empresa_id = s.empresa_id
           WHERE s.empresa_id = $1 AND c.origin_seller_id = $2::uuid
             AND ${canonicalSalesSourceSql("s")} AND ${normalizedOrderStatusSql("s")} = 'entregado'
             AND COALESCE(s.sale_date, s.created_at::date) >= date_trunc('month', CURRENT_DATE)::date
             AND NOT EXISTS (
               SELECT 1 FROM sales prior
                WHERE prior.empresa_id = s.empresa_id AND prior.client_id = s.client_id
                  AND ${canonicalSalesSourceSql("prior")} AND ${normalizedOrderStatusSql("prior")} = 'entregado'
                  AND COALESCE(prior.sale_date, prior.created_at::date) < date_trunc('month', CURRENT_DATE)::date
             )
          UNION ALL
          SELECT event.client_id FROM vendor_portfolio_events event
           WHERE event.empresa_id = $1 AND event.seller_id = $2::uuid
             AND event.event_type IN ('acquisition','reactivation_score','reactivation_commission')
             AND event.occurred_at >= date_trunc('month', CURRENT_DATE)
        ) closed)::text AS closed_clients,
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
      sale_id: string; sale_number: string; client_id: string; client_name: string;
      delivered_on: string; gross_total: string;
    }>(session.companyId, `
      SELECT s.id::text AS sale_id, COALESCE(s.sale_number, '') AS sale_number,
             c.id::text AS client_id, COALESCE(c.display_name, c.legal_name, s.client_name, '') AS client_name,
             COALESCE(s.sale_date, s.created_at::date)::text AS delivered_on,
             ${adjustedSalesAmountSql("s.total_amount", "s")}::text AS gross_total
        FROM sales s
        JOIN clients c ON c.id = s.client_id AND c.empresa_id = s.empresa_id
       WHERE s.empresa_id = $1 AND c.origin_seller_id = $2::uuid
         AND ${canonicalSalesSourceSql("s")} AND ${normalizedOrderStatusSql("s")} = 'entregado'
         AND COALESCE(s.sale_date, s.created_at::date) >= date_trunc('month', CURRENT_DATE)::date
         AND COALESCE(s.sale_date, s.created_at::date) < (date_trunc('month', CURRENT_DATE) + INTERVAL '1 month')::date
       ORDER BY COALESCE(s.sale_date, s.created_at::date) DESC, s.id DESC
    `, [session.companyId, sellerId]),
    queryWithCompanyContext<{
      sale_id: string; sale_number: string; client_id: string; client_name: string; client_phone: string;
      delivered_at: string; cycle_type: "nuevo" | "recuperado" | "continuidad"; cycle_purchase_number: string;
      current_profit_base: string; current_gross_total: string; rate: string; generated_total: string;
      available_current: string; status: string;
    }>(session.companyId, `
      SELECT vce.sale_id::text, COALESCE(s.sale_number, '') AS sale_number,
             vce.client_id::text, COALESCE(c.display_name, c.legal_name, s.client_name, '') AS client_name,
             COALESCE(c.phone, '') AS client_phone, vce.delivered_at::text,
             vce.cycle_type, vce.cycle_purchase_number::text, vce.current_profit_base::text,
             vce.current_gross_total::text, vce.rate::text, vce.generated_total::text,
             vce.available_current::text, vce.status
        FROM vendor_commission_entries vce
        JOIN sales s ON s.id = vce.sale_id AND s.empresa_id = vce.empresa_id
        LEFT JOIN clients c ON c.id = vce.client_id AND c.empresa_id = vce.empresa_id
       WHERE vce.empresa_id = $1 AND vce.seller_id = $2::uuid
       ORDER BY vce.delivered_at DESC, vce.sale_id DESC
    `, [session.companyId, sellerId]),
    getVendorClients(targetSellerSession),
    all ? queryWithCompanyContext<{ count: string }>(session.companyId, `
      SELECT COUNT(*)::text AS count FROM sales s
       WHERE s.empresa_id = $1 AND s.seller_id IS NULL
         AND COALESCE(s.order_status::text, s.status::text, '') = 'entregado'
         AND COALESCE(s.sale_date, s.created_at::date) >= DATE '2026-12-01'
    `, [session.companyId]) : Promise.resolve({ rows: [{ count: "0" }] }),
    queryWithCompanyContext<{ released: string }>(session.companyId, `
      SELECT GREATEST(COALESCE(SUM(event.available_delta), 0), 0)::text AS released
        FROM vendor_commission_events event
       WHERE event.empresa_id = $1 AND event.seller_id = $2::uuid
         AND event.occurred_at >= date_trunc('month', CURRENT_DATE)
    `, [session.companyId, sellerId]),
    queryWithCompanyContext<{ score: string | null; status: "consolidated" | "provisional" | "insufficient"; acquisition_score: string | null; reactivation_score: string | null; development_score: string | null; collections_score: string | null; development_estimated: boolean; evidence: Record<string, number> }>(session.companyId, `SELECT score::text,status,acquisition_score::text,reactivation_score::text,development_score::text,collections_score::text,development_estimated,evidence FROM vendor_score_snapshots WHERE empresa_id=$1 AND seller_id=$2::uuid AND superseded_at IS NULL ORDER BY period_end DESC LIMIT 1`, [session.companyId, sellerId]),
    queryWithCompanyContext<{ period_end: string; score: string | null; status: string }>(session.companyId, `SELECT DISTINCT ON (date_trunc('month', period_end)) period_end::text,score::text,status FROM vendor_score_snapshots WHERE empresa_id=$1 AND seller_id=$2::uuid AND superseded_at IS NULL AND period_end >= CURRENT_DATE - INTERVAL '12 months' ORDER BY date_trunc('month', period_end), period_end DESC`, [session.companyId, sellerId]),
    queryWithCompanyContext<{ client_name: string; event_type: string; occurred_at: string; inactivity_days: string | null; score_units: string }>(session.companyId, `SELECT COALESCE(c.display_name,c.legal_name,'Cliente') AS client_name,event.event_type,event.occurred_at::text,event.inactivity_days::text,event.score_units::text FROM vendor_portfolio_events event JOIN clients c ON c.id=event.client_id AND c.empresa_id=event.empresa_id WHERE event.empresa_id=$1 AND event.seller_id=$2::uuid ORDER BY event.occurred_at DESC LIMIT 8`, [session.companyId, sellerId]),
  ]);

  const ownSalesThisMonth: VendorOwnSaleRow[] = ownSalesResult.rows.map((row) => ({
    saleId: row.sale_id,
    saleNumber: row.sale_number,
    clientId: row.client_id,
    clientName: row.client_name,
    deliveredOn: row.delivered_on,
    grossTotal: Number(row.gross_total),
  }));

  const commissionEntries: VendorCommissionRow[] = commissionResult.rows.map((row) => ({
    saleId: row.sale_id, saleNumber: row.sale_number, clientId: row.client_id,
    clientName: row.client_name, clientPhone: row.client_phone, deliveredAt: row.delivered_at,
    cycleType: row.cycle_type, purchaseNumber: Number(row.cycle_purchase_number),
    profitBase: Number(row.current_profit_base), grossTotal: Number(row.current_gross_total), rate: Number(row.rate),
    commissionTotal: Number(row.generated_total), commissionAvailable: Number(row.available_current), status: row.status,
  }));
  const total = commissionEntries.reduce((sum, row) => sum + row.commissionTotal, 0);
  const available = commissionEntries.reduce((sum, row) => sum + row.commissionAvailable, 0);
  const monthEntries = commissionEntries.filter((row) => {
    const delivered = new Date(row.deliveredAt);
    const now = new Date();
    return delivered.getFullYear() === now.getFullYear() && delivered.getMonth() === now.getMonth();
  });

  const missionStates = await getSalesMissionStates(targetSellerSession);
  const visibleRepurchases = buildCrmMissions({
    clients: vendorClients,
    leads: [],
    quotes: { vigentes: [], por_vencer: [], vencidos: [], aceptados: [] },
    missionStates,
    today: localDateIso(),
  }).filter((mission) => mission.lane === "recompra");
  const metric = metricsResult.rows[0];
  const scoreRow = scoreResult.rows[0];
  return {
    seller,
    canSelectSeller: all,
    kpis: {
      closedClientsThisMonth: Number(metric?.closed_clients ?? 0),
      monthSales: ownSalesThisMonth.reduce((sum, row) => sum + row.grossTotal, 0),
      monthSalesCount: ownSalesThisMonth.length,
      ownClients: Number(metric?.own_clients ?? 0),
      assignedClients: Number(metric?.assigned_clients ?? 0),
      customersToRepurchase: visibleRepurchases.length,
      assignedCustomersToClose: Number(metric?.assigned_to_close ?? 0),
      activeQuotes: Number(metric?.active_quotes ?? 0),
    },
    ownSalesThisMonth,
    commission: {
      available,
      total,
      generatedThisMonth: monthEntries.reduce((sum, row) => sum + row.commissionTotal, 0),
      releasedThisMonth: Number(releasesResult.rows[0]?.released ?? 0),
    },
    commissionEntries,
    unresolvedSales: Number(unresolvedResult.rows[0]?.count ?? 0),
    score: {
      value: scoreRow?.score === null || scoreRow?.score === undefined ? null : Number(scoreRow.score),
      status: scoreRow?.status ?? "insufficient",
      components: { acquisition: scoreRow?.acquisition_score == null ? null : Number(scoreRow.acquisition_score), reactivation: scoreRow?.reactivation_score == null ? null : Number(scoreRow.reactivation_score), development: scoreRow?.development_score == null ? null : Number(scoreRow.development_score), collections: scoreRow?.collections_score == null ? null : Number(scoreRow.collections_score) },
      estimatedDevelopment: scoreRow?.development_estimated ?? false,
      evidence: scoreRow?.evidence ?? {},
    },
    scoreHistory: scoreHistoryResult.rows.map((row) => ({ periodEnd: row.period_end, score: row.score == null ? null : Number(row.score), status: row.status })),
    scoreDrivers: scoreDriversResult.rows.map((row) => ({ clientName: row.client_name, eventType: row.event_type, occurredAt: row.occurred_at, inactivityDays: row.inactivity_days == null ? null : Number(row.inactivity_days), units: Number(row.score_units) })),
  };
}
