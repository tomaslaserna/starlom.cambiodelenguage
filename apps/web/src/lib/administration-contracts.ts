import { z } from "zod";
import { auditedCommand } from "./administration-daily-core.ts";
import { administrationSchema } from "./administration-schema.ts";
import { dailyDate } from "./administration-daily-inputs.ts";
import {
  buildContractSchedule, type ContractAmounts, type ContractScheduleItem, type ContractScheduleRevision,
} from "./contract-schedule.ts";
import { assertAdministrationWrite, type CostSql } from "./cost-obligations-core.ts";
import { localDateIso } from "./timezone.ts";
import { lockTreasuryAccounts } from "./treasury-funds.ts";

const requestId = z.uuid().transform(value => value.toLowerCase());
const reason = z.string().trim().min(1, "Indicá el motivo").max(1000);
const positive = z.number().int().positive();
const amounts = {
  amountCents: positive.max(999999999999),
  principalCents: z.number().int().nonnegative().optional(),
  interestCents: z.number().int().nonnegative().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/),
};
const createInput = z.strictObject({
  requestId,
  name: z.string().trim().min(1).max(180),
  kind: z.enum(["rental", "loan", "service", "insurance", "other"]),
  counterparty: z.string().trim().max(180).default(""),
  supplierId: z.uuid().nullable().default(null),
  startDate: dailyDate,
  firstDueDate: dailyDate,
  endDate: dailyDate.nullable().default(null),
  installmentCount: positive.nullable().default(null),
  dueDay: positive.max(31),
  nextUnpaidNumber: positive,
  ...amounts,
  resultCategory: z.string().trim().min(1).max(150),
  treatment: z.enum(["expense", "debt_amortization", "financial_only"]),
  plannedAccountId: z.string().regex(/^[1-9]\d*$/).nullable().default(null),
  notes: z.string().trim().min(1).max(2000),
  status: z.enum(["active", "draft"]).default("active"),
});
const reviseInput = z.strictObject({
  requestId, contractId: z.uuid(), reason, effectiveInstallmentNumber: positive, ...amounts,
  correctionInstallmentId: z.uuid().nullable().default(null),
});
const cancelInput = z.strictObject({ requestId, contractId: z.uuid(), reason });
const activateInput = z.strictObject({ requestId, contractId: z.uuid(), nextUnpaidNumber: positive });

export type CreateContractInput = z.input<typeof createInput>;
export type ReviseContractInput = z.input<typeof reviseInput>;
export type CancelContractInput = z.input<typeof cancelInput>;
type Header = Omit<z.output<typeof createInput>, "requestId" | "status"> & ContractAmounts & {
  id: string;
  status: "draft" | "active" | "completed" | "cancelled";
  createdAt: string;
  createdBy: string;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
};
export type ContractRevisionRow = ContractScheduleRevision & {
  id: string;
  contractId: string;
  correctionInstallmentId: string | null;
  createdAt: string;
  createdBy: string;
  reason: string;
};
export type ContractInstallmentRow = ContractScheduleItem & {
  contractId: string;
  installmentId: string | null;
  revisionId: string | null;
  obligationId: string | null;
  status: "scheduled" | "pending" | "partially_paid" | "instrumented" | "paid" | "cancelled" | "replaced";
  paidCents: number;
  balanceCents: number | null;
};
export type ContractRow = Header & {
  revisions: ContractRevisionRow[];
  schedule: ContractInstallmentRow[];
};

function components(kind: Header["kind"], input: CreateContractInput | ReviseContractInput): ContractAmounts {
  const { amountCents, currency, principalCents, interestCents } = input;
  if (kind !== "loan" && principalCents == null && interestCents == null)
    return { amountCents, currency, principalCents: amountCents, interestCents: 0 };
  if (principalCents == null || interestCents == null)
    throw Error("Indicá el capital y el interés de la cuota");
  return { amountCents, currency, principalCents, interestCents };
}

