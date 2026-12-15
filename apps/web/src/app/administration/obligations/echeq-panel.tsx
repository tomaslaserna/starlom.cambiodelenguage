"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui";
import { formatCurrency } from "@/lib/format";
import type { SupplierEcheqAllocation } from "@/lib/supplier-echeqs";
import { AdministrationActionPanel } from "../administration-action-panel";
import { issueObligationEcheqAction, issueSupplierEcheqAction, proposeSupplierEcheqAllocationsAction } from "./actions";
import { PaymentFeedback } from "./payment-feedback";

export type EcheqActionState = {
  status: "idle" | "error" | "success";
  message: string;
};
export type EcheqProposalState = EcheqActionState & {
  allocations?: SupplierEcheqAllocation[];
  amountCents?: number;
  reviewId?: string;
};

const initialState: EcheqActionState = { status: "idle", message: "" };
const fieldStyle = "min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2";
const labelStyle = "grid gap-1 text-sm font-bold";
const centsFormatter = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function parseAllocationCents(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const normalized = trimmed.includes(",") ? trimmed.replace(/\./g, "").replace(",", ".") : trimmed;
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return NaN;
  const [whole, fraction = ""] = normalized.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : NaN;
}

type PanelProps = {
  supplierId: string;
  supplierName: string;
  today: string;
  requestId: string;
  accounts: { id: string; name: string; currency: string; accountType: string; institution?: string }[];
};

