import type { PoolClient } from "pg";
import { withCompanyContext } from "@/lib/db";
import { netSalesAmountSql } from "@/lib/sales-vat";
import {
  calculateCommissionAmounts,
  classifyCommissionSalesWithPolicy,
  type CommissionPolicy,
  type CommissionSale,
} from "@/lib/vendor-commission-domain";

type ReconcileOptions = { saleId?: string; clientId?: string };

type PolicyRow = {
  id: string;
  effective_from: string;
  recovery_days: string;
  new_first_rate: string;
  new_second_rate: string;
  new_recurring_rate: string;
  recovered_first_rate: string;
  recovered_second_rate: string;
  recovered_recurring_rate: string;
};

type SaleRow = {
  sale_id: string;
  client_id: string;
  seller_id: string | null;
  sale_number: string;
  delivered_at: string;
  net_current: string;
  profit_current: string;
  gross_current: string;
  gross_collected: string;
  initial_cycle_type: "nuevo" | "recuperado";
  ownership_cycle_started_at: string;
};

function number(value: string | number | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

// The collection query enforces the same cap expressed by LEAST(gross_collected, gross_current).

export async function reconcileVendorCommissionsTx(
  client: PoolClient,
  companyId: number,
  options: ReconcileOptions = {},
) {
  const policyResult = await client.query<PolicyRow>(
    `SELECT id::text, effective_from::text, recovery_days::text,
            new_first_rate::text, new_second_rate::text, new_recurring_rate::text,
            recovered_first_rate::text, recovered_second_rate::text, recovered_recurring_rate::text
       FROM vendor_commission_policies
      WHERE empresa_id = $1 AND effective_from <= CURRENT_DATE
      ORDER BY effective_from ASC`,
    [companyId],
  );
  const policyRows = policyResult.rows;
  if (!policyRows.length) return { reconciled: 0, unresolved: 0 };

  let clientId: string | null = options.clientId?.trim() || null;
  if (options.saleId) {
    const target = await client.query<{ client_id: string | null }>(
      `SELECT client_id::text FROM sales WHERE empresa_id = $1 AND id = $2::uuid`,
      [companyId, options.saleId],
    );
    clientId = target.rows[0]?.client_id ?? null;
    if (!clientId) return { reconciled: 0, unresolved: 0 };
  }
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `vendor-commissions:${companyId}`,
  ]);

  const salesResult = await client.query<SaleRow>(
    `WITH adjustment AS (
       SELECT sid.sale_id,
              COALESCE(SUM(CASE sid.class_name WHEN 'ND' THEN sid.amount ELSE -sid.amount END), 0) AS gross_delta,
              COALESCE(SUM(
                ${netSalesAmountSql("CASE sid.class_name WHEN 'ND' THEN sid.amount ELSE -sid.amount END", "s")}
                - CASE sid.class_name WHEN 'ND' THEN note_cost.item_cost ELSE -note_cost.item_cost END
              ), 0) AS profit_delta
         FROM sales_internal_documents sid
         JOIN sales s ON s.id = sid.sale_id AND s.empresa_id = sid.empresa_id
         LEFT JOIN LATERAL (
           SELECT COALESCE(SUM((entry->>'quantity')::numeric * COALESCE(
             NULLIF(entry->>'unitCost', '')::numeric,
             (SELECT MAX(original.unit_cost_snapshot)
                FROM sale_items original
               WHERE original.sale_id = s.id
                 AND original.empresa_id = s.empresa_id
                 AND original.product_id = NULLIF(entry->>'id', '')::uuid),
             product.cost,
             0
           )), 0) AS item_cost
             FROM jsonb_array_elements(sid.detail_json) entry
             LEFT JOIN products product
               ON product.id = NULLIF(entry->>'id', '')::uuid
              AND product.empresa_id = sid.empresa_id
         ) note_cost ON true
        WHERE sid.empresa_id = $1
          AND (sid.fiscal = false OR sid.operational_document_id IS NULL)
        GROUP BY sid.sale_id
     ), sale_profit AS (
       SELECT si.sale_id,
              COALESCE(SUM(COALESCE(
                si.gross_profit_snapshot,
                si.total_amount - si.quantity * COALESCE(si.unit_cost_snapshot, product.cost, 0)
              )), 0) AS original_profit
         FROM sale_items si
         LEFT JOIN products product ON product.id = si.product_id AND product.empresa_id = si.empresa_id
        WHERE si.empresa_id = $1
        GROUP BY si.sale_id
     ), eligible_collection AS (
       SELECT movement.sale_id,
              GREATEST(COALESCE(SUM(movement.credit - movement.debit), 0), 0) AS collected
         FROM current_account_movements movement
         JOIN payments payment
           ON payment.id = movement.payment_id AND payment.empresa_id = movement.empresa_id
        WHERE movement.empresa_id = $1
          AND movement.sale_id IS NOT NULL
          AND payment.status::text = 'registrado'
          AND (
            LOWER(payment.method) NOT IN ('echeck', 'echeq', 'cheque')
            OR EXISTS (
              SELECT 1 FROM admin_echeqs echeq
               WHERE echeq.empresa_id = payment.empresa_id
                 AND echeq.payment_id = payment.id
                 AND echeq.status = 'cleared'
            )
          )
        GROUP BY movement.sale_id
     )
     SELECT s.id::text AS sale_id, s.client_id::text,
            COALESCE(existing_entry.seller_id, CASE
              WHEN COALESCE(delivery.delivered_at, s.sale_date::timestamptz, s.created_at)
                   >= COALESCE(c.origin_seller_assigned_at, TIMESTAMPTZ '2026-12-01 00:00:00+00')
              THEN c.origin_seller_id
            END)::text AS seller_id,
            COALESCE(s.sale_number, '') AS sale_number,
            COALESCE(delivery.delivered_at, s.sale_date::timestamptz, s.created_at)::text AS delivered_at,
            COALESCE(existing_entry.ownership_cycle_started_at, c.origin_seller_assigned_at,
                     TIMESTAMPTZ '2026-12-01 00:00:00+00')::text AS ownership_cycle_started_at,
            GREATEST(
              COALESCE(s.source_net_amount, ${netSalesAmountSql("COALESCE(s.total_amount, 0)", "s")})
              + ${netSalesAmountSql("COALESCE(adjustment.gross_delta, 0)", "s")}, 0
            )::text AS net_current,
            (
              COALESCE(
                s.source_net_amount - s.source_cost_amount,
                sale_profit.original_profit,
                0
              ) + COALESCE(adjustment.profit_delta, 0)
            )::text AS profit_current,
            GREATEST(COALESCE(s.total_amount, 0) + COALESCE(adjustment.gross_delta, 0), 0)::text AS gross_current,
            LEAST(
              GREATEST(COALESCE(eligible_collection.collected, 0), 0),
              GREATEST(COALESCE(s.total_amount, 0) + COALESCE(adjustment.gross_delta, 0), 0)
            )::text AS gross_collected,
            CASE WHEN EXISTS (
              SELECT 1 FROM sales prior
               LEFT JOIN adjustment prior_adjustment ON prior_adjustment.sale_id = prior.id
               WHERE prior.empresa_id = s.empresa_id
                 AND prior.client_id = s.client_id
                 AND COALESCE(prior.order_status::text, prior.status::text, '') = 'entregado'
                 AND GREATEST(
                   COALESCE(prior.source_net_amount, ${netSalesAmountSql("COALESCE(prior.total_amount, 0)", "prior")})
                   + ${netSalesAmountSql("COALESCE(prior_adjustment.gross_delta, 0)", "prior")}, 0
                 ) > 0.005
                 AND COALESCE((
                   SELECT MIN(prior_event.created_at)
                     FROM eventos_integracion prior_event
                    WHERE prior_event.empresa_id = prior.empresa_id
                      AND prior_event.tipo = 'pedido.entregado'
                      AND prior_event.datos->>'id' = prior.id::text
                 ), prior.sale_date::timestamptz, prior.created_at)
                   < COALESCE(delivery.delivered_at, s.sale_date::timestamptz, s.created_at)
            ) THEN 'recuperado' ELSE 'nuevo' END AS initial_cycle_type
       FROM sales s
       JOIN clients c ON c.id = s.client_id AND c.empresa_id = s.empresa_id
       LEFT JOIN vendor_commission_entries existing_entry
         ON existing_entry.empresa_id = s.empresa_id AND existing_entry.sale_id = s.id
       LEFT JOIN adjustment ON adjustment.sale_id = s.id
       LEFT JOIN sale_profit ON sale_profit.sale_id = s.id
       LEFT JOIN eligible_collection ON eligible_collection.sale_id = s.id
       LEFT JOIN LATERAL (
         SELECT MIN(event.created_at) AS delivered_at
           FROM eventos_integracion event
          WHERE event.empresa_id = s.empresa_id
            AND event.tipo = 'pedido.entregado'
            AND event.datos->>'id' = s.id::text
       ) delivery ON true
      WHERE s.empresa_id = $1
        AND s.client_id IS NOT NULL
        AND COALESCE(s.order_status::text, s.status::text, '') = 'entregado'
        AND (
          existing_entry.id IS NOT NULL
          OR EXISTS (
            SELECT 1 FROM usuario_empresa owner_membership
             WHERE owner_membership.empresa_id = s.empresa_id
               AND owner_membership.id_usuario = c.origin_seller_id
               AND owner_membership.activo = TRUE
               AND owner_membership.commission_eligible = TRUE
          )
        )
        AND ($2::uuid IS NULL OR s.client_id = $2::uuid)
      ORDER BY s.client_id, delivered_at, s.sale_number, s.id`,
    [companyId, clientId],
  );

  const versions = policyRows.map((row) => ({
    row,
    effectiveAt: Date.parse(`${row.effective_from}T00:00:00Z`),
    policy: {
      recoveryDays: number(row.recovery_days),
      newFirstRate: number(row.new_first_rate),
      newSecondRate: number(row.new_second_rate),
      newRecurringRate: number(row.new_recurring_rate),
      recoveredFirstRate: number(row.recovered_first_rate),
      recoveredSecondRate: number(row.recovered_second_rate),
      recoveredRecurringRate: number(row.recovered_recurring_rate),
    } satisfies CommissionPolicy,
  }));
  const versionForSale = (sale: CommissionSale) => {
    const delivered = Date.parse(sale.deliveredAt);
    return [...versions].reverse().find((version) => version.effectiveAt <= delivered) ?? versions[0];
  };
  const grossCollected = new Map(salesResult.rows.map((row) => [row.sale_id, number(row.gross_collected)]));
  const unresolved = salesResult.rows.filter((row) => !row.seller_id && number(row.net_current) > 0.005);
  for (const row of unresolved) {
    await client.query(
      `INSERT INTO audit_log (actor_id, action, entity_table, entity_id, new_data, empresa_id)
       SELECT NULL, 'vendor_identity.unresolved', 'sales', $2,
              jsonb_build_object('reason', 'missing_seller_id'), $1
       WHERE NOT EXISTS (
         SELECT 1 FROM audit_log WHERE empresa_id = $1 AND action = 'vendor_identity.unresolved'
           AND entity_table = 'sales' AND entity_id = $2
       )`,
      [companyId, row.sale_id],
    );
  }

  const zeroedSaleIds = salesResult.rows
    .filter((row) => number(row.net_current) <= 0.005)
    .map((row) => row.sale_id);
  if (zeroedSaleIds.length) {
    const reversed = await client.query<{ id: string; sale_id: string; seller_id: string; available_current: string }>(
      `SELECT id::text, sale_id::text, seller_id::text, available_current::text
         FROM vendor_commission_entries
        WHERE empresa_id = $1 AND sale_id = ANY($2::uuid[]) FOR UPDATE`,
      [companyId, zeroedSaleIds],
    );
    await client.query(
      `UPDATE vendor_commission_entries
          SET generated_total = 0, current_net_base = 0, current_profit_base = 0, current_gross_total = 0,
              available_current = 0, status = 'revertida', reconciled_at = now(), updated_at = now()
        WHERE empresa_id = $1 AND sale_id = ANY($2::uuid[])`,
      [companyId, zeroedSaleIds],
    );
    for (const entry of reversed.rows) {
      const oldAvailable = number(entry.available_current);
      if (oldAvailable > 0.005) {
        await client.query(
          `INSERT INTO vendor_commission_events (
             empresa_id, entry_id, sale_id, seller_id, event_type,
             previous_available, new_available, available_delta, occurred_at
           ) VALUES ($1,$2::uuid,$3::uuid,$4::uuid,'venta_revertida',$5,0,$6,now())`,
          [companyId, entry.id, entry.sale_id, entry.seller_id, oldAvailable, -oldAvailable],
        );
      }
    }
  }

  const classified = classifyCommissionSalesWithPolicy(
    salesResult.rows.filter((row) => row.seller_id).map<CommissionSale>((row) => ({
      saleId: row.sale_id,
      clientId: row.client_id,
      sellerId: row.seller_id!,
      deliveredAt: row.delivered_at,
      saleNumber: row.sale_number,
      netCurrent: number(row.net_current),
      profitCurrent: number(row.profit_current),
      grossCurrent: number(row.gross_current),
      initialCycleType: row.initial_cycle_type,
      ownershipCycleStartedAt: row.ownership_cycle_started_at,
    })),
    (sale) => versionForSale(sale).policy,
  );
  const firstEffectiveFrom = versions[0].effectiveAt;
  let reconciled = 0;
  for (const sale of classified) {
    if (Date.parse(sale.deliveredAt) < firstEffectiveFrom) continue;
    const policyVersion = versionForSale(sale);
    const amounts = calculateCommissionAmounts({
      profitCurrent: sale.profitCurrent,
      grossCurrent: sale.grossCurrent,
      grossCollected: grossCollected.get(sale.saleId) ?? 0,
      rate: sale.rate,
    });
    const status = sale.netCurrent <= 0.005
      ? "revertida"
      : amounts.available <= 0.005
        ? "sin_cobrar"
        : amounts.available + 0.005 >= amounts.total
          ? "disponible"
          : "parcial";
    const previous = await client.query<{ id: string; available_current: string }>(
      `SELECT id::text, available_current::text FROM vendor_commission_entries
        WHERE empresa_id = $1 AND sale_id = $2::uuid FOR UPDATE`,
      [companyId, sale.saleId],
    );
    const upserted = await client.query<{ id: string }>(
      `INSERT INTO vendor_commission_entries (
         empresa_id, sale_id, client_id, seller_id, policy_id, delivered_at, ownership_cycle_started_at,
         cycle_type, cycle_purchase_number, net_base_snapshot, profit_base_snapshot, gross_total_snapshot,
         rate, generated_total, current_net_base, current_profit_base, current_gross_total, available_current, status
       ) VALUES ($1,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::timestamptz,$7::timestamptz,$8,$9,$10,$11,$12,$13,$14,$10,$11,$12,$15,$16)
       ON CONFLICT (empresa_id, sale_id) DO UPDATE SET
         seller_id = EXCLUDED.seller_id, client_id = EXCLUDED.client_id,
         policy_id = EXCLUDED.policy_id,
         cycle_type = EXCLUDED.cycle_type, cycle_purchase_number = EXCLUDED.cycle_purchase_number,
         rate = EXCLUDED.rate, generated_total = EXCLUDED.generated_total,
         current_net_base = EXCLUDED.current_net_base, current_profit_base = EXCLUDED.current_profit_base,
         current_gross_total = EXCLUDED.current_gross_total,
         available_current = EXCLUDED.available_current,
         status = CASE
           WHEN EXCLUDED.current_net_base <= 0.005 THEN 'revertida'
           WHEN (vendor_commission_entries.net_base_snapshot <> EXCLUDED.current_net_base
             OR vendor_commission_entries.profit_base_snapshot <> EXCLUDED.current_profit_base)
             AND EXCLUDED.status <> 'disponible' THEN 'ajustada'
           ELSE EXCLUDED.status
         END,
         reconciled_at = now(), updated_at = now()
       RETURNING id::text`,
      [companyId, sale.saleId, sale.clientId, sale.sellerId, policyVersion.row.id, sale.deliveredAt,
        sale.ownershipCycleStartedAt, sale.cycleType, sale.cyclePurchaseNumber, sale.netCurrent, sale.profitCurrent,
        sale.grossCurrent, sale.rate, amounts.total, amounts.available, status],
    );
    const oldAvailable = number(previous.rows[0]?.available_current);
    const availableDelta = Math.round((amounts.available - oldAvailable) * 100) / 100;
    if (Math.abs(availableDelta) >= 0.005) {
      await client.query(
        `INSERT INTO vendor_commission_events (
           empresa_id, entry_id, sale_id, seller_id, event_type,
           previous_available, new_available, available_delta, occurred_at
         ) VALUES ($1,$2::uuid,$3::uuid,$4::uuid,'disponibilidad_recalculada',$5,$6,$7,now())`,
        [companyId, upserted.rows[0].id, sale.saleId, sale.sellerId,
          oldAvailable, amounts.available, availableDelta],
      );
    }
    reconciled += 1;
  }

  return { reconciled, unresolved: unresolved.length };
}