// Commands run inside the caller's permission-checked company transaction.
export async function createContract(tx: CostSql, companyId: number, actor: string, raw: CreateContractInput) {
  const input = createInput.parse(raw);
  const { principalCents, interestCents } = components(input.kind, input);
  if (input.startDate > input.firstDueDate) throw Error("La primera cuota no puede ser anterior al inicio");
  if (input.kind === "loan" && input.treatment !== "debt_amortization")
    throw Error("Un préstamo debe amortizar deuda");
  const [firstUnpaid] = buildContractSchedule({ ...input, principalCents, interestCents });

  return auditedCommand(tx, companyId, actor, "administration.daily.contract-create", "admin_contracts", input, async () => {
    await assertAdministrationWrite(tx, companyId, firstUnpaid.period);
    if (input.plannedAccountId) {
      const [account] = await lockTreasuryAccounts(tx, companyId, [input.plannedAccountId]);
      if (account.currency !== input.currency) throw Error("La cuenta prevista debe tener la misma moneda");
    }
    const { rows } = await tx.query<{ contractId: string }>(
      `INSERT INTO admin_contracts
        (empresa_id,name,kind,counterparty,supplier_id,start_date,first_due_date,end_date,installment_count,
         due_day,next_unpaid_number,amount_cents,principal_cents,interest_cents,currency,result_category,
         treatment,planned_account_id,notes,status,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
       RETURNING id AS "contractId"`,
      [companyId, input.name, input.kind, input.counterparty, input.supplierId, input.startDate, input.firstDueDate,
        input.endDate, input.installmentCount, input.dueDay, input.nextUnpaidNumber, input.amountCents,
        principalCents, interestCents, input.currency, input.resultCategory, input.treatment,
        input.plannedAccountId, input.notes, input.status, actor],
    );
    return rows[0];
  });
}

async function headers(tx: CostSql, companyId: number, contractId?: string, operational = false) {
  return (await tx.query<Header>(
    `SELECT id, name, kind, counterparty, supplier_id AS "supplierId", start_date::text AS "startDate",
       first_due_date::text AS "firstDueDate", end_date::text AS "endDate", installment_count AS "installmentCount",
       due_day AS "dueDay", next_unpaid_number AS "nextUnpaidNumber", amount_cents::float8 AS "amountCents",
       principal_cents::float8 AS "principalCents", interest_cents::float8 AS "interestCents", currency,
       result_category AS "resultCategory", treatment, planned_account_id::text AS "plannedAccountId",
       notes, status, created_at::text AS "createdAt", created_by AS "createdBy", cancelled_at::text AS "cancelledAt",
       cancelled_by AS "cancelledBy", cancel_reason AS "cancelReason"
     FROM admin_contracts WHERE empresa_id=$1
       ${contractId ? "AND id=$2" : ""}
       ${operational ? "AND status IN ('active','completed')" : ""}
     ORDER BY id ${contractId || operational ? "FOR UPDATE" : ""}`,
    contractId ? [companyId, contractId] : [companyId],
  )).rows;
}

export async function activateContract(tx: CostSql, companyId: number, actor: string, raw: z.input<typeof activateInput>) {
  const input = activateInput.parse(raw);
  return auditedCommand(tx, companyId, actor, "administration.daily.contract-activate", "admin_contracts", input, async () => {
    await tx.query("SELECT empresa_id FROM admin_monthly_cost_ledger WHERE empresa_id=$1 FOR UPDATE", [companyId]);
    const [contract] = await headers(tx, companyId, input.contractId);
    if (!contract || contract.status !== "draft") throw Error("Borrador no disponible");
    const [first] = buildContractSchedule(contract);
    if (!first || first.number !== input.nextUnpaidNumber)
      throw Error("Revisá la próxima cuota impaga del contrato");
    await assertAdministrationWrite(tx, companyId, first.period);
    if (contract.plannedAccountId) {
      const [account] = await lockTreasuryAccounts(tx, companyId, [contract.plannedAccountId]);
      if (account.currency !== contract.currency) throw Error("La cuenta prevista debe tener la misma moneda");
    }
    await tx.query("UPDATE admin_contracts SET status='active', updated_by=$3, updated_at=now() WHERE empresa_id=$1 AND id=$2",
      [companyId, contract.id, actor]);
    return { contractId: contract.id };
  });
}

