import { assertTreasuryFunds, lockTreasuryAccounts } from "./treasury-funds.ts";
import { lastDayOfMonth } from "./month-range.ts";
import { readCostMonth } from "./monthly-costs.ts";
import { administrationSchema } from "./administration-schema.ts";
import { salaryCostSql } from "./operating-cost-source.ts";

import { salaryCostAliases, type ErpCostState } from "./monthly-cost-erp-domain.ts";

export interface CostSql {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
}

export type CreateObligation = {
  costId: string;
  month: string;
  dueDate: string;
  expectedRevision: number;
  salaryConfirmed?: boolean;
  payableCents?: number;
  salaryNote?: string;
};

export type PayObligation = {
  obligationId: string;
  requestId: string;
  accountId: string;
  date: string;
  amountCents: number;
  sourceTotalCents?: number;
  expectedPaidCents: number;
  existingMovementId?: string;
  earlyPaymentConfirmed?: boolean;
  allowNegativeConfirmed?: boolean;
  reference?: string;
};

export type CostObligation = {
  id: string;
  costId: string;
  currency: string | null;
  month: string;
  concept: string;
  amountCents: number;
  sourceTotalCents?: number;
  paidCents: number;
  balanceCents: number;
  dueDate: string;
  cancelled: boolean;
  instrumented?: boolean;
  salarySensitive?: boolean;
};

function date(v: string) {
  if (
    typeof v !== "string" ||
    !/^20\d{2}-\d{2}-\d{2}$/.test(v) ||
    !Number.isFinite(Date.parse(v)) ||
    new Date(v).toISOString().slice(0, 10) !== v
  )
    throw Error("Fecha inválida");
}

function uuid(v: string) {
  if (
    typeof v !== "string" ||
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)
  )
    throw Error("Identificador inválido");
}

function company(v: number) {
  if (!Number.isSafeInteger(v) || v <= 0) throw Error("Empresa inválida");
}

