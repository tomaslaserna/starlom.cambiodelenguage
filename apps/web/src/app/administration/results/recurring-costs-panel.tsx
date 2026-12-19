"use client";

import { useActionState, useState } from "react";
import { Button, Input, StatusBadge } from "@/components/ui";
import { formatCurrency } from "@/lib/format";
import { PaymentPanel } from "../obligations/payment-panel";
import { SalaryPaymentPanel } from "../obligations/salary-payment-panel";
import { manageRecurringCostAction } from "./actions";
import { initialRecurringCostState } from "./state";

type CostStatus = "included" | "pending" | "suspended" | "inactive" | "expired";

export type RecurringCostManagement = {
  canInitialize: boolean;
  initialized: boolean;
  revision: number;
  selectedMonth: string;
  effectiveMonth: string;
  locked: boolean;
  items: Array<{
    id: string;
    name: string;
    source: "salary" | "expense";
    editable: boolean;
    amountCents: number;
    totalCents: number;
    status: CostStatus;
    durationMonths: number | null;
  }>;
};

export type RecurringCostDisplay = {
  id: string;
  name: string;
  source: "salary" | "expense";
  sourceLabel: string;
  totalCents: number;
  status: CostStatus;
};

export type SalarySettlement = {
  status: "pending" | "open" | "paid";
  beneficiary: string;
  period: string;
  original: number;
  paid: number;
  balance: number;
  obligationId?: string;
  source?: string;
  accountId?: string | null;
  currency?: string | null;
};

function monthName(month: string) {
  return new Intl.DateTimeFormat("es-AR", { month: "long", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));
}

