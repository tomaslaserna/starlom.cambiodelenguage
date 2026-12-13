"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { createOccasionalExpense } from "@/lib/administration-daily-core";
import { occasionalExpenseInput, type OccasionalExpenseInput } from "@/lib/administration-daily-inputs";
import { withCompanyContext } from "@/lib/db";
import {
  ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION,
  ADMIN_METRICS_WRITE_PERMISSION,
  ADMIN_TREASURY_WRITE_PERMISSION,
  requireApiSession,
  requireSessionPermission,
} from "@/lib/route-auth";
import { localDateIso } from "@/lib/timezone";
import { administrationPaths } from "../administration-routes";

export type OccasionalExpenseActionState = {
  status: "idle" | "error" | "success";
  message: string;
};

export const initialOccasionalExpenseState: OccasionalExpenseActionState = {
  status: "idle",
  message: "",
};

function moneyCents(value: FormDataEntryValue | null) {
  const raw = String(value ?? "").trim().replace(/\s/g, "");
  if (!raw) throw Error("Ingresá el importe final");
  const normalized = raw.includes(",")
    ? raw.replace(/\./g, "").replace(",", ".")
    : raw;
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) throw Error("El importe no es válido");
  const [units, decimal = ""] = normalized.split(".");
  const cents = Number(units) * 100 + Number(decimal.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents <= 0) throw Error("El importe debe ser mayor a cero");
  return cents;
}

function percentage(value: FormDataEntryValue | null) {
  const normalized = String(value ?? "").trim().replace(",", ".");
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) throw Error("La alícuota de IVA no es válida");
  return parsed;
}

function occasionalExpenseFromForm(formData: FormData): OccasionalExpenseInput {
  const common = {
    requestId: String(formData.get("requestId") ?? ""),
    date: String(formData.get("date") ?? ""),
    concept: String(formData.get("concept") ?? ""),
    detail: String(formData.get("detail") ?? ""),
    grossCents: moneyCents(formData.get("amount")),
    vatRate: percentage(formData.get("vatRate")),
    vatRecoverable: formData.get("vatRecoverable") === "on",
  };
  const settlementMode = String(formData.get("settlementMode") ?? "");
  return occasionalExpenseInput.parse(
    settlementMode === "paid"
      ? {
          ...common,
          settlementMode,
          accountId: String(formData.get("accountId") ?? ""),
          allowNegativeConfirmed: formData.get("allowNegativeConfirmed") === "on",
        }
      : {
          ...common,
          settlementMode,
          dueDate: String(formData.get("dueDate") ?? ""),
        },
  );
}

function errorMessage(error: unknown) {
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    const labels: Record<string, string> = {
      accountId: "Seleccioná la cuenta de salida",
      concept: "Ingresá el concepto",
      date: "Ingresá una fecha válida",
      detail: "Ingresá el detalle obligatorio",
      dueDate: "Ingresá el vencimiento",
      requestId: "La solicitud venció; cerrá y volvé a abrir el formulario",
      settlementMode: "Elegí si el gasto fue pagado o queda pendiente",
      vatRate: "Revisá la alícuota de IVA",
    };
    return labels[String(issue?.path[0] ?? "")] ?? issue?.message ?? "Revisá los datos del gasto";
  }
  if (error instanceof Error) return error.message;
  return "No se pudo registrar el gasto ocasional";
}

export async function createOccasionalExpenseAction(
  _previousState: OccasionalExpenseActionState,
  formData: FormData,
): Promise<OccasionalExpenseActionState> {
  try {
    const session = await requireApiSession([ADMIN_METRICS_WRITE_PERMISSION]);
    const input = occasionalExpenseFromForm(formData);
    if (input.settlementMode === "paid") {
      await requireSessionPermission(session, [ADMIN_TREASURY_WRITE_PERMISSION]);
    } else {
      await requireSessionPermission(session, [ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION]);
    }
    const today = localDateIso();
    await withCompanyContext(session.companyId, (tx) =>
      createOccasionalExpense(tx, session.companyId, session.userId, input, today),
    );
  } catch (error) {
    return { status: "error", message: errorMessage(error) };
  }

  for (const path of Object.values(administrationPaths)) revalidatePath(path);
  return { status: "success", message: "Gasto ocasional registrado" };
}
