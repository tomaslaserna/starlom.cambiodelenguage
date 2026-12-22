import { classifyChurn } from "@/lib/customer-rhythm";
import { queryWithCompanyContext } from "@/lib/db";
import { normalizedOrderStatusSql } from "@/lib/order-status";
import { localDateIso } from "@/lib/timezone";
import { getCustomerDatabaseActivity } from "@/lib/customer-database-stats";
import { canonicalSalesSourceSql } from "@/lib/sales-source-sql";

function dayStart(date: string) {
  return Date.parse(`${date.slice(0, 10)}T00:00:00-03:00`);
}

export async function getCustomerFollowUp(companyId: number) {
  const activity = await getCustomerDatabaseActivity(companyId, null);
  const groups: Record<string, unknown[]> = {
    al_dia: [],
    contactar: [],
    riesgo: [],
    perdido: [],
    sin_historial: [],
  };
  const sellers = new Set<string>();

  for (const customer of Object.values(activity.byId)) {
    if (customer.seller) sellers.add(customer.seller);
    groups[customer.state].push({
      customerId: customer.client_id,
      customerName: customer.name,
      phone: customer.phone, seller: customer.seller, enabled: customer.enabled,
      purchases: customer.purchases, intervals: customer.intervals,
      lastPurchase: customer.lastPurchase, averageDays: customer.averageDays,
      deviationDays: customer.deviationDays, daysSinceLastPurchase: customer.daysSinceLastPurchase,
      delayDays: customer.delayDays, expectedNextPurchase: customer.expectedNextPurchase,
      ratio: customer.ratio, reason: customer.reason,
    });
  }

  for (const key of ["contactar", "riesgo", "perdido"]) {
    groups[key].sort((a, b) => {
      const left = a as { ratio?: number; delayDays?: number };
      const right = b as { ratio?: number; delayDays?: number };
      return (right.delayDays ?? right.ratio ?? 0) - (left.delayDays ?? left.ratio ?? 0);
    });
  }

  return {
    groups,
    sellers: [...sellers].sort((a, b) => a.localeCompare(b)),
    counts: activity.stats.commercial,
  };
}

export type ChurnEntry = { customerId: string; customerName: string; seller: string; date: string };

// Altas (primera compra en el período) y bajas (última + 2×ritmo cae en el período)
// de clientes, sobre ventas canónicas entregadas. Reusa la clasificación de ritmo.
export async function getCustomerChurn(
  companyId: number,
  bounds: { currentStart: string; nextStart: string },
): Promise<{ altas: ChurnEntry[]; bajas: ChurnEntry[]; counts: { altas: number; bajas: number; net: number } }> {
  const result = await queryWithCompanyContext<{
    id: string;
    nombre_cliente: string;
    vendedor: string;
    fecha: string | null;
  }>(
    companyId,
    `
      SELECT c.id::text AS id, c.display_name AS nombre_cliente,
             COALESCE(c.seller_name,'') AS vendedor, d.fecha::text
      FROM clients c
      LEFT JOIN (
        SELECT DISTINCT empresa_id, client_id, sale_date AS fecha
        FROM sales
        WHERE empresa_id = $1
          AND ${normalizedOrderStatusSql("sales")} = 'entregado'
          AND ${canonicalSalesSourceSql("sales")}
          AND sale_date <= $2::date
      ) d ON d.empresa_id = c.empresa_id AND d.client_id = c.id
      WHERE c.empresa_id = $1
    `,
    [companyId, localDateIso()],
  );

  const customers = new Map<string, { name: string; seller: string; timestamps: number[] }>();
  for (const row of result.rows) {
    const current = customers.get(row.id) ?? { name: row.nombre_cliente, seller: row.vendedor, timestamps: [] };
    if (row.fecha) current.timestamps.push(dayStart(row.fecha));
    customers.set(row.id, current);
  }

  const startMs = Date.parse(`${bounds.currentStart}T00:00:00-03:00`);
  const nextMs = Date.parse(`${bounds.nextStart}T00:00:00-03:00`);
  const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

  const altas: ChurnEntry[] = [];
  const bajas: ChurnEntry[] = [];
  for (const [id, customer] of customers) {
    const { alta, baja, firstMs, lostMs } = classifyChurn(customer.timestamps, startMs, nextMs);
    if (alta && firstMs != null) {
      altas.push({ customerId: id, customerName: customer.name, seller: customer.seller, date: toIso(firstMs) });
    }
    if (baja && lostMs != null) {
      bajas.push({ customerId: id, customerName: customer.name, seller: customer.seller, date: toIso(lostMs) });
    }
  }
  altas.sort((a, b) => a.date.localeCompare(b.date));
  bajas.sort((a, b) => a.date.localeCompare(b.date));

  return { altas, bajas, counts: { altas: altas.length, bajas: bajas.length, net: altas.length - bajas.length } };
}
