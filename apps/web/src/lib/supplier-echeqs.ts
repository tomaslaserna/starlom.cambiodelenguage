import { z } from "zod";
import { auditedCommand } from "./administration-daily-core.ts";
import { administrationSchema } from "./administration-schema.ts";
import { dailyDate, instrumentInput } from "./administration-daily-inputs.ts";
import { assertAdministrationWrite, type CostSql } from "./cost-obligations-core.ts";
import { supplierBalanceSql, supplierSpendableCentsSql } from "./supplier-payments-core.ts";
import { localDateIso } from "./timezone.ts";
import { lockTreasuryAccounts } from "./treasury-funds.ts";

const uuid = z.uuid().toLowerCase();
const cents = z.number().int().positive();
const pesos = z.literal("ARS", "Las compras a proveedores se imputan en ARS");
// A numeric-to-bigint cast rounds. Historical balances can include fractions of a cent.
const availableCentsSql = `${supplierSpendableCentsSql}::text`;
const allocation = z.strictObject({ purchaseId: uuid, amountCents: cents, expectedOpenCents: cents });
const issuance = instrumentInput.pick({ requestId: true, accountId: true, chequeNumber: true, dueDate: true }).extend({
  supplierId: uuid,
  currency: pesos,
  amountCents: cents,
  allocations: z.array(allocation).min(1),
});
const reversal = z.strictObject({
  requestId: uuid,
  echeqId: z.string().regex(/^[1-9]\d*$/),
  status: z.enum(["cancelled", "returned"]),
  reason: z.string().trim().min(5, "Indicá el motivo de la reversión").max(1000),
});
export type SupplierEcheqAllocation = z.infer<typeof allocation>;
export type IssueSupplierEcheqInput = z.input<typeof issuance>;
export type ReverseSupplierEcheqInput = z.input<typeof reversal>;

export async function proposeSupplierEcheqAllocations(
  tx: CostSql, companyId: number, supplierId: string, amountCents: number, currency: string,
  { includeUnallocated = false }: { includeUnallocated?: boolean } = {},
): Promise<SupplierEcheqAllocation[]> {
  pesos.parse(currency);
  let remaining = cents.parse(amountCents);
  const { rows } = await tx.query<{ id: string; open_cents: string }>(
    `SELECT p.id, ${availableCentsSql} AS open_cents
       FROM purchases p
      WHERE p.empresa_id=$1 AND p.supplier_id=$2 AND p.status='recibida' AND (${supplierBalanceSql}) >= 0.01
      ORDER BY p.purchase_date NULLS LAST, p.id`,
    [companyId, uuid.parse(supplierId)],
  );
  const allocations: SupplierEcheqAllocation[] = [];
  for (const row of rows) {
    const expectedOpenCents = cents.parse(Number(row.open_cents));
    const applied = Math.min(expectedOpenCents, remaining);
    allocations.push({ purchaseId: row.id, amountCents: applied, expectedOpenCents });
    remaining -= applied;
    if (!remaining && !includeUnallocated) return allocations;
  }
  if (!remaining) return allocations;
  throw Error("El importe supera el saldo pendiente del proveedor");
}

async function lockSupplier(tx: CostSql, companyId: number, supplierId: string) {
  const { rows } = await tx.query<{ name: string; cuit: string }>(
    `SELECT display_name AS name, COALESCE(to_jsonb(s)->>'tax_id','') AS cuit
       FROM suppliers s WHERE empresa_id=$1 AND id=$2 FOR UPDATE`,
    [companyId, supplierId],
  );
  if (!rows[0]?.name) throw Error("Proveedor no disponible");
  return rows[0];
}

