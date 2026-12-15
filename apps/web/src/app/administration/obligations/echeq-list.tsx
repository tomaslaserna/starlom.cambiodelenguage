"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { Button, Card, CardContent, CardHeader, CardTitle, StatusBadge, type StatusBadgeTone } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/format";
import type { OutgoingEcheq } from "@/lib/outgoing-echeqs-read";
import { AdministrationActionPanel } from "../administration-action-panel";
import { correctEcheqDebitAction, reverseOutgoingEcheqAction } from "./actions";
import type { EcheqActionState } from "./echeq-panel";
import { PaymentFeedback } from "./payment-feedback";
import { PaymentPanel } from "./payment-panel";

const statuses: Record<OutgoingEcheq["status"], { label: string; tone: StatusBadgeTone }> = {
  issued: { label: "Emitido", tone: "accent" },
  accepted: { label: "Aceptado", tone: "warning" },
  cleared: { label: "Debitado", tone: "success" },
  returned: { label: "Rechazado", tone: "danger" },
  cancelled: { label: "Cancelado", tone: "neutral" },
};
const fieldStyle = "min-w-0 rounded-lg border border-[color:var(--border)] bg-[color:var(--panel)] px-3 py-2 text-sm";
const linkStyle = "font-semibold text-[color:var(--accent)] hover:underline";
const initialState: EcheqActionState = { status: "idle", message: "" };

