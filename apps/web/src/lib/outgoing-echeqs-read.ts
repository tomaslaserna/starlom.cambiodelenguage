import { queryWithCompanyContext } from "@/lib/db";
import { administrationSchemaSql, type AdministrationSchema } from "./administration-schema";
import { salaryCostSql } from "./operating-cost-source";

export type OutgoingEcheq = {
  id: string;
  number: string;
  beneficiary: string;
  supplierId?: string | null;
  supplierName?: string | null;
  sourceObligationId?: string | null;
  salaryPeriod?: string | null;
  accountId: string;
  accountName: string;
  bankName?: string;
  dueDate: string;
  clearedOn: string | null;
  debitId?: string | null;
  correctionId?: string | null;
  amount: number;
  currency: string;
  status: "issued" | "accepted" | "cleared" | "returned" | "cancelled";
  allocations: { purchaseId: string; amount: number }[];
};

export async function readOutgoingEcheqSchema(companyId: number) {
  const result = await queryWithCompanyContext<AdministrationSchema>(companyId, administrationSchemaSql, [], { cache: false });
  return result.rows[0];
}

export async function readOutgoingEcheqs(companyId: number, includeSalaries: boolean, includeContracts = false) {
  const schema = await readOutgoingEcheqSchema(companyId);
  const links = schema.sourceColumns && schema.obligations;
  const salarySource = links ? salaryCostSql("source.cost_id", schema.ledger, schema.legacyCosts) : "false";
  const allocationQuery = schema.allocations ? `
    SELECT jsonb_agg(jsonb_build_object('purchaseId',a.purchase_id,'amount',a.amount_cents::numeric/100)
      ORDER BY a.purchase_id) AS purchases
      FROM admin_outgoing_echeq_allocations a
     WHERE a.empresa_id=e.empresa_id AND a.echeq_id=e.id AND a.supplier_id=supplier.id
  ` : "SELECT NULL::jsonb AS purchases";
  const { rows } = await queryWithCompanyContext<OutgoingEcheq>(companyId, `
    SELECT e.id::text, e.cheque_number AS number, e.beneficiary,
           ${links ? `supplier.id::text AS "supplierId", supplier.display_name AS "supplierName",
           source.id::text AS "sourceObligationId", CASE WHEN ${salarySource} THEN source.month END AS "salaryPeriod"`
             : 'NULL AS "supplierId", NULL AS "supplierName", NULL AS "sourceObligationId", NULL AS "salaryPeriod"'},
           e.account_id::text AS "accountId", account.name AS "accountName",
           COALESCE(to_jsonb(account)->>'institution','') AS "bankName",
           e.due_date::text AS "dueDate", e.cleared_on::text AS "clearedOn",
           (SELECT max(m.id)::text FROM admin_treasury_movements m
             WHERE m.empresa_id=e.empresa_id AND m.source_type='outgoing_echeq_clearing'
               AND split_part(m.source_id,':',1)=e.id::text AND m.movement_date=e.cleared_on) AS "debitId",
           (SELECT max(m.id)::text FROM admin_treasury_movements m
             WHERE m.empresa_id=e.empresa_id AND m.source_type='outgoing_echeq_reversal'
               AND m.reference=e.id::text) AS "correctionId",
           e.amount::float8 AS amount, COALESCE(to_jsonb(e)->>'currency',account.currency) AS currency, e.status,
           COALESCE(applied.purchases, '[]'::jsonb) AS allocations
      FROM admin_outgoing_echeqs e
      JOIN admin_treasury_accounts account ON account.empresa_id=e.empresa_id AND account.id=e.account_id
      ${links ? `LEFT JOIN suppliers supplier ON supplier.empresa_id=e.empresa_id AND e.source_type='supplier' AND supplier.id=e.source_id
      LEFT JOIN admin_cost_obligations source ON source.empresa_id=e.empresa_id AND e.source_type='cost_obligation' AND source.id=e.source_id
      LEFT JOIN LATERAL (${allocationQuery}) applied ON true` : "LEFT JOIN LATERAL (SELECT NULL::jsonb AS purchases) applied ON true"}
     WHERE e.empresa_id=$1 AND ($2::boolean OR NOT COALESCE(${salarySource}, false))
       ${links && !includeContracts ? "AND NOT COALESCE(source.cost_id LIKE 'contract:%',false)" : ""}
       ${links ? "" : "AND to_jsonb(e)->>'source_type' IS NULL AND to_jsonb(e)->>'source_id' IS NULL"}
       ${schema.allocations ? "" : "AND to_jsonb(e)->>'source_type' IS DISTINCT FROM 'supplier'"}
     ORDER BY e.due_date DESC, e.id DESC
  `, [companyId, includeSalaries], { cache: false });
  return rows;
}
