import {
  movementInput,
  outgoingClearInput,
  type TreasuryMovementInput,
  type OutgoingClearInput,
  accountInput,
  accountUpdateInput,
  dailyDate,
  instrumentInput,
  occasionalExpenseInput,
  transferInput,
  type InstrumentObligationInput,
  type OccasionalExpenseInput,
  type TransferTreasuryInput,
  type TreasuryAccountInput,
  type UpdateTreasuryAccountInput,
} from "./administration-daily-inputs.ts";
import {
  assertAdministrationWrite,
  assertObligationUninstrumented,
  assertSalaryPaymentDate,
  costCurrencySql,
  createCostObligation,
  type CostSql,
} from "./cost-obligations-core.ts";
import { createMonthlyCost } from "./monthly-costs.ts";
import type { ErpCostState } from "./monthly-cost-erp-domain.ts";
import { projectedOperatingCostSql, salaryCostSql } from "./operating-cost-source.ts";
import { localDateIso } from "./timezone.ts";
import { assertTreasuryFunds, lockTreasuryAccounts } from "./treasury-funds.ts";

export async function auditedCommand<T extends Record<string, unknown>>(
  tx: CostSql,
  companyId: number,
  actor: string,
  action: string,
  table: string,
  input: { requestId: string },
  write: () => Promise<T>,
): Promise<T> {
  if (!Number.isSafeInteger(companyId) || companyId <= 0) throw Error("Empresa inválida");
  if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(actor)) throw Error("Usuario inválido");
  const payload = JSON.stringify(input);
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    `administration:${companyId}:${input.requestId}`,
  ]);
  const { rows } = await tx.query<{ matches: boolean; result: T }>(
    `SELECT action=$3 AND new_data->'input'=$4::jsonb AS matches, new_data->'result' AS result
       FROM audit_log WHERE empresa_id=$1 AND entity_id=$2 AND action LIKE 'administration.daily.%'`,
    [companyId, input.requestId, action, payload],
  );
  if (rows.length) {
    if (!rows[0].matches) throw Error("El reintento tiene datos diferentes");
    return rows[0].result;
  }
  const result = await write();
  await tx.query(
    `INSERT INTO audit_log(empresa_id,actor_id,action,entity_table,entity_id,new_data)
    VALUES($1,$2,$3,$4,$5,$6::jsonb)`,
    [companyId, actor, action, table, input.requestId, JSON.stringify({ input, result })],
  );
  return result;
}

