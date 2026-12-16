"use client";

import Link from "next/link";
import { useActionState, useId, useState, type ReactNode } from "react";
import {
  Button, DataTable, DataTableBody, DataTableCell, DataTableHead, DataTableHeader, DataTableRow,
  Field, Input, Select, Textarea,
} from "@/components/ui";
import type { ContractInstallmentRow, ContractRow } from "@/lib/administration-contracts";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import { PaymentPanel } from "../obligations/payment-panel";
import { activateContractAction, cancelContractAction, createContractAction, reviseContractAction, type ContractActionState } from "./actions";

type Fields = NonNullable<ContractActionState["fields"]>;
type Option = { id: string; name: string };
type Kind = ContractRow["kind"];
type Terms = Pick<ContractInstallmentRow, "amountCents" | "principalCents" | "interestCents">;
type RequestIds = { activate: string; revise: string; correct: string; cancel: string };

const treatments = { expense: "Gasto del período", debt_amortization: "Amortización de deuda", financial_only: "Compromiso financiero" };
const scheduleStatuses: Record<ContractInstallmentRow["status"], string> = {
  scheduled: "Programada", pending: "Pendiente", partially_paid: "Pago parcial", instrumented: "Con E-cheq",
  paid: "Pagada", cancelled: "Anulada", replaced: "Reemplazada",
};
const linkClass = "text-sm font-semibold text-[color:var(--accent)] hover:underline";
const panelClass = "grid min-w-0 scroll-mt-4 gap-5 rounded-2xl border border-[color:var(--border)] bg-[color:var(--panel)] p-4 sm:p-5";
const formDetailsClass = "rounded-xl border border-[color:var(--border)] p-3";
const summaryClass = "cursor-pointer text-sm font-semibold text-[color:var(--accent)]";

