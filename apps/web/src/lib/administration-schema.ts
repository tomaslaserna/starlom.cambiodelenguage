import type { CostSql } from "./cost-obligations-core.ts";
import { salaryCostSql } from "./operating-cost-source.ts";

// Probe the columns used together. A deployment may be between any two migrations.
export const administrationSchemaSql = `
  WITH capabilities AS (
    SELECT to_regclass('public.admin_cost_obligations') IS NOT NULL AS obligations,
      to_regclass('public.admin_cost_obligation_payments') IS NOT NULL
        AND to_regclass('public.admin_cost_payment_reversals') IS NOT NULL AS payments,
      to_regclass('public.admin_monthly_cost_ledger') IS NOT NULL AS ledger,
      to_regclass('public.admin_outgoing_echeqs') IS NOT NULL AS instruments,
      to_regclass('public.costos_operativos') IS NOT NULL AS "legacyCosts",
      count(*) FILTER (WHERE table_name='admin_outgoing_echeqs'
        AND column_name IN ('source_id','source_type'))=2 AS "sourceColumns",
      count(*) FILTER (WHERE table_name='admin_outgoing_echeqs' AND column_name='currency')=1 AS "instrumentCurrency",
      count(*) FILTER (WHERE table_name='admin_outgoing_echeqs' AND column_name='obligation_source_id')=1 AS generated,
      count(*) FILTER (WHERE table_name='admin_outgoing_echeqs' AND column_name='supplier_source_id')=1 AS supplier,
      count(*) FILTER (WHERE table_name='admin_contract_revisions' AND column_name='correction_installment_id')=1 AS corrections,
      to_regclass('public.admin_contracts') IS NOT NULL
        AND to_regclass('public.admin_contract_installments') IS NOT NULL AS installments,
      to_regclass('public.admin_outgoing_echeq_allocations') IS NOT NULL AS allocated
    FROM information_schema.columns WHERE table_schema='public'
      AND table_name IN ('admin_outgoing_echeqs','admin_contract_revisions')
  )
  SELECT *, obligations AND payments AS costs,
    allocated AND supplier AND "sourceColumns" AND "instrumentCurrency" AS allocations,
    obligations AND payments AND ledger AND installments AND generated AND corrections AND "sourceColumns" AND "instrumentCurrency" AS contracts
  FROM capabilities`;

export type AdministrationSchema = {
  obligations: boolean; costs: boolean; ledger: boolean; legacyCosts: boolean; sourceColumns: boolean;
  instrumentCurrency: boolean; allocations: boolean; contracts: boolean; installments: boolean; instruments: boolean;
};

export async function administrationSchema(tx: CostSql) {
  return (await tx.query<AdministrationSchema>(administrationSchemaSql)).rows[0];
}

export async function requiresSalaryWrite(
  tx: CostSql, companyId: number, target: { costId: string } | { obligationId: string } | { paymentId: string },
) {
  await tx.query("SELECT empresa_id FROM admin_monthly_cost_ledger WHERE empresa_id=$1 FOR UPDATE", [companyId]);
  const schema = await administrationSchema(tx);
  const create = "costId" in target;
  const reverse = "paymentId" in target;
  const source = create ? "$2::text" : "o.cost_id";
  const { rows } = await tx.query<{ salary: boolean }>(
    `SELECT ${salaryCostSql(source, true, schema.legacyCosts)} AS salary
     ${create ? "" : `FROM admin_cost_obligations o
       ${reverse ? "JOIN admin_cost_obligation_payments p ON p.empresa_id=o.empresa_id AND p.obligation_id=o.id" : ""}
       WHERE o.empresa_id=$1 AND ${reverse ? "p" : "o"}.id=$2 FOR UPDATE OF o`}`,
    [companyId, create ? target.costId : reverse ? target.paymentId : target.obligationId],
  );
  return rows[0]?.salary === true;
}

export function privateChequeSql(schema: AdministrationSchema, alias: string, includeSalaries: boolean, includeContracts: boolean) {
  if (includeSalaries && includeContracts) return "false";
  const linked = `to_jsonb(${alias})->>'source_type'='cost_obligation'`;
  if (!schema.obligations || !schema.sourceColumns)
    return `(to_jsonb(${alias})->>'source_id' IS NOT NULL OR ${linked})`;
  return `(${linked} AND EXISTS (SELECT 1 FROM admin_cost_obligations origin
    WHERE origin.empresa_id=${alias}.empresa_id AND origin.id=${alias}.source_id
      AND (${privateCostSql(schema, includeSalaries, includeContracts)})))`;
}

function privateCostSql(schema: AdministrationSchema, includeSalaries: boolean, includeContracts: boolean) {
  const salary = includeSalaries ? "false" : salaryCostSql("origin.cost_id", schema.ledger, schema.legacyCosts);
  return `(${salary} OR ${includeContracts ? "false" : "origin.cost_id LIKE 'contract:%'"})`;
}

export function privateMovementSql(schema: AdministrationSchema, includeSalaries: boolean, includeContracts: boolean) {
  if (includeSalaries && includeContracts) return "false";
  const direct = schema.costs ? `EXISTS (
    SELECT 1 FROM admin_cost_obligation_payments payment
    JOIN admin_cost_obligations origin ON origin.empresa_id=payment.empresa_id AND origin.id=payment.obligation_id
    LEFT JOIN admin_cost_payment_reversals reversal ON reversal.empresa_id=payment.empresa_id AND reversal.payment_id=payment.id
    WHERE payment.empresa_id=m.empresa_id AND (payment.movement_id=m.id OR reversal.movement_id=m.id)
      AND ${privateCostSql(schema, includeSalaries, includeContracts)}
  )` : "m.source_type IN ('monthly_cost_payment','monthly_cost_reversal')";
  if (!schema.instruments)
    return `(${direct} OR m.source_type IN ('outgoing_echeq_clearing','outgoing_echeq_reversal'))`;
  return `(${direct} OR EXISTS (
    SELECT 1 FROM admin_outgoing_echeqs e WHERE e.empresa_id=m.empresa_id
      AND ((m.source_type='outgoing_echeq_clearing' AND e.id::text=split_part(m.source_id,':',1))
        OR (m.source_type='outgoing_echeq_reversal' AND e.id::text=m.reference))
      AND ${privateChequeSql(schema, "e", includeSalaries, includeContracts)}
  ))`;
}
