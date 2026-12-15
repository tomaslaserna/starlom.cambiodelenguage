"use client";

import { useActionState, useState } from "react";
import { lastDayOfMonth } from "@/lib/month-range";
import type { UnifiedObligationsData } from "@/lib/administration-daily-read";
import { AdministrationActionPanel } from "../administration-action-panel";
import { payObligationAction } from "./actions";
import { PaymentFeedback } from "./payment-feedback";
import { initialObligationPaymentState } from "./state";

type Row = Pick<UnifiedObligationsData["rows"][number], "id" | "source" | "beneficiary" | "balance" | "paid" | "accountId" | "currency" | "salaryPeriod"> & { correctionId?: string | null };
type Account = { id: string; name: string; currency: string };

function parseAmount(raw: string) {
  const normalized = raw.trim().replace(/\s/g, "").replace(/\./g, "").replace(",", ".");
  const amount = Number(normalized);
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
}
function displayAmount(value: number) {
  return value.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function money(value: number, currency: string) {
  return new Intl.NumberFormat("es-AR", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
}

export function PaymentPanel({ accounts, buttonLabel, month, requestId, row, today }: {
  accounts: Account[];
  buttonLabel?: string;
  month: string;
  requestId: string;
  row: Row;
  today: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(payObligationAction, initialObligationPaymentState);
  const saved = state.values;
  const [date, setDate] = useState(saved?.date ?? today);
  const [earlyConfirmed, setEarlyConfirmed] = useState(saved?.earlyPaymentConfirmed ?? false);
  const isEcheq = row.source === "echeq";
  const projected = ["impuesto", "servicio", "manual"].includes(row.source);
  const kind = row.source === "compra" ? "supplier" : isEcheq ? "echeq" : projected ? "projected" : "cost";
  const initialAmount = saved?.amount ?? displayAmount(row.balance ?? 0);
  const [amount, setAmount] = useState(initialAmount);
  const amountCents = isEcheq ? Math.round((row.balance ?? 0) * 100) : parseAmount(amount);
  const residual = Math.max(0, Math.round((row.balance ?? 0) * 100) - amountCents);
  const eligibleAccounts = isEcheq
    ? accounts.filter((account) => account.id === row.accountId)
    : accounts.filter((account) => account.currency === row.currency);
  const earlySalaryPayment = (kind === "cost" || kind === "echeq") && row.salaryPeriod && date && date < lastDayOfMonth(row.salaryPeriod);
  const selectedAccount = saved?.accountId ?? (isEcheq ? row.accountId ?? "" : eligibleAccounts[0]?.id ?? "");

  return <>
    <button className="h-10 w-full rounded-lg bg-[color:var(--accent)] px-4 text-sm font-black text-white" onClick={() => setOpen(true)} type="button">
      {buttonLabel ?? (isEcheq ? "Confirmar débito" : "Pagar")}
    </button>
    <AdministrationActionPanel
      description={`${row.beneficiary} · pendiente ${row.balance === null ? "sin confirmar" : money(row.balance, row.currency ?? "ARS")}`}
      onClose={() => setOpen(false)}
      open={open}
      title={isEcheq ? "Confirmar débito del E-cheq" : "Registrar pago"}
    >
    <form action={action} className="grid gap-3" key={state.confirmationToken ?? "payment"}>
      <input name="kind" type="hidden" value={kind} />
      {projected ? <input name="source" type="hidden" value={row.source} /> : null}
      <input name="obligationId" type="hidden" value={row.id} />
      <input name="requestId" type="hidden" value={saved?.requestId ?? requestId} />
      <input name="month" type="hidden" value={month} />
      <input name="expectedPaidCents" type="hidden" value={String(Math.round(row.paid * 100))} />
      <h4 className="font-black">{isEcheq ? "Débito real del E-cheq" : "Pago parcial o total"}</h4>
      <p className="text-xs text-[color:var(--muted)]">Pendiente actual: {row.balance === null ? "Importe sin confirmar" : money(row.balance, row.currency ?? "ARS")}</p>
      {isEcheq ? <>
        <input name="amount" type="hidden" value={displayAmount(row.balance ?? 0)} />
        <input name="accountId" type="hidden" value={selectedAccount} />
        {row.correctionId ? <input name="correctionId" type="hidden" value={row.correctionId} /> : null}
        <p className="rounded-lg bg-[color:var(--background)] p-3 text-sm">Se debitará el importe completo de {eligibleAccounts[0]?.name ?? "la cuenta de emisión"}. Programarlo no disminuye caja; esta acción confirma el débito.</p>
      </> : <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-bold">Importe
          <input className="h-10 rounded-lg border border-[color:var(--border)] px-3" inputMode="decimal" max={row.balance ?? undefined} name="amount" onChange={(event) => setAmount(event.currentTarget.value)} required value={amount} />
        </label>
        <label className="grid gap-1 text-sm font-bold">Cuenta de salida
          <select className="h-10 rounded-lg border border-[color:var(--border)] px-3" defaultValue={selectedAccount} name="accountId" required>
            {eligibleAccounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}
          </select>
        </label>
      </div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-bold">{isEcheq ? "Fecha de débito" : "Fecha de pago"}
          <input className="h-10 rounded-lg border border-[color:var(--border)] px-3" max={today} min={`${month}-01`} name="date" onChange={(event) => {
            setDate(event.currentTarget.value);
            setEarlyConfirmed(false);
          }} required type="date" value={date} />
        </label>
        {!isEcheq ? <label className="grid gap-1 text-sm font-bold">Referencia o detalle
          <input className="h-10 rounded-lg border border-[color:var(--border)] px-3" defaultValue={saved?.reference ?? ""} maxLength={240} name="reference" placeholder="Opcional" />
        </label> : null}
      </div>
      {earlySalaryPayment ? <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
        <input checked={earlyConfirmed} className="mt-1" name="earlyPaymentConfirmed" onChange={(event) => setEarlyConfirmed(event.currentTarget.checked)} required type="checkbox" />
        Confirmo el pago anticipado del período salarial {row.salaryPeriod}.
      </label> : null}
      <p className="rounded-lg bg-[color:var(--background)] p-3 text-sm"><strong>Saldo restante:</strong> {money(residual / 100, row.currency ?? "ARS")}</p>
      <div className="sticky bottom-0 -mx-4 -mb-4 grid gap-3 border-t border-slate-200 bg-white px-4 py-4 sm:-mx-6 sm:-mb-6 sm:px-6">
        {state.status === "confirm-negative" ? <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><input name="allowNegativeConfirmed" required type="checkbox" />Confirmo que la cuenta puede quedar con saldo negativo.</label> : null}
        <PaymentFeedback state={state} />
        <div className="flex justify-end gap-2">
          <button className="h-10 rounded-lg border border-[color:var(--border)] px-4 text-sm font-black" onClick={() => setOpen(false)} type="button">Cancelar</button>
          <button className="h-10 rounded-lg bg-[color:var(--accent)] px-4 text-sm font-black text-white disabled:opacity-50" disabled={pending || row.balance === null || amountCents <= 0 || amountCents > Math.round((row.balance ?? 0) * 100) || !selectedAccount} type="submit">{pending ? "Registrando…" : state.status === "confirm-negative" ? "Confirmar saldo negativo y pagar" : isEcheq ? "Confirmar débito" : "Registrar pago"}</button>
        </div>
      </div>
    </form>
    </AdministrationActionPanel>
  </>;
}
