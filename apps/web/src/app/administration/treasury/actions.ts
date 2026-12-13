"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import {
  createTreasuryAccount,
  recordTreasuryMovement,
  transferTreasuryFunds,
  updateTreasuryAccount,
} from "@/lib/administration-daily-core";
import { withCompanyContext } from "@/lib/db";
import { ADMIN_TREASURY_WRITE_PERMISSION, requireApiSession } from "@/lib/route-auth";
import {
  issueTreasuryOverdraftChallenge,
  verifyTreasuryOverdraftChallenge,
  type TreasuryOverdraftBinding,
} from "@/lib/treasury-overdraft-challenge.server";
import { administrationPaths, validAdministrationMonth } from "../administration-routes";

export type ManualOutflowDraft = {
  operation: "outflow";
  month: string;
  requestId: string;
  accountId: string;
  date: string;
  amount: string;
  concept: string;
  notes: string;
};

export type TreasuryTransferDraft = {
  operation: "transfer";
  month: string;
  requestId: string;
  fromAccountId: string;
  toAccountId: string;
  date: string;
  amount: string;
  concept: string;
};

export type TreasuryActionState = {
  status: "idle" | "error" | "confirm-negative" | "success";
  message: string;
  confirmationToken?: string;
  values?: ManualOutflowDraft | TreasuryTransferDraft;
};

export const initialTreasuryActionState: TreasuryActionState = { status: "idle", message: "" };

const SAFE_ERRORS = [
  /^Saldo insuficiente\. Confirmá para dejar el saldo negativo\.$/,
  /^La transferencia requiere cuentas de la misma moneda$/,
  /^Seleccioná dos cuentas distintas$/,
  /^Seleccioná una cuenta activa de esta empresa$/,
  /^La moneda de una cuenta con historial se conserva$/,
  /^La fecha de transferencia no puede ser futura$/,
  /^La fecha del movimiento no puede ser futura$/,
  /^El mes está cerrado$/,
  /^El período ya está protegido/,
  /^El cambio afectaría un mes cerrado\./,
  /^El reintento tiene datos diferentes$/,
];

function revalidateAdministration() {
  for (const path of Object.values(administrationPaths)) revalidatePath(path);
}
function moneyCents(value: FormDataEntryValue | null) {
  const raw = String(value ?? "").trim().replace(/\s/g, "");
  if (!raw) throw Error("Ingresá el importe");
  const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) throw Error("El importe no es válido");
  const [units, decimals = ""] = normalized.split(".");
  const cents = Number(units) * 100 + Number(decimals.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents <= 0) throw Error("El importe debe ser mayor a cero");
  return cents;
}

function selectedMonth(formData: FormData) {
  const month = validAdministrationMonth(String(formData.get("month") ?? ""));
  if (!month) throw Error("Revisá el mes seleccionado");
  return month;
}

function dateInMonth(formData: FormData, month: string) {
  const date = String(formData.get("date") ?? "");
  if (date.slice(0, 7) !== month) throw Error("La fecha debe pertenecer al período seleccionado");
  return date;
}

function safeMessage(error: unknown) {
  if (error instanceof ZodError) return error.issues[0]?.message ?? "Revisá los datos ingresados";
  if (!(error instanceof Error)) return null;
  if (/^(Ingresá|El importe|Revisá el mes|La fecha debe)/.test(error.message)) return error.message;
  return SAFE_ERRORS.some((pattern) => pattern.test(error.message)) ? error.message : null;
}

async function run(
  label: string,
  operation: (session: Awaited<ReturnType<typeof requireApiSession>>) => Promise<void>,
  success: string,
): Promise<TreasuryActionState> {
  try {
    const session = await requireApiSession([ADMIN_TREASURY_WRITE_PERMISSION]);
    await operation(session);
  } catch (error) {
    const safe = safeMessage(error);
    if (safe === "Saldo insuficiente. Confirmá para dejar el saldo negativo.") {
      return { status: "confirm-negative", message: safe };
    }
    if (safe) return { status: "error", message: safe };
    console.error(label, error);
    return { status: "error", message: `${label}. Intentá nuevamente.` };
  }
  revalidateAdministration();
  return { status: "success", message: success };
}

