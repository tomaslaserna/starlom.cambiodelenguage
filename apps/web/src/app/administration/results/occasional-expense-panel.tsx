"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button, Field, Input, MoneyInput, Select, Textarea } from "@/components/ui";
import { AdministrationActionPanel } from "../administration-action-panel";
import {
  createOccasionalExpenseAction,
} from "./actions";
import { initialOccasionalExpenseState } from "./state";

type TreasuryAccountOption = {
  id: string;
  name: string;
  currency: string;
};

export const OCCASIONAL_EXPENSE_CATEGORIES = [
  "Comida",
  "Ferretería",
  "Combustible",
  "Movilidad y fletes",
  "Mantenimiento y reparaciones",
  "Librería e insumos de oficina",
  "Servicios",
  "Impuestos y tasas",
  "Otros",
] as const;

export function occasionalExpensePanelTransition({
  open,
  pending,
  status,
  wasPending,
}: {
  open: boolean;
  pending: boolean;
  status: "idle" | "error" | "success";
  wasPending: boolean;
}) {
  if (pending) return { open, reset: false, wasPending: true };
  if (wasPending && status === "success") return { open: false, reset: true, wasPending: false };
  return { open, reset: false, wasPending: false };
}

export function OccasionalExpensePanel({
  accounts,
  canLeavePending,
  canPayNow,
  month,
  requestId,
  today,
}: {
  accounts: TreasuryAccountOption[];
  canLeavePending: boolean;
  canPayNow: boolean;
  month: string;
  requestId: string;
  today: string;
}) {
  const monthStart = `${month}-01`;
  const monthEndDate = new Date(`${monthStart}T12:00:00Z`);
  monthEndDate.setUTCMonth(monthEndDate.getUTCMonth() + 1);
  monthEndDate.setUTCDate(0);
  const monthEnd = monthEndDate.toISOString().slice(0, 10);
  const todayMonth = today.slice(0, 7);
  const defaultDate = month === todayMonth ? today : month < todayMonth ? monthEnd : monthStart;
  const maximumDate = month === todayMonth ? today : monthEnd;
  const initialMode = canPayNow ? "paid" : "pending";
  const [mode, setMode] = useState<"paid" | "pending">(initialMode);
  const [open, setOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const [state, formAction, pending] = useActionState(
    createOccasionalExpenseAction,
    initialOccasionalExpenseState,
  );

  useEffect(() => {
    const transition = occasionalExpensePanelTransition({
      open,
      pending,
      status: state.status,
      wasPending: wasPending.current,
    });
    wasPending.current = transition.wasPending;
    if (transition.reset) {
      formRef.current?.reset();
      setMode(initialMode);
    }
    if (transition.open !== open) setOpen(transition.open);
  }, [initialMode, open, pending, state.status]);

  return (
    <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--panel)] shadow-sm">
      <button
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
        onClick={() => setOpen((current) => !current)}
        type="button"
      >
        <span>
          <span className="block text-base font-black text-[color:var(--foreground)]">+ Gasto ocasional</span>
          <span className="mt-1 block text-xs text-[color:var(--muted)]">Registrá el costo y resolvé su pago sin salir de Resultados.</span>
        </span>
        <span aria-hidden="true" className="text-xl text-[color:var(--accent)]">{open ? "−" : "+"}</span>
      </button>
      <AdministrationActionPanel
        description="Registrá el costo y elegí si se paga ahora o queda como obligación."
        onClose={() => setOpen(false)}
        open={open}
        size="large"
        title="Registrar gasto ocasional"
      >
        <form action={formAction} className="grid gap-4 pb-2" ref={formRef}>
          <input name="month" type="hidden" value={month} />
          <input name="requestId" type="hidden" value={requestId} />
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Field htmlFor="occasional-date" label="Fecha" required>
              <Input defaultValue={defaultDate} id="occasional-date" min={monthStart} max={maximumDate} name="date" required type="date" />
            </Field>
            <Field className="xl:col-span-2" htmlFor="occasional-concept" label="Concepto / categoría" required>
              <Select defaultValue="" id="occasional-concept" name="concept" required>
                <option disabled value="">Seleccionar categoría</option>
                {OCCASIONAL_EXPENSE_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
              </Select>
            </Field>
            <Field htmlFor="occasional-amount" label="Importe final" required>
              <MoneyInput id="occasional-amount" min="0.01" name="amount" required />
            </Field>
            <Field className="md:col-span-2 xl:col-span-4" htmlFor="occasional-detail" label="Detalle (obligatorio)" required>
              <Textarea id="occasional-detail" maxLength={1000} name="detail" required rows={3} />
            </Field>
          </div>

          <div className="grid gap-4 rounded-xl border border-[color:var(--border)] bg-[color:var(--background)] p-4 md:grid-cols-2 xl:grid-cols-3">
            <label className="flex items-start gap-3 text-sm font-semibold">
              <input className="mt-1 h-4 w-4" name="vatRecoverable" type="checkbox" />
              <span><span className="block">IVA recuperable</span><span className="mt-1 block text-xs font-normal text-[color:var(--muted)]">Marcá sólo si existe comprobante válido para tomar el crédito fiscal.</span></span>
            </label>
            <Field htmlFor="occasional-vat" label="Alícuota de IVA" required>
              <Select defaultValue="21" id="occasional-vat" name="vatRate" required>
                <option value="0">Sin IVA · 0%</option>
                <option value="10.5">10,5%</option>
                <option value="21">21%</option>
                <option value="27">27%</option>
              </Select>
            </Field>
            <div>
              <span className="mb-1 block text-sm font-bold">Estado</span>
              <div className="flex flex-wrap gap-2">
                {canPayNow ? (
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[color:var(--border)] px-3 py-2 text-sm font-semibold">
                    <input checked={mode === "paid"} name="settlementMode" onChange={() => setMode("paid")} type="radio" value="paid" /> Pagado ahora
                  </label>
                ) : null}
                {canLeavePending ? (
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[color:var(--border)] px-3 py-2 text-sm font-semibold">
                    <input checked={mode === "pending"} name="settlementMode" onChange={() => setMode("pending")} type="radio" value="pending" /> Pendiente de pago
                  </label>
                ) : null}
              </div>
            </div>
          </div>

          {canPayNow ? (
            <div className={mode === "paid" ? "grid gap-4 md:grid-cols-2" : "hidden"}>
              <Field htmlFor="occasional-account" label="Cuenta de salida" required={mode === "paid"}>
                <Select disabled={mode !== "paid"} id="occasional-account" name="accountId" required={mode === "paid"}>
                  <option value="">Seleccionar cuenta</option>
                  {accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}
                </Select>
              </Field>
              <label className="flex items-center gap-3 self-end rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                <input disabled={mode !== "paid"} name="allowNegativeConfirmed" type="checkbox" />
                Confirmo el egreso aunque la cuenta quede con saldo negativo.
              </label>
            </div>
          ) : null}
          {canLeavePending ? (
            <div className={mode === "pending" ? "max-w-sm" : "hidden"}>
              <Field htmlFor="occasional-due" label="Vencimiento" required={mode === "pending"}>
                <Input disabled={mode !== "pending"} id="occasional-due" min={today} name="dueDate" required={mode === "pending"} type="date" />
              </Field>
            </div>
          ) : null}

          {state.status !== "idle" ? (
            <p
              className={state.status === "success"
                ? "rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900"
                : "rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900"}
              role={state.status === "error" ? "alert" : "status"}
            >
              {state.message}
            </p>
          ) : null}
          <div className="sticky bottom-0 -mx-4 mt-2 flex justify-end gap-2 border-t border-slate-200 bg-white px-4 py-4 sm:-mx-6 sm:px-6">
            <Button disabled={pending} onClick={() => setOpen(false)} type="button" variant="secondary">Cancelar</Button>
            <Button disabled={pending} type="submit">{pending ? "Registrando…" : "Registrar gasto"}</Button>
          </div>
        </form>
      </AdministrationActionPanel>
    </div>
  );
}