// Purchases are locked. Some older purchases lack an opening credit, even
// when a prior payment or a returned instrument already has ledger entries.
async function ensureOpeningCredits(tx: CostSql, companyId: number, id: string, today: string) {
  await tx.query(
    `WITH missing AS (
       SELECT p.id,p.total_amount,COALESCE(p.purchase_date,$3::date) AS purchase_date,e.beneficiary,
              COALESCE(p.paid_amount,0)-COALESCE(SUM(m.debit-m.credit),0) AS unposted_paid
       FROM admin_outgoing_echeq_allocations a
       JOIN admin_outgoing_echeqs e ON e.empresa_id=a.empresa_id AND e.id=a.echeq_id
       JOIN purchases p ON p.empresa_id=a.empresa_id AND p.supplier_id=a.supplier_id AND p.id=a.purchase_id
       LEFT JOIN current_account_movements m
         ON m.empresa_id=p.empresa_id AND m.purchase_id=p.id AND m.entity_type='proveedor'
       WHERE a.empresa_id=$1 AND a.echeq_id=$2
       GROUP BY p.id,e.beneficiary
       HAVING COUNT(*) FILTER (WHERE m.credit>0 AND COALESCE(m.description,'') NOT LIKE 'Reversión E-cheq %')=0
     )
     INSERT INTO current_account_movements
       (purchase_id,movement_date,debit,credit,description,entity_type,entity_name,empresa_id)
     SELECT id,$3::date,0,total_amount,'Compra registrada - Compra '||id||' · fecha original '||purchase_date,'proveedor',beneficiary,$1
       FROM missing
     UNION ALL
     SELECT id,$3,unposted_paid,0,'Saldo abonado anterior - Compra '||id,'proveedor',beneficiary,$1
       FROM missing WHERE unposted_paid>0`,
    [companyId, id, today],
  );
}

// The immutable allocations identify both ledger entries. A direct "pago" in
// payments would also appear in the cash register before the bank debit.
async function postAllocations(
  tx: CostSql, companyId: number, id: string, today: string, reverse: boolean,
) {
  await ensureOpeningCredits(tx, companyId, id, today);
  await tx.query(
    `WITH posted AS (
       UPDATE purchases p
          SET paid_amount=COALESCE(p.paid_amount,0) + (CASE WHEN $4 THEN -a.amount_cents ELSE a.amount_cents END)::numeric/100,
              updated_at=now()
         FROM admin_outgoing_echeq_allocations a
         JOIN admin_outgoing_echeqs e ON e.empresa_id=a.empresa_id AND e.id=a.echeq_id
        WHERE a.empresa_id=$1 AND a.echeq_id=$2 AND p.empresa_id=a.empresa_id
          AND p.id=a.purchase_id AND p.supplier_id=a.supplier_id
       RETURNING p.id,a.amount_cents::numeric/100 AS amount,e.beneficiary,e.cheque_number
     )
     INSERT INTO current_account_movements
       (purchase_id,movement_date,debit,credit,description,entity_type,entity_name,empresa_id)
     SELECT id,$3,CASE WHEN $4 THEN 0 ELSE amount END,CASE WHEN $4 THEN amount ELSE 0 END,
            (CASE WHEN $4 THEN 'Reversión E-cheq ' ELSE 'Imputación E-cheq ' END)||cheque_number,
            'proveedor',beneficiary,$1 FROM posted`,
    [companyId, id, today, reverse],
  );
}

export async function issueSupplierEcheq(
  tx: CostSql, companyId: number, actor: string, raw: IssueSupplierEcheqInput, today = localDateIso(),
) {
  const input = issuance.parse(raw);
  if (!(await administrationSchema(tx)).allocations) throw Error("Falta actualizar el vínculo de E-cheqs");
  dailyDate.parse(today);
  const { supplierId, allocations, amountCents } = input;
  const ids = allocations.map(a => a.purchaseId);
  if (new Set(ids).size !== ids.length) throw Error("Hay compras repetidas");
  if (allocations.reduce((sum, a) => sum + a.amountCents, 0) !== amountCents)
    throw Error("El total imputado debe coincidir con el importe del E-cheq");

  return auditedCommand(tx, companyId, actor, "administration.daily.supplier_echeq.issue",
    "admin_outgoing_echeqs", input, async () => {
      await assertAdministrationWrite(tx, companyId, today.slice(0, 7));
      const supplier = await lockSupplier(tx, companyId, supplierId);
      const amounts = allocations.map(a => a.amountCents);
      const { rows } = await tx.query<{ id: string; open_cents: string; covered: boolean }>(
        `SELECT p.id, ${availableCentsSql} AS open_cents,
                selected.amount_cents::numeric/100 <= (${supplierBalanceSql}) AS covered
           FROM purchases p
           JOIN unnest($3::uuid[], $4::bigint[]) AS selected(purchase_id,amount_cents) ON selected.purchase_id=p.id
          WHERE p.empresa_id=$1 AND p.supplier_id=$2 AND p.status='recibida'
          ORDER BY p.id FOR UPDATE OF p`,
        [companyId, supplierId, ids, amounts],
      );
      const balances = new Map(rows.map(p => [p.id, p]));
      for (const a of allocations) {
        const purchase = balances.get(a.purchaseId);
        if (!purchase || Number(purchase.open_cents) !== a.expectedOpenCents)
          throw Error("El saldo de una compra cambió. Actualizá las imputaciones");
        if (!purchase.covered) throw Error("La imputación supera el saldo de la compra");
      }
      const [account] = await lockTreasuryAccounts(tx, companyId, [input.accountId]);
      if (account.currency !== input.currency || account.account_type !== "bank")
        throw Error("Elegí una cuenta bancaria activa en ARS");
      const cheque = await tx.query<{ id: string }>(
        `INSERT INTO admin_outgoing_echeqs
          (empresa_id,cheque_number,beneficiary,beneficiary_cuit,account_id,due_date,amount,created_by,source_type,source_id,currency)
         VALUES($1,$2,$3,$4,$5,$6,$7::numeric/100,$8,'supplier',$9,'ARS')
         ON CONFLICT (empresa_id,cheque_number) DO NOTHING RETURNING id::text`,
        [companyId, input.chequeNumber, supplier.name, supplier.cuit, input.accountId,
          input.dueDate, amountCents, actor, supplierId],
      );
      const id = cheque.rows[0]?.id;
      if (!id) throw Error("Ya existe un E-cheq con ese número");
      await tx.query(
        `INSERT INTO admin_outgoing_echeq_allocations
          (empresa_id,echeq_id,purchase_id,supplier_id,currency,amount_cents,created_by)
         SELECT $1,$2,purchase_id,$3,'ARS',amount_cents,$4
           FROM unnest($5::uuid[], $6::bigint[]) AS items(purchase_id,amount_cents)`,
        [companyId, id, supplierId, actor, ids, amounts],
      );
      await postAllocations(tx, companyId, id, today, false);
      return { id };
    });
}