export async function saveTreasuryAccountAction(
  _state: TreasuryActionState,
  formData: FormData,
): Promise<TreasuryActionState> {
  return run("No se pudo guardar la cuenta", async (session) => {
    selectedMonth(formData);
    const common = {
      requestId: String(formData.get("requestId") ?? ""),
      name: String(formData.get("name") ?? ""),
      accountType: String(formData.get("accountType") ?? "") as "cash" | "bank" | "wallet" | "other",
      institution: String(formData.get("institution") ?? ""),
      currency: String(formData.get("currency") ?? ""),
    };
    const accountId = String(formData.get("accountId") ?? "");
    await withCompanyContext(session.companyId, (tx) => accountId
      ? updateTreasuryAccount(tx, session.companyId, session.userId, { ...common, accountId })
      : createTreasuryAccount(tx, session.companyId, session.userId, common));
  }, "Cuenta guardada");
}

export async function createManualOutflowAction(
  state: TreasuryActionState,
  formData: FormData,
): Promise<TreasuryActionState> {
  const label = "No se pudo registrar el egreso";
  try {
    const session = await requireApiSession([ADMIN_TREASURY_WRITE_PERMISSION]);
    const month = selectedMonth(formData);
    const date = dateInMonth(formData, month);
    const draft: ManualOutflowDraft = {
      operation: "outflow",
      month,
      requestId: String(formData.get("requestId") ?? ""),
      accountId: String(formData.get("accountId") ?? ""),
      date,
      amount: String(formData.get("amount") ?? ""),
      concept: String(formData.get("concept") ?? ""),
      notes: String(formData.get("notes") ?? ""),
    };
    const amountCents = moneyCents(formData.get("amount"));
    const binding: TreasuryOverdraftBinding = {
      companyId: session.companyId,
      userId: session.userId,
      requestId: draft.requestId,
      operation: "outflow",
      values: { month, accountId: draft.accountId, date, amountCents, concept: draft.concept, notes: draft.notes },
    };
    const allowNegativeConfirmed = state.status === "confirm-negative"
      && formData.get("allowNegativeConfirmed") === "on"
      && Boolean(state.confirmationToken)
      && verifyTreasuryOverdraftChallenge(state.confirmationToken!, binding);
    await withCompanyContext(session.companyId, (tx) => recordTreasuryMovement(tx, session.companyId, session.userId, {
      requestId: draft.requestId,
      accountId: draft.accountId,
      date,
      direction: "outflow",
      amountCents,
      concept: draft.concept,
      notes: draft.notes,
      allowNegativeConfirmed,
    }));
    revalidateAdministration();
    return { status: "success", message: "Egreso registrado" };
  } catch (error) {
    const safe = safeMessage(error);
    if (safe === "Saldo insuficiente. Confirmá para dejar el saldo negativo.") {
      try {
        const session = await requireApiSession([ADMIN_TREASURY_WRITE_PERMISSION]);
        const month = selectedMonth(formData);
        const date = dateInMonth(formData, month);
        const draft: ManualOutflowDraft = {
          operation: "outflow", month,
          requestId: String(formData.get("requestId") ?? ""),
          accountId: String(formData.get("accountId") ?? ""), date,
          amount: String(formData.get("amount") ?? ""),
          concept: String(formData.get("concept") ?? ""),
          notes: String(formData.get("notes") ?? ""),
        };
        const binding: TreasuryOverdraftBinding = {
          companyId: session.companyId, userId: session.userId, requestId: draft.requestId, operation: "outflow",
          values: { month, accountId: draft.accountId, date, amountCents: moneyCents(formData.get("amount")), concept: draft.concept, notes: draft.notes },
        };
        return { status: "confirm-negative", message: safe, confirmationToken: issueTreasuryOverdraftChallenge(binding), values: draft };
      } catch (challengeError) {
        console.error(label, challengeError);
        return { status: "error", message: `${label}. Intentá nuevamente.` };
      }
    }
    if (safe) return { status: "error", message: safe };
    console.error(label, error);
    return { status: "error", message: `${label}. Intentá nuevamente.` };
  }
}

