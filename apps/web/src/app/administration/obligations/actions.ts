"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { payCostObligation } from "@/lib/cost-obligations-core";
import { requiresSalaryWrite } from "@/lib/administration-schema";
import { correctOutgoingEcheqDebit, instrumentObligationWithEcheq, payProjectedObligation, returnObligationEcheq } from "@/lib/administration-daily-core";
import { withCompanyContext } from "@/lib/db";
import { issueSupplierEcheqForSession, reverseSupplierEcheqForSession, settleOutgoingEcheq } from "@/lib/finance";
import {
  ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION,
  ADMIN_SALARIES_WRITE_PERMISSION,
  ADMIN_TREASURY_WRITE_PERMISSION,
  requireApiSession,
  requireSessionPermission,
  sessionAllows,
} from "@/lib/route-auth";
import { confirmSalaryObligation, type SalaryConfirmation } from "@/lib/salary-obligations";
import { proposeSupplierEcheqAllocations } from "@/lib/supplier-echeqs";
import { writeSupplierPayment } from "@/lib/supplier-payments-core";
import { localDateIso } from "@/lib/timezone";
import {
  issueTreasuryOverdraftChallenge,
  verifyTreasuryOverdraftChallenge,
  type TreasuryOverdraftBinding,
} from "@/lib/treasury-overdraft-challenge.server";
import { administrationPaths, validAdministrationMonth } from "../administration-routes";
import type { EcheqActionState, EcheqProposalState } from "./echeq-panel";
import type { ObligationPaymentDraft, ObligationPaymentState, SalaryConfirmationDraft, SalaryConfirmationState } from "./state";

type PaymentKind = "cost" | "supplier" | "echeq" | "projected";