export async function createOccasionalExpense(
  tx: CostSql,
  companyId: number,
  actor: string,
  raw: OccasionalExpenseInput,
  today: string,
) {
  const input = occasionalExpenseInput.parse(raw);
  dailyDate.parse(today);
  return auditedCommand(
    tx,
    companyId,
    actor,
    "administration.daily.expense",
    "admin_occasional_expenses",
    input,
    async () => {
      if (input.date > today) throw Error("La fecha del gasto no puede ser futura");
      const month = input.date.slice(0, 7);
      await assertAdministrationWrite(tx, companyId, month);
      const { rows } = await tx.query<{ state: ErpCostState }>(
        "SELECT state FROM admin_monthly_cost_ledger WHERE empresa_id=$1 FOR UPDATE",
        [companyId],
      );
      const state = rows[0]?.state;
      if (!state || state.companyId !== companyId) throw Error("Primero iniciá los costos mensuales");
      const divisor = BigInt(10000 + Math.round(input.vatRate * 100));
      const netCents = Number((BigInt(input.grossCents) * BigInt(10000) + divisor / BigInt(2)) / divisor);
      const costId = `expense:occasional:${input.requestId}`;
      const next = createMonthlyCost(
        state,
        {
          name: input.concept,
          source: "expense",
          month,
          amountCents: input.vatRecoverable ? netCents : input.grossCents,
          durationMonths: 1,
          costType: "unico",
          bonus: false,
          chargesPercent: 0,
        },
        costId,
      );
      next.events[next.events.length - 1].actor = actor;
      await tx.query(
        "UPDATE admin_monthly_cost_ledger SET state=$2::jsonb,updated_by=$3,updated_at=now() WHERE empresa_id=$1",
        [companyId, JSON.stringify(next), actor],
      );
      let obligationId: string | null = null;
      let movementId: string | null = null;
      if (input.settlementMode === "pending") {
        const obligation = await createCostObligation(
          tx,
          companyId,
          actor,
          {
            costId,
            month,
            dueDate: input.dueDate,
            expectedRevision: next.revision,
          },
          today,
          input.grossCents,
        );
        obligationId = obligation.id;
      } else {
        const [account] = await lockTreasuryAccounts(tx, companyId, [input.accountId]);
        if (account.currency !== "ARS") throw Error("Elegí una cuenta en pesos");
        await assertTreasuryFunds(
          tx,
          companyId,
          input.accountId,
          input.date,
          input.grossCents,
          input.allowNegativeConfirmed,
        );
        const movement = await tx.query<{ id: string }>(
          `INSERT INTO admin_treasury_movements
        (empresa_id,account_id,movement_date,direction,amount,concept,notes,source_type,source_id,created_by)
        VALUES($1,$2,$3,'outflow',$4::numeric/100,$5,$6,'occasional_expense',$7,$8) RETURNING id::text`,
          [
            companyId,
            input.accountId,
            input.date,
            input.grossCents,
            input.concept,
            input.detail,
            input.requestId,
            actor,
          ],
        );
        movementId = movement.rows[0].id;
      }
      await tx.query(
        `INSERT INTO admin_occasional_expenses
      (empresa_id,request_id,cost_id,expense_date,detail,gross_cents,net_cents,vat_cents,vat_recoverable,
       settlement_state,obligation_id,movement_id,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          companyId,
          input.requestId,
          costId,
          input.date,
          input.detail,
          input.grossCents,
          netCents,
          input.grossCents - netCents,
          input.vatRecoverable,
          input.settlementMode,
          obligationId,
          movementId,
          actor,
        ],
      );
      return { costId, obligationId, movementId };
    },
  );
}

export async function recordTreasuryMovement(
  tx: CostSql,
  companyId: number,
  actor: string,
  raw: TreasuryMovementInput,
) {
  const input = movementInput.parse(raw);
  return auditedCommand(
    tx,
    companyId,
    actor,
    "administration.daily.movement",
    "admin_treasury_movements",
    input,
    async () => {
      if (input.date > localDateIso()) throw Error("La fecha del movimiento no puede ser futura");
      await assertAdministrationWrite(tx, companyId, input.date.slice(0, 7));
      await lockTreasuryAccounts(tx, companyId, [input.accountId]);
      if (input.direction === "outflow")
        await assertTreasuryFunds(
          tx,
          companyId,
          input.accountId,
          input.date,
          input.amountCents,
          input.allowNegativeConfirmed,
        );
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO admin_treasury_movements
      (empresa_id,account_id,movement_date,direction,amount,concept,notes,source_type,source_id,created_by)
      VALUES($1,$2,$3,$4,$5::numeric/100,$6,$7,'manual',$8,$9) RETURNING id::text`,
        [
          companyId,
          input.accountId,
          input.date,
          input.direction,
          input.amountCents,
          input.concept,
          input.notes,
          input.requestId,
          actor,
        ],
      );
      return rows[0];
    },
  );
}

export type ProjectedObligationPaymentInput = {
  source: "impuesto" | "servicio" | "manual";
  sourceId: string;
  requestId: string;
  accountId: string;
  date: string;
  amountCents: number;
  expectedPaidCents: number;
  allowNegativeConfirmed?: boolean;
  reference?: string;
};