export async function reviseContract(
  tx: CostSql, companyId: number, actor: string, raw: ReviseContractInput, today = localDateIso(),
) {
  const input = reviseInput.parse(raw);
  dailyDate.parse(today);
  return auditedCommand(tx, companyId, actor, "administration.daily.contract-revise", "admin_contract_revisions", input, async () => {
    if (input.correctionInstallmentId)
      await tx.query("SELECT empresa_id FROM admin_monthly_cost_ledger WHERE empresa_id=$1 FOR UPDATE", [companyId]);
    const [contract] = await headers(tx, companyId, input.contractId);
    if (!contract || contract.status !== "active") throw Error("Contrato activo no encontrado");
    const { effectiveInstallmentNumber: number, correctionInstallmentId } = input;
    const revision = { ...components(contract.kind, input), effectiveInstallmentNumber: number };
    const item = buildContractSchedule({ ...contract, revisions: [revision] })[number - contract.nextUnpaidNumber];
    if (!correctionInstallmentId) {
      const generated = await tx.query(
        `SELECT id FROM admin_contract_installments
         WHERE empresa_id=$1 AND contract_id=$2 AND installment_number >= $3 LIMIT 1`,
        [companyId, contract.id, number],
      );
      if (generated.rows.length) throw Error("Una cuota generada requiere una corrección explícita");
      if (item.dueDate <= today) throw Error("Seleccioná una cuota futura para el ajuste");
    }
    // The correction trigger locks the obligation, checks live payments and instruments,
    // and records both snapshots in the same transaction as this immutable revision.
    const { rows } = await tx.query<{ revisionId: string }>(
      `INSERT INTO admin_contract_revisions
        (empresa_id,contract_id,effective_installment_number,amount_cents,principal_cents,interest_cents,
         reason,created_by,correction_installment_id,created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp()) RETURNING id AS "revisionId"`,
      [companyId, contract.id, number, revision.amountCents, revision.principalCents, revision.interestCents,
        input.reason, actor, correctionInstallmentId],
    );
    await tx.query("UPDATE admin_contracts SET updated_by=$3,updated_at=now() WHERE empresa_id=$1 AND id=$2",
      [companyId, contract.id, actor]);
    return rows[0];
  });
}

export async function cancelContract(tx: CostSql, companyId: number, actor: string, raw: CancelContractInput) {
  const input = cancelInput.parse(raw);
  return auditedCommand(tx, companyId, actor, "administration.daily.contract-cancel", "admin_contracts", input, async () => {
    const { rows } = await tx.query<{ contractId: string }>(
      `UPDATE admin_contracts SET status='cancelled', cancelled_by=$3, cancelled_at=now(), cancel_reason=$4,
         updated_by=$3, updated_at=now() WHERE empresa_id=$1 AND id=$2 AND status IN ('active','draft')
       RETURNING id AS "contractId"`,
      [companyId, input.contractId, actor, input.reason],
    );
    if (!rows.length) throw Error("Contrato no disponible para cancelar");
    return rows[0];
  });
}

type Snapshot = ContractScheduleItem & {
  contractId: string;
  installmentId: string;
  obligationId: string;
  revisionId: string | null;
  storedStatus: ContractInstallmentRow["status"];
  cancelled: boolean;
  paidCents: number;
  instrumented: boolean;
};

function settledItem(snapshot: Snapshot): ContractInstallmentRow {
  const { storedStatus, cancelled, instrumented, ...item } = snapshot;
  const status = cancelled || storedStatus === "cancelled" ? "cancelled"
    : storedStatus === "replaced" ? "replaced"
    : instrumented ? "instrumented"
    : item.paidCents >= item.amountCents ? "paid"
    : item.paidCents > 0 ? "partially_paid" : "pending";
  const balanceCents = status === "pending" || status === "partially_paid" ? item.amountCents - item.paidCents : 0;
  return { ...item, status, balanceCents };
}

