"use client";

import { useActionState, useState } from "react";
import { Button, Input, StatusBadge } from "@/components/ui";
import { formatCurrency } from "@/lib/format";
import {
  manageRecurringCostAction,
} from "./actions";
import { initialRecurringCostState } from "./state";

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
    amountCents: number;
    totalCents: number;
    status: "included" | "pending" | "suspended" | "inactive" | "expired";
    durationMonths: number | null;
  }>;
};

function monthName(month: string) {
  return new Intl.DateTimeFormat("es-AR", { month: "long", timeZone: "UTC" }).format(
    new Date(`${month}-01T12:00:00Z`),
  );
}

function amountInput(cents: number) {
  return (cents / 100).toLocaleString("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function RecurringCostsPanel({ management }: { management: RecurringCostManagement }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [state, action, pending] = useActionState(manageRecurringCostAction, initialRecurringCostState);
  const selectedLabel = monthName(management.selectedMonth);
  const effectiveLabel = monthName(management.effectiveMonth);

  return (
    <div className="grid gap-3">
      <div>
        <h3 className="font-black">Administrar gastos recurrentes</h3>
        <p className="mt-1 text-xs text-[color:var(--muted)]">
          Consultá, corregí o suspendé conceptos sin abandonar Resultados.
        </p>
      </div>
      {!management.initialized ? (
        <div className="grid gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          <p>Primero iniciá los costos mensuales para editar sin alterar históricos.</p>
          {management.canInitialize ? (
            <form action={action}>
              <input name="selectedMonth" type="hidden" value={management.selectedMonth} />
              <input name="effectiveMonth" type="hidden" value={management.effectiveMonth} />
              <input name="expectedRevision" type="hidden" value="0" />
              <Button disabled={pending} name="intent" size="sm" type="submit" value="initialize">
                Iniciar gestión mensual
              </Button>
            </form>
          ) : (
            <p className="text-xs">Solicitá la inicialización a un usuario con permiso de sueldos.</p>
          )}
        </div>
      ) : null}
      {state.status !== "idle" ? (
        <p
          className={state.status === "success"
            ? "rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900"
            : "rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-900"}
          role={state.status === "error" ? "alert" : "status"}
        >
          {state.message}
        </p>
      ) : null}
      {management.locked && management.effectiveMonth !== management.selectedMonth ? (
        <p className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-blue-950">
          {selectedLabel} está protegido. Los cambios nuevos comienzan en {effectiveLabel}.
        </p>
      ) : null}
      {management.items.map((item) => {
        const mayDecide = !management.locked && item.durationMonths === null && !["inactive", "expired"].includes(item.status);
        return (
          <div className="rounded-xl border border-[color:var(--border)] p-4" key={item.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <strong>{item.name}</strong>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[color:var(--muted)]">
                  <StatusBadge tone={item.status === "included" ? "success" : item.status === "pending" ? "warning" : "neutral"}>
                    {{ included: "Incluido", pending: "Por confirmar", suspended: "Suspendido", inactive: "Archivado", expired: "Fuera de vigencia" }[item.status]}
                  </StatusBadge>
                  <span>{formatCurrency(item.totalCents / 100)}</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button disabled={pending || !management.initialized} onClick={() => setEditing(editing === item.id ? null : item.id)} size="sm" type="button" variant="secondary">
                  Editar importe
                </Button>
                {!["inactive", "expired"].includes(item.status) ? (
                  <form action={action}>
                    <input name="selectedMonth" type="hidden" value={management.selectedMonth} />
                    <input name="effectiveMonth" type="hidden" value={management.effectiveMonth} />
                    <input name="expectedRevision" type="hidden" value={management.revision} />
                    <input name="costId" type="hidden" value={item.id} />
                    <input name="amount" type="hidden" value={amountInput(item.amountCents)} />
                    <Button className="text-red-700" disabled={pending || !management.initialized} name="intent" size="sm" type="submit" value="archive" variant="secondary">
                      Archivar desde {effectiveLabel}
                    </Button>
                  </form>
                ) : null}
              </div>
            </div>
            {editing === item.id ? (
              <form action={action} className="mt-3 grid gap-3 rounded-xl bg-[color:var(--background)] p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <input name="selectedMonth" type="hidden" value={management.selectedMonth} />
                <input name="effectiveMonth" type="hidden" value={management.effectiveMonth} />
                <input name="expectedRevision" type="hidden" value={management.revision} />
                <input name="costId" type="hidden" value={item.id} />
                <label className="text-sm font-semibold">Importe desde {effectiveLabel}
                  <Input defaultValue={amountInput(item.amountCents)} inputMode="decimal" name="amount" required />
                </label>
                <Button disabled={pending} name="intent" type="submit" value="edit">Guardar cambio</Button>
              </form>
            ) : null}
            {mayDecide ? (
              <form action={action} className="mt-3 flex flex-wrap gap-2">
                <input name="selectedMonth" type="hidden" value={management.selectedMonth} />
                <input name="effectiveMonth" type="hidden" value={management.effectiveMonth} />
                <input name="expectedRevision" type="hidden" value={management.revision} />
                <input name="costId" type="hidden" value={item.id} />
                <input name="intent" type="hidden" value="decide" />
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