export async function payProjectedObligation(
  tx: CostSql,
  companyId: number,
  actor: string,
  raw: ProjectedObligationPaymentInput,
  today: string,
) {
  const input = {
    ...raw,
    sourceId: String(raw.sourceId),
    reference: (raw.reference ?? "").trim().slice(0, 240),
    allowNegativeConfirmed: raw.allowNegativeConfirmed === true,
  };
  dailyDate.parse(today);
  dailyDate.parse(input.date);
  if (!["impuesto", "servicio", "manual"].includes(input.source)) throw Error("Tipo de obligación inválido");
  if (!/^[1-9]\d*$/.test(input.sourceId)) throw Error("Obligación no encontrada");
  if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(input.requestId)) throw Error("Identificador de solicitud inválido");
  if (!/^[1-9]\d*$/.test(input.accountId)) throw Error("Seleccioná una cuenta");
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) throw Error("El importe debe ser mayor a cero");
  if (!Number.isSafeInteger(input.expectedPaidCents) || input.expectedPaidCents < 0) throw Error("Saldo esperado inválido");
  if (input.date > today) throw Error("La fecha de pago no puede ser futura");
  await assertAdministrationWrite(tx, companyId, input.date.slice(0, 7));
  return auditedCommand(
    tx,
    companyId,
    actor,
    "administration.daily.projected-obligation-payment",
    input.source === "impuesto" ? "admin_obligaciones_fiscales" : "costos_operativos",
    input,
    async () => {
      let totalCents = 0;
      let concept = "";
      if (input.source === "impuesto") {
        const { rows } = await tx.query<{ total_cents: string; concept: string; status: string }>(
          `SELECT ROUND(monto_estimado*100)::bigint::text AS total_cents,
                  impuesto || ' · ' || periodo::text AS concept, estado AS status
             FROM admin_obligaciones_fiscales
            WHERE empresa_id=$1 AND id=$2 FOR UPDATE`,
          [companyId, input.sourceId],
        );
        const source = rows[0];
        if (!source || source.status === "pagado") throw Error("Obligación no encontrada");
        totalCents = Number(source.total_cents);
        concept = source.concept;
      } else {
        const { rows } = await tx.query<{
          total_cents: string;
          concept: string;
          manual: boolean;
          active: boolean;
          eligible: boolean;
          salary_sensitive: boolean;
          source_date: string;
        }>(
          `SELECT ROUND(monto*100)::bigint::text AS total_cents, concepto AS concept,
                  categoria='cuenta_por_pagar' AS manual, active,
                  ${projectedOperatingCostSql("service")} AS eligible,
                  ${salaryCostSql("'expense:' || service.id::text", true)} AS salary_sensitive,
                  fecha::text AS source_date
             FROM costos_operativos service
            WHERE service.empresa_id=$1 AND service.id=$2 FOR UPDATE`,
          [companyId, input.sourceId],
        );
        const source = rows[0];
        if (!source || !source.active || !source.eligible || source.salary_sensitive
          || (!source.manual && source.source_date < today)
          || (input.source === "manual") !== source.manual)
          throw Error("Obligación no encontrada");
        totalCents = Number(source.total_cents);
        concept = source.concept;
      }
      if (!Number.isSafeInteger(totalCents) || totalCents <= 0) throw Error("El importe de la obligación no está confirmado");
      const sourceType = `${input.source}_payment`;
      const { rows: paidRows } = await tx.query<{ paid_cents: string }>(
        `SELECT COALESCE(ROUND(SUM(amount)*100),0)::bigint::text AS paid_cents
           FROM admin_treasury_movements
          WHERE empresa_id=$1 AND source_type=$2 AND split_part(source_id,':',1)=$3`,
        [companyId, sourceType, input.sourceId],
      );
      const paidCents = Number(paidRows[0]?.paid_cents ?? 0);
      if (paidCents !== input.expectedPaidCents) throw Error("El pendiente cambió. Actualizá antes de pagar");
      if (input.amountCents > totalCents - paidCents) throw Error("El importe supera el pendiente de la obligación");
      const [account] = await lockTreasuryAccounts(tx, companyId, [input.accountId]);
      if (account.currency !== "ARS") throw Error("Elegí una cuenta en pesos");
      await assertTreasuryFunds(tx, companyId, input.accountId, input.date, input.amountCents, input.allowNegativeConfirmed);
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO admin_treasury_movements
          (empresa_id,account_id,movement_date,direction,amount,concept,source_type,source_id,reference,notes,created_by)
         VALUES($1,$2,$3,'outflow',$4::numeric/100,$5,$6,$7,$8,$9,$10) RETURNING id::text`,
        [companyId, input.accountId, input.date, input.amountCents, concept, sourceType,
          `${input.sourceId}:${input.requestId}`, input.reference, "Pago desde Obligaciones", actor],
      );
      if (input.source === "impuesto" && paidCents + input.amountCents === totalCents)
        await tx.query("UPDATE admin_obligaciones_fiscales SET estado='pagado' WHERE empresa_id=$1 AND id=$2", [companyId, input.sourceId]);
      return { id: rows[0].id, paidCents: paidCents + input.amountCents };
    },
  );
}

export async function clearOutgoingEcheq(
  tx: CostSql,
  companyId: number,
  actor: string,
  raw: OutgoingClearInput,
  today: string,
  canWriteSalaries = false,
) {
  const input = outgoingClearInput.parse(raw);
  dailyDate.parse(today);
  if (input.settlementDate > today) throw Error("El débito no puede tener fecha futura");
  await tx.query("SELECT empresa_id FROM admin_monthly_cost_ledger WHERE empresa_id=$1 FOR UPDATE", [
    companyId,
  ]);
  const { currency } = await costCurrencySql(tx);
  const { rows: [schema] } = await tx.query<{ legacy_costs: boolean }>(
    "SELECT to_regclass('public.costos_operativos') IS NOT NULL AS legacy_costs",
  );
  const { rows } = await tx.query<{
    account_id: string;
    currency: string | null;
    obligation_currency: string | null;
    source_type: string | null;
    amount_cents: string;
    status: string;
    cleared_on: string | null;
    cheque_number: string;
    beneficiary: string;
    salary_period: string | null;
  }>(
    `SELECT cheque.account_id::text,(cheque.amount*100)::bigint::text AS amount_cents,cheque.status,
            cheque.cleared_on::text,cheque.cheque_number,cheque.beneficiary,
            cheque.source_type, to_jsonb(cheque)->>'currency' AS currency,
            ${currency} AS obligation_currency,
            CASE WHEN ${salaryCostSql("o.cost_id", true, schema.legacy_costs)} THEN o.month END AS salary_period
       FROM admin_outgoing_echeqs cheque
       LEFT JOIN admin_cost_obligations o ON o.empresa_id=cheque.empresa_id
         AND cheque.source_type='cost_obligation' AND o.id=cheque.source_id
      WHERE cheque.empresa_id=$1 AND cheque.id=$2 FOR UPDATE OF cheque`,
    [companyId, input.echeqId],
  );
  const cheque = rows[0];
  if (cheque?.salary_period) {
    if (!canWriteSalaries) throw Error("Sin permiso para pagar sueldos");
    assertSalaryPaymentDate(cheque.salary_period, input.settlementDate, input.earlyPaymentConfirmed);
  }
  const alreadyCleared = cheque?.status === "cleared" && cheque.cleared_on === input.settlementDate;
  if (!cheque || (!alreadyCleared && !["issued", "accepted"].includes(cheque.status)))
    throw Error("El E-cheq ya fue procesado o no existe");
  if (input.expected && (Number(cheque.amount_cents) !== input.expected.amountCents || cheque.account_id !== input.expected.accountId))
    throw Error("El pendiente cambió. Actualizá antes de pagar");
  if (alreadyCleared) return { id: input.echeqId };
  await assertAdministrationWrite(tx, companyId, input.settlementDate.slice(0, 7));
  // Settlement uses the account on the issued instrument, even after deactivation.
  const account = await tx.query<{ currency: string }>(
    "SELECT currency FROM admin_treasury_accounts WHERE empresa_id=$1 AND id=$2 FOR UPDATE",
    [companyId, cheque.account_id],
  );
  if (!account.rows.length) throw Error("La cuenta del E-cheq no pertenece a esta empresa");
  const accountCurrency = account.rows[0].currency;
  if ((cheque.currency && cheque.currency !== accountCurrency) ||
      (cheque.source_type === "cost_obligation" && cheque.obligation_currency !== accountCurrency))
    throw Error("La moneda del E-cheq debe coincidir con la cuenta y la obligación");
  const cents = Number(cheque.amount_cents);
  if (!Number.isSafeInteger(cents)) throw Error("Importe de E-cheq inválido");
  if (cheque.source_type === "supplier") {
    const { rows: [allocation] } = await tx.query<{ matched: boolean }>(
      `SELECT SUM(amount_cents)=$3::numeric AS matched FROM admin_outgoing_echeq_allocations
        WHERE empresa_id=$1 AND echeq_id=$2 AND currency='ARS'`,
      [companyId, input.echeqId, cents],
    );
    if (accountCurrency !== "ARS" || !allocation.matched)
      throw Error("Revisá las imputaciones del E-cheq del proveedor antes de debitar");
  }
  await assertTreasuryFunds(
    tx,
    companyId,
    cheque.account_id,
    input.settlementDate,
    cents,
    input.allowNegativeConfirmed,
  );
  await tx.query(
    `INSERT INTO admin_treasury_movements
    (empresa_id,account_id,movement_date,direction,amount,concept,source_type,source_id,reference,notes,created_by)
    VALUES($1,$2,$3,'outflow',$4::numeric/100,$5,'outgoing_echeq_clearing',$6,$7,'E-cheq emitido debitado de su cuenta de origen',$8)`,
    [
      companyId,
      cheque.account_id,
      input.settlementDate,
      cents,
      `Débito E-cheq ${cheque.cheque_number} · ${cheque.beneficiary}`.slice(0, 240),
      input.echeqId,
      cheque.cheque_number,
      actor,
    ],
  );
  await tx.query(
    "UPDATE admin_outgoing_echeqs SET status='cleared',cleared_on=$3,updated_at=now() WHERE empresa_id=$1 AND id=$2",
    [companyId, input.echeqId, input.settlementDate],
  );
  return { id: input.echeqId };
}

export async function transferTreasuryFunds(
  tx: CostSql,
  companyId: number,
  actor: string,
  raw: TransferTreasuryInput,
) {
  const input = transferInput.parse(raw);
  return auditedCommand(
    tx,
    companyId,
    actor,
    "administration.daily.transfer",
    "admin_treasury_movements",
    input,
    async () => {
      if (input.date > localDateIso()) throw Error("La fecha de transferencia no puede ser futura");
      if (input.fromAccountId === input.toAccountId) throw Error("Seleccioná dos cuentas distintas");
      await assertAdministrationWrite(tx, companyId, input.date.slice(0, 7));
      const [a, b] = await lockTreasuryAccounts(tx, companyId, [input.fromAccountId, input.toAccountId]);
      if (a.currency !== b.currency) throw Error("La transferencia requiere cuentas de la misma moneda");
      await assertTreasuryFunds(
        tx,
        companyId,
        input.fromAccountId,
        input.date,
        input.amountCents,
        input.allowNegativeConfirmed,
      );
      const { rows } = await tx.query<{ id: string; direction: string }>(
        `INSERT INTO admin_treasury_movements
      (empresa_id,account_id,movement_date,direction,amount,concept,source_type,source_id,reference,created_by)
      VALUES ($1,$2,$4,'outflow',$5::numeric/100,$6,'transfer',$7||':out',$7,$8),
             ($1,$3,$4,'inflow',$5::numeric/100,$6,'transfer',$7||':in',$7,$8) RETURNING id::text,direction`,
        [
          companyId,
          input.fromAccountId,
          input.toAccountId,
          input.date,
          input.amountCents,
          input.concept,
          input.requestId,
          actor,
        ],
      );
      return {
        outflowId: rows.find((r) => r.direction === "outflow")!.id,
        inflowId: rows.find((r) => r.direction === "inflow")!.id,
      };
    },
  );
}

export async function createTreasuryAccount(
  tx: CostSql,
  companyId: number,
  actor: string,
  raw: TreasuryAccountInput,
) {
  const input = accountInput.parse(raw);
  return auditedCommand(
    tx,
    companyId,
    actor,
    "administration.daily.account.create",
    "admin_treasury_accounts",
    input,
    async () => {
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO admin_treasury_accounts(empresa_id,name,account_type,institution,currency)
      VALUES($1,$2,$3,$4,$5) RETURNING id::text`,
        [companyId, input.name, input.accountType, input.institution, input.currency],
      );
      return rows[0];
    },
  );
}