const SAFE_ERRORS = [
  /^(?:Sin permiso|No autenticado|La sesion ya no es valida)$/,
  /^Saldo insuficiente\. Confirmá para dejar el saldo negativo\.$/,
  /^El pendiente cambió\./,
  /^El saldo cambió:/,
  /^El importe supera el pendiente/,
  /^El importe supera el pendiente de la obligación/,
  /^La fecha de pago debe estar/,
  /^La fecha de pago no puede ser futura$/,
  /^El débito no puede tener fecha futura$/,
  /^El mes de pago está cerrado$/,
  /^El mes está cerrado$/,
  /^Período cerrado$/,
  /^Los períodos anteriores son sólo de consulta$/,
  /^El E-cheq ya fue procesado o no existe$/,
  /^La cuenta del E-cheq no pertenece/,
  /^La moneda del E-cheq debe coincidir con la cuenta y la obligación$/,
  /^Revisá las imputaciones del E-cheq del proveedor antes de debitar$/,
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
function revalidateSupplierAccounts() {
  revalidatePath("/purchases");
  revalidatePath("/suppliers");
  revalidatePath("/suppliers/[id]", "page");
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
    ...(kind === "echeq" && formData.get("correctionId") ? { correctionId: String(formData.get("correctionId")) } : {}),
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
      ...(draft.correctionId ? { correctionId: draft.correctionId } : {}),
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
    const isDebit = formData.get("kind") === "echeq";
    const session = await requireApiSession([isDebit ? ADMIN_TREASURY_WRITE_PERMISSION : ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION]);
    if (!isDebit) await requireSessionPermission(session, [ADMIN_TREASURY_WRITE_PERMISSION]);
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
        if (await requiresSalaryWrite(tx, session.companyId, { obligationId: draft!.obligationId }))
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
      if (expectedPaidCents !== 0)
        throw Error("El pendiente cambió. Actualizá antes de pagar");
      await settleOutgoingEcheq(session, {
        echeqId: draft.obligationId,
        settlementDate: draft.date,
        expected: { amountCents, accountId: draft.accountId, ...(draft.correctionId ? { correctionId: draft.correctionId } : {}) },
        allowNegativeConfirmed,
        ...(draft.earlyPaymentConfirmed ? { earlyPaymentConfirmed: true } : {}),
      });
    }
    revalidateAdministration();
    if (draft.kind === "echeq" || draft.kind === "supplier") revalidateSupplierAccounts();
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

const ECHEQ_ERRORS = new Set([
  "El saldo pendiente cambió", "Fecha de corrección inválida",
  "El débito ya fue corregido o no coincide con el E-cheq",
  "Confirmá el importe y la emisión del E-cheq", "Falta actualizar el vínculo de E-cheqs",
  "Elegí una cuenta bancaria en pesos", "Elegí una cuenta bancaria en USD",
  "Confirmá la emisión y las imputaciones del E-cheq",
  "El total imputado debe coincidir con el importe del E-cheq",
  "El importe supera el saldo pendiente del proveedor",
  "Proveedor no disponible",
  "Hay compras repetidas",
  "El saldo de una compra cambió. Actualizá las imputaciones",
  "La imputación supera el saldo de la compra",
  "Elegí una cuenta bancaria activa en ARS",
  "Ya existe un E-cheq con ese número",
  "Indicá el motivo de la reversión",
  "El E-cheq del proveedor ya fue procesado o no existe",
  "Revisá las compras y sus pagos antes de revertir el E-cheq. Las imputaciones ya no coinciden",
]);

function echeqFailure(error: unknown, fallback: string): EcheqActionState {
  if (error instanceof z.ZodError || error instanceof SyntaxError)
    return { status: "error", message: "Revisá los datos del E-cheq y volvé a intentar." };
  const message = safeMessage(error) ?? (error instanceof Error && ECHEQ_ERRORS.has(error.message) ? error.message : null);
  if (message) return { status: "error", message };
  console.error(fallback, error);
  return { status: "error", message: `${fallback}. Intentá nuevamente.` };
}

const allocationSelection = z.array(z.strictObject({
  purchaseId: z.uuid(), amountCents: z.number().int().positive(), expectedOpenCents: z.number().int().positive(),
}));

async function requireEcheqWriteSession() {
  const session = await requireApiSession([ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION]);
  await requireSessionPermission(session, [ADMIN_TREASURY_WRITE_PERMISSION]);
  return session;
}

export async function proposeSupplierEcheqAllocationsAction(
  _state: EcheqProposalState, formData: FormData,
): Promise<EcheqProposalState> {
  try {
    const session = await requireEcheqWriteSession();
    const supplierId = z.uuid().parse(formData.get("supplierId"));
    const amountCents = cents(formData.get("amount"));
    const allocations = await withCompanyContext(session.companyId, (tx) =>
      proposeSupplierEcheqAllocations(tx, session.companyId, supplierId, amountCents, "ARS", { includeUnallocated: true }));
    return { status: "success", message: "", allocations, amountCents, reviewId: randomUUID() };
  } catch (error) {
    return echeqFailure(error, "No se pudo proponer la imputación");
  }
}

export async function issueSupplierEcheqAction(
  _state: EcheqActionState, formData: FormData,
): Promise<EcheqActionState> {
  try {
    const session = await requireEcheqWriteSession();
    if (formData.get("confirmed") !== "on") throw Error("Confirmá la emisión y las imputaciones del E-cheq");
    const field = (name: string) => String(formData.get(name) ?? "");
    const amountCents = cents(formData.get("amount"));
    const allocations = allocationSelection.parse(JSON.parse(field("allocations")));
    if (allocations.reduce((total, row) => total + row.amountCents, 0) !== amountCents)
      throw Error("El total imputado debe coincidir con el importe del E-cheq");
    await issueSupplierEcheqForSession(session, {
      requestId: field("requestId"), supplierId: field("supplierId"), accountId: field("accountId"),
      chequeNumber: field("chequeNumber"), dueDate: field("dueDate"), currency: "ARS", amountCents, allocations,
    });
    revalidateAdministration();
    revalidateSupplierAccounts();
    return { status: "success", message: "E-cheq emitido e imputado al proveedor" };
  } catch (error) {
    return echeqFailure(error, "No se pudo emitir el E-cheq");
  }
}

export async function issueObligationEcheqAction(
  _state: EcheqActionState, formData: FormData,
): Promise<EcheqActionState> {
  try {
    const session = await requireEcheqWriteSession();
    const field = (name: string) => String(formData.get(name) ?? "");
    if (field("confirmed") !== "on") throw Error("Confirmá el importe y la emisión del E-cheq");
    const obligationId = z.uuid().parse(field("obligationId"));
    const today = localDateIso();
    await withCompanyContext(session.companyId, async tx => {
      if (await requiresSalaryWrite(tx, session.companyId, { obligationId }))
        await requireSessionPermission(session, [ADMIN_SALARIES_WRITE_PERMISSION]);
      await instrumentObligationWithEcheq(tx, session.companyId, session.userId, {
        requestId: field("requestId"), obligationId, accountId: field("accountId"),
        chequeNumber: field("chequeNumber"), dueDate: field("dueDate"), beneficiary: field("beneficiary"),
        expectedPaidCents: nonnegativeInteger(formData.get("expectedPaidCents"), "Saldo esperado"),
        expectedBalanceCents: nonnegativeInteger(formData.get("expectedBalanceCents"), "Saldo esperado"),
      }, today);
    });
    revalidateAdministration();
    return { status: "success", message: "E-cheq emitido por el saldo pendiente" };
  } catch (error) {
    return echeqFailure(error, "No se pudo emitir el E-cheq");
  }
}

export async function correctEcheqDebitAction(
  _state: EcheqActionState, formData: FormData,
): Promise<EcheqActionState> {
  try {
    const session = await requireApiSession([ADMIN_TREASURY_WRITE_PERMISSION]);
    const canWriteSalaries = await sessionAllows(session, [ADMIN_SALARIES_WRITE_PERMISSION]);
    const field = (name: string) => String(formData.get(name) ?? "");
    await withCompanyContext(session.companyId, tx => correctOutgoingEcheqDebit(tx, session.companyId, session.userId, {
      requestId: field("requestId"), echeqId: field("echeqId"), movementId: field("movementId"),
      date: field("date"), reason: field("reason"),
    }, localDateIso(), canWriteSalaries));
    revalidateAdministration();
    revalidateSupplierAccounts();
    return { status: "success", message: "Débito corregido. El E-cheq queda pendiente de débito." };
  } catch (error) {
    return echeqFailure(error, "No se pudo corregir el débito");
  }
}

export async function reverseOutgoingEcheqAction(
  _state: EcheqActionState, formData: FormData,
): Promise<EcheqActionState> {
  try {
    const session = await requireEcheqWriteSession();
    const field = (name: string) => String(formData.get(name) ?? "");
    const status = z.enum(["cancelled", "returned"]).parse(field("status"));
    const reason = field("reason").trim();
    if (reason.length < 5) throw Error("Indicá el motivo de la reversión");
    const input = { requestId: field("requestId"), echeqId: field("echeqId"), status, reason };
    if (field("source") === "cost_obligation") {
      const canWriteSalaries = await sessionAllows(session, [ADMIN_SALARIES_WRITE_PERMISSION]);
      await withCompanyContext(session.companyId, tx =>
        returnObligationEcheq(tx, session.companyId, session.userId, input, localDateIso(), canWriteSalaries));
    } else {
      await reverseSupplierEcheqForSession(session, input);
    }
    revalidateAdministration();
    revalidateSupplierAccounts();
    return { status: "success", message: status === "returned" ? "E-cheq rechazado" : "E-cheq cancelado" };
  } catch (error) {
    return echeqFailure(error, "No se pudo revertir el E-cheq");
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
    if (String(formData.get("workspaceMonth") ?? draft.period) !== today.slice(0, 7))
      throw Error("Los períodos anteriores son sólo de consulta");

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
