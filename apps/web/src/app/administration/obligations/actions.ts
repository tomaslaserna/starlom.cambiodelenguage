"use server";

import { revalidatePath } from "next/cache";
import { payCostObligation } from "@/lib/cost-obligations-core";
import { payProjectedObligation } from "@/lib/administration-daily-core";
import { withCompanyContext } from "@/lib/db";
import { settleOutgoingEcheq } from "@/lib/finance";
import {
  ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION,
  ADMIN_SALARIES_WRITE_PERMISSION,
  ADMIN_TREASURY_WRITE_PERMISSION,
  requireApiSession,
  requireSessionPermission,
} from "@/lib/route-auth";
import { confirmSalaryObligation, type SalaryConfirmation } from "@/lib/salary-obligations";
import { writeSupplierPayment } from "@/lib/supplier-payments-core";
import { localDateIso } from "@/lib/timezone";
import {
  issueTreasuryOverdraftChallenge,
  verifyTreasuryOverdraftChallenge,
  type TreasuryOverdraftBinding,
} from "@/lib/treasury-overdraft-challenge.server";
import { administrationPaths, validAdministrationMonth } from "../administration-routes";
import type { ObligationPaymentDraft, ObligationPaymentState, SalaryConfirmationDraft, SalaryConfirmationState } from "./state";

type PaymentKind = "cost" | "supplier" | "echeq" | "projected";

const SAFE_ERRORS = [
  /^Saldo insuficiente\. Confirmá para dejar el saldo negativo\.$/,
  /^El pendiente cambió\./,
  /^El saldo cambió:/,
  /^El importe supera el pendiente/,
  /^El importe supera el pendiente de la obligación/,
  /^La fecha de pago debe estar/,
  /^La fecha de pago no puede ser futura$/,
  /^El débito no puede tener fecha futura$/,
  /^El mes de pago está cerrado$/,
  /^Período cerrado$/,
  /^Los períodos anteriores son sólo de consulta$/,
  /^El E-cheq ya fue procesado o no existe$/,
  /^La cuenta del E-cheq no pertenece/,
  /^La moneda del E-cheq debe coincidir con la cuenta y la obligación$/,
  /^Revisá la moneda de la cuota vinculada$/,
  /^Seleccioná una cuenta/,
  /^Obligación no encontrada$/,
  /^El importe de la obligación no está confirmado$/,
  /^Confirmá el pago anticipado del período salarial$/,
  /^Sin permiso para pagar sueldos$/,
  /^Elegí una cuenta en pesos$/,
  /^La obligación ya está instrumentada/,
  /^El reintento tiene datos diferentes$/,
  /^Este intento ya se registró con otros datos$/,
];

const SALARY_ERRORS = [
  /^(?:Sin permiso|Acción de sueldo inválida|Sueldo base inválido|Importe inválido|Fecha inválida|Cuenta o movimiento inválido|Identificador de solicitud inválido)$/,
  /^(?:Primero iniciá los costos mensuales|No se modifica el histórico anterior al inicio|El mes del costo está cerrado|El mes está cerrado|Sueldo no disponible para este período|El período salarial todavía no comenzó)$/,
  /^(?:La estimación del sueldo cambió|El sueldo de este período ya está confirmado|Indicá el motivo de la diferencia|Confirmá el pago anticipado del período salarial|Hay pagos salariales anteriores|La nota debe tener|La referencia debe tener)/,
];