export async function createCostObligation(
  tx: CostSql,
  companyId: number,
  actor: string,
  input: CreateObligation,
  today: string,
  occasionalGrossCents?: number,
  options?: { allowSalaryAboveBase: boolean },
) {
  company(companyId);
  uuid(actor);
  date(today);
  date(input.dueDate);

  const ledger = (
    await tx.query<{ state: ErpCostState }>(
      "SELECT state FROM admin_monthly_cost_ledger WHERE empresa_id=$1 FOR UPDATE",
      [companyId],
    )
  ).rows[0];

  if (!ledger || ledger.state.companyId !== companyId)
    throw Error("Primero iniciá los costos mensuales");

  if (input.month < ledger.state.baselineMonth)
    throw Error("No se modifica el histórico anterior al inicio");

  const row = readCostMonth(ledger.state, input.month).rows.find(
    (r) => r.id === input.costId,
  );

  if (
    !row ||
    row.status !== "included" ||
    row.totalCents <= 0
  )
    throw Error(
      "El concepto debe estar incluido en el mes.",
    );

  // On rescheduling, the original fiscal record still owns the gross amount.
  if (row.id.startsWith("expense:occasional:") && occasionalGrossCents === undefined) {
    const expense = await tx.query<{gross_cents: string}>(
      `SELECT gross_cents::text FROM admin_occasional_expenses
        WHERE empresa_id=$1 AND cost_id=$2 AND settlement_state='pending'`,
      [companyId, row.id],
    );
    if (!expense.rows.length) throw Error("El gasto ocasional no tiene una obligación pendiente programable");
    occasionalGrossCents = Number(expense.rows[0].gross_cents);
  }
  if (occasionalGrossCents !== undefined && (!row.id.startsWith("expense:occasional:") ||
    !Number.isSafeInteger(occasionalGrossCents) || occasionalGrossCents < row.totalCents))
    throw Error("Importe bruto de gasto ocasional inválido");
  let payableCents = occasionalGrossCents ?? row.totalCents;
  if (row.source === "salary") {
    if (input.salaryConfirmed !== true || !Number.isSafeInteger(input.payableCents) || input.payableCents! <= 0 || (input.payableCents! > row.amountCents && !options?.allowSalaryAboveBase))
      throw Error("Confirmá el importe del sueldo a pagar, sin provisiones ni cargas");
    if (input.payableCents !== row.amountCents && (!input.salaryNote || input.salaryNote.trim().length < 5))
      throw Error("Indicá el motivo de la diferencia con el sueldo base");
    const legacy = await tx.query<{id:string;employee:string;paid:string}>(`WITH monthly_movements AS (
      SELECT * FROM admin_sueldo_movimientos
      WHERE empresa_id=$1 AND periodo>=($2||'-01')::date AND periodo<($2||'-01')::date+INTERVAL '1 month'
        AND tipo IN ('pago','retiro')
    ) SELECT COALESCE(c.id::text,'') AS id,
      COALESCE(NULLIF(BTRIM(MAX(to_jsonb(p)->>'full_name')),''),NULLIF(BTRIM(MAX(to_jsonb(p)->>'username')),''),
        NULLIF(BTRIM(MAX(to_jsonb(c)->>'employee_name')),''),'Empleado #'||c.id::text) AS employee,
      COALESCE(SUM(m.monto),0)::text AS paid
      FROM admin_sueldos_config c
      FULL JOIN monthly_movements m ON m.empresa_id=c.empresa_id AND c.profile_id IS NOT NULL AND m.profile_id=c.profile_id
      LEFT JOIN profiles p ON p.id=COALESCE(c.profile_id,m.profile_id)
      WHERE COALESCE(c.empresa_id,m.empresa_id)=$1 GROUP BY c.id,p.id`,[companyId,input.month]);
    const normalize=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLocaleLowerCase('es');
    const legacyPaid=legacy.rows.find(item=>`salary:${item.id}`===row.id)?.paid
      ??legacy.rows.find(item=>normalize(item.employee)===normalize(row.name))?.paid??'0';
    const remaining=Math.max(0,row.amountCents-Math.round(Number(legacyPaid)*100));
    if(Number(legacyPaid)>0 && input.payableCents!==remaining)
      throw Error("El importe debe coincidir con el saldo luego de adelantos conciliados");
    payableCents = input.payableCents!;
  }

  const aliases = row.source === "salary" ? salaryCostAliases(ledger.state, input.costId) : [input.costId];
  const priors = (
    await tx.query<{ id: string; cost_id: string; due_date: string; amount_cents: string }>(
      "SELECT id,cost_id,due_date::text,amount_cents::text FROM admin_cost_obligations WHERE empresa_id=$1 AND cost_id=ANY($2::text[]) AND month=$3 AND cancelled_at IS NULL FOR UPDATE",
      [companyId, aliases, input.month],
    )
  ).rows;
  if (priors.some((item) => item.cost_id !== input.costId))
    throw Error("El sueldo de este período ya está confirmado. Actualizá las obligaciones");
  const prior = priors.find((item) => item.cost_id === input.costId);

  if (prior) {
    if (
      prior.due_date !== input.dueDate ||
      Number(prior.amount_cents) !== payableCents
    )
      throw Error("Este costo ya tiene una obligación con otros datos");
    return { id: prior.id };
  }

  if (input.expectedRevision !== ledger.state.revision)
    throw Error("Los costos cambiaron. Actualizá antes de continuar");

  if (input.dueDate < ledger.state.baselineMonth + "-01")
    throw Error("No se puede crear una obligación en el histórico");

  if (
    (
      await tx.query(
        "SELECT id FROM admin_finance_monthly_closures WHERE empresa_id=$1 AND month=($2||'-01')::date AND status='closed'",
        [companyId, input.month],
      )
    ).rows.length
  )
    throw Error("El mes del costo está cerrado");
  const id = crypto.randomUUID();

  await tx.query(
    "INSERT INTO admin_cost_obligations(id,empresa_id,cost_id,month,concept,amount_cents,due_date,source_revision,created_by,source_total_cents,salary_note) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
    [
      id,
      companyId,
      row.id,
      input.month,
      row.name,
      payableCents,
      input.dueDate,
      ledger.state.revision,
      actor,
      row.totalCents,
      row.source === "salary" ? (input.salaryNote ?? "Importe base confirmado").trim().slice(0,1000) : "",
    ],
  );
  return { id };
}

