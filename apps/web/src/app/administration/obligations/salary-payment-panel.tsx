"use client";

import { useActionState, useState } from "react";
import { lastDayOfMonth } from "@/lib/month-range";
import { AdministrationActionPanel } from "../administration-action-panel";
import { confirmSalaryAction } from "./actions";
import { PaymentFeedback } from "./payment-feedback";
import { initialSalaryConfirmationState } from "./state";

type Intent = "confirm" | "pay";
type Account = { id: string; name: string; currency: string };
type SalaryPaymentProps = {
  accounts: Account[];
  baseAmount: number;
  beneficiary: string;
  canPay: boolean;
  period: string;
  periodLabel: string;
  paidAmount?: number;
  requestId: string;
  salaryCostId: string;
  today: string;
  payOnly?: boolean;
};

const labels = { confirm: "Confirmar como obligación", pay: "Confirmar y pagar" };
const primary = "min-h-10 rounded-lg bg-[color:var(--accent)] px-4 py-2 text-sm font-black text-white disabled:opacity-50";
const secondary = "min-h-10 rounded-lg border border-[color:var(--border)] px-4 py-2 text-sm font-black";
const field = "min-h-10 w-full min-w-0 rounded-lg border border-[color:var(--border)] px-3";

export function salaryConfirmationDefaults(baseAmount: number, paidAmount = 0) {
  return {
    amount: Math.max(0, baseAmount - paidAmount).toFixed(2).replace(".", ","),
    note: paidAmount > 0 ? "Saldo luego de adelantos conciliados" : "",
  };
}

export function SalaryPaymentPanel(props: SalaryPaymentProps) {
  const [open, setOpen] = useState(false);
  const [intent, setIntent] = useState<Intent>(props.canPay ? "pay" : "confirm");
  function show(nextIntent: Intent) {
    setIntent(nextIntent);
    setOpen(true);
  }

  return <>
    <div className="grid gap-2">
      {props.canPay ? <button className={primary} onClick={() => show("pay")} type="button">{props.payOnly ? "Pagar sueldo" : labels.pay}</button> : null}
      {props.payOnly ? null : <button className={secondary} onClick={() => show("confirm")} type="button">{labels.confirm}</button>}
    </div>
    <AdministrationActionPanel
      description={`${props.beneficiary} · ${props.periodLabel}`}
      onClose={() => setOpen(false)}
      open={open}
      title={labels[intent]}
    >
      <SalaryConfirmationForm key={intent} {...props} intent={intent} onClose={() => setOpen(false)} />
    </AdministrationActionPanel>
  </>;
}

function SalaryConfirmationForm({
  accounts, baseAmount, intent, onClose, paidAmount = 0, period, periodLabel, requestId, salaryCostId, today,
}: SalaryPaymentProps & { intent: Intent; onClose: () => void }) {
  const [state, action, pending] = useActionState(confirmSalaryAction, initialSalaryConfirmationState);
  const defaults = salaryConfirmationDefaults(baseAmount, paidAmount);
  const [amount, setAmount] = useState(defaults.amount);
  const [note, setNote] = useState(defaults.note);
  const [paymentAmount, setPaymentAmount] = useState<string | null>(null);
  const [date, setDate] = useState(today);
  const [earlyConfirmed, setEarlyConfirmed] = useState(false);
  const [reference, setReference] = useState("");
  const eligibleAccounts = accounts.filter((account) => account.currency === "ARS");
  const [accountId, setAccountId] = useState(eligibleAccounts[0]?.id ?? "");
  const paying = intent === "pay";
  const earlyPayment = paying && date !== "" && date < lastDayOfMonth(period);
  const overdraft = state.status === "confirm-negative";
  const complete = state.status === "success";
  const baseLabel = baseAmount.toLocaleString("es-AR", { currency: "ARS", style: "currency" });

  return <form action={action} className="grid gap-4">
    <input name="intent" type="hidden" value={intent} />
    <input name="salaryCostId" type="hidden" value={salaryCostId} />
    <input name="period" type="hidden" value={period} />
    <input name="workspaceMonth" type="hidden" value={today.slice(0, 7)} />
    <input name="requestId" type="hidden" value={requestId} />
    <input name="expectedBaseCents" type="hidden" value={Math.round(baseAmount * 100)} />
    <div>
      <p className="text-sm font-bold">Período salarial <span className="font-normal">{periodLabel}</span></p>
      <p className="text-sm text-slate-600">Sueldo base estimado {baseLabel}</p>
    </div>
    <label className="grid gap-1 text-sm font-bold">Importe a confirmar
      <input className={field} name="amount" inputMode="decimal" onChange={(event) => setAmount(event.currentTarget.value)} required value={amount} />
    </label>
    <label className="grid gap-1 text-sm font-bold">Nota de liquidación
      <textarea className={`${field} py-2`} maxLength={1000} name="note" onChange={(event) => setNote(event.currentTarget.value)} placeholder="Obligatoria si el importe difiere del sueldo base" rows={2} value={note} />
    </label>
    {paying ? <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-bold">Importe de este pago
          <input className={field} name="paymentAmount" inputMode="decimal" onChange={(event) => setPaymentAmount(event.currentTarget.value)} required value={paymentAmount ?? amount} />
        </label>
        <label className="grid gap-1 text-sm font-bold">Cuenta de salida
          <select className={field} name="accountId" onChange={(event) => setAccountId(event.currentTarget.value)} required value={accountId}>
            {eligibleAccounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}
          </select>
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-bold">Fecha de pago
          <input className={field} max={today} min={`${period}-01`} name="date" onChange={(event) => {
            setDate(event.currentTarget.value);
            setEarlyConfirmed(false);
          }} required type="date" value={date} />
        </label>
        <label className="grid gap-1 text-sm font-bold">Referencia
          <input className={field} maxLength={240} name="reference" onChange={(event) => setReference(event.currentTarget.value)} placeholder="Opcional" value={reference} />
        </label>
      </div>
      {!eligibleAccounts.length ? <p className="text-sm text-amber-900">Necesitás una cuenta activa en pesos para pagar.</p> : null}
      {earlyPayment ? <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
        <input checked={earlyConfirmed} className="mt-1" name="earlyPaymentConfirmed" onChange={(event) => setEarlyConfirmed(event.currentTarget.checked)} required type="checkbox" />
        Confirmo el pago anticipado del período {periodLabel}.
      </label> : null}
    </> : null}
    <div className="sticky bottom-0 -mx-4 -mb-4 grid gap-3 border-t border-slate-200 bg-white px-4 py-4 sm:-mx-6 sm:-mb-6 sm:px-6">
      {overdraft ? <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
        <input className="mt-1" name="allowNegativeConfirmed" required type="checkbox" />
        Confirmo que la cuenta puede quedar con saldo negativo.
      </label> : null}
      <PaymentFeedback state={{ status: state.status, message: state.message }} />
      <div className="flex flex-wrap justify-end gap-2">
        <button className={secondary} onClick={onClose} type="button">{complete ? "Cerrar" : "Cancelar"}</button>
        {complete ? null : <button className={primary} disabled={pending || (paying && !accountId)} type="submit">
          {pending ? "Registrando…" : overdraft ? "Confirmar saldo negativo y pagar" : labels[intent]}
        </button>}
      </div>
    </div>
  </form>;
}
