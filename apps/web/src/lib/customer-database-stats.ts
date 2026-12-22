import { queryWithCompanyContext } from "@/lib/db";
import { normalizedOrderStatusSql } from "@/lib/order-status";
import { canonicalSalesSourceSql } from "@/lib/sales-source-sql";
import { localDateIso } from "@/lib/timezone";
import { classifyCustomerActivity, CUSTOMER_COMMERCIAL_STATES, type CustomerCommercialActivity, type CustomerCommercialState } from "@/lib/customer-rhythm";

export type CustomerActivityRow = {
  client_id: string;
  name: string;
  enabled: boolean;
  phone: string;
  seller: string;
  dates: string[];
};

export type CustomerDatabaseStats = {
  total: number;
  enabled: number;
  disabled: number;
  commercial: Record<CustomerCommercialState, number>;
};

export type CustomerDatabaseActivity = {
  stats: CustomerDatabaseStats;
  byId: Record<string, CustomerActivityRow & CustomerCommercialActivity & { habitual: boolean }>;
};

export function customerActivityStatus(state: CustomerCommercialState, purchases = 0, daysSince: number | null = null) {
  // A first purchase is active for 30 days while there is not yet an individual cycle.
  if (state === "sin_historial") return purchases > 0 && daysSince !== null && daysSince <= 30 ? "activo" : "inactivo";
  return state === "perdido" ? "inactivo" : state === "riesgo" ? "riesgo" : "activo";
}

export function hasMonthlyPurchases(dates: readonly string[], asOfDate: string) {
  const current = new Date(`${asOfDate}T00:00:00Z`);
  const months = new Set(dates.filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= asOfDate).map(date => date.slice(0, 7)));
  return [1, 2, 3].every(offset => months.has(new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - offset, 1)).toISOString().slice(0, 7)));
}

export function customerStatusCounts(activity: CustomerDatabaseActivity) {
  const counts = { activo: 0, riesgo: 0, inactivo: 0, habitual: 0 };
  for (const row of Object.values(activity.byId)) {
    counts[customerActivityStatus(row.state, row.purchases, row.daysSinceLastPurchase)]++;
    if (row.habitual) counts.habitual++;
  }
  return counts;
}

export const CUSTOMER_ACTIVITY_LABELS = { activo: "Activo", riesgo: "En riesgo", inactivo: "Inactivo" } as const;

export function normalizeCustomerFilters(status?: string, commercial?: string) {
  return {
    status: status === "activo" || status === "inactivo" || status === "riesgo" ? status : undefined,
    commercial: CUSTOMER_COMMERCIAL_STATES.includes(commercial as CustomerCommercialState)
      ? commercial as CustomerCommercialState : undefined,
  };
}

export function filterCustomerActivity(activity: CustomerDatabaseActivity, status?: string, commercial?: string, habitual = false): CustomerDatabaseActivity {
  const filters = normalizeCustomerFilters(status, commercial);
  const byId = Object.fromEntries(Object.entries(activity.byId).filter(([, row]) =>
    (!filters.status || customerActivityStatus(row.state, row.purchases, row.daysSinceLastPurchase) === filters.status) &&
    (!habitual || row.habitual) &&
    (!filters.commercial || row.state === filters.commercial)));
  const stats: CustomerDatabaseStats = {
    total: 0, enabled: 0, disabled: 0,
    commercial: Object.fromEntries(CUSTOMER_COMMERCIAL_STATES.map(state => [state, 0])) as Record<CustomerCommercialState, number>,
  };
  for (const row of Object.values(byId)) {
    stats.total++;
    stats[row.enabled ? "enabled" : "disabled"]++;
    stats.commercial[row.state]++;
  }
  return { stats, byId };
}

export function summarizeCustomerActivity(rows: CustomerActivityRow[], asOfDate: string): CustomerDatabaseActivity {
  const stats: CustomerDatabaseStats = {
    total: rows.length, enabled: 0, disabled: 0,
    commercial: Object.fromEntries(CUSTOMER_COMMERCIAL_STATES.map(state => [state, 0])) as Record<CustomerCommercialState, number>,
  };
  const byId: CustomerDatabaseActivity["byId"] = {};
  for (const row of rows) {
    const activity = classifyCustomerActivity(row.dates, asOfDate);
    byId[row.client_id] = { ...row, ...activity,
      habitual: customerActivityStatus(activity.state, activity.purchases, activity.daysSinceLastPurchase) === "activo" && hasMonthlyPurchases(row.dates, asOfDate),
    };
    stats[row.enabled ? "enabled" : "disabled"] += 1;
    stats.commercial[activity.state] += 1;
  }
  return { stats, byId };
}

export async function getCustomerDatabaseActivity(
  companyId: number,
  customerIds: string[] | null,
  asOfDate = localDateIso(),
  filters: { query?: string | null; businessSegment?: string | null; portfolio?: string | null } = {},
): Promise<CustomerDatabaseActivity> {
  if (customerIds?.length === 0) return summarizeCustomerActivity([], asOfDate);
  const params: unknown[] = [companyId, asOfDate];
  const where = ["c.empresa_id = $1"];
  if (filters.portfolio === "mayorista" || filters.portfolio === "minorista") {
    where.push(`c.portfolio = $${params.push(filters.portfolio)}`);
  }
  if (customerIds !== null) where.push(`c.id = ANY($${params.push(customerIds)}::uuid[])`);
  if (filters.query?.trim()) {
    const pattern = `%${filters.query.trim().replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
    const n = params.push(pattern);
    where.push(`(c.display_name ILIKE $${n} ESCAPE '\\' OR c.legal_name ILIKE $${n} ESCAPE '\\' OR c.tax_id ILIKE $${n} ESCAPE '\\' OR c.phone ILIKE $${n} ESCAPE '\\')`);
  }
  const segment = filters.businessSegment?.trim();
  if (segment === "unclassified") where.push("NULLIF(BTRIM(c.business_segment), '') IS NULL");
  else if (segment) where.push(`c.business_segment = $${params.push(segment)}`);
  const result = await queryWithCompanyContext<CustomerActivityRow>(companyId, `
    SELECT c.id::text AS client_id, c.display_name AS name, c.active AS enabled,
      COALESCE(c.phone, '') AS phone, COALESCE(c.seller_name, '') AS seller,
      COALESCE(array_agg(DISTINCT s.sale_date::text ORDER BY s.sale_date::text)
        FILTER (WHERE s.sale_date IS NOT NULL), '{}'::text[]) AS dates
    FROM clients c
    LEFT JOIN sales s ON s.empresa_id = c.empresa_id AND s.client_id = c.id
      AND ${canonicalSalesSourceSql("s")}
      AND ${normalizedOrderStatusSql("s")} = 'entregado'
      AND s.sale_date <= $2::date
    WHERE ${where.join(" AND ")}
    GROUP BY c.id ORDER BY c.display_name, c.id`, params);
  return summarizeCustomerActivity(result.rows, asOfDate);
}

export async function getCustomerDatabaseStats(companyId: number, customerIds: string[] | null, asOfDate = localDateIso()) {
  return (await getCustomerDatabaseActivity(companyId, customerIds, asOfDate)).stats;
}
