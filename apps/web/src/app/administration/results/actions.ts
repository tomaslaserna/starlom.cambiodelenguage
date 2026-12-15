"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { createOccasionalExpense } from "@/lib/administration-daily-core";
import { occasionalExpenseInput, type OccasionalExpenseInput } from "@/lib/administration-daily-inputs";
import { withCompanyContext } from "@/lib/db";
import {
  initializeMonthlyCostLedger,
  mutateMonthlyCostLedger,
  readMonthlyCostLedger,
} from "@/lib/monthly-cost-ledger";
import {
  ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION,
  ADMIN_METRICS_WRITE_PERMISSION,
  ADMIN_SALARIES_WRITE_PERMISSION,
  ADMIN_TREASURY_WRITE_PERMISSION,
  requireApiSession,
  requireSessionPermission,
} from "@/lib/route-auth";
import { localDateIso } from "@/lib/timezone";
import { administrationPaths, validAdministrationMonth } from "../administration-routes";
import type { OccasionalExpenseActionState, RecurringCostActionState } from "./state";

const SAFE_ERRORS = [
  /^Ingresá /,
  /^Nombre inválido$/,
  /^El importe (?:no es válido|debe ser mayor a cero)$/,
  /^La alícuota de IVA no es válida$/,
  /^La fecha del gasto no puede ser futura$/,
  /^La fecha debe pertenecer al período seleccionado$/,
  /^Primero iniciá los costos mensuales$/,
  /^La integración mensual todavía no está habilitada$/,
  /^La integración ya fue iniciada\./,
  /^El inicio debe ser posterior a los meses ya cerrados$/,
  /^Elegí una cuenta en pesos$/,
  /^Seleccioná una cuenta activa de esta empresa$/,
  /^Saldo insuficiente\./,
  /^El reintento tiene datos diferentes$/,
  /^El mes (?:está cerrado|del costo está cerrado)$/,
  /^No se modifica el histórico anterior al inicio$/,
  /^El período ya está protegido/,
  /^El cambio afectaría un mes cerrado\./,
  /^Este mes ya tiene una obligación programada\./,
  /^La información cambió\./,
  /^El costo no admite confirmación/,
  /^El gasto recurrente seleccionado no es editable$/,
  /^Revisá el mes seleccionado$/,
];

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

function recurringName(value: FormDataEntryValue | null) {
  const name = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!name || name.length > 150) throw Error("Nombre inválido");
  return name;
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
  if (error instanceof Error && SAFE_ERRORS.some((pattern) => pattern.test(error.message))) return error.message;
  return null;
}

function revalidateAdministration() {
  for (const path of Object.values(administrationPaths)) revalidatePath(path);
}

export async function createOccasionalExpenseAction(
  _previousState: OccasionalExpenseActionState,
  formData: FormData,
): Promise<OccasionalExpenseActionState> {
  try {
    const session = await requireApiSession([ADMIN_METRICS_WRITE_PERMISSION]);
    const selectedMonth = validAdministrationMonth(String(formData.get("month") ?? ""));
    if (!selectedMonth) throw Error("Revisá el mes seleccionado");
    const input = occasionalExpenseFromForm(formData);
    if (input.date.slice(0, 7) !== selectedMonth) {
      throw Error("La fecha debe pertenecer al período seleccionado");
    }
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
    const safe = errorMessage(error);
    if (safe) return { status: "error", message: safe };
    console.error("No se pudo registrar el gasto ocasional", error);
    return { status: "error", message: "No se pudo registrar el gasto ocasional. Intentá nuevamente." };
  }

  revalidateAdministration();
  return { status: "success", message: "Gasto ocasional registrado" };
}

function recurringEditableMonth(snapshots: Record<string, unknown>, selectedMonth: string) {
  const last = Object.keys(snapshots).sort().at(-1);
  if (!last || selectedMonth > last) return selectedMonth;
  const date = new Date(`${last}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 7);
}

export async function manageRecurringCostAction(
  _previousState: RecurringCostActionState,
  formData: FormData,
): Promise<RecurringCostActionState> {
  let successMessage = "Gasto recurrente actualizado";
  try {
    const session = await requireApiSession([ADMIN_METRICS_WRITE_PERMISSION]);
    const selectedMonth = validAdministrationMonth(String(formData.get("selectedMonth") ?? ""));
    if (!selectedMonth) throw Error("Revisá el mes seleccionado");
    const intent = String(formData.get("intent") ?? "");
    if (intent === "initialize") {
      await requireSessionPermission(session, [ADMIN_SALARIES_WRITE_PERMISSION]);
      await initializeMonthlyCostLedger(session.companyId, session.userId, selectedMonth);
      successMessage = "Gestión mensual iniciada";
      revalidateAdministration();
      return { status: "success", message: successMessage };
    }
    const submittedEffectiveMonth = validAdministrationMonth(String(formData.get("effectiveMonth") ?? ""));
    if (!submittedEffectiveMonth) throw Error("Revisá el mes seleccionado");
    const expectedRevision = Number(formData.get("expectedRevision"));
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw Error("La información cambió. Actualizá antes de guardar");
    const costId = String(formData.get("costId") ?? "");
    const ledger = await readMonthlyCostLedger(session.companyId);
    if (!ledger) throw Error("Primero iniciá los costos mensuales");
    const effectiveMonth = recurringEditableMonth(ledger.state.snapshots, selectedMonth);
    if (effectiveMonth !== submittedEffectiveMonth || ledger.state.revision !== expectedRevision) {
      throw Error("La información cambió. Actualizá antes de guardar");
    }
    const cost = ledger.state.costs.find((candidate) => candidate.id === costId);
    if (!cost || cost.id.startsWith("expense:occasional:")) {
      throw Error("El gasto recurrente seleccionado no es editable");
    }
    if (cost.source === "salary") await requireSessionPermission(session, [ADMIN_SALARIES_WRITE_PERMISSION]);
    if (intent === "decide") {
      if (effectiveMonth !== selectedMonth || cost.durationMonths !== null) {
        throw Error("El costo no admite confirmación en esta vigencia");
      }
      await mutateMonthlyCostLedger(session.companyId, session.userId, {
        intent: "decide",
        id: cost.id,
        month: selectedMonth,
        included: String(formData.get("included")) === "true",
        expectedRevision,
      });
    } else if (["edit", "archive", "activate", "deactivate"].includes(intent)) {
      const active = intent === "activate" ? true : intent === "deactivate" || intent === "archive" ? false : String(formData.get("active")) !== "false";
      await mutateMonthlyCostLedger(session.companyId, session.userId, {
        intent: "edit",
        id: cost.id,
        month: effectiveMonth,
        name: recurringName(formData.get("name")),
        amountCents: moneyCents(formData.get("amount")),
        active,
        expectedRevision,
      });
      if (intent === "activate") successMessage = "Gasto recurrente activado";
      if (intent === "deactivate" || intent === "archive") successMessage = "Gasto recurrente desactivado";
    } else {
      throw Error("El gasto recurrente seleccionado no es editable");
    }
  } catch (error) {
    const safe = errorMessage(error);
    if (safe) return { status: "error", message: safe };
    console.error("No se pudo actualizar el gasto recurrente", error);
    return { status: "error", message: "No se pudo actualizar el gasto recurrente. Intentá nuevamente." };
  }
  revalidateAdministration();
  return { status: "success", message: successMessage };
}