export function assertSalaryPaymentDate(period: string, date: string, earlyPaymentConfirmed?: boolean) {
  if (date < period + "-01") throw Error("La fecha de pago debe estar entre el inicio del período salarial y hoy");
  if (date < lastDayOfMonth(period) && earlyPaymentConfirmed !== true)
    throw Error("Confirmá el pago anticipado del período salarial");
}

// The contract migration also adds the currency column on outgoing E-cheqs.
// Older installations still support ARS costs. Never infer ARS for an orphan contract.
export async function costCurrencySql(tx: CostSql) {
  const schema = await administrationSchema(tx);
  const contracts = schema.installments;
  const fallback = "CASE WHEN o.cost_id NOT LIKE 'contract:%' THEN 'ARS' END";
  const currency = contracts
    ? `COALESCE((SELECT i.currency FROM admin_contract_installments i
          WHERE i.empresa_id=o.empresa_id AND i.obligation_id=o.id), ${fallback})`
    : fallback;
  return { contracts, currency, schema, salary: salaryCostSql("o.cost_id", schema.ledger, schema.legacyCosts) };
}

export async function payCostObligation(
  tx: CostSql,
  companyId: number,
  actor: string,
  input: PayObligation,
  today: string,
) {
  company(companyId);
  uuid(actor);
  uuid(input.obligationId);
  uuid(input.requestId);
  date(input.date);
  date(today);

  if (
    !Number.isSafeInteger(input.amountCents) ||
    input.amountCents <= 0 ||
    input.amountCents > 999999999999
  )
    throw Error("Importe inválido");

  if (
    !/^\d+$/.test(input.accountId) ||
    (input.existingMovementId && !/^\d+$/.test(input.existingMovementId))
  )
    throw Error("Cuenta o movimiento inválido");

  await assertAdministrationWrite(tx,companyId,input.date.slice(0,7));

  const payload = {
    obligationId: input.obligationId,
    accountId: input.accountId,
    date: input.date,
    amountCents: input.amountCents,
    expectedPaidCents: input.expectedPaidCents,
    existingMovementId: input.existingMovementId ?? null,
    ...(input.earlyPaymentConfirmed === true ? { earlyPaymentConfirmed: true } : {}),
  };

  await tx.query("SELECT pg_advisory_xact_lock($1::integer,hashtext($2))", [
    companyId,
    input.requestId,
  ]);

  const prior = (
    await tx.query<{ movement_id: string; request_payload: typeof payload }>(
      "SELECT movement_id::text,request_payload FROM admin_cost_obligation_payments WHERE empresa_id=$1 AND request_id=$2",
      [companyId, input.requestId],
    )
  ).rows[0];

  if (prior) {
    if (
      payload.earlyPaymentConfirmed !== prior.request_payload.earlyPaymentConfirmed ||
      Object.keys(payload).some(
        (k) =>
          payload[k as keyof typeof payload] !==
          prior.request_payload[k as keyof typeof payload],
      )
    )
      throw Error("El reintento tiene datos diferentes");
    return { movementId: prior.movement_id, replayed: true };
  }

  const { currency, salary } = await costCurrencySql(tx);
  const o = (
    await tx.query<{
      id: string;
      amount_cents: string;
      concept: string;
      month: string;
      cost_id: string;
      salary: boolean;
      currency: string | null;
    }>(
      `SELECT id,amount_cents::text,concept,month,cost_id,${salary} AS salary,${currency} AS currency
       FROM admin_cost_obligations o WHERE empresa_id=$1 AND id=$2 AND cancelled_at IS NULL FOR UPDATE`,
      [companyId, input.obligationId],
    )
  ).rows[0];

  if (!o) throw Error("Obligación no encontrada");
  if (o.salary) assertSalaryPaymentDate(o.month, input.date, input.earlyPaymentConfirmed);
  await assertObligationUninstrumented(tx, companyId, o.id);

  const baseline = (
    await tx.query<{ baseline: string }>(
      "SELECT state->>'baselineMonth' as baseline FROM admin_monthly_cost_ledger WHERE empresa_id=$1",
      [companyId],
    )
  ).rows[0]?.baseline;

  if (!baseline || input.date < baseline + "-01" || input.date > today)
    throw Error(
      "La fecha de pago debe estar entre el inicio del circuito y hoy",
    );

  if (
    (
      await tx.query(
        "SELECT id FROM admin_finance_monthly_closures WHERE empresa_id=$1 AND month=($2||'-01')::date AND status='closed'",
        [companyId, input.date.slice(0, 7)],
      )
    ).rows.length
  )
    throw Error("El mes de pago está cerrado");

  const [account] = await lockTreasuryAccounts(tx, companyId, [input.accountId]);
  if (!o.currency) throw Error("Revisá la moneda de la cuota vinculada");
  if (account.currency !== o.currency)
    throw Error(`Seleccioná una cuenta activa en ${o.currency === "ARS" ? "pesos" : o.currency} de esta empresa`);

  const paid = (
    await tx.query<{ paid: string }>(
      "SELECT COALESCE(SUM(amount_cents),0)::text AS paid FROM admin_cost_obligation_payments p WHERE empresa_id=$1 AND obligation_id=$2 AND NOT EXISTS(SELECT 1 FROM admin_cost_payment_reversals r WHERE r.payment_id=p.id)",
      [companyId, input.obligationId],
    )
  ).rows[0];

  if (
    !Number.isSafeInteger(input.expectedPaidCents) ||
    Number(paid.paid) !== input.expectedPaidCents
  )
    throw Error("El pendiente cambió. Actualizá antes de pagar");

  if (input.amountCents > Number(o.amount_cents) - Number(paid.paid))
    throw Error("El importe supera el pendiente de la obligación");

  let movementId = input.existingMovementId;

  if (movementId) {
    const m = (
      await tx.query<{
        account_id: string;
        movement_date: string;
        amount: string;
        direction: string;
        source_type: string;
      }>(
        "SELECT account_id::text,movement_date::text,amount::text,direction,source_type FROM admin_treasury_movements WHERE empresa_id=$1 AND id=$2 FOR UPDATE",
        [companyId, movementId],
      )
    ).rows[0];

    if (
      !m ||
      m.direction !== "outflow" ||
      m.source_type !== "manual" ||
      m.account_id !== input.accountId ||
      m.movement_date !== input.date ||
      Math.round(Number(m.amount) * 100) !== input.amountCents
    )
      throw Error("El egreso manual no coincide en cuenta, fecha e importe");

    if (
      (
        await tx.query(
          "SELECT id FROM admin_cost_obligation_payments WHERE movement_id=$1 AND reversed_at IS NULL",
          [movementId],
        )
      ).rows.length
    )
      throw Error("Este egreso ya está vinculado");
  } else {
    await assertTreasuryFunds(tx, companyId, input.accountId, input.date, input.amountCents, input.allowNegativeConfirmed);
    movementId = (
      await tx.query<{ id: string }>(
        `INSERT INTO admin_treasury_movements(empresa_id,account_id,movement_date,direction,amount,concept,source_type,source_id,reference,notes,created_by)

   VALUES($1,$2,$3,'outflow',$4,$5,'monthly_cost_payment',$6,$7,$8,$9) RETURNING id::text`,
        [
          companyId,
          input.accountId,
          input.date,
          input.amountCents / 100,
          `${o.concept} · ${o.month}`.slice(0, 240),
          input.requestId,
          o.id,
          input.reference?.trim() || "Pago de obligación mensual",
          actor,
        ],
      )
    ).rows[0].id;
  }

  await tx.query(
    "INSERT INTO admin_cost_obligation_payments(id,empresa_id,obligation_id,request_id,request_payload,movement_id,amount_cents,created_by) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8)",
    [
      crypto.randomUUID(),
      companyId,
      o.id,
      input.requestId,
      JSON.stringify(payload),
      movementId,
      input.amountCents,
      actor,
    ],
  );
  return { movementId, replayed: false };
}