// Read linked payments and instruments as the source of truth, even after an audited reversal.
async function loadContracts(tx: CostSql, companyId: number, operational: boolean) {
  // Acquire locks in a separate statement so waiting materializers see the winner's links.
  const contracts = await headers(tx, companyId, undefined, operational);
  const ids = contracts.map(c => c.id);
  if (!ids.length) return [];
  const { rows: changes } = await tx.query<Omit<ContractRevisionRow, "currency">>(
    `SELECT id,contract_id AS "contractId",effective_installment_number AS "effectiveInstallmentNumber",
       amount_cents::float8 AS "amountCents",principal_cents::float8 AS "principalCents",
       interest_cents::float8 AS "interestCents", reason, created_by AS "createdBy", created_at::text AS "createdAt",
       correction_installment_id AS "correctionInstallmentId"
     FROM admin_contract_revisions WHERE empresa_id=$1 AND contract_id=ANY($2::uuid[]) ORDER BY created_at,id`,
    [companyId, ids],
  );
  const { rows: snapshots } = await tx.query<Snapshot>(
    `SELECT i.id AS "installmentId",i.contract_id AS "contractId",i.obligation_id AS "obligationId",
       i.installment_number AS number,i.period,i.due_date::text AS "dueDate",i.revision_id AS "revisionId",
       i.status AS "storedStatus",i.amount_cents::float8 AS "amountCents",i.principal_cents::float8 AS "principalCents",
       i.interest_cents::float8 AS "interestCents",i.currency,o.cancelled_at IS NOT NULL AS cancelled,
       (coalesce((SELECT sum(p.amount_cents) FROM admin_cost_obligation_payments p
         WHERE p.empresa_id=i.empresa_id AND p.obligation_id=i.obligation_id
           AND NOT EXISTS (SELECT 1 FROM admin_cost_payment_reversals r
             WHERE r.empresa_id=p.empresa_id AND r.payment_id=p.id)),0)
        + coalesce((SELECT sum(e.amount*100) FROM admin_outgoing_echeqs e WHERE e.empresa_id=i.empresa_id
          AND e.obligation_source_id=i.obligation_id AND e.status='cleared'),0))::float8 AS "paidCents",
       EXISTS(SELECT 1 FROM admin_outgoing_echeqs e WHERE e.empresa_id=i.empresa_id
         AND e.obligation_source_id=i.obligation_id AND e.status IN ('issued','accepted')) AS instrumented
     FROM admin_contract_installments i
     JOIN admin_cost_obligations o ON o.empresa_id=i.empresa_id AND o.id=i.obligation_id
     WHERE i.empresa_id=$1 AND i.contract_id=ANY($2::uuid[])`,
    [companyId, ids],
  );
  const changesByContract = Map.groupBy(changes, row => row.contractId);
  const snapshotsByContract = Map.groupBy(snapshots, row => row.contractId);
  return contracts.map(contract => {
    const revisions = (changesByContract.get(contract.id) ?? []).map(r => ({ ...r, currency: contract.currency }));
    const prospective = revisions.filter(r => !r.correctionInstallmentId);
    const byNumber = new Map(prospective.map(r => [r.effectiveInstallmentNumber, r.id]));
    const generated = new Map((snapshotsByContract.get(contract.id) ?? []).map(i => [i.number, i]));
    let revisionId: string | null = null;
    const schedule: ContractInstallmentRow[] = [];
    for (const item of buildContractSchedule({ ...contract, revisions: prospective })) {
      revisionId = byNumber.get(item.number) ?? revisionId;
      const snapshot = generated.get(item.number);
      if (snapshot) schedule.push(settledItem(snapshot));
      else if (contract.status !== "cancelled") schedule.push({
        ...item, contractId: contract.id, installmentId: null, revisionId, obligationId: null,
        status: "scheduled", paidCents: 0, balanceCents: null,
      });
    }
    return { contract: { ...contract, revisions, schedule }, generated };
  });
}

export async function readContracts(tx: CostSql, companyId: number): Promise<ContractRow[]> {
  if (!(await administrationSchema(tx)).contracts) return [];
  return (await loadContracts(tx, companyId, false)).map(row => row.contract);
}

export async function missingContractInstallments(tx: CostSql, companyId: number, period: string) {
  const schema = await administrationSchema(tx);
  if (!schema.installments) return 0;
  if (!schema.contracts) throw Error("Falta completar la actualización de Contratos");
  const contracts = await loadContracts(tx, companyId, false);
  return contracts.reduce((count, { contract }) => count + (contract.status !== "active" ? 0
    : contract.schedule.filter(item => !item.installmentId && item.period === period).length), 0);
}

export async function runDailyContractMaterialization(tx: CostSql, companyId: number, actor: string, today: string) {
  const result = await materializeDueContractInstallments(tx, companyId, actor, today);
  if (result.created || result.blocked?.length) {
    await tx.query(
      `INSERT INTO audit_log(empresa_id,actor_id,action,entity_table,entity_id,new_data)
       VALUES($1,$2,'administration.daily.contract-materialize','admin_contract_installments',$3,$4::jsonb)`,
      [companyId, actor, crypto.randomUUID(), JSON.stringify({ source: "cron", today, result })],
    );
  }
  return result;
}