function ContractForm({ action, children, contractId, requestId, submit, createdContractHref }: {
  action: (previous: ContractActionState, form: FormData) => Promise<ContractActionState>;
  children: (props: { id: string; values: Fields }) => ReactNode;
  contractId?: string;
  requestId: string;
  submit: string;
  createdContractHref?: string;
}) {
  const id = useId();
  const [state, formAction, pending] = useActionState(action, {});
  return <form action={formAction} className="grid gap-4">
    <input name="requestId" type="hidden" value={state.requestId ?? requestId} />
    {contractId ? <input name="contractId" type="hidden" value={contractId} /> : null}
    <fieldset className="grid min-w-0 gap-3" disabled={pending} key={state.attempt}>
      {children({ id, values: state.fields ?? {} })}
    </fieldset>
    {state.error ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900" role="alert">{state.error}</p> : null}
    {state.message ? <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status">
      {state.message} {createdContractHref && state.contractId
        ? <Link className="font-semibold underline" href={`${createdContractHref}&contract=${state.contractId}#ficha-contrato`} prefetch={false}>Abrir ficha</Link>
        : null}
    </p> : null}
    <div><Button disabled={pending} type="submit">{pending ? "Guardando…" : submit}</Button></div>
  </form>;
}

function AmountFields({ id, values, loan, initial }: { id: string; values: Fields; loan: boolean; initial?: Terms }) {
  const defaultAmount = (cents?: number) => cents == null ? "" : (cents / 100).toFixed(2).replace(".", ",");
  return <>
    <Field htmlFor={`${id}-amount`} label="Importe fijo por cuota" required>
      <Input defaultValue={values.amount ?? defaultAmount(initial?.amountCents)} id={`${id}-amount`} inputMode="decimal" maxLength={18} name="amount" required />
    </Field>
    {loan ? <>
      <Field htmlFor={`${id}-principal`} label="Capital" required>
        <Input defaultValue={values.principal ?? defaultAmount(initial?.principalCents)} id={`${id}-principal`} inputMode="decimal" maxLength={18} name="principal" required />
      </Field>
      <Field htmlFor={`${id}-interest`} label="Interés" required>
        <Input defaultValue={values.interest ?? defaultAmount(initial?.interestCents)} id={`${id}-interest`} inputMode="decimal" maxLength={18} name="interest" required />
      </Field>
    </> : null}
  </>;
}

function CreateFields({ id, accounts, kinds, suppliers, today, values }: {
  id: string; accounts: (Option & { currency: string })[]; kinds: Record<Kind, string>; suppliers: Option[]; today: string; values: Fields;
}) {
  const [kind, setKind] = useState(values.kind || "rental");
  const [currency, setCurrency] = useState(values.currency || "ARS");
  const [treatment, setTreatment] = useState(values.treatment || "expense");
  const [counterparty, setCounterparty] = useState(values.counterparty ?? "");
  const [supplierId, setSupplierId] = useState(values.supplierId ?? "");
  const [accountId, setAccountId] = useState(values.plannedAccountId || "");
  const [installmentCount, setInstallmentCount] = useState(values.installmentCount ?? "");
  const [endDate, setEndDate] = useState(values.endDate ?? "");
  const loan = kind === "loan";
  return <>
    <Field htmlFor={`${id}-name`} label="Nombre o concepto" required>
      <Input autoComplete="off" defaultValue={values.name} id={`${id}-name`} maxLength={180} name="name" required />
    </Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field htmlFor={`${id}-kind`} label="Tipo" required>
        <Select id={`${id}-kind`} name="kind" onChange={(event) => setKind(event.target.value)} required value={kind}>
          {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </Field>
      <Field htmlFor={`${id}-status`} label="Estado">
        <Select defaultValue={values.status || "active"} id={`${id}-status`} name="status">
          <option value="active">Activo</option>
          <option value="draft">Borrador</option>
        </Select>
      </Field>
      <Field htmlFor={`${id}-counterparty`} label="Contraparte">
        <Input id={`${id}-counterparty`} maxLength={180} name="counterparty"
          onChange={(event) => setCounterparty(event.target.value)} value={counterparty} />
      </Field>
      {suppliers.length ? <Field htmlFor={`${id}-supplier`} label="Proveedor vinculado">
        <Select id={`${id}-supplier`} name="supplierId" value={supplierId} onChange={(event) => {
          const newId = event.target.value;
          const previousName = suppliers.find((supplier) => supplier.id === supplierId)?.name.slice(0, 180);
          const newName = suppliers.find((supplier) => supplier.id === newId)?.name.slice(0, 180) ?? "";
          if (!counterparty.trim() || counterparty === previousName) setCounterparty(newName);
          setSupplierId(newId);
        }}>
          <option value="">Sin proveedor</option>
          {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
        </Select>
      </Field> : null}
      <Field htmlFor={`${id}-start`} label="Fecha de inicio" required>
        <Input defaultValue={values.startDate ?? today} id={`${id}-start`} name="startDate" required type="date" />
      </Field>
      <Field htmlFor={`${id}-first-due`} label="Fecha de la primera cuota" required>
        <Input defaultValue={values.firstDueDate} id={`${id}-first-due`} name="firstDueDate" required type="date" />
      </Field>
      <Field htmlFor={`${id}-count`} label="Cantidad de cuotas" description="Completá la cantidad o la fecha final.">
        <Input id={`${id}-count`} max={1200} min={1} name="installmentCount"
          onChange={(event) => setInstallmentCount(event.target.value)} required={!endDate} type="number" value={installmentCount} />
      </Field>
      <Field htmlFor={`${id}-end`} label="Fecha final">
        <Input id={`${id}-end`} name="endDate" onChange={(event) => setEndDate(event.target.value)}
          required={!installmentCount} type="date" value={endDate} />
      </Field>
      <Field htmlFor={`${id}-due-day`} label="Día de vencimiento mensual" required>
        <Input defaultValue={values.dueDay} id={`${id}-due-day`} max={31} min={1} name="dueDay" required type="number" />
      </Field>
      <Field htmlFor={`${id}-next`} label="Próxima cuota impaga" description="Ingresá 1 si la primera cuota todavía está pendiente." required>
        <Input defaultValue={values.nextUnpaidNumber} id={`${id}-next`} max={1200} min={1} name="nextUnpaidNumber" required type="number" />
      </Field>
      <Field htmlFor={`${id}-currency`} label="Moneda" required>
        <Input autoCapitalize="characters" id={`${id}-currency`} maxLength={3} name="currency" pattern="[A-Za-z]{3}"
          onChange={(event) => { setCurrency(event.target.value.toUpperCase()); setAccountId(""); }} required value={currency} />
      </Field>
      <AmountFields id={id} loan={loan} values={values} />
      <Field htmlFor={`${id}-category`} label="Categoría de Resultados" required>
        <Input defaultValue={values.resultCategory} id={`${id}-category`} maxLength={150} name="resultCategory" required />
      </Field>
      <Field htmlFor={`${id}-treatment`} label="Tratamiento" required>
        <Select id={`${id}-treatment`} name="treatment" onChange={(event) => setTreatment(event.target.value)}
          required value={loan ? "debt_amortization" : treatment}>
          {Object.entries(treatments).map(([value, label]) => <option disabled={loan && value !== "debt_amortization"} key={value} value={value}>{label}</option>)}
        </Select>
      </Field>
      {accounts.length ? <Field htmlFor={`${id}-account`} label="Cuenta prevista">
        <Select id={`${id}-account`} name="plannedAccountId" onChange={(event) => setAccountId(event.target.value)} value={accountId}>
          <option value="">Sin cuenta prevista</option>
          {accounts.filter((account) => account.currency === currency).map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
        </Select>
      </Field> : null}
    </div>
    <Field htmlFor={`${id}-notes`} label="Notas" required>
      <Textarea defaultValue={values.notes} id={`${id}-notes`} maxLength={2000} name="notes" required rows={3}
        onChange={(event) => {
          const input = event.currentTarget;
          input.setCustomValidity(input.value && !input.value.trim() ? "Ingresá las notas del contrato." : "");
        }} />
    </Field>
  </>;
}

function PanelHeading({ title, closeHref, metadata }: { title: string; closeHref: string; metadata?: string }) {
  return <header className="flex flex-wrap items-start justify-between gap-3">
    <div className="min-w-0">
      <h2 className="break-words text-xl font-black" id="contract-panel-heading">{title}</h2>
      {metadata ? <p className="mt-1 text-sm text-[color:var(--muted)]">{metadata}</p> : null}
    </div>
    <Link className={linkClass} href={closeHref} prefetch={false}>Cerrar ficha</Link>
  </header>;
}

export function ContractCreateForm({ accounts, closeHref, contractHref, kinds, requestId, suppliers, today }: {
  accounts: (Option & { currency: string })[];
  closeHref: string;
  contractHref: string;
  kinds: Record<Kind, string>;
  requestId: string;
  suppliers: Option[];
  today: string;
}) {
  return <section aria-labelledby="contract-panel-heading" className={panelClass} id="ficha-contrato">
    <PanelHeading closeHref={closeHref} title="Nuevo contrato" />
    <ContractForm action={createContractAction} createdContractHref={contractHref} requestId={requestId} submit="Registrar contrato">
      {({ id, values }) => <CreateFields accounts={accounts} id={id} kinds={kinds} suppliers={suppliers} today={today} values={values} />}
    </ContractForm>
  </section>;
}

function RevisionFields({ id, values, installments, contract, correcting }: {
  id: string; values: Fields; installments: ContractInstallmentRow[]; contract: ContractRow; correcting: boolean;
}) {
  const [number, setNumber] = useState(values.effectiveInstallmentNumber || String(installments[0].number));
  const item = installments.find((entry) => String(entry.number) === number) ?? installments[0];
  const restoredAmounts = !values.effectiveInstallmentNumber || number === values.effectiveInstallmentNumber ? values : {};
  return <>
    <input name="currency" type="hidden" value={contract.currency} />
    {correcting ? <input name="correctionInstallmentId" type="hidden" value={item.installmentId ?? ""} /> : null}
    <Field htmlFor={`${id}-effective`} label={correcting ? "Cuota abierta a corregir" : "Rige desde la cuota"} required>
      <Select id={`${id}-effective`} name="effectiveInstallmentNumber" onChange={(event) => setNumber(event.target.value)} required value={number}>
        {installments.map((entry) => <option key={entry.number} value={entry.number}>Cuota {entry.number} · {formatDate(entry.dueDate)}</option>)}
      </Select>
    </Field>
    <div className="grid gap-3 sm:grid-cols-3" key={item.number}>
      <AmountFields id={id} initial={item} loan={contract.kind === "loan"} values={restoredAmounts} />
    </div>
    <ReasonField id={id} value={values.reason} />
  </>;
}

function ReasonField({ id, value }: { id: string; value?: string }) {
  return <Field htmlFor={`${id}-reason`} label="Motivo" required>
    <Textarea defaultValue={value} id={`${id}-reason`} maxLength={1000} name="reason" required rows={2} />
  </Field>;
}

function ContractEdits({ contract, requestIds, today }: { contract: ContractRow; requestIds: RequestIds; today: string }) {
  const lastGenerated = contract.schedule.findLast((item) => item.installmentId)?.number ?? 0;
  const future = contract.status === "active" ? contract.schedule.filter((item) => item.number > lastGenerated && item.dueDate > today) : [];
  const correctable = contract.status === "active" ? contract.schedule.filter((item) =>
    item.installmentId && (item.status === "pending" || item.status === "partially_paid")) : [];
  if (contract.status !== "active" && contract.status !== "draft") return null;
  return <div className="grid min-w-0 gap-2">
    {contract.status === "draft" ? <ContractForm action={activateContractAction} contractId={contract.id} requestId={requestIds.activate} submit="Activar contrato">
      {() => <label className="flex items-center gap-2 text-sm">
        <input name="nextUnpaidNumber" required type="checkbox" value={contract.nextUnpaidNumber} />
        Confirmo que la primera cuota impaga es la número {contract.nextUnpaidNumber} con vencimiento el {formatDate(contract.schedule[0].dueDate)}.
      </label>}
    </ContractForm> : null}
    {future.length ? <details className={formDetailsClass}>
      <summary className={summaryClass}>Cargar ajuste manual</summary>
      <div className="mt-3">
        <ContractForm action={reviseContractAction} contractId={contract.id} requestId={requestIds.revise} submit="Guardar ajuste">
          {({ id, values }) => <RevisionFields contract={contract} correcting={false} id={id} installments={future} values={values} />}
        </ContractForm>
      </div>
    </details> : null}
    {correctable.length ? <details className={formDetailsClass}>
      <summary className={summaryClass}>Corregir una cuota abierta</summary>
      <div className="mt-3">
        <ContractForm action={reviseContractAction} contractId={contract.id} requestId={requestIds.correct} submit="Guardar corrección">
          {({ id, values }) => <RevisionFields contract={contract} correcting id={id} installments={correctable} values={values} />}
        </ContractForm>
      </div>
    </details> : null}
    <details className={formDetailsClass}>
      <summary className={summaryClass}>Cancelar contrato</summary>
      <div className="mt-3 grid gap-3">
        <p className="text-sm text-[color:var(--muted)]">Se mantendrán las cuotas ya generadas. Dejarán de generarse cuotas nuevas.</p>
        <ContractForm action={cancelContractAction} contractId={contract.id} requestId={requestIds.cancel} submit="Confirmar cancelación">
          {({ id, values }) => <ReasonField id={id} value={values.reason} />}
        </ContractForm>
      </div>
    </details>
  </div>;
}

export function ContractPanel({ accounts, canPay, closeHref, contract, counterparty, month, next, paymentRequestIds, plannedAccount, requestIds, status, today, totals, type }: {
  accounts: { id: string; name: string; currency: string }[];
  canPay: boolean;
  closeHref: string;
  contract: ContractRow;
  counterparty: string;
  month: string;
  next?: ContractInstallmentRow;
  paymentRequestIds: Record<string, string>;
  plannedAccount?: string;
  requestIds: RequestIds | null;
  status: string;
  today: string;
  totals: { count: number; paid: number; pending: number; amountCents: number };
  type: string;
}) {
  const money = (cents: number) => formatCurrency(cents / 100, contract.currency);
  const paid = contract.schedule.some((item) => item.paidCents > 0);
  const loan = contract.kind === "loan";
  const payable = (item: ContractInstallmentRow) => canPay
    && Boolean(item.obligationId && paymentRequestIds[item.obligationId])
    && item.balanceCents !== null && item.balanceCents > 0
    && (item.status === "pending" || item.status === "partially_paid");
  const hasPayableInstallments = contract.schedule.some(payable);
  const prior = contract.nextUnpaidNumber - 1;
  const facts = [
    ["Inicio", formatDate(contract.startDate)],
    ["Próxima cuota", next ? `Cuota ${next.number} · ${formatDate(next.dueDate)}` : "Sin cuotas abiertas"],
    ["Cuotas totales", totals.count],
    ["Cuotas pagadas registradas", totals.paid],
    ["Cuotas pendientes", totals.pending],
    ...(prior ? [["Cuotas previas al seguimiento", prior]] : []),
    ["Total contractual", money(totals.amountCents)],
    ["Tratamiento", treatments[contract.treatment]],
    ["Categoría de Resultados", contract.resultCategory],
    ...(contract.plannedAccountId ? [["Cuenta prevista", plannedAccount ?? "Cuenta vinculada"]] : []),
  ];
  return <section aria-labelledby="contract-panel-heading" className={panelClass} id="ficha-contrato">
    <PanelHeading closeHref={closeHref} metadata={[type, counterparty, status, contract.currency].filter(Boolean).join(" · ")} title={contract.name} />
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
      {facts.map(([label, value]) => <div className="min-w-0" key={label}>
        <dt className="text-xs text-[color:var(--muted)]">{label}</dt>
        <dd className="break-words font-semibold tabular-nums">{value}</dd>
      </div>)}
    </dl>
    {contract.notes ? <p className="whitespace-pre-wrap break-words rounded-lg bg-[color:var(--background)] p-3 text-sm">{contract.notes}</p> : null}

    <section aria-labelledby="contract-schedule-heading" className="min-w-0">
      <h3 className="mb-2 font-bold" id="contract-schedule-heading">Cronograma</h3>
      {contract.schedule.length ? <DataTable minWidth="100%" tableLabel="Cronograma de cuotas"
        tableProps={{ className: "whitespace-nowrap", tabIndex: 0 }}>
        <DataTableHeader>
          <DataTableRow>
            <DataTableHead>Cuota</DataTableHead>
            <DataTableHead>Vencimiento</DataTableHead>
            <DataTableHead align="right">Importe</DataTableHead>
            {loan ? <>
              <DataTableHead align="right">Capital</DataTableHead>
              <DataTableHead align="right">Interés</DataTableHead>
            </> : null}
            {paid ? <DataTableHead align="right">Pagado</DataTableHead> : null}
            <DataTableHead>Estado</DataTableHead>
            {hasPayableInstallments ? <DataTableHead>Acción</DataTableHead> : null}
          </DataTableRow>
        </DataTableHeader>
        <DataTableBody>{contract.schedule.map((item) => <DataTableRow key={item.number}>
          <DataTableHead scope="row">{item.number}</DataTableHead>
          <DataTableCell>{formatDate(item.dueDate)}</DataTableCell>
          <DataTableCell align="right">{money(item.amountCents)}</DataTableCell>
          {loan ? <>
            <DataTableCell align="right">{money(item.principalCents)}</DataTableCell>
            <DataTableCell align="right">{money(item.interestCents)}</DataTableCell>
          </> : null}
          {paid ? <DataTableCell align="right">{money(item.paidCents)}</DataTableCell> : null}
          <DataTableCell>{scheduleStatuses[item.status]}</DataTableCell>
          {hasPayableInstallments ? <DataTableCell>{payable(item) ? <PaymentPanel
            accounts={accounts}
            buttonLabel="Pagar cuota"
            month={month}
            requestId={paymentRequestIds[item.obligationId!]}
            row={{
              id: item.obligationId!,
              source: "contrato",
              beneficiary: `${contract.name} · Cuota ${item.number}`,
              balance: item.balanceCents! / 100,
              paid: item.paidCents / 100,
              accountId: contract.plannedAccountId,
              currency: item.currency,
              salaryPeriod: null,
            }}
            today={today}
          /> : null}</DataTableCell> : null}
        </DataTableRow>)}</DataTableBody>
      </DataTable> : <p className="text-sm text-[color:var(--muted)]">Sin cuotas generadas.</p>}
    </section>

    <section aria-labelledby="contract-history-heading">
      <h3 className="mb-2 font-bold" id="contract-history-heading">Historial</h3>
      <ul className="grid gap-2 text-sm">
        {contract.cancelledAt ? <li><strong>Cancelación</strong> · {formatDateTime(contract.cancelledAt)}
          <p className="whitespace-pre-wrap break-words text-[color:var(--muted)]">{contract.cancelReason}</p>
        </li> : null}
        {[...contract.revisions].reverse().map((item) => <li key={item.id}>
          <strong>{item.correctionInstallmentId ? "Corrección de cuota" : "Ajuste desde la cuota"} {item.effectiveInstallmentNumber}</strong>
          {" · "}{formatDateTime(item.createdAt)} · {money(item.amountCents)}
          {loan ? <p>Capital {money(item.principalCents)} · Interés {money(item.interestCents)}</p> : null}
          <p className="whitespace-pre-wrap break-words text-[color:var(--muted)]">{item.reason}</p>
        </li>)}
        <li><strong>Alta del contrato</strong> · {formatDateTime(contract.createdAt)}</li>
      </ul>
    </section>
    {requestIds ? <ContractEdits contract={contract} requestIds={requestIds} today={today} /> : null}
  </section>;
}
