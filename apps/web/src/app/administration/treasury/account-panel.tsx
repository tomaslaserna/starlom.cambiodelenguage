"use client";

import { useActionState, useState } from "react";
import { Button, Field, Input, Select } from "@/components/ui";
import type { TreasuryWorkspaceData } from "@/lib/administration-daily-read";
import { AdministrationActionPanel } from "../administration-action-panel";
import { saveTreasuryAccountAction } from "./actions";
import { initialTreasuryActionState } from "./state";

type Account = TreasuryWorkspaceData["accounts"][number];

export function AccountPanel({ account, month, requestId }: { account?: Account; month: string; requestId: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(saveTreasuryAccountAction, initialTreasuryActionState);
  return (
    <div>
      <Button onClick={() => setOpen((value) => !value)} size="sm" type="button" variant="secondary">
        {account ? "Editar datos" : "Agregar cuenta"}
      </Button>
      <AdministrationActionPanel
        description="Estos datos identifican la cuenta. El saldo sólo cambia mediante movimientos auditados."
        onClose={() => setOpen(false)}
        open={open}
        title={account ? `Editar ${account.name}` : "Agregar cuenta"}
      >
        <form action={action} className="grid gap-3 sm:grid-cols-2">
          <input name="month" type="hidden" value={month} />
          <input name="requestId" type="hidden" value={requestId} />
          {account ? <input name="accountId" type="hidden" value={account.id} /> : null}
          <Field htmlFor={`account-name-${account?.id ?? "new"}`} label="Nombre" required><Input defaultValue={account?.name} id={`account-name-${account?.id ?? "new"}`} name="name" required /></Field>
          <Field htmlFor={`account-institution-${account?.id ?? "new"}`} label="Banco o institución"><Input defaultValue={account?.institution} id={`account-institution-${account?.id ?? "new"}`} name="institution" /></Field>
          <Field htmlFor={`account-type-${account?.id ?? "new"}`} label="Tipo" required><Select defaultValue={account?.accountType ?? "bank"} id={`account-type-${account?.id ?? "new"}`} name="accountType"><option value="bank">Banco</option><option value="cash">Caja</option><option value="wallet">Billetera</option><option value="other">Otra</option></Select></Field>
          <Field htmlFor={`account-currency-${account?.id ?? "new"}`} label="Moneda" required><Input defaultValue={account?.currency ?? "ARS"} id={`account-currency-${account?.id ?? "new"}`} maxLength={3} minLength={3} name="currency" required /></Field>
          {state.status !== "idle" ? <p className={`sm:col-span-2 rounded-lg p-3 text-sm font-semibold ${state.status === "success" ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-900"}`} role={state.status === "success" ? "status" : "alert"}>{state.message}</p> : null}
          <div className="sticky bottom-0 -mx-4 -mb-4 flex justify-end border-t border-slate-200 bg-white px-4 py-4 sm:col-span-2 sm:-mx-6 sm:-mb-6 sm:px-6"><Button disabled={pending} type="submit">{pending ? "Guardando…" : "Guardar cuenta"}</Button></div>
        </form>
      </AdministrationActionPanel>
    </div>
  );
}