function amountInput(cents: number) {
  return (cents / 100).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const statusLabels: Record<CostStatus, string> = {
  included: "Incluido", pending: "Por confirmar", suspended: "Suspendido", inactive: "Eliminado", expired: "Fuera de vigencia",
};

export function RecurringCostsPanel({
  accounts = [], canPaySalaries = false, items, management, month = "", salaryRequestIds = {}, salarySettlements = {}, today = "",
}: {
  accounts?: Array<{ id: string; name: string; currency: string }>;
  canPaySalaries?: boolean;
  items: RecurringCostDisplay[];
  management: RecurringCostManagement | null;
  month?: string;
  salaryRequestIds?: Record<string, string>;
  salarySettlements?: Record<string, SalarySettlement>;
  today?: string;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [state, action, pending] = useActionState(manageRecurringCostAction, initialRecurringCostState);
  const selectedLabel = management ? monthName(management.selectedMonth) : "el período";
  const effectiveLabel = management ? monthName(management.effectiveMonth) : "el próximo período";
  const controls = new Map(management?.items.map((item) => [item.id, item]) ?? []);
  const visibleItems = [...items];
  for (const item of management?.items ?? []) {
    if (visibleItems.some((candidate) => candidate.id === item.id)) continue;
    visibleItems.push({
      id: item.id,
      name: item.name,
      source: item.source,
      sourceLabel: item.source === "salary" ? "Sueldos" : "Costos mensuales",
      totalCents: item.status === "inactive" ? item.amountCents : item.totalCents,
      status: item.status,
    });
  }

  return (
    <div className="grid gap-3">
      {management && !management.initialized ? (
        <div className="grid gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          <p>Primero iniciá los costos mensuales para editar sin alterar históricos.</p>
          {management.canInitialize ? (
            <form action={action}>
              <input name="selectedMonth" type="hidden" value={management.selectedMonth} />
              <input name="effectiveMonth" type="hidden" value={management.effectiveMonth} />
              <input name="expectedRevision" type="hidden" value="0" />
              <Button disabled={pending} name="intent" size="sm" type="submit" value="initialize">Iniciar gestión mensual</Button>
            </form>
          ) : <p className="text-xs">Solicitá la inicialización a un usuario con permiso de sueldos.</p>}
        </div>
      ) : null}
      {state.status !== "idle" ? (
        <p className={state.status === "success" ? "rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900" : "rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-900"} role={state.status === "error" ? "alert" : "status"}>{state.message}</p>
      ) : null}
      {management?.locked && management.effectiveMonth !== management.selectedMonth ? (
        <p className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-blue-950">{selectedLabel} está protegido. Los cambios nuevos comienzan en {effectiveLabel}.</p>
      ) : null}
      {!visibleItems.length ? <p className="text-sm text-[color:var(--muted)]">No hay gastos recurrentes registrados para el período.</p> : null}
      {visibleItems.map((item) => {
        const control = controls.get(item.id);
        const salary = item.source === "salary" ? salarySettlements[item.id] : undefined;
        const salaryPaid = salary?.status === "paid";
        const mayEdit = Boolean(management?.initialized && control?.editable && item.status !== "expired");
        const mayDecide = Boolean(mayEdit && item.status !== "inactive" && !management?.locked && control?.source === "expense" && control.durationMonths === null);
        const displayedAmount = control?.amountCents ?? item.totalCents;
        return (
          <div className={`rounded-xl border border-[color:var(--border)] p-4 ${item.status === "inactive" ? "bg-slate-50 text-slate-500" : ""} ${salaryPaid ? "bg-slate-100 text-slate-500 opacity-75" : ""}`} key={item.id}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <strong>{item.name}</strong>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[color:var(--muted)]">
                  <StatusBadge tone={salaryPaid ? "neutral" : item.status === "included" ? "success" : item.status === "pending" ? "warning" : "neutral"}>{salaryPaid ? "Pagado" : statusLabels[item.status]}</StatusBadge>
                  <span>{item.sourceLabel}</span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <strong className="whitespace-nowrap font-mono tabular-nums">{formatCurrency(displayedAmount / 100)}</strong>
                {mayEdit && control && management ? (
                  <details className="group relative">
                    <summary aria-label={`Acciones de ${item.name}`} className="grid size-10 cursor-pointer list-none place-items-center rounded-lg border border-[color:var(--border-strong)] bg-white font-black tracking-[2px] text-[color:var(--accent)] hover:bg-blue-50 [&::-webkit-details-marker]:hidden">•••</summary>
                    <div className="absolute right-0 z-20 mt-1 grid w-64 gap-1 rounded-xl border border-[color:var(--border)] bg-white p-2 text-sm text-[color:var(--foreground)] shadow-xl">
                      <button className="rounded-lg px-3 py-2 text-left font-semibold hover:bg-blue-50" disabled={pending} onClick={() => setEditing(editing === item.id ? null : item.id)} type="button">Editar concepto e importe</button>
                      <form action={action}>
                        <input name="selectedMonth" type="hidden" value={management.selectedMonth} /><input name="effectiveMonth" type="hidden" value={management.effectiveMonth} />
                        <input name="expectedRevision" type="hidden" value={management.revision} /><input name="costId" type="hidden" value={item.id} />
                        <input name="name" type="hidden" value={item.name} /><input name="amount" type="hidden" value={amountInput(control.amountCents)} />
                        <button className={`w-full rounded-lg px-3 py-2 text-left font-semibold hover:bg-blue-50 ${item.status === "inactive" ? "text-emerald-700" : "text-red-700"}`} disabled={pending} name="intent" type="submit" value={item.status === "inactive" ? "activate" : "deactivate"}>{item.status === "inactive" ? `Activar desde ${effectiveLabel}` : `Desactivar desde ${effectiveLabel}`}</button>
                      </form>
                      {mayDecide ? (
                        <form action={action}>
                          <input name="selectedMonth" type="hidden" value={management.selectedMonth} /><input name="effectiveMonth" type="hidden" value={management.effectiveMonth} />
                          <input name="expectedRevision" type="hidden" value={management.revision} /><input name="costId" type="hidden" value={item.id} />
                          <input name="intent" type="hidden" value="decide" />
                          <button className="w-full rounded-lg px-3 py-2 text-left font-semibold hover:bg-blue-50" disabled={pending} name="included" type="submit" value={item.status !== "included" ? "true" : "false"}>{item.status !== "included" ? `Incluir solo en ${selectedLabel}` : `Suspender solo en ${selectedLabel}`}</button>
                        </form>
                      ) : null}
                    </div>
                  </details>
                ) : null}
              </div>
            </div>
            {salary ? <div className="mt-3 border-t border-[color:var(--border)] pt-3">
              {salary.status === "paid" ? <p className="text-sm font-bold">Sueldo pagado · {formatCurrency(salary.paid)}</p>
                : canPaySalaries && month && today && salaryRequestIds[item.id] ? salary.status === "open" && salary.obligationId ? <PaymentPanel
                    accounts={accounts}
                    buttonLabel="Pagar sueldo"
                    month={month}
                    requestId={salaryRequestIds[item.id]}
                    row={{ id: salary.obligationId, source: salary.source ?? "costo_mensual", beneficiary: salary.beneficiary, balance: salary.balance, paid: salary.paid, accountId: salary.accountId ?? null, currency: salary.currency ?? "ARS", salaryPeriod: salary.period }}
                    today={today}
                  /> : <SalaryPaymentPanel
                    accounts={accounts}
                    baseAmount={salary.original}
                    beneficiary={salary.beneficiary}
                    canPay
                    paidAmount={salary.paid}
                    payOnly
                    period={salary.period}
                    periodLabel={monthName(salary.period)}
                    requestId={salaryRequestIds[item.id]}
                    salaryCostId={item.id}
                    today={today}
                  /> : <p className="text-sm text-[color:var(--muted)]">Pendiente de pago en este período.</p>}
            </div> : null}
            {editing === item.id && control && management ? (
              <form action={action} className="mt-3 grid gap-3 rounded-xl bg-[color:var(--background)] p-3 sm:grid-cols-2">
                <input name="selectedMonth" type="hidden" value={management.selectedMonth} />
                <input name="effectiveMonth" type="hidden" value={management.effectiveMonth} />
                <input name="expectedRevision" type="hidden" value={management.revision} />
                <input name="costId" type="hidden" value={item.id} />
                <input name="active" type="hidden" value={item.status === "inactive" ? "false" : "true"} />
                <label className="text-sm font-semibold">Concepto desde {effectiveLabel}<Input defaultValue={item.name} maxLength={150} name="name" required /></label>
                <label className="text-sm font-semibold">Importe desde {effectiveLabel}<Input defaultValue={amountInput(control.amountCents)} inputMode="decimal" name="amount" required /></label>
                <div className="flex justify-end sm:col-span-2"><Button disabled={pending} name="intent" type="submit" value="edit">Guardar cambio</Button></div>
              </form>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
