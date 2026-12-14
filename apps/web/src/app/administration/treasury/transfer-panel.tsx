"use client";

import { useActionState, useState } from "react";
import { Button, Field, Input, MoneyInput, Select } from "@/components/ui";
import type { TreasuryWorkspaceData } from "@/lib/administration-daily-read";
import { AdministrationActionPanel } from "../administration-action-panel";
import { transferTreasuryFundsAction } from "./actions";
import { initialTreasuryActionState } from "./state";

export function TransferPanel({ accounts, month, requestId, today }: { accounts: TreasuryWorkspaceData["accounts"]; month: string; requestId: string; today: string }) {
  const [open, setOpen] = useState(false);
  const [confirmNegative, setConfirmNegative] = useState(false);
  const [state, action, pending] = useActionState(transferTreasuryFundsAction, initialTreasuryActionState);
  const monthStart = `${month}-01`; const end = new Date(`${monthStart}T12:00:00Z`); end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0); const monthEnd = end.toISOString().slice(0, 10);
  const latestDate = monthEnd < today ? monthEnd : today;
  const canTransfer = monthStart <= today;
  const defaultDate = today.slice(0, 7) === month ? today : month < today.slice(0, 7) ? monthEnd : monthStart;
  const preserved = state.values?.operation === "transfer" ? state.values : null;
  return <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--panel)] p-4">
    <Button onClick={() => setOpen((value) => !value)} type="button" variant="secondary">Transferir fondos</Button>
    <p className="mt-2 text-xs text-[color:var(--muted)]">Genera una salida y una entrada vinculadas; no modifica el total de la moneda.</p>
    <AdministrationActionPanel
      description="Genera una salida y una entrada vinculadas sin modificar el total consolidado de la moneda."
      onClose={() => setOpen(false)}
      open={open}
      title="Transferir fondos"
    >
    <form action={action} className="grid gap-3 md:grid-cols-2" key={state.confirmationToken ?? "initial"}>
      <input name="month" type="hidden" value={month} /><input name="requestId" type="hidden" value={requestId} />
      <Field htmlFor="transfer-from" label="Desde" required><Select defaultValue={preserved?.fromAccountId ?? ""} id="transfer-from" name="fromAccountId" required><option value="">Seleccionar</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}</Select></Field>
      <Field htmlFor="transfer-to" label="Hacia" required><Select defaultValue={preserved?.toAccountId ?? ""} id="transfer-to" name="toAccountId" required><option value="">Seleccionar</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}</Select></Field>
      <Field htmlFor="transfer-date" label="Fecha" required><Input defaultValue={preserved?.date ?? defaultDate} disabled={!canTransfer} id="transfer-date" max={latestDate} min={monthStart} name="date" required type="date" /></Field>
      <Field htmlFor="transfer-amount" label="Importe" required><MoneyInput defaultValue={preserved?.amount ?? ""} id="transfer-amount" min="0.01" name="amount" required /></Field>
      <Field className="md:col-span-2" htmlFor="transfer-concept" label="Concepto" required><Input defaultValue={preserved?.concept ?? "Transferencia entre cuentas"} id="transfer-concept" name="concept" required /></Field>
      {state.status === "confirm-negative" ? <label className="md:col-span-2 flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><input checked={confirmNegative} name="allowNegativeConfirmed" onChange={(event) => setConfirmNegative(event.target.checked)} type="checkbox" /> Confirmo la transferencia aunque la cuenta de origen quede con saldo negativo.</label> : null}
      {!canTransfer ? <p className="md:col-span-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-950" role="alert">No se pueden registrar transferencias en una fecha futura.</p> : null}
      {state.status !== "idle" ? <p className={`md:col-span-2 rounded-lg p-3 text-sm font-semibold ${state.status === "success" ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-950"}`} role={state.status === "success" ? "status" : "alert"}>{state.message}</p> : null}
      <div className="sticky bottom-0 -mx-4 -mb-4 flex justify-end border-t border-slate-200 bg-white px-4 py-4 md:col-span-2 sm:-mx-6 sm:-mb-6 sm:px-6"><Button disabled={!canTransfer || pending || (state.status === "confirm-negative" && !confirmNegative)} type="submit">{pending ? "Transfiriendo…" : "Confirmar transferencia"}</Button></div>
    </form>
    </AdministrationActionPanel>
  </div>;
}
