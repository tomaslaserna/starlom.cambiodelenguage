import { withCompanyContext } from "@/lib/db";
import { currentMonth, monthRange } from "@/lib/month-range";
import { normalizedOrderStatusSql } from "@/lib/order-status";
import { canonicalSalesSourceSql } from "@/lib/sales-source-sql";
import { adjustedSalesAmountSql } from "@/lib/sales-vat";
import { buildSalesRaceSnapshot, type SalesRaceSnapshot } from "@/lib/sales-race-domain";
import type { PoolClient } from "pg";

type GoalRow = { id: string; goal_amount: string };
type ParticipantRow = { id: string; name: string; color: string; display_order: number };
type DailyRow = {
  business_date: string;
  seller_id: string | null;
  amount: string;
  sales_count: string;
  last_sale_at: string | null;
};

export function normalizeSalesRacePeriod(period?: string | null) {
  return /^\d{4}-\d{2}$/.test(period ?? "") ? period! : currentMonth();
}

async function ensureGoal(client: PoolClient, companyId: number, period: string) {
  const periodStart = monthRange(period).start;
  await client.query(
    `WITH inserted AS (
       INSERT INTO sales_team_goals (empresa_id, period, goal_amount, source)
       SELECT $1, $2::date,
              COALESCE((SELECT goal_amount FROM sales_team_goals WHERE empresa_id = $1 AND period < $2::date ORDER BY period DESC LIMIT 1), 30000000),
              'rollover'
       ON CONFLICT (empresa_id, period) DO NOTHING
       RETURNING id, empresa_id, period, goal_amount
     )
     INSERT INTO sales_team_goal_events (empresa_id, goal_id, period, new_amount, event_type)
     SELECT empresa_id, id, period, goal_amount, 'rollover' FROM inserted`,
    [companyId, periodStart],
  );
  const result = await client.query<GoalRow>(
    `SELECT id::text, goal_amount::text FROM sales_team_goals WHERE empresa_id = $1 AND period = $2::date LIMIT 1`,
    [companyId, periodStart],
  );
  if (!result.rows[0]) throw new Error("No se pudo inicializar la meta mensual");
  return result.rows[0];
}

export async function getSalesRaceSnapshot(companyId: number, requestedPeriod?: string | null): Promise<SalesRaceSnapshot> {
  const period = normalizeSalesRacePeriod(requestedPeriod);
  const range = monthRange(period);
  return withCompanyContext(companyId, async (client) => {
    const goal = await ensureGoal(client, companyId, period);
    const [participants, daily] = await Promise.all([
      client.query<ParticipantRow>(
        `SELECT p.id::text, COALESCE(NULLIF(p.full_name, ''), p.username, p.email, 'Vendedor') AS name,
                rp.color, rp.display_order
           FROM sales_race_participants rp
           JOIN profiles p ON p.id = rp.profile_id
           JOIN usuario_empresa ue ON ue.id_usuario = p.id AND ue.empresa_id = rp.empresa_id AND ue.activo = true
          WHERE rp.empresa_id = $1 AND rp.enabled = true
          ORDER BY rp.display_order, p.full_name, p.id`,
        [companyId],
      ),
      client.query<DailyRow>(
        `SELECT COALESCE(s.sale_date, s.created_at::date)::text AS business_date,
                c.origin_seller_id::text AS seller_id,
                COALESCE(SUM(${adjustedSalesAmountSql("s.total_amount", "s")}), 0)::text AS amount,
                COUNT(*)::text AS sales_count,
                MAX(COALESCE(s.sale_date::timestamp, s.created_at))::text AS last_sale_at
           FROM sales s
           JOIN clients c ON c.id = s.client_id AND c.empresa_id = s.empresa_id
          WHERE s.empresa_id = $1
            AND ${canonicalSalesSourceSql("s")}
            AND ${normalizedOrderStatusSql("s")} = 'entregado'
            AND COALESCE(s.sale_date, s.created_at::date) >= $2::date
            AND COALESCE(s.sale_date, s.created_at::date) < $3::date
          GROUP BY COALESCE(s.sale_date, s.created_at::date), c.origin_seller_id
          ORDER BY business_date, c.origin_seller_id NULLS LAST`,
        [companyId, range.start, range.endExclusive],
      ),
    ]);
    return buildSalesRaceSnapshot({
      period: range.start,
      goal: Number(goal.goal_amount),
      participants: participants.rows.map((row) => ({
        id: row.id,
        name: row.name,
        color: row.color,
        displayOrder: Number(row.display_order),
      })),
      dailyRows: daily.rows.map((row) => ({
        date: row.business_date,
        sellerId: row.seller_id,
        amount: Number(row.amount),
        salesCount: Number(row.sales_count),
        lastSaleAt: row.last_sale_at,
      })),
    });
  });
}

export async function updateSalesRaceGoal(companyId: number, actorProfileId: string, amount: number, requestedPeriod?: string | null) {
  const period = normalizeSalesRacePeriod(requestedPeriod);
  const periodStart = monthRange(period).start;
  await withCompanyContext(companyId, async (client) => {
    await ensureGoal(client, companyId, period);
    const current = await client.query<GoalRow>(
      `SELECT id::text, goal_amount::text FROM sales_team_goals
        WHERE empresa_id = $1 AND period = $2::date FOR UPDATE`,
      [companyId, periodStart],
    );
    const goal = current.rows[0];
    if (!goal) throw new Error("No se encontro la meta mensual");
    await client.query(
      `UPDATE sales_team_goals
          SET goal_amount = $3, source = 'manual', updated_by_profile_id = $4::uuid, updated_at = now()
        WHERE empresa_id = $1 AND period = $2::date`,
      [companyId, periodStart, amount, actorProfileId],
    );
    await client.query(
      `INSERT INTO sales_team_goal_events
         (empresa_id, goal_id, period, previous_amount, new_amount, event_type, actor_profile_id)
       VALUES ($1, $2::uuid, $3::date, $4, $5, 'updated', $6::uuid)`,
      [companyId, goal.id, periodStart, Number(goal.goal_amount), amount, actorProfileId],
    );
  });
  return getSalesRaceSnapshot(companyId, period);
}
