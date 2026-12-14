"use client";

import { useActionState, useState } from "react";
import { Button, Field, Input, MoneyInput, Select, Textarea } from "@/components/ui";
import type { TreasuryWorkspaceData } from "@/lib/administration-daily-read";
import { AdministrationActionPanel } from "../administration-action-panel";
import { createManualOutflowAction } from "./actions";
import { initialTreasuryActionState } from "./state";

export function MovementPanel({ accounts, month, requestId, today }: { accounts: TreasuryWorkspaceData["accounts"]; month: string; requestId: string; today: string }) {
  const [open, setOpen] = useState(false);
  const [confirmNegative, setConfirmNegative] = useState(false);
  const [state, action, pending] = useActionState(createManualOutflowAction, initialTreasuryActionState);
  const monthStart = `${month}-01`;
  const last = new Date(`${monthStart}T12:00:00Z`); last.setUTCMonth(last.getUTCMonth() + 1); last.setUTCDate(0);
  const monthEnd = last.toISOString().slice(0, 10);
  const latestDate = monthEnd < today ? monthEnd : today;
  const canRecord = monthStart <= today;
  const defaultDate = today.slice(0, 7) === month ? today : month < today.slice(0, 7) ? monthEnd : monthStart;
  const preserved = state.values?.operation === "outflow" ? state.values : null;
  return <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--panel)] p-4">
    <Button onClick={() => setOpen((value) => !value)} type="button">Registrar egreso</Button>
    <p className="mt-2 text-xs text-[color:var(--muted)]">Los cobros de clientes ingresan automáticamente; cargá aquí sólo salidas manuales.</p>
    <AdministrationActionPanel
      description="Los cobros de clientes ingresan automáticamente; cargá aquí sólo salidas manuales."
      onClose={() => setOpen(false)}
      open={open}
      title="Registrar egreso"
    >
    <form action={action} className="grid gap-3 md:grid-cols-2" key={state.confirmationToken ?? "initial"}>
      <input name="month" type="hidden" value={month} /><input name="requestId" type="hidden" value={requestId} />
      <Field htmlFor="manual-account" label="Cuenta" required><Select defaultValue={preserved?.accountId ?? ""} id="manual-account" name="accountId" required><option value="">Seleccionar</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}</Select></Field>
      <Field htmlFor="manual-date" label="Fecha" required><Input defaultValue={preserved?.date ?? defaultDate} disabled={!canRecord} id="manual-date" max={latestDate} min={monthStart} name="date" required type="date" /></Field>
      <Field htmlFor="manual-amount" label="Importe" required><MoneyInput defaultValue={preserved?.amount ?? ""} id="manual-amount" min="0.01" name="amount" required /></Field>
      <Field htmlFor="manual-concept" label="Concepto" required><Input defaultValue={preserved?.concept ?? ""} id="manual-concept" name="concept" required /></Field>
      <Field className="md:col-span-2" htmlFor="manual-notes" label="Detalle"><Textarea defaultValue={preserved?.notes ?? ""} id="manual-notes" name="notes" rows={2} /></Field>
      {state.status === "confirm-negative" ? <label className="md:col-span-2 flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><input checked={confirmNegative} name="allowNegativeConfirmed" onChange={(event) => setConfirmNegative(event.target.checked)} type="checkbox" /> Confirmo el egreso aunque la cuenta quede con saldo negativo.</label> : null}
      {!canRecord ? <p className="md:col-span-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-950" role="alert">No se pueden registrar movimientos en una fecha futura. Cargá el compromiso en Obligaciones.</p> : null}
      {state.status !== "idle" ? <p className={`md:col-span-2 rounded-lg p-3 text-sm font-semibold ${state.status === "success" ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-950"}`} role={state.status === "success" ? "status" : "alert"}>{state.message}</p> : null}
      <div className="sticky bottom-0 -mx-4 -mb-4 flex justify-end border-t border-slate-200 bg-white px-4 py-4 md:col-span-2 sm:-mx-6 sm:-mb-6 sm:px-6"><Button disabled={!canRecord || pending || (state.status === "confirm-negative" && !confirmNegative)} type="submit">{pending ? "Registrando…" : "Registrar egreso"}</Button></div>
    </form>
    </AdministrationActionPanel>
  </div>;
}