function revalidateAdministration() {
  for (const path of Object.values(administrationPaths)) revalidatePath(path);
}
function cents(value: FormDataEntryValue | null) {
  const raw = String(value ?? "").trim().replace(/\s/g, "");
  const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) throw Error("Ingresá un importe válido");
  const [whole, fraction = ""] = normalized.split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(result) || result <= 0) throw Error("El importe debe ser mayor a cero");
  return result;
}
function nonnegativeInteger(value: FormDataEntryValue | null, label: string) {
  const raw = String(value ?? "");
  if (!/^\d+$/.test(raw)) throw Error(`${label} inválido`);
  const result = Number(raw);
  if (!Number.isSafeInteger(result)) throw Error(`${label} inválido`);
  return result;
}
function parseDraft(formData: FormData): ObligationPaymentDraft {
  const kind = String(formData.get("kind") ?? "") as PaymentKind;
  if (!(["cost", "supplier", "echeq", "projected"] as string[]).includes(kind)) throw Error("Tipo de obligación inválido");
  const source = String(formData.get("source") ?? "") as ObligationPaymentDraft["source"];
  if (kind === "projected" && !["impuesto", "servicio", "manual"].includes(source)) throw Error("Tipo de obligación inválido");
  const month = validAdministrationMonth(String(formData.get("month") ?? ""));
  if (!month) throw Error("Revisá el mes seleccionado");
  const date = String(formData.get("date") ?? "");
  if (date.slice(0, 7) !== month) throw Error("La fecha debe pertenecer al período seleccionado");
  return {
    kind,
    source,
    obligationId: String(formData.get("obligationId") ?? ""),
    requestId: String(formData.get("requestId") ?? ""),
    month,
    accountId: String(formData.get("accountId") ?? ""),
    date,
    amount: String(formData.get("amount") ?? ""),
    expectedPaidCents: String(formData.get("expectedPaidCents") ?? ""),
    ...((kind === "cost" || kind === "echeq") && formData.get("earlyPaymentConfirmed") === "on" ? { earlyPaymentConfirmed: true } : {}),
    reference: String(formData.get("reference") ?? "").trim(),
  };
}
function safeMessage(error: unknown) {
  if (!(error instanceof Error)) return null;
  if (/^(Ingresá|El importe debe|Tipo de obligación|Revisá el mes|La fecha debe|Saldo esperado)/.test(error.message)) return error.message;
  return SAFE_ERRORS.some((pattern) => pattern.test(error.message)) ? error.message : null;
}
function binding(
  companyId: number,
  userId: string,
  draft: ObligationPaymentDraft,
  amountCents: number,
  expectedPaidCents: number,
): TreasuryOverdraftBinding {
  return {
    companyId,
    userId,
    requestId: draft.requestId,
    operation: `obligation-${draft.kind}`,
    values: {
      month: draft.month,
      obligationId: draft.obligationId,
      accountId: draft.accountId,
      date: draft.date,
      amountCents,
      expectedPaidCents,
      reference: draft.reference,
      source: draft.source,
      ...(draft.earlyPaymentConfirmed ? { earlyPaymentConfirmed: "on" } : {}),
    },
  };
}