// A cleared cheque still discharges the source. A returned or cancelled one releases it.
const instrumentForObligation = `EXISTS (SELECT 1 FROM admin_outgoing_echeqs e
  WHERE e.empresa_id=o.empresa_id AND e.source_type='cost_obligation' AND e.source_id=o.id AND e.status IN ('issued','accepted','cleared'))`;

export async function assertObligationUninstrumented(tx: CostSql, companyId: number, id: string) {
  const schema = await administrationSchema(tx);
  if (!schema.sourceColumns) throw Error("Falta actualizar el vínculo de E-cheqs");
  const { rows } = await tx.query(`SELECT o.id FROM admin_cost_obligations o
    WHERE o.empresa_id=$1 AND o.id=$2 AND ${instrumentForObligation}`, [companyId,id]);
  if (rows.length) throw Error("La obligación está instrumentada con un E-cheq");
}

export async function readCostObligations(
  tx: CostSql,
  companyId: number,
  hasInstrumentLinks = true,
  includeSalaries = true,
): Promise<CostObligation[]> {
  const { currency, salary, schema } = await costCurrencySql(tx);
  hasInstrumentLinks = hasInstrumentLinks && schema.sourceColumns;
  const r = await tx.query<{
    id: string;
    cost_id: string;
    currency: string | null;
    month: string;
    concept: string;
    amount_cents: string;
    source_total_cents: string;
    paid_cents: string;
    due_date: string;
    cancelled: boolean;
    instrumented: boolean;
    salary: boolean;
  }>(
    `SELECT o.id, o.cost_id, ${salary} AS salary, ${currency} AS currency, o.month, o.concept, o.amount_cents::text,
            COALESCE(o.source_total_cents,o.amount_cents)::text AS source_total_cents, o.due_date::text,
            (o.cancelled_at IS NOT NULL) AS cancelled,
            ${hasInstrumentLinks ? instrumentForObligation : "false"} AS instrumented,
            COALESCE(SUM(p.amount_cents) FILTER (WHERE r.payment_id IS NULL),0)::text AS paid_cents
     FROM admin_cost_obligations o
     LEFT JOIN admin_cost_obligation_payments p ON p.obligation_id=o.id AND p.empresa_id=o.empresa_id
     LEFT JOIN admin_cost_payment_reversals r ON r.payment_id=p.id AND r.empresa_id=o.empresa_id
     WHERE o.empresa_id=$1 ${includeSalaries ? "" : `AND NOT ${salary}`}
     GROUP BY o.id ORDER BY o.due_date,o.id`,
    [companyId],
  );

  return r.rows.map((o) => ({
    id: o.id,
    costId: o.cost_id,
    currency: o.currency,
    month: o.month,
    concept: o.concept,
    amountCents: Number(o.amount_cents),
    sourceTotalCents: Number(o.source_total_cents),
    paidCents: Number(o.paid_cents),
    balanceCents: o.cancelled || o.instrumented ? 0 : Number(o.amount_cents) - Number(o.paid_cents),
    dueDate: o.due_date,
    cancelled: o.cancelled,
    instrumented: o.instrumented,
    salarySensitive: o.salary,
  }));
}

