"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import {
  activateContract,
  cancelContract,
  createContract,
  reviseContract,
  type CreateContractInput,
} from "@/lib/administration-contracts";
import { withCompanyContext } from "@/lib/db";
import type { CostSql } from "@/lib/cost-obligations-core";
import { ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION, requireApiSession } from "@/lib/route-auth";
import { administrationPaths } from "../administration-routes";

export type ContractActionState = {
  error?: string;
  message?: string;
  contractId?: string;
  requestId?: string;
  attempt?: number;
  fields?: Record<string, string>;
};

const editableFields = [
  "name", "kind", "counterparty", "supplierId", "startDate", "firstDueDate", "endDate", "installmentCount",
  "dueDay", "nextUnpaidNumber", "amount", "principal", "interest", "currency", "resultCategory",
  "treatment", "plannedAccountId", "notes", "status", "effectiveInstallmentNumber",
  "correctionInstallmentId", "reason",
];
const fieldLabels: Record<string, string> = {
  requestId: "solicitud", contractId: "contrato", name: "concepto", kind: "tipo de contrato", counterparty: "contraparte",
  supplierId: "proveedor", startDate: "fecha de inicio", firstDueDate: "fecha de la primera cuota", endDate: "fecha final",
  installmentCount: "cantidad de cuotas", dueDay: "día de vencimiento", nextUnpaidNumber: "próxima cuota impaga",
  amountCents: "importe", principalCents: "capital", interestCents: "interés", currency: "moneda", resultCategory: "categoría de Resultados",
  treatment: "tratamiento", plannedAccountId: "cuenta prevista", notes: "notas", status: "estado",
  effectiveInstallmentNumber: "cuota desde la que rige el ajuste", correctionInstallmentId: "cuota a corregir", reason: "motivo",
};
const safeErrors = new Set([
  "Borrador no disponible", "Revisá la próxima cuota impaga del contrato",
  "Sin permiso", "No autenticado", "El reintento tiene datos diferentes", "El mes está cerrado", "Mes inválido",
  "Indicá el capital y el interés de la cuota", "El capital y el interés deben sumar el importe positivo de la cuota",
  "Usá una sola moneda válida para todo el contrato", "El día de vencimiento debe estar entre 1 y 31",
  "La fecha final es anterior a la primera cuota", "La cantidad de cuotas no coincide con la fecha final",
  "Indicá una cantidad de cuotas o fecha final válida", "Indicá la próxima cuota impaga dentro del plazo del contrato",
  "El ajuste debe comenzar en una cuota del cronograma", "La primera cuota no puede ser anterior al inicio",
  "Un préstamo debe amortizar deuda", "La cuenta prevista debe tener la misma moneda", "Seleccioná una cuenta activa de esta empresa",
  "Contrato activo no encontrado", "Una cuota generada requiere una corrección explícita",
  "Seleccioná una cuota futura para el ajuste", "Contrato no disponible para cancelar", "Solo se corrige una cuota abierta con motivo",
  "La cuota está instrumentada con un E-cheq", "No se puede corregir una cuota pagada", "El importe no puede ser menor que lo ya pagado",
]);

class InvalidContractField extends Error {}

function text(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function integer(form: FormData, name: string) {
  const value = text(form, name);
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < 1) {
    throw new InvalidContractField(`Revisá este dato: ${fieldLabels[name]}.`);
  }
  return number;
}

function cents(form: FormData, name: string, label: string, canBeZero = false) {
  const value = text(form, name);
  const normalized = value.includes(",") && /^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(value)
    ? value.replaceAll(".", "").replace(",", ".")
    : value.replace(",", ".");
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) throw new InvalidContractField(`Ingresá un importe válido para ${label}.`);
  const [units, decimal = ""] = normalized.split(".");
  const result = Number(units) * 100 + Number(decimal.padEnd(2, "0"));
  if (!Number.isSafeInteger(result) || result > 999_999_999_999 || (!canBeZero && result === 0)) {
    throw new InvalidContractField(`Revisá el importe indicado para ${label}.`);
  }
  return result;
}