export async function transferTreasuryFundsAction(
  state: TreasuryActionState,
  formData: FormData,
): Promise<TreasuryActionState> {
  const label = "No se pudo transferir";
  try {
    const session = await requireApiSession([ADMIN_TREASURY_WRITE_PERMISSION]);
    const month = selectedMonth(formData);
    const date = dateInMonth(formData, month);
    const draft: TreasuryTransferDraft = {
      operation: "transfer", month,
      requestId: String(formData.get("requestId") ?? ""),
      fromAccountId: String(formData.get("fromAccountId") ?? ""),
      toAccountId: String(formData.get("toAccountId") ?? ""), date,
      amount: String(formData.get("amount") ?? ""),
      concept: String(formData.get("concept") ?? "Transferencia entre cuentas"),
    };
    const amountCents = moneyCents(formData.get("amount"));
    const binding: TreasuryOverdraftBinding = {
      companyId: session.companyId, userId: session.userId, requestId: draft.requestId, operation: "transfer",
      values: { month, fromAccountId: draft.fromAccountId, toAccountId: draft.toAccountId, date, amountCents, concept: draft.concept },
    };
    const allowNegativeConfirmed = state.status === "confirm-negative"
      && formData.get("allowNegativeConfirmed") === "on"
      && Boolean(state.confirmationToken)
      && verifyTreasuryOverdraftChallenge(state.confirmationToken!, binding);
    await withCompanyContext(session.companyId, (tx) => transferTreasuryFunds(tx, session.companyId, session.userId, {
      requestId: draft.requestId,
      fromAccountId: draft.fromAccountId,
      toAccountId: draft.toAccountId,
      date,
      amountCents,
      concept: draft.concept,
      allowNegativeConfirmed,
    }));
    revalidateAdministration();
    return { status: "success", message: "Transferencia registrada" };
  } catch (error) {
    const safe = safeMessage(error);
    if (safe === "Saldo insuficiente. Confirmá para dejar el saldo negativo.") {
      try {
        const session = await requireApiSession([ADMIN_TREASURY_WRITE_PERMISSION]);
        const month = selectedMonth(formData);
        const date = dateInMonth(formData, month);
        const draft: TreasuryTransferDraft = {
          operation: "transfer", month,
          requestId: String(formData.get("requestId") ?? ""),
          fromAccountId: String(formData.get("fromAccountId") ?? ""),
          toAccountId: String(formData.get("toAccountId") ?? ""), date,
          amount: String(formData.get("amount") ?? ""),
          concept: String(formData.get("concept") ?? "Transferencia entre cuentas"),
        };
        const binding: TreasuryOverdraftBinding = {
          companyId: session.companyId, userId: session.userId, requestId: draft.requestId, operation: "transfer",
          values: { month, fromAccountId: draft.fromAccountId, toAccountId: draft.toAccountId, date, amountCents: moneyCents(formData.get("amount")), concept: draft.concept },
        };
        return { status: "confirm-negative", message: safe, confirmationToken: issueTreasuryOverdraftChallenge(binding), values: draft };
      } catch (challengeError) {
        console.error(label, challengeError);
        return { status: "error", message: `${label}. Intentá nuevamente.` };
      }
    }
    if (safe) return { status: "error", message: safe };
    console.error(label, error);
    return { status: "error", message: `${label}. Intentá nuevamente.` };
  }
}

