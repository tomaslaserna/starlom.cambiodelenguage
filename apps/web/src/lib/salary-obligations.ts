import { auditedCommand } from "./administration-daily-core.ts";
import { dailyDate } from "./administration-daily-inputs.ts";
import { createCostObligation, payCostObligation, type CostSql } from "./cost-obligations-core.ts";
import { monthRange } from "./month-range.ts";
import { salaryCostAliases, type ErpCostState } from "./monthly-cost-erp-domain.ts";
import { readCostMonth } from "./monthly-costs.ts";

export const SALARY_CONFIRMATION_AUDIT_ACTION = "administration.daily.salary-confirmation";

export type SalaryConfirmation = {
  salaryCostId: string;
  period: string;
  amountCents: number;
  expectedBaseCents: number;
  note: string;
  requestId: string;
  earlyPaymentConfirmed?: boolean;
  payment?: {
    accountId: string;
    date: string;
    amountCents: number;
    reference?: string;
    allowNegativeConfirmed?: boolean;
  };
};

function assertAmount(amountCents: number) {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > 999999999999)
    throw Error("Importe inválido");
}

export async function confirmSalaryObligation(
  tx: CostSql,
  companyId: number,
  actor: string,
  input: SalaryConfirmation,
  today: string,
): Promise<{ obligationId: string; paidCents: number }> {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(input.period)) throw Error("Mes inválido");
  if (!input.salaryCostId.startsWith("salary:")) throw Error("Sueldo no disponible para este período");
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.requestId))
    throw Error("Identificador de solicitud inválido");
  if (!dailyDate.safeParse(today).success) throw Error("Fecha inválida");
  assertAmount(input.amountCents);
  assertAmount(input.expectedBaseCents);
  const note = input.note.trim();
  if (note.length > 1000) throw Error("La nota debe tener hasta 1000 caracteres");

  const { payment } = input;
  const reference = payment?.reference?.trim() ?? "";
  const requestId = input.requestId.toLowerCase();
  const receipt = {
    salaryCostId: input.salaryCostId,
    period: input.period,
    amountCents: input.amountCents,
    expectedBaseCents: input.expectedBaseCents,
    requestId,
    note,
    earlyPaymentConfirmed: Boolean(payment && input.earlyPaymentConfirmed === true),
    payment: payment && {
      accountId: payment.accountId,
      date: payment.date,
      amountCents: payment.amountCents,
      reference,
    },
  };

  return auditedCommand(tx, companyId, actor, SALARY_CONFIRMATION_AUDIT_ACTION,
    "admin_cost_obligations", receipt, async () => {
      const { start, endExclusive } = monthRange(input.period);
      if (start > today) throw Error("El período salarial todavía no comenzó");
      if (payment) {
        assertAmount(payment.amountCents);
        if (payment.amountCents > input.amountCents)
          throw Error("El importe supera el pendiente de la obligación");
        if (!dailyDate.safeParse(payment.date).success || payment.date < start || payment.date > today)
          throw Error("La fecha de pago debe estar entre el inicio del período salarial y hoy");
        if (reference.length > 240)
          throw Error("La referencia debe tener hasta 240 caracteres");
      }

      // Cost updates, prior confirmations, payments and month closing share this ledger lock.
      const { rows: [ledger] } = await tx.query<{ state: ErpCostState }>(
        "SELECT state FROM admin_monthly_cost_ledger WHERE empresa_id=$1 FOR UPDATE",
        [companyId],
      );
      if (!ledger || ledger.state.companyId !== companyId)
        throw Error("Primero iniciá los costos mensuales");
      if (input.period < ledger.state.baselineMonth)
        throw Error("No se modifica el histórico anterior al inicio");

      const row = readCostMonth(ledger.state, input.period).rows.find((cost) => cost.id === input.salaryCostId);
      if (!row || row.source !== "salary" || row.status !== "included" || row.amountCents <= 0)
        throw Error("Sueldo no disponible para este período");
      if (row.amountCents !== input.expectedBaseCents)
        throw Error("La estimación del sueldo cambió. Actualizá antes de confirmar");

      const aliases = salaryCostAliases(ledger.state, input.salaryCostId);
      const { rows: existing } = await tx.query(
        `SELECT id FROM admin_cost_obligations
          WHERE empresa_id=$1 AND cost_id=ANY($2::text[]) AND month=$3 AND cancelled_at IS NULL`,
        [companyId, aliases, input.period],
      );
      if (existing.length) throw Error("El sueldo de este período ya está confirmado. Actualizá las obligaciones");

      const { id: obligationId } = await createCostObligation(tx, companyId, actor, {
        costId: input.salaryCostId,
        month: input.period,
        dueDate: endExclusive,
        expectedRevision: ledger.state.revision,
        salaryConfirmed: true,
        payableCents: input.amountCents,
        salaryNote: note || undefined,
      }, today, undefined, { allowSalaryAboveBase: true });

      if (payment) {
        await payCostObligation(tx, companyId, actor, {
          obligationId,
          requestId,
          accountId: payment.accountId,
          date: payment.date,
          amountCents: payment.amountCents,
          expectedPaidCents: 0,
          reference,
          allowNegativeConfirmed: payment.allowNegativeConfirmed,
          earlyPaymentConfirmed: input.earlyPaymentConfirmed,
        }, today);
      }

      return { obligationId, paidCents: payment?.amountCents ?? 0 };
    });
}