function amounts(form: FormData) {
  const principal = text(form, "principal");
  const interest = text(form, "interest");
  return {
    amountCents: cents(form, "amount", "la cuota"),
    currency: text(form, "currency").toUpperCase(),
    ...(principal ? { principalCents: cents(form, "principal", "el capital", true) } : {}),
    ...(interest ? { interestCents: cents(form, "interest", "el interés", true) } : {}),
  };
}

function safeMessage(error: unknown) {
  if (error instanceof ZodError) {
    const label = fieldLabels[String(error.issues[0]?.path[0])];
    return label ? `Revisá este dato: ${label}.` : "Revisá los campos del formulario.";
  }
  if (error instanceof InvalidContractField || (error instanceof Error && safeErrors.has(error.message))) return error.message;
  return null;
}

async function run(
  state: ContractActionState,
  form: FormData,
  message: string,
  command: (tx: CostSql, company: number, actor: string, requestId: string) => Promise<string>,
): Promise<ContractActionState> {
  const requestId = text(form, "requestId");
  const attempt = (state.attempt ?? 0) + 1;
  let contractId: string;
  try {
    const session = await requireApiSession([ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION]);
    contractId = await withCompanyContext(session.companyId,
      (tx) => command(tx, session.companyId, session.userId, requestId));
  } catch (error) {
    const safe = safeMessage(error);
    if (!safe) console.error("[Administration contract action]", { requestId, error });
    return {
      error: safe ?? "No se pudo guardar el cambio. Volvé a intentar.",
      attempt,
      ...(requestId.length === 36 ? { requestId } : {}),
      fields: Object.fromEntries(editableFields.map((name) => [name, text(form, name).slice(0, 2000)])),
    };
  }
  for (const path of Object.values(administrationPaths)) revalidatePath(path);
  return { message, contractId, requestId: randomUUID(), attempt };
}

export async function createContractAction(state: ContractActionState, form: FormData) {
  return run(state, form, "Contrato registrado.", async (tx, company, actor, requestId) => {
    const notes = text(form, "notes");
    if (!notes) throw new InvalidContractField("Ingresá las notas del contrato.");
    const { contractId } = await createContract(tx, company, actor, {
      requestId,
      name: text(form, "name"),
      kind: text(form, "kind") as CreateContractInput["kind"],
      counterparty: text(form, "counterparty"),
      supplierId: text(form, "supplierId") || null,
      startDate: text(form, "startDate"),
      firstDueDate: text(form, "firstDueDate"),
      endDate: text(form, "endDate") || null,
      installmentCount: text(form, "installmentCount") ? integer(form, "installmentCount") : null,
      dueDay: integer(form, "dueDay"),
      nextUnpaidNumber: integer(form, "nextUnpaidNumber"),
      resultCategory: text(form, "resultCategory"),
      treatment: text(form, "treatment") as CreateContractInput["treatment"],
      plannedAccountId: text(form, "plannedAccountId") || null,
      notes,
      status: (text(form, "status") || "active") as CreateContractInput["status"],
      ...amounts(form),
    });
    return contractId;
  });
}

export async function reviseContractAction(state: ContractActionState, form: FormData) {
  return run(state, form, "Cambio registrado.", async (tx, company, actor, requestId) => {
    const contractId = text(form, "contractId");
    await reviseContract(tx, company, actor, {
      requestId,
      contractId,
      reason: text(form, "reason"),
      effectiveInstallmentNumber: integer(form, "effectiveInstallmentNumber"),
      correctionInstallmentId: text(form, "correctionInstallmentId") || null,
      ...amounts(form),
    });
    return contractId;
  });
}

export async function activateContractAction(state: ContractActionState, form: FormData) {
  return run(state, form, "Contrato activado.", async (tx, company, actor, requestId) => {
    const { contractId } = await activateContract(tx, company, actor, {
      requestId, contractId: text(form, "contractId"), nextUnpaidNumber: integer(form, "nextUnpaidNumber"),
    });
    return contractId;
  });
}

export async function cancelContractAction(state: ContractActionState, form: FormData) {
  return run(state, form, "Contrato cancelado.", async (tx, company, actor, requestId) => {
    const { contractId } = await cancelContract(tx, company, actor, {
      requestId, contractId: text(form, "contractId"), reason: text(form, "reason"),
    });
    return contractId;
  });
}