// A single ledger lock serializes administrative changes with month closing.
export async function assertAdministrationWrite(tx:CostSql,companyId:number,month:string) {
 if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw Error("Mes inválido");
 await tx.query("SELECT empresa_id FROM admin_monthly_cost_ledger WHERE empresa_id=$1 FOR UPDATE",[companyId]);
 if((await tx.query("SELECT id FROM admin_finance_monthly_closures WHERE empresa_id=$1 AND month=($2||'-01')::date AND status='closed'",[companyId,month])).rows.length) throw Error("El mes está cerrado");
}
export async function cancelCostObligation(tx:CostSql,companyId:number,actor:string,input:{obligationId:string;reason:string},today:string){
 company(companyId);uuid(actor);uuid(input.obligationId);date(today);
 if(typeof input.reason!=="string"||input.reason.trim().length<5)throw Error("Indicá el motivo de anulación");
 await assertAdministrationWrite(tx,companyId,today.slice(0,7));
 const o=(await tx.query<{month:string;cancelled_at:string|null}>("SELECT month,cancelled_at FROM admin_cost_obligations WHERE empresa_id=$1 AND id=$2 FOR UPDATE",[companyId,input.obligationId])).rows[0];
 if(!o)throw Error("Obligación no encontrada");
 if(o.cancelled_at)return {cancelled:true};
 await assertObligationUninstrumented(tx,companyId,input.obligationId);
 await assertAdministrationWrite(tx,companyId,o.month);
 const paid=(await tx.query("SELECT p.id FROM admin_cost_obligation_payments p WHERE p.empresa_id=$1 AND p.obligation_id=$2 AND NOT EXISTS(SELECT 1 FROM admin_cost_payment_reversals r WHERE r.payment_id=p.id)",[companyId,input.obligationId])).rows;
 if(paid.length)throw Error("Primero revertí los pagos vinculados");
 await tx.query("UPDATE admin_cost_obligations SET cancelled_at=now(),cancelled_by=$3,cancel_reason=$4 WHERE empresa_id=$1 AND id=$2",[companyId,input.obligationId,actor,input.reason.trim().slice(0,1000)]);
 return {cancelled:true};
}
export async function reverseCostPayment(tx:CostSql,companyId:number,actor:string,input:{paymentId:string;date:string;reason:string},today:string){
 company(companyId);uuid(actor);uuid(input.paymentId);date(input.date);date(today);
 if(typeof input.reason!=="string"||input.reason.trim().length<5)throw Error("Indicá el motivo de corrección");
 await assertAdministrationWrite(tx,companyId,input.date.slice(0,7));
 const p=(await tx.query<{obligation_id:string;movement_id:string;amount_cents:string}>("SELECT obligation_id,movement_id::text,amount_cents::text FROM admin_cost_obligation_payments WHERE empresa_id=$1 AND id=$2 FOR UPDATE",[companyId,input.paymentId])).rows[0];
 if(!p)throw Error("Pago no encontrado");
 const old=(await tx.query<{movement_id:string;reversal_date:string;reason:string}>("SELECT movement_id::text,reversal_date::text,reason FROM admin_cost_payment_reversals WHERE empresa_id=$1 AND payment_id=$2",[companyId,input.paymentId])).rows[0];
 if(old){if(old.reversal_date!==input.date||old.reason!==input.reason.trim().slice(0,1000))throw Error("La corrección ya existe con otros datos");return {movementId:old.movement_id,replayed:true};}
 const o=(await tx.query<{concept:string;month:string}>("SELECT concept,month FROM admin_cost_obligations WHERE empresa_id=$1 AND id=$2 FOR UPDATE",[companyId,p.obligation_id])).rows[0];
 const m=(await tx.query<{account_id:string;movement_date:string;source_type:string}>("SELECT account_id::text,movement_date::text,source_type FROM admin_treasury_movements WHERE empresa_id=$1 AND id=$2 FOR UPDATE",[companyId,p.movement_id])).rows[0];
 await assertObligationUninstrumented(tx,companyId,p.obligation_id);
 if(!o||!m||input.date<m.movement_date||input.date>today)throw Error("Fecha de corrección inválida");
 let movementId:string|null=null;
 if(m.source_type==='monthly_cost_payment'){
 movementId=(await tx.query<{id:string}>(`INSERT INTO admin_treasury_movements(empresa_id,account_id,movement_date,direction,amount,concept,source_type,source_id,reference,notes,created_by) VALUES($1,$2,$3,'inflow',$4,$5,'monthly_cost_reversal',$6,$7,$8,$9) RETURNING id::text`,[companyId,m.account_id,input.date,Number(p.amount_cents)/100,`Reversión · ${o.concept}`.slice(0,240),input.paymentId,p.movement_id,input.reason.trim().slice(0,1000),actor])).rows[0].id;
 }else if(m.source_type!=='manual')throw Error("Este movimiento requiere conciliación manual");
 await tx.query("INSERT INTO admin_cost_payment_reversals(payment_id,empresa_id,movement_id,reversal_date,reason,created_by) VALUES($1,$2,$3,$4,$5,$6)",[input.paymentId,companyId,movementId,input.date,input.reason.trim().slice(0,1000),actor]);
 await tx.query("UPDATE admin_cost_obligation_payments SET reversed_at=now() WHERE empresa_id=$1 AND id=$2",[companyId,input.paymentId]);
 return {movementId,replayed:false};
}