export function EcheqList({
  canDebit = false, canReverse = false, canWriteSalaries = false, instruments, month,
  requestIds = {}, sectionId = "echeqs", selectedId, title = "E-cheqs emitidos", today,
}: {
  canDebit?: boolean;
  canReverse?: boolean;
  canWriteSalaries?: boolean;
  instruments: OutgoingEcheq[];
  month: string;
  requestIds?: Record<string, string>;
  sectionId?: string;
  selectedId?: string;
  title?: string;
  today: string;
}) {
  const filterId = useId();
  const [statusFilter, setStatusFilter] = useState("");
  const selectedInstrument = useRef<HTMLElement>(null);
  const filtered = instruments.filter((instrument) =>
    instrument.id === selectedId || !statusFilter || instrument.status === statusFilter,
  );
  useEffect(() => {
    selectedInstrument.current?.focus({ preventScroll: true });
    selectedInstrument.current?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  return <Card id={sectionId} className="scroll-mt-6">
    <CardHeader>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <CardTitle>{title}</CardTitle>
        <label className="grid gap-1 text-xs font-bold" htmlFor={filterId}>Filtrar por estado
          <select className={fieldStyle} id={filterId} onChange={(event) => setStatusFilter(event.currentTarget.value)} value={statusFilter}>
            <option value="">Todos los estados</option>
            {Object.entries(statuses).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
    </CardHeader>
    <CardContent aria-label={title} className="grid max-h-[32rem] gap-3 overflow-y-auto overscroll-contain" tabIndex={0}>
      {filtered.length === 0 ? <p className="text-sm text-[color:var(--muted)]">{statusFilter ? "No hay E-cheqs con este estado." : "No hay E-cheqs registrados."}</p> : filtered.map((instrument) => {
        const {
          accountId, accountName, allocations, amount, bankName, beneficiary, clearedOn, currency, dueDate, id,
          number, salaryPeriod, sourceObligationId, status, supplierId, supplierName,
        } = instrument;
        const active = status === "issued" || status === "accepted";
        const requestId = requestIds[id];
        const showDebit = active && canDebit && (!salaryPeriod || canWriteSalaries) && requestId;
        const showReverse = active && canReverse && (supplierId || sourceObligationId) && (!salaryPeriod || canWriteSalaries) && requestId;
        const showCorrection = status === "cleared" && instrument.debitId && canDebit && (!salaryPeriod || canWriteSalaries) && requestId;
        const statusInfo = statuses[status];
        const selected = selectedId === id;

        return <article
          aria-current={selected || undefined}
          className={`grid min-w-0 scroll-mt-6 gap-3 rounded-xl border px-4 py-3 ${selected ? "border-[color:var(--accent)]" : "border-[color:var(--border)]"}`}
          id={`${sectionId === "echeqs" ? "echeq" : sectionId}-${id}`}
          key={id}
          ref={selected ? selectedInstrument : undefined}
          tabIndex={selected ? -1 : undefined}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="break-words font-black">E-cheq {number}</h3>
              <p className="break-words text-sm text-[color:var(--muted)]">{beneficiary}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <strong className="tabular-nums">{formatCurrency(amount, currency)}</strong>
              <StatusBadge tone={statusInfo.tone}>{statusInfo.label}</StatusBadge>
            </div>
          </div>
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
            {supplierId ? <div><dt className="text-xs text-[color:var(--muted)]">Proveedor</dt><dd className="break-words"><a className={linkStyle} href={`/suppliers/${encodeURIComponent(supplierId)}`}>{supplierName ?? beneficiary}</a></dd></div> : null}
            <div><dt className="text-xs text-[color:var(--muted)]">Cuenta emisora</dt><dd className="break-words font-semibold">{accountName}{bankName && bankName !== accountName ? ` · ${bankName}` : ""}</dd></div>
            <div><dt className="text-xs text-[color:var(--muted)]">Débito previsto</dt><dd className="font-semibold">{formatDate(dueDate)}</dd></div>
            {clearedOn ? <div><dt className="text-xs text-[color:var(--muted)]">Débito registrado</dt><dd className="font-semibold">{formatDate(clearedOn)}</dd></div> : null}
          </dl>
          {allocations.length ? <div>
            <h4 className="mb-1 text-xs font-bold">Compras imputadas</h4>
            <ul className="flex flex-wrap gap-2">
              {allocations.map(({ purchaseId, amount }) => <li className="rounded-lg bg-[color:var(--background)] px-2 py-1 text-xs" key={purchaseId}>
                <a className={linkStyle} href={`/purchases?q=${encodeURIComponent(purchaseId)}`}>OC-{purchaseId.slice(0, 8).toUpperCase()}</a> · {formatCurrency(amount, currency)}
              </li>)}
            </ul>
          </div> : null}
          {sourceObligationId ? <a className={`${linkStyle} text-sm`} href={`/administration/obligations?month=${month}#obligation-${encodeURIComponent(sourceObligationId)}`}>Ver obligación de origen</a> : null}
          {showCorrection ? <CorrectionPanel instrument={instrument} requestId={requestId} today={today} /> : null}
          {showDebit || showReverse ? <div className="flex flex-wrap gap-2">
            {showDebit ? <div><PaymentPanel
              accounts={[{ id: accountId, name: accountName, currency }]}
              month={month}
              requestId={requestId}
              row={{ id, source: "echeq", beneficiary, balance: amount, paid: 0, accountId, currency, salaryPeriod: salaryPeriod ?? null, correctionId: instrument.correctionId }}
              today={today}
            /></div> : null}
            {showReverse ? <ReversalPanel instrument={instrument} requestId={requestId} /> : null}
          </div> : null}
        </article>;
      })}
    </CardContent>
  </Card>;
}

function CorrectionPanel({ instrument, requestId, today }: { instrument: OutgoingEcheq; requestId: string; today: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(correctEcheqDebitAction, initialState);
  return <>
    <Button onClick={() => setOpen(true)} type="button" variant="secondary">Corregir débito</Button>
    <AdministrationActionPanel description={`E-cheq ${instrument.number} · ${instrument.accountName}`} onClose={() => { if (!pending) setOpen(false); }} open={open} title="Corregir débito bancario">
      <form action={action} className="grid gap-3">
        <input name="echeqId" type="hidden" value={instrument.id} />
        <input name="movementId" type="hidden" value={instrument.debitId ?? ""} />
        <input name="requestId" type="hidden" value={requestId} />
        <p className="text-sm">Se acreditarán {formatCurrency(instrument.amount, instrument.currency)} en la cuenta original. El E-cheq quedará pendiente de débito y conservará las imputaciones.</p>
        <label className="grid gap-1 text-sm font-bold">Fecha de corrección
          <input type="date" required name="date" className={fieldStyle} defaultValue={today} min={instrument.clearedOn ?? undefined} max={today} />
        </label>
        <label className="grid gap-1 text-sm font-bold">Motivo
          <textarea className={fieldStyle} maxLength={1000} minLength={5} name="reason" required rows={3} />
        </label>
        <PaymentFeedback state={state} />
        <Button disabled={pending || state.status === "success"} type="submit">Confirmar corrección</Button>
      </form>
    </AdministrationActionPanel>
  </>;
}

function ReversalPanel({ instrument, requestId }: { instrument: OutgoingEcheq; requestId: string }) {
  const [open, setOpen] = useState(false);
  const [draftRequestId] = useState(requestId);
  const [state, action, pending] = useActionState(reverseOutgoingEcheqAction, initialState);
  const [status, setStatus] = useState<"returned" | "cancelled">("returned");
  const [reason, setReason] = useState("");
  const close = () => { if (!pending) setOpen(false); };

  return <>
    <Button onClick={() => setOpen(true)} type="button" variant="secondary">Rechazar o cancelar</Button>
    <AdministrationActionPanel
      description={`E-cheq ${instrument.number} · ${instrument.beneficiary}`}
      onClose={close}
      open={open}
      title="Revertir E-cheq"
    >
      <form action={action} className="grid gap-3">
        <input name="echeqId" type="hidden" value={instrument.id} />
        <input name="requestId" type="hidden" value={draftRequestId} />
        <input name="source" type="hidden" value={instrument.sourceObligationId ? "cost_obligation" : "supplier"} />
        <p className="text-sm">{instrument.sourceObligationId ? "La reversión reabre el saldo de la obligación original." : "La reversión restituye las imputaciones a las compras del proveedor."}</p>
        <label className="grid gap-1 text-sm font-bold">Acción
          <select className={fieldStyle} disabled={pending} name="status" onChange={(event) => setStatus(event.currentTarget.value === "cancelled" ? "cancelled" : "returned")} value={status}>
            <option value="returned">Registrar rechazo</option>
            <option value="cancelled">Cancelar E-cheq</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm font-bold">Motivo
          <textarea className={fieldStyle} disabled={pending} maxLength={1000} minLength={5} name="reason" onChange={(event) => setReason(event.currentTarget.value)} required rows={3} value={reason} />
        </label>
        <PaymentFeedback state={state} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={pending} onClick={close} type="button" variant="secondary">Cerrar</Button>
          <Button disabled={pending || state.status === "success"} type="submit">{pending ? "Revirtiendo…" : status === "returned" ? "Confirmar rechazo" : "Confirmar cancelación"}</Button>
        </div>
      </form>
    </AdministrationActionPanel>
  </>;
}