export async function updateTreasuryAccount(
  tx: CostSql,
  companyId: number,
  actor: string,
  raw: UpdateTreasuryAccountInput,
) {
  const input = accountUpdateInput.parse(raw);
  return auditedCommand(
    tx,
    companyId,
    actor,
    "administration.daily.account.update",
    "admin_treasury_accounts",
    input,
    async () => {
      const [account] = await lockTreasuryAccounts(tx, companyId, [input.accountId]);
      if (account.currency !== input.currency) {
        const { rows } = await tx.query(
          `SELECT 1 FROM admin_treasury_movements WHERE empresa_id=$1 AND account_id=$2
        UNION ALL SELECT 1 FROM admin_treasury_reconciliations WHERE empresa_id=$1 AND account_id=$2
        UNION ALL SELECT 1 FROM admin_outgoing_echeqs WHERE empresa_id=$1 AND account_id=$2 LIMIT 1`,
          [companyId, input.accountId],
        );
        if (rows.length) throw Error("La moneda de una cuenta con historial se conserva");
      }
      await tx.query(
        `UPDATE admin_treasury_accounts SET name=$3,account_type=$4,institution=$5,currency=$6,updated_at=now()
      WHERE empresa_id=$1 AND id=$2`,
        [companyId, input.accountId, input.name, input.accountType, input.institution, input.currency],
      );
      return { id: input.accountId };
    },
  );
}