export async function reverseSupplierEcheq(
  tx: CostSql, companyId: number, actor: string, raw: ReverseSupplierEcheqInput, today = localDateIso(),
) {
  const input = reversal.parse(raw);
  if (!(await administrationSchema(tx)).allocations) throw Error("Falta actualizar el vínculo de E-cheqs");
  dailyDate.parse(today);
  return auditedCommand(tx, companyId, actor, "administration.daily.supplier_echeq.reverse",
    "admin_outgoing_echeqs", input, async () => {
      await assertAdministrationWrite(tx, companyId, today.slice(0, 7));
      const { echeqId } = input;
      const { rows: [cheque] } = await tx.query<{ source_id: string; amount_cents: string }>(
        `SELECT source_id,(amount*100)::bigint::text AS amount_cents FROM admin_outgoing_echeqs
          WHERE empresa_id=$1 AND id=$2 AND source_type='supplier' AND currency='ARS'
            AND status IN ('issued','accepted') AND cleared_on IS NULL FOR UPDATE`,
        [companyId, echeqId],
      );
      if (!cheque) throw Error("El E-cheq del proveedor ya fue procesado o no existe");
      await lockSupplier(tx, companyId, cheque.source_id);
      // Only reversal can tolerate the half-cent maximum from the historical bigint cast.
      const { rows } = await tx.query<{ amount_cents: string; reversible: boolean }>(
        `SELECT a.amount_cents::text,
           p.status='recibida' AND p.paid_amount<=p.total_amount+0.005 AND p.paid_amount*100 >= (
             SELECT SUM(other.amount_cents) FROM admin_outgoing_echeq_allocations other
             JOIN admin_outgoing_echeqs e ON e.empresa_id=other.empresa_id AND e.id=other.echeq_id
             WHERE other.empresa_id=p.empresa_id AND other.supplier_id=p.supplier_id
               AND other.purchase_id=p.id AND e.status IN ('issued','accepted','cleared')
           ) AS reversible
         FROM admin_outgoing_echeq_allocations a
         JOIN purchases p ON p.empresa_id=a.empresa_id AND p.supplier_id=a.supplier_id AND p.id=a.purchase_id
         WHERE a.empresa_id=$1 AND a.echeq_id=$2 ORDER BY p.id FOR UPDATE OF p`,
        [companyId, echeqId],
      );
      if (rows.some(row => !row.reversible) ||
          rows.reduce((sum, row) => sum + Number(row.amount_cents), 0) !== Number(cheque.amount_cents))
        throw Error("Revisá las compras y sus pagos antes de revertir el E-cheq. Las imputaciones ya no coinciden");
      await postAllocations(tx, companyId, echeqId, today, true);
      await tx.query(
        "UPDATE admin_outgoing_echeqs SET status=$3,updated_at=now() WHERE empresa_id=$1 AND id=$2",
        [companyId, echeqId, input.status],
      );
      return { id: echeqId };
    });
}