export async function payObligationAction(
  state: ObligationPaymentState,
  formData: FormData,
): Promise<ObligationPaymentState> {
  const label = "No se pudo registrar el pago";
  let draft: ObligationPaymentDraft | undefined;
  let challenge: TreasuryOverdraftBinding | undefined;
  try {
    const session = await requireApiSession([ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION]);
    await requireSessionPermission(session, [ADMIN_TREASURY_WRITE_PERMISSION]);
    draft = parseDraft(formData);
    const today = localDateIso();
    if (draft.month !== today.slice(0, 7)) throw Error("Los períodos anteriores son sólo de consulta");
    if (draft.date > today) throw Error("La fecha de pago no puede ser futura");
    const amountCents = cents(formData.get("amount"));
    const expectedPaidCents = nonnegativeInteger(formData.get("expectedPaidCents"), "Saldo esperado");
    challenge = binding(session.companyId, session.userId, draft, amountCents, expectedPaidCents);
    const allowNegativeConfirmed = state.status === "confirm-negative"
      && formData.get("allowNegativeConfirmed") === "on"
      && Boolean(state.confirmationToken)
      && verifyTreasuryOverdraftChallenge(state.confirmationToken!, challenge);
    if (draft.kind === "cost") {
      await withCompanyContext(session.companyId, async (tx) => {
        const row = await tx.query<{ cost_id: string }>(
          "SELECT cost_id FROM admin_cost_obligations WHERE empresa_id=$1 AND id=$2",
          [session.companyId, draft!.obligationId],
        );
        if (row.rows[0]?.cost_id.startsWith("salary:"))
          await requireSessionPermission(session, [ADMIN_SALARIES_WRITE_PERMISSION]);
        await payCostObligation(tx, session.companyId, session.userId, {
          obligationId: draft!.obligationId,
          requestId: draft!.requestId,
          accountId: draft!.accountId,
          date: draft!.date,
          amountCents,
          expectedPaidCents,
          allowNegativeConfirmed,
          reference: draft!.reference,
          ...(draft!.earlyPaymentConfirmed ? { earlyPaymentConfirmed: true } : {}),
        }, today);
      });
    } else if (draft.kind === "supplier") {
      await withCompanyContext(session.companyId, (tx) => writeSupplierPayment(tx, session.companyId, session.userId, {
        intent: "pay",
        purchaseId: draft!.obligationId,
        requestId: draft!.requestId,
        accountId: draft!.accountId,
        date: draft!.date,
        amountCents,
        expectedPaidCents,
        allowNegativeConfirmed,
        reference: draft!.reference,
      }, today));
    } else if (draft.kind === "projected") {
      await withCompanyContext(session.companyId, (tx) => payProjectedObligation(tx, session.companyId, session.userId, {
        source: draft!.source as "impuesto" | "servicio" | "manual",
        sourceId: draft!.obligationId,
        requestId: draft!.requestId,
        accountId: draft!.accountId,
        date: draft!.date,
        amountCents,
        expectedPaidCents,
        allowNegativeConfirmed,
        reference: draft!.reference,
      }, today));
    } else {
      const instrument = await withCompanyContext(session.companyId, (tx) => tx.query<{
        amount_cents: string; account_id: string; status: string; source_cost_id: string | null;
      }>(`SELECT (cheque.amount*100)::bigint::text AS amount_cents,cheque.account_id::text,cheque.status,
                 linked.cost_id AS source_cost_id
          FROM admin_outgoing_echeqs cheque
          LEFT JOIN admin_cost_obligations linked
            ON linked.empresa_id=cheque.empresa_id AND cheque.source_type='cost_obligation' AND linked.id=cheque.source_id
         WHERE cheque.empresa_id=$1 AND cheque.id=$2`, [session.companyId, draft!.obligationId]));
      const current = instrument.rows[0];
      if (!current || !["issued", "accepted"].includes(current.status))
        throw Error("El E-cheq ya fue procesado o no existe");
      if (Number(current.amount_cents) !== amountCents || current.account_id !== draft.accountId || expectedPaidCents !== 0)
        throw Error("El pendiente cambió. Actualizá antes de pagar");
      if (current.source_cost_id?.startsWith("salary:"))
        await requireSessionPermission(session, [ADMIN_SALARIES_WRITE_PERMISSION]);
      await settleOutgoingEcheq(session, {
        echeqId: draft.obligationId,
        settlementDate: draft.date,
        allowNegativeConfirmed,
        ...(draft.earlyPaymentConfirmed ? { earlyPaymentConfirmed: true } : {}),
      });
    }
    revalidateAdministration();
    return { status: "success", message: draft.kind === "echeq" ? "E-cheq debitado" : "Pago registrado" };
  } catch (error) {
    const safe = safeMessage(error);
    if (safe === "Saldo insuficiente. Confirmá para dejar el saldo negativo." && draft && challenge) {
      return {
        status: "confirm-negative",
        message: safe,
        confirmationToken: issueTreasuryOverdraftChallenge(challenge),
        values: draft,
      };
    }
    if (safe) return { status: "error", message: safe, values: draft };
    console.error(label, error);
    return { status: "error", message: `${label}. Intentá nuevamente.`, values: draft };
  }
}

