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
import { writeSupplierPayment } from "@/lib/supplier-payments-core";
import { localDateIso } from "@/lib/timezone";
import {
  issueTreasuryOverdraftChallenge,
  verifyTreasuryOverdraftChallenge,
  type TreasuryOverdraftBinding,
} from "@/lib/treasury-overdraft-challenge.server";
import { administrationPaths, validAdministrationMonth } from "../administration-routes";

type PaymentKind = "cost" | "supplier" | "echeq" | "projected";
export type ObligationPaymentDraft = {
  kind: PaymentKind;
  source: "" | "impuesto" | "servicio" | "manual";
  obligationId: string;
  requestId: string;
  month: string;
  accountId: string;
  date: string;
  amount: string;
  expectedPaidCents: string;
  reference: string;
};
export type ObligationPaymentState = {
  status: "idle" | "error" | "confirm-negative" | "success";
  message: string;
  confirmationToken?: string;
  values?: ObligationPaymentDraft;
};
export const initialObligationPaymentState: ObligationPaymentState = { status: "idle", message: "" };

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
  /^Seleccioná una cuenta/,
  /^Obligación no encontrada$/,
  /^El importe de la obligación no está confirmado$/,
  /^Elegí una cuenta en pesos$/,
  /^La obligación ya está instrumentada/,
  /^El reintento tiene datos diferentes$/,
  /^Este intento ya se registró con otros datos$/,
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
            ON linked.empresa_id=cheque.empresa_id AND linked.id=cheque.source_id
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
