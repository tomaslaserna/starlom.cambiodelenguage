"use client";

import { useActionState, useState } from "react";
import { Button, Input, StatusBadge } from "@/components/ui";
import { formatCurrency } from "@/lib/format";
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

function monthName(month: string) {
  return new Intl.DateTimeFormat("es-AR", { month: "long", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));
}

function amountInput(cents: number) {
  return (cents / 100).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const statusLabels: Record<CostStatus, string> = {
  included: "Incluido", pending: "Por confirmar", suspended: "Suspendido", inactive: "Eliminado", expired: "Fuera de vigencia",
};

export function RecurringCostsPanel({ items, management }: { items: RecurringCostDisplay[]; management: RecurringCostManagement | null }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [state, action, pending] = useActionState(manageRecurringCostAction, initialRecurringCostState);
  const selectedLabel = management ? monthName(management.selectedMonth) : "el período";
  const effectiveLabel = management ? monthName(management.effectiveMonth) : "el próximo período";
  const controls = new Map(management?.items.map((item) => [item.id, item]) ?? []);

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
      {!items.length ? <p className="text-sm text-[color:var(--muted)]">No hay gastos recurrentes registrados para el período.</p> : null}
      {items.map((item) => {
        const control = controls.get(item.id);
        const mayEdit = Boolean(management?.initialized && control?.editable && !["inactive", "expired"].includes(item.status));
        const mayDecide = Boolean(mayEdit && !management?.locked && control?.source === "expense" && control.durationMonths === null);
        return (
          <div className="rounded-xl border border-[color:var(--border)] p-4" key={item.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <strong>{item.name}</strong>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[color:var(--muted)]">
                  <StatusBadge tone={item.status === "included" ? "success" : item.status === "pending" ? "warning" : "neutral"}>{statusLabels[item.status]}</StatusBadge>
                  <span>{item.sourceLabel}</span><span>{formatCurrency(item.totalCents / 100)}</span>
                </div>
              </div>
              {mayEdit && control && management ? (
                <div className="flex flex-wrap gap-2">
                  <Button disabled={pending} onClick={() => setEditing(editing === item.id ? null : item.id)} size="sm" type="button" variant="secondary">Editar</Button>
                  <form action={action}>
                    <input name="selectedMonth" type="hidden" value={management.selectedMonth} />
                    <input name="effectiveMonth" type="hidden" value={management.effectiveMonth} />
                    <input name="expectedRevision" type="hidden" value={management.revision} />
                    <input name="costId" type="hidden" value={item.id} />
                    <input name="name" type="hidden" value={item.name} />
                    <input name="amount" type="hidden" value={amountInput(control.amountCents)} />
                    <Button className="text-red-700" disabled={pending} name="intent" size="sm" type="submit" value="archive" variant="secondary">Eliminar desde {effectiveLabel}</Button>
                  </form>
                </div>
              ) : null}
            </div>
            {editing === item.id && control && management ? (
              <form action={action} className="mt-3 grid gap-3 rounded-xl bg-[color:var(--background)] p-3 sm:grid-cols-2">
                <input name="selectedMonth" type="hidden" value={management.selectedMonth} />
                <input name="effectiveMonth" type="hidden" value={management.effectiveMonth} />
                <input name="expectedRevision" type="hidden" value={management.revision} />
                <input name="costId" type="hidden" value={item.id} />
                <label className="text-sm font-semibold">Concepto desde {effectiveLabel}<Input defaultValue={item.name} maxLength={150} name="name" required /></label>
                <label className="text-sm font-semibold">Importe desde {effectiveLabel}<Input defaultValue={amountInput(control.amountCents)} inputMode="decimal" name="amount" required /></label>
                <div className="flex justify-end sm:col-span-2"><Button disabled={pending} name="intent" type="submit" value="edit">Guardar cambio</Button></div>
              </form>
            ) : null}
            {mayDecide && control && management ? (
              <form action={action} className="mt-3 flex flex-wrap gap-2">
                <input name="selectedMonth" type="hidden" value={management.selectedMonth} /><input name="effectiveMonth" type="hidden" value={management.effectiveMonth} />
                <input name="expectedRevision" type="hidden" value={management.revision} /><input name="costId" type="hidden" value={item.id} /><input name="intent" type="hidden" value="decide" />
                {item.status !== "included" ? <Button disabled={pending} name="included" size="sm" type="submit" value="true">Incluir en {selectedLabel}</Button> : null}
                {item.status !== "suspended" ? <Button disabled={pending} name="included" size="sm" type="submit" value="false" variant="secondary">Suspender en {selectedLabel}</Button> : null}
              </form>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