export async function confirmSalaryAction(
  state: SalaryConfirmationState,
  formData: FormData,
): Promise<SalaryConfirmationState> {
  const label = "No se pudo confirmar el sueldo";
  let draft: SalaryConfirmationDraft | undefined;
  let challenge: TreasuryOverdraftBinding | undefined;
  try {
    const session = await requireApiSession([ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION]);
    await requireSessionPermission(session, [ADMIN_SALARIES_WRITE_PERMISSION]);
    const field = (name: string) => String(formData.get(name) ?? "");
    const intent = field("intent");
    if (intent !== "confirm" && intent !== "pay") throw Error("Acción de sueldo inválida");
    if (intent === "pay") await requireSessionPermission(session, [ADMIN_TREASURY_WRITE_PERMISSION]);

    draft = {
      intent,
      salaryCostId: field("salaryCostId"),
      requestId: field("requestId"),
      period: field("period"),
      amount: field("amount"),
      expectedBaseCents: field("expectedBaseCents"),
      note: field("note").trim(),
      date: field("date"),
      accountId: field("accountId"),
      paymentAmount: field("paymentAmount"),
      reference: field("reference").trim(),
      earlyPaymentConfirmed: formData.get("earlyPaymentConfirmed") === "on",
    };
    const today = localDateIso();
    if (!validAdministrationMonth(draft.period)) throw Error("Revisá el mes seleccionado");
    if (draft.period !== today.slice(0, 7)) throw Error("Los períodos anteriores son sólo de consulta");

    const input: SalaryConfirmation = {
      salaryCostId: draft.salaryCostId,
      period: draft.period,
      amountCents: cents(draft.amount),
      expectedBaseCents: nonnegativeInteger(draft.expectedBaseCents, "Sueldo base"),
      note: draft.note,
      requestId: draft.requestId,
    };
    if (intent === "pay") {
      const payment = {
        accountId: draft.accountId,
        date: draft.date,
        amountCents: cents(draft.paymentAmount),
        reference: draft.reference,
      };
      input.earlyPaymentConfirmed = draft.earlyPaymentConfirmed;
      challenge = {
        companyId: session.companyId,
        userId: session.userId,
        requestId: input.requestId,
        operation: "obligation-salary",
        values: {
          salaryCostId: input.salaryCostId,
          period: input.period,
          amountCents: input.amountCents,
          expectedBaseCents: input.expectedBaseCents,
          note: input.note,
          accountId: payment.accountId,
          date: payment.date,
          paymentAmountCents: payment.amountCents,
          reference: payment.reference,
          earlyPaymentConfirmed: draft.earlyPaymentConfirmed ? "on" : "",
        },
      };
      input.payment = {
        ...payment,
        allowNegativeConfirmed: state.status === "confirm-negative"
          && formData.get("allowNegativeConfirmed") === "on"
          && Boolean(state.confirmationToken)
          && verifyTreasuryOverdraftChallenge(state.confirmationToken!, challenge),
      };
    }
    await withCompanyContext(session.companyId, (tx) => confirmSalaryObligation(tx, session.companyId, session.userId, input, today));
    revalidateAdministration();
    return { status: "success", message: intent === "pay" ? "Sueldo confirmado y pago registrado" : "Sueldo confirmado como obligación" };
  } catch (error) {
    const message = safeMessage(error) ?? (error instanceof Error && SALARY_ERRORS.some((pattern) => pattern.test(error.message)) ? error.message : null);
    if (message === "Saldo insuficiente. Confirmá para dejar el saldo negativo." && challenge) {
      return {
        status: "confirm-negative",
        message,
        confirmationToken: issueTreasuryOverdraftChallenge(challenge),
        values: draft,
      };
    }
    if (message) return { status: "error", message, values: draft };
    console.error(label, error);
    return { status: "error", message: `${label}. Intentá nuevamente.`, values: draft };
  }
}