export function ObligationEcheqPanel({ accounts, balance, beneficiary, currency, obligationId, paid, requestId, today }: {
  accounts: { id: string; name: string }[]; balance: number; beneficiary: string; currency: string;
  obligationId: string; paid: number; requestId: string; today: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(issueObligationEcheqAction, initialState);
  const close = () => { if (!pending) setOpen(false); };
  return <div className="lg:col-start-2 lg:w-80">
    <Button disabled={!accounts.length} onClick={() => setOpen(true)} type="button" variant="secondary">Pagar con E-cheq</Button>
    {!accounts.length ? <p className="text-xs">Necesitás una cuenta bancaria activa en {currency}.</p> : null}
    <AdministrationActionPanel description={beneficiary} open={open} onClose={close} title="Emitir E-cheq">
      <form action={action} className="grid gap-3" key={String(open)}>
        <input name="obligationId" type="hidden" value={obligationId} />
        <input name="requestId" type="hidden" value={requestId} />
        <input name="expectedBalanceCents" type="hidden" value={Math.round(balance * 100)} />
        <input name="expectedPaidCents" type="hidden" value={Math.round(paid * 100)} />
        <label className={labelStyle}>Beneficiario<input className={fieldStyle} name="beneficiary" required maxLength={150} defaultValue={beneficiary} /></label>
        <label className={labelStyle}>Cuenta emisora<select className={fieldStyle} name="accountId" required>
          {accounts.map(a => <option key={a.id} value={a.id}>{a.name} · {currency}</option>)}
        </select></label>
        <label className={labelStyle}>Número<input className={fieldStyle} name="chequeNumber" pattern="[0-9]{1,20}" required inputMode="numeric" /></label>
        <label className={labelStyle}>Fecha de débito<input className={fieldStyle} name="dueDate" type="date" required defaultValue={today} /></label>
        <label className="text-sm"><input type="checkbox" required name="confirmed" /> Confirmo la emisión por el saldo de {formatCurrency(balance, currency)}. El banco se debitará al confirmar el débito.</label>
        <PaymentFeedback state={state} />
        <Button disabled={pending || state.status === "success"} type="submit">Confirmar emisión</Button>
      </form>
    </AdministrationActionPanel>
  </div>;
}

export function EcheqPanel(props: PanelProps) {
  const [open, setOpen] = useState(false);
  const [requestId, setRequestId] = useState(props.requestId);
  return <>
    <Button onClick={() => setOpen(true)} type="button">Pagar con E-cheq</Button>
    <IssueDialog {...props} key={requestId + String(open)} open={open} requestId={requestId} onClose={(issued) => {
      setOpen(false);
      if (issued) setRequestId(crypto.randomUUID());
    }} />
  </>;
}

function IssueDialog({ accounts, open, onClose, requestId, supplierId, supplierName, today }: PanelProps & {
  open: boolean;
  onClose: (issued: boolean) => void;
}) {
  const [proposal, propose, proposing] = useActionState<EcheqProposalState, FormData>(proposeSupplierEcheqAllocationsAction, initialState);
  const [state, issue, issuing] = useActionState(issueSupplierEcheqAction, initialState);
  const [amount, setAmount] = useState("");
  const [submittedAmount, setSubmittedAmount] = useState("");
  const [submittedReview, setSubmittedReview] = useState<string>();
  const eligible = accounts.filter((account) => account.accountType === "bank" && account.currency === "ARS");
  const issued = state.status === "success";
  const close = () => { if (!issuing && !proposing) onClose(issued); };
  return <AdministrationActionPanel description={supplierName} onClose={close} open={open} title="Pagar con E-cheq">
    {eligible.length === 0 ? <p className="text-sm" role="status">Se necesita una cuenta bancaria activa en ARS para emitir un E-cheq.</p> : <div className="grid gap-4">
      <form action={propose} className="flex flex-wrap items-end gap-3" onSubmit={() => setSubmittedAmount(amount)}>
        <input name="supplierId" type="hidden" value={supplierId} />
        <label className={`${labelStyle} min-w-0 grow`}>Importe del E-cheq (ARS)
          <input className={fieldStyle} disabled={issuing || proposing || issued} inputMode="decimal" name="amount" onChange={(event) => setAmount(event.currentTarget.value)} required value={amount} />
        </label>
        <Button disabled={issuing || proposing || issued} type="submit" variant="secondary">{proposing ? "Calculando…" : "Proponer imputaciones"}</Button>
      </form>
      {!proposing && submittedAmount === amount ? <>
        <PaymentFeedback state={proposal} />
        {proposal.allocations && proposal.amountCents !== undefined ? <AllocationReview
          accounts={eligible}
          action={issue}
          amountCents={proposal.amountCents}
          allocations={proposal.allocations}
          key={proposal.reviewId}
          onClose={close}
          onSubmit={() => setSubmittedReview(proposal.reviewId)}
          pending={issuing}
          requestId={requestId}
          state={submittedReview === proposal.reviewId && !issuing ? state : initialState}
          supplierId={supplierId}
          today={today}
        /> : null}
      </> : null}
    </div>}
  </AdministrationActionPanel>;
}

function AllocationReview({ accounts, action, allocations, amountCents, onClose, onSubmit, pending, requestId, state, supplierId, today }: Omit<PanelProps, "supplierName"> & {
  action: (formData: FormData) => void;
  allocations: SupplierEcheqAllocation[];
  amountCents: number;
  onClose: () => void;
  onSubmit: () => void;
  pending: boolean;
  state: EcheqActionState;
}) {
  const [amounts, setAmounts] = useState(() => Object.fromEntries(allocations.map((row) => [
    row.purchaseId, row.amountCents ? centsFormatter.format(row.amountCents / 100) : "",
  ])));
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [chequeNumber, setChequeNumber] = useState("");
  const [dueDate, setDueDate] = useState(today);
  const [confirmed, setConfirmed] = useState(false);
  const selected = allocations.map((row) => ({ ...row, amountCents: parseAllocationCents(amounts[row.purchaseId] ?? "") }));
  const total = selected.reduce((sum, row) => sum + row.amountCents, 0);
  const invalid = selected.some((row) => !Number.isSafeInteger(row.amountCents) || row.amountCents > row.expectedOpenCents);
  const issued = state.status === "success";
  const disabled = pending || issued;
  const edit = (purchaseId: string, value: string) => {
    setAmounts((current) => ({ ...current, [purchaseId]: value }));
    setConfirmed(false);
  };

  return <form action={action} className="grid gap-4" onSubmit={onSubmit}>
    <input name="supplierId" type="hidden" value={supplierId} />
    <input name="requestId" type="hidden" value={requestId} />
    <input name="amount" type="hidden" value={centsFormatter.format(amountCents / 100)} />
    <input name="allocations" type="hidden" value={JSON.stringify(selected.filter((row) => row.amountCents > 0))} />

    <fieldset className="grid min-w-0 gap-3 sm:grid-cols-3" disabled={disabled}>
      <label className={labelStyle}>Cuenta emisora
        <select className={fieldStyle} name="accountId" onChange={(event) => { setAccountId(event.currentTarget.value); setConfirmed(false); }} required value={accountId}>
          {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}{account.institution && account.institution !== account.name ? ` · ${account.institution}` : ""}</option>)}
        </select>
      </label>
      <label className={labelStyle}>Número de E-cheq
        <input className={fieldStyle} inputMode="numeric" maxLength={20} name="chequeNumber" onChange={(event) => { setChequeNumber(event.currentTarget.value); setConfirmed(false); }} pattern="[0-9]{1,20}" required value={chequeNumber} />
      </label>
      <label className={labelStyle}>Fecha de débito
        <input className={fieldStyle} name="dueDate" onChange={(event) => { setDueDate(event.currentTarget.value); setConfirmed(false); }} required type="date" value={dueDate} />
      </label>
    </fieldset>

    <fieldset className="grid min-w-0 gap-2" disabled={disabled}>
      <legend className="mb-2 font-black">Imputaciones a compras</legend>
      <p className="text-sm text-slate-600">La propuesta empieza por las compras más antiguas. Podés ajustar cuánto imputar a cada compra.</p>
      {selected.map(({ purchaseId, expectedOpenCents, amountCents: applied }) => {
        const number = `OC-${purchaseId.slice(0, 8).toUpperCase()}`;
        return <div className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,12rem)] sm:items-center" key={purchaseId}>
          <div>
            <a className="text-sm font-bold underline" href={`/purchases?q=${encodeURIComponent(purchaseId)}`}>{number}</a>
            <p className="text-xs text-slate-600">Pendiente {formatCurrency(expectedOpenCents / 100)}</p>
          </div>
          <input aria-invalid={!Number.isFinite(applied) || applied > expectedOpenCents} aria-label={`Imputación ${number}`} className={`${fieldStyle} w-full text-right tabular-nums aria-invalid:border-red-500`} inputMode="decimal" onChange={(event) => edit(purchaseId, event.currentTarget.value)} value={amounts[purchaseId]} />
        </div>;
      })}
    </fieldset>
    <div className="grid gap-2 rounded-lg bg-slate-50 p-3 text-sm" aria-live="polite">
      <div className="flex flex-wrap justify-between gap-2"><span>Total imputado <strong>{Number.isFinite(total) ? formatCurrency(total / 100) : "—"}</strong></span><span>Importe del E-cheq <strong>{formatCurrency(amountCents / 100)}</strong></span></div>
      {invalid ? <p className="text-red-800">Ingresá importes válidos que no superen el pendiente de cada compra.</p> : total !== amountCents ? <p className="text-red-800">El total imputado debe coincidir con el importe del E-cheq.</p> : null}
    </div>
    <PaymentFeedback state={state} />
    {issued ? <div className="flex justify-end"><Button onClick={onClose} type="button">Cerrar</Button></div> : <>
      <label className="flex items-start gap-2 rounded-lg border border-slate-200 p-3 text-sm">
        <input checked={confirmed} className="mt-1" disabled={pending} name="confirmed" onChange={(event) => setConfirmed(event.currentTarget.checked)} required type="checkbox" />
        Confirmo la emisión y estas imputaciones. El egreso se registra cuando el banco debite el E-cheq.
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        <Button disabled={pending} onClick={onClose} type="button" variant="secondary">Cancelar</Button>
        <Button disabled={pending || invalid || total !== amountCents || !confirmed} type="submit">{pending ? "Emitiendo…" : "Confirmar emisión"}</Button>
      </div>
    </>}
  </form>;
}