export async function instrumentObligationWithEcheq(
  tx: CostSql,
  companyId: number,
  actor: string,
  raw: InstrumentObligationInput,
  today = localDateIso(),
) {
  const input = instrumentInput.parse(raw);
  dailyDate.parse(today);
  return auditedCommand(
    tx,
    companyId,
    actor,
    "administration.daily.instrument",
    "admin_outgoing_echeqs",
    input,
    async () => {
      await assertAdministrationWrite(tx, companyId, today.slice(0, 7));
      const { contracts, currency } = await costCurrencySql(tx);
      const { rows } = await tx.query<{ amount_cents: string; currency: string | null }>(
        `SELECT amount_cents::text, ${currency} AS currency FROM admin_cost_obligations o
      WHERE empresa_id=$1 AND id=$2 AND cancelled_at IS NULL FOR UPDATE`,
        [companyId, input.obligationId],
      );
      if (!rows.length) throw Error("Obligación no encontrada");
      await assertObligationUninstrumented(tx, companyId, input.obligationId);
      const paid = await tx.query<{ cents: string }>(
        `SELECT COALESCE(SUM(amount_cents),0)::text AS cents FROM admin_cost_obligation_payments
      WHERE empresa_id=$1 AND obligation_id=$2 AND reversed_at IS NULL`,
        [companyId, input.obligationId],
      );
      const paidCents = Number(paid.rows[0].cents);
      const balance = Number(rows[0].amount_cents) - paidCents;
      if (input.expectedPaidCents !== paidCents || balance <= 0) throw Error("El saldo pendiente cambió");
      const [account] = await lockTreasuryAccounts(tx, companyId, [input.accountId]);
      if (!rows[0].currency) throw Error("Revisá la moneda de la cuota vinculada");
      if (account.currency !== rows[0].currency || account.account_type !== "bank")
        throw Error(`Elegí una cuenta bancaria en ${rows[0].currency === "ARS" ? "pesos" : rows[0].currency}`);
      const cheque = await tx.query<{ id: string }>(
        `INSERT INTO admin_outgoing_echeqs
      (empresa_id,cheque_number,beneficiary,account_id,due_date,amount,created_by,source_type,source_id${contracts ? ",currency" : ""})
      VALUES($1,$2,$3,$4,$5,$6::numeric/100,$7,'cost_obligation',$8${contracts ? ",$9" : ""}) RETURNING id::text`,
        [
          companyId,
          input.chequeNumber,
          input.beneficiary,
          input.accountId,
          input.dueDate,
          balance,
          actor,
          input.obligationId,
          ...(contracts ? [account.currency] : []),
        ],
      );
      return cheque.rows[0];
    },
  );
}