export async function reconcileVendorCommissions(companyId: number, options: ReconcileOptions = {}) {
  return withCompanyContext(companyId, (client) => reconcileVendorCommissionsTx(client, companyId, options));
}

export async function ensureVendorCommissionBackfill(companyId: number) {
  const missing = await withCompanyContext(companyId, async (client) => {
    const result = await client.query<{ missing: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM sales s
           JOIN clients c ON c.id = s.client_id AND c.empresa_id = s.empresa_id
           JOIN usuario_empresa owner_membership
             ON owner_membership.empresa_id = s.empresa_id
            AND owner_membership.id_usuario = c.origin_seller_id
            AND owner_membership.activo = TRUE
            AND owner_membership.commission_eligible = TRUE
          WHERE s.empresa_id = $1
            AND s.client_id IS NOT NULL
            AND COALESCE(s.order_status::text, s.status::text, '') = 'entregado'
            AND COALESCE((
              SELECT MIN(event.created_at)
                FROM eventos_integracion event
               WHERE event.empresa_id = s.empresa_id
                 AND event.tipo = 'pedido.entregado'
                 AND event.datos->>'id' = s.id::text
            ), s.sale_date::timestamptz, s.created_at) >= GREATEST(
              COALESCE(c.origin_seller_assigned_at, TIMESTAMPTZ '2026-12-01 00:00:00+00'),
              (SELECT MIN(policy.effective_from)::timestamptz
                FROM vendor_commission_policies policy
               WHERE policy.empresa_id = $1)
            )
            AND NOT EXISTS (
              SELECT 1 FROM vendor_commission_entries entry
               WHERE entry.empresa_id = s.empresa_id AND entry.sale_id = s.id
            )
       ) AS missing`,
      [companyId],
    );
    return Boolean(result.rows[0]?.missing);
  });
  if (missing) return reconcileVendorCommissions(companyId);
  return { reconciled: 0, unresolved: 0 };
}