async function insertInstallment(
  tx: CostSql, companyId: number, actor: string, contract: Header, item: ContractInstallmentRow,
) {
  // Both unique keys are enforced. A conflict aborts the entire transaction, never leaving an orphan.
  await tx.query(
    `WITH obligation AS (
       INSERT INTO admin_cost_obligations
         (id,empresa_id,cost_id,month,concept,amount_cents,due_date,source_revision,source_total_cents,created_by)
       VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6,0,$5,$7) RETURNING id
     )
     INSERT INTO admin_contract_installments
       (empresa_id,contract_id,revision_id,obligation_id,installment_number,period,due_date,amount_cents,
        principal_cents,interest_cents,currency,treatment,created_by)
     SELECT $1,$8,$9,id,$10,$3,$6,$5,$11,$12,$13,$14,$7 FROM obligation`,
    [companyId, "contract:" + contract.id + ":" + item.number, item.period,
      contract.name + " · Cuota " + item.number, item.amountCents, item.dueDate, actor, contract.id,
      item.revisionId, item.number, item.principalCents, item.interestCents, item.currency, contract.treatment],
  );
}

export type ContractMaterializationResult = {
  created: number;
  existing: number;
  blocked?: { contractId: string; number: number; period: string; message: string }[];
};

/** throughDate is the operational day. Include overdue debt and the next 30 calendar days. */
export async function materializeDueContractInstallments(
  tx: CostSql, companyId: number, actor: string, throughDate: string,
): Promise<ContractMaterializationResult> {
  dailyDate.parse(throughDate);
  if (!(await administrationSchema(tx)).contracts) return { created: 0, existing: 0 };
  const cutoff = new Date(throughDate + "T00:00:00Z");
  cutoff.setUTCDate(cutoff.getUTCDate() + 30);
  const lastDay = cutoff.toISOString().slice(0, 10);
  await tx.query("SELECT empresa_id FROM admin_monthly_cost_ledger WHERE empresa_id=$1 FOR UPDATE", [companyId]);
  // The ledger lock above serializes this preflight with monthly closing. Check each
  // contract before writing any of its installments so one closure cannot abort the batch.
  const closed = await tx.query<{ period: string }>(
    "SELECT to_char(month,'YYYY-MM') AS period FROM admin_finance_monthly_closures WHERE empresa_id=$1 AND status='closed'",
    [companyId],
  );
  const closedMonths = new Set(closed.rows.map(row => row.period));
  const totals: ContractMaterializationResult = { created: 0, existing: 0 };
  for (const { contract, generated } of await loadContracts(tx, companyId, true)) {
    const blocked = contract.schedule.find(item =>
      !item.installmentId && item.dueDate <= lastDay && closedMonths.has(item.period));
    if (blocked) {
      (totals.blocked ??= []).push({
        contractId: contract.id, number: blocked.number, period: blocked.period,
        message: `${contract.name} · Cuota ${blocked.number} del mes ${blocked.period}. El mes está cerrado. Revisá la próxima cuota impaga.`,
      });
      continue;
    }
    for (const item of contract.schedule) {
      const snapshot = generated.get(item.number);
      if (!snapshot) {
        if (contract.status === "active" && item.dueDate <= lastDay) {
          await insertInstallment(tx, companyId, actor, contract, item);
          totals.created++;
        }
        continue;
      }
      if (contract.status === "active" && item.dueDate <= lastDay) totals.existing++;
      if (snapshot.storedStatus !== "paid" && snapshot.storedStatus !== item.status) {
        await tx.query(
          `UPDATE admin_contract_installments SET status=$3, updated_by=$4, updated_at=now()
           WHERE empresa_id=$1 AND id=$2 AND status <> 'paid'`,
          [companyId, item.installmentId, item.status, actor],
        );
      }
    }
    const status = contract.schedule.every(item => item.balanceCents === 0) ? "completed" : "active";
    if (contract.status !== status) {
      await tx.query(
        "UPDATE admin_contracts SET status=$3,updated_by=$4,updated_at=now() WHERE empresa_id=$1 AND id=$2",
        [companyId, contract.id, status, actor],
      );
    }
  }
  return totals;
}
