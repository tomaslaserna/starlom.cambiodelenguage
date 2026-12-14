"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CostPaymentWorkspace } from "@/lib/cost-obligations-read";
import {SupplierPayments} from "./supplier-payments";
import { PaymentCorrections } from "./payment-corrections";
import { lastDayOfMonth } from "@/lib/month-range";
import type { CostObligation } from "@/lib/cost-obligations-core";
import { DataTable, DataTableBody, DataTableCell, DataTableHead, DataTableHeader, DataTableRow } from "@/components/ui";
import { MAX_COST_MONTH, MIN_COST_MONTH, validCostMonth } from "@/lib/cost-month";
import { administrationHref, administrationPaths } from "../administration-routes";
import { useAdministrationMonth } from "../use-administration-month";
const money = (n: number) =>
  new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" }).format(
    n / 100,
  );
const field =
  "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm";
const primary =
  "rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40";
const secondary =
  "rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold disabled:opacity-40";
const cents = (s: string) =>
  /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(s)
    ? Math.round(Number(s.replaceAll(".", "").replace(",", ".")) * 100)
    : NaN;
export function CostObligationsWorkspace({
  endpoint,
  initialMonth = "",
  local = false,
  unified = false,
}: {
  endpoint: string;
  initialMonth?: string;
  local?: boolean;
  unified?: boolean;
}) {
  const [section,setSection]=useState(local||unified?"suppliers":"costs");
  const [data, setData] = useState<CostPaymentWorkspace | null>(null),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [showPaid, setShowPaid] = useState(false);
  const [creating, setCreating] = useState(""),
    [due, setDue] = useState(""),
    [salaryAmount, setSalaryAmount] = useState(""),
    [salaryNote, setSalaryNote] = useState(""),
    [salaryConfirmed, setSalaryConfirmed] = useState(false),
    [paying, setPaying] = useState<CostObligation | null>(null),
    [account, setAccount] = useState(""),
    [date, setDate] = useState(""),
    [amount, setAmount] = useState(""),
    [mode, setMode] = useState("new"),
    [existing, setExisting] = useState(""),
    [confirm, setConfirm] = useState(false),
    [earlyConfirmed, setEarlyConfirmed] = useState(false);
  const lock = useRef(false),
    request = useRef("");
  const minimumMonth = data?.baselineMonth ?? MIN_COST_MONTH;
  const monthFallback = local ? "2026-11" : initialMonth;
  const fallback = validCostMonth(monthFallback, minimumMonth) ?? data?.month ?? "";
  const validateMonth = useCallback((value: unknown) => validCostMonth(value, minimumMonth), [minimumMonth]);
  const [month, setMonth] = useAdministrationMonth(fallback, local, validateMonth);
  const load = useCallback(async () => {
    const r = await fetch(endpoint + (month ? "?month=" + month : ""), {
      cache: "no-store",
    });
    const d = await r.json();
    if (!r.ok) throw Error(d.error);
    return d as CostPaymentWorkspace;
  }, [endpoint, month]);
  useEffect(() => {
    let cancelled = false;
    load()
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [load]);
  async function send(body: unknown) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error);
      setData(await load());
      return true;
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "No se verificó el resultado. Reintentá sin cambiar los datos.",
      );
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function openPay(o: CostObligation) {
    setPaying(o);
    setCreating("");
    setAccount("");
    setDate(data!.today);
    setAmount(
      (o.balanceCents / 100).toLocaleString("es-AR", {
        minimumFractionDigits: 2,
      }),
    );
    setMode("new");
    setExisting("");
    setConfirm(false);
    setError("");
    request.current = crypto.randomUUID();
  }
  const Container = local ? "main" : "div";
  if(section==="suppliers") return <SupplierPayments local={local} month={month} onCosts={()=>setSection("costs")}/>;
  if (!data)
    return <Container className="p-8">{error || "Cargando obligaciones…"}</Container>;
  const selectedMonth = month || data.month,
    rows = data.obligations.filter((o) => o.month === selectedMonth),
    visible = rows.filter((o) => showPaid || (!o.cancelled && o.balanceCents > 0));
  const available = data.costs.filter(
    (c) => c.status === "included" && !rows.some((o) => !o.cancelled && o.costId === c.id),
  );
  const selectedCost = data.costs.find(c => c.id === creating);
  const isSalary = selectedCost?.source === "salary";
  const earlySalaryPayment = paying?.costId.startsWith("salary:") && date < lastDayOfMonth(paying.month);
  const manual = data.movements.filter(
    (m) =>
      m.sourceType === "manual" && !m.linked &&
      m.date <= data.today &&
      m.amountCents <= (paying?.balanceCents ?? 0),
  );
  return (
    <Container className="min-h-screen bg-[#f3f6fb] p-5 text-slate-900 sm:p-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-bold tracking-widest text-blue-600">
              STARLIM · ADMINISTRACIÓN
            </p>
            <h1 className="mt-2 text-3xl font-extrabold">Pagos · Gastos y sueldos</h1>
            <p className="mt-2 text-sm text-slate-500">
              Del costo del mes al pago, con su cuenta de origen.
            </p>
          </div>
          <label className="text-sm font-semibold">
            Mes del costo
            <input
              aria-label="Mes del costo"
              type="month"
              value={selectedMonth}
              min={minimumMonth}
              max={MAX_COST_MONTH}
              className={field}
              onChange={(e) => {
                const value = validateMonth(e.currentTarget.value);
                if (!value) return;
                setMonth(value);
                setCreating("");
                setPaying(null);
                setMessage("");
              }}
            />
          </label>
        </header>
        {(local||unified)&&<nav className="flex gap-2"><button className={secondary} onClick={()=>setSection("suppliers")}>Proveedores</button><button className={primary}>Gastos y sueldos</button></nav>}
        {local ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <strong>Vista local funcional · datos de ejemplo.</strong> Los pagos
            sólo afectan la base de prueba de este equipo.
          </p>
        ) : (
          <a
            className="text-sm text-blue-600"
            href={administrationHref(administrationPaths.obligations, selectedMonth)}
          >
            Volver a Administración
          </a>
        )}
        {error ? (
          <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">
            {error}
          </p>
        ) : null}
        {message ? (
          <p
            role="status"
            className="rounded-xl bg-emerald-50 p-4 text-emerald-900"
          >
            {message}
          </p>
        ) : null}
        {!local ? <a className="inline-block text-sm text-blue-600" href={administrationHref("/administration/costs", selectedMonth)}>Editar costos y sueldos por mes</a> : null}
        {data.legacySalaries.length ? <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm"><strong>Sueldos con pagos anteriores para conciliar</strong>{data.legacySalaries.map(p=><p key={p.costId}>{data.costs.find(c=>c.id===p.costId)?.name ?? p.costId}: {money(p.amountCents)} registrados. Revisar su correspondencia antes de programar un nuevo pago.</p>)}</div> : null}
        <section className="grid gap-4 sm:grid-cols-3">
          {[
            {
              title: "Pendiente de pago",
              value: money(rows.reduce((a, o) => a + o.balanceCents, 0)),
              sub: "Obligaciones del mes seleccionado",
            },
            {
              title: "Pagado / vinculado",
              value: money(rows.reduce((a, o) => a + o.paidCents, 0)),
              sub: "Cada pago tiene un único egreso asociado",
            },
            {
              title: "Conceptos sin programar",
              value: available.length,
              sub: "Sin vencimientos ni egresos todavía",
            },
          ].map((c, i) => (
            <div
              key={c.title}
              className={
                "rounded-2xl border p-5 " +
                (i === 0
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-slate-200 bg-white")
              }
            >
              <p className="text-xs uppercase">{c.title}</p>
              <strong className="mt-2 block text-3xl tabular-nums">
                {c.value}
              </strong>
              <p className="mt-2 text-xs opacity-75">{c.sub}</p>
            </div>
          ))}
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-bold">Programar un gasto o sueldo del mes</h2>
          <p className="mt-1 text-sm text-slate-500">
            Elegí el costo y su vencimiento. El importe viene del circuito
            mensual.
          </p>
          <form
            className="mt-4 grid items-end gap-3 sm:grid-cols-[1fr_180px_auto]"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await send({
                  intent: "create",
                  costId: creating,
                  month: selectedMonth,
                  dueDate: due,
                  expectedRevision: data.revision,
                  ...(isSalary ? {salaryConfirmed, payableCents:cents(salaryAmount), salaryNote} : {}),
                })
              ) {
                setCreating("");
                setMessage(
                  "Obligación creada. No se movió dinero ni se agregó otro costo.",
                );
              }
            }}
          >
            <label className="text-sm">
              Costo
              <select
                aria-label="Costo a programar"
                required
                className={field}
                value={creating}
                onChange={(e) => {
                  setCreating(e.target.value);
                  setSalaryConfirmed(false);setSalaryNote("");
                  const c=data.costs.find(c=>c.id===e.target.value);
                  setSalaryAmount(c ? (c.amountCents/100).toLocaleString("es-AR",{minimumFractionDigits:2}) : "");
                  setDue(data.today);
                  setPaying(null);
                }}
              >
                <option value="">Seleccionar costo…</option>
                {available.map((c) => (
                  <option key={c.id} value={c.id} disabled={data.legacySalaries.some(p=>p.costId===c.id)}>
                    {c.source === "salary" ? "Sueldo · " : ""}{c.name} · {money(c.source === "salary" ? c.amountCents : c.totalCents)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              Vencimiento
              <input
                required
                type="date"
                min={data.baselineMonth + "-01"}
                className={field}
                value={due}
                onInput={(e) => setDue(e.currentTarget.value)}
                onChange={(e) => setDue(e.target.value)}
              />
            </label>
            <button disabled={busy || !creating || !due || (isSalary && (!salaryConfirmed || !Number.isSafeInteger(cents(salaryAmount)) || cents(salaryAmount)<=0 || cents(salaryAmount)>selectedCost!.amountCents || (cents(salaryAmount)!==selectedCost!.amountCents && salaryNote.trim().length<5)))} className={primary}>
              Crear obligación
            </button>
            {isSalary && selectedCost ? <div className="sm:col-span-3 rounded-xl bg-blue-50 p-4 space-y-3 text-sm">
              <p>Base mensual: <strong>{money(selectedCost.amountCents)}</strong> · Provisión de aguinaldo: {money(selectedCost.provisionCents)} · Cargas estimadas: {money(selectedCost.chargesCents)}.</p>
              <p>El pago al empleado usa únicamente el importe confirmado. Las provisiones siguen en costos; no se transfieren al empleado.</p>
              <label className="block">Importe de sueldo a pagar $<input className={field} value={salaryAmount} onChange={e=>{setSalaryAmount(e.target.value);setSalaryConfirmed(false);}} inputMode="decimal" /></label>
              <label className="block">Detalle de liquidación o motivo de la diferencia<input className={field} value={salaryNote} onChange={e=>setSalaryNote(e.target.value)} maxLength={1000}/></label>
              <label className="flex gap-2"><input type="checkbox" checked={salaryConfirmed} onChange={e=>setSalaryConfirmed(e.target.checked)}/>Revisé la liquidación y confirmo el importe a pagar</label>
            </div> : null}
          </form>
        </section>
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5">
            <h2 className="font-bold">Obligaciones del mes</h2>
            <label className="flex gap-2 text-sm text-slate-500">
              <input
                type="checkbox"
                checked={showPaid}
                onChange={(e) => setShowPaid(e.target.checked)}
              />
              Ver pagadas y anuladas
            </label>
          </div>
          <DataTable caption="Obligaciones del mes" className="rounded-none border-0 shadow-none" minWidth="800px" tableLabel="Obligaciones del mes">
              <DataTableHeader><DataTableRow><DataTableHead>Concepto</DataTableHead><DataTableHead>Vencimiento</DataTableHead><DataTableHead align="right">Importe</DataTableHead><DataTableHead align="right">Pagado</DataTableHead><DataTableHead align="right">Pendiente</DataTableHead><DataTableHead>Acciones</DataTableHead></DataTableRow></DataTableHeader>
              <DataTableBody>
                {visible.map((o) => (
                  <DataTableRow key={o.id}>
                    <DataTableCell className="font-semibold">
                      {o.concept}
                      <small className="mt-1 block font-normal text-slate-500">
                        Costo de {o.month}
                      </small>
                    </DataTableCell>
                    <DataTableCell>
                      {o.dueDate.split("-").reverse().join("/")}
                    </DataTableCell>
                    <DataTableCell align="right" className="tabular-nums">{money(o.amountCents)}</DataTableCell>
                    <DataTableCell align="right" className="tabular-nums text-slate-500">
                      {money(o.paidCents)}
                    </DataTableCell>
                    <DataTableCell align="right" className="font-bold tabular-nums">
                      {money(o.balanceCents)}
                    </DataTableCell>
                    <DataTableCell>
                      {o.balanceCents > 0 ? (
                        <button className={primary} onClick={() => openPay(o)}>
                          Registrar pago
                        </button>
                      ) : (
                        <span className="text-slate-500">{o.cancelled ? "Anulada" : "Pagada"}</span>
                      )}
                    </DataTableCell>
                  </DataTableRow>
                ))}
                {!visible.length ? <DataTableRow><DataTableCell className="py-8 text-center text-slate-500" colSpan={6}>No hay obligaciones pendientes para este mes.</DataTableCell></DataTableRow> : null}
              </DataTableBody>
          </DataTable>
        </section>
        {paying ? (
          <section className="rounded-2xl border-2 border-blue-200 bg-white p-5">
            <h2 className="text-lg font-bold">Pagar {paying.concept}</h2>
            <p className="mt-1 text-sm text-slate-500">
              Pendiente {money(paying.balanceCents)} · admite pagos parciales
            </p>
            <fieldset disabled={busy || confirm} className="mt-4 space-y-4">
              <div className="flex flex-wrap gap-5 text-sm">
                <label>
                  <input
                    type="radio"
                    checked={mode === "new"}
                    onChange={() => {
                      setMode("new");
                      setExisting("");
                    }}
                  />{" "}
                  Registrar nuevo egreso
                </label>
                <label>
                  <input
                    type="radio"
                    checked={mode === "existing"}
                    onChange={() => {
                      setMode("existing");
                      setExisting("");
                      setAccount("");
                      setAmount("");
                    }}
                  />{" "}
                  Vincular egreso ya registrado
                </label>
              </div>
              {mode === "existing" ? (
                <label className="block text-sm">
                  Egreso manual disponible
                  <select
                    className={field}
                    value={existing}
                    onChange={(e) => {
                      setExisting(e.target.value);
                      const m = manual.find((x) => x.id === e.target.value);
                      if (m) {
                        setAccount(m.accountId);
                        setDate(m.date);
                        setAmount(
                          (m.amountCents / 100).toLocaleString("es-AR", {
                            minimumFractionDigits: 2,
                          }),
                        );
                      }
                    }}
                  >
                    <option value="">Seleccionar egreso…</option>
                    {manual.map((m) => (
                      <option key={m.id} value={m.id}>
                        #{m.id} · {m.account} · {m.date} ·{" "}
                        {money(m.amountCents)} · {m.concept}
                      </option>
                    ))}
                  </select>
                  <span className="mt-1 block text-xs text-slate-500">
                    Vincula el importe completo sin volver a descontarlo de
                    caja.
                  </span>
                </label>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-3">
                <label className="text-sm">
                  Cuenta de origen
                  <select
                    disabled={mode === "existing"}
                    className={field}
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                  >
                    <option value="">Seleccionar cuenta…</option>
                    {data.accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  Fecha de pago
                  <input
                    disabled={mode === "existing"}
                    type="date"
                    min={data.baselineMonth + "-01"}
                    max={data.today}
                    className={field}
                    value={date}
                    onInput={(e) => setDate(e.currentTarget.value)}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </label>
                <label className="text-sm">
                  Importe $
                  <input
                    disabled={mode === "existing"}
                    inputMode="decimal"
                    className={field}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    onBlur={() => {
                      const n = cents(amount);
                      if (Number.isFinite(n))
                        setAmount(
                          (n / 100).toLocaleString("es-AR", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          }),
                        );
                    }}
                  />
                </label>
              </div>
            </fieldset>
            {confirm ? (
              <div className="mt-5 rounded-xl bg-blue-50 p-4">
                <p className="font-semibold">
                  {mode === "new"
                    ? "Se registrará un único egreso"
                    : "Se vinculará el egreso existente"}{" "}
                  de {money(cents(amount))} en{" "}
                  {data.accounts.find((a) => a.id === account)?.name}.
                </p>
                <p className="mt-1 text-sm">
                  Quedará pendiente {money(paying.balanceCents - cents(amount))}
                  . El costo mensual no cambia.
                </p>
                {earlySalaryPayment ? <label className="mt-3 flex items-start gap-2 text-sm">
                  <input type="checkbox" checked={earlyConfirmed} onChange={(event) => setEarlyConfirmed(event.currentTarget.checked)} />
                  Confirmo el pago anticipado del período salarial {paying.month}.
                </label> : null}
                <div className="mt-4 flex gap-3">
                  <button
                    disabled={busy || (earlySalaryPayment && !earlyConfirmed)}
                    className={primary}
                    onClick={async () => {
                      if (
                        await send({
                          intent: "pay",
                          obligationId: paying.id,
                          requestId: request.current,
                          expectedPaidCents: paying.paidCents,
                          amountCents: cents(amount),
                          accountId: account,
                          date,
                          earlyPaymentConfirmed: earlySalaryPayment && earlyConfirmed,
                          ...(mode === "existing"
                            ? { existingMovementId: existing }
                            : {}),
                        })
                      ) {
                        setPaying(null);
                        setConfirm(false);
                        setMessage(
                          mode === "new"
                            ? "Pago registrado: un egreso y saldo actualizado."
                            : "Egreso vinculado sin descontar dinero nuevamente.",
                        );
                      }
                    }}
                  >
                    {busy ? "Guardando…" : "Confirmar pago"}
                  </button>
                  <button
                    disabled={busy}
                    className={secondary}
                    onClick={() => setConfirm(false)}
                  >
                    Volver
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-5 flex gap-3">
                <button
                  className={primary}
                  disabled={
                    busy ||
                    !account ||
                    !date ||
                    !Number.isSafeInteger(cents(amount)) ||
                    cents(amount) <= 0 ||
                    cents(amount) > paying.balanceCents ||
                    (mode === "existing" && !existing)
                  }
                  onClick={() => { setEarlyConfirmed(false); setConfirm(true); }}
                >
                  Revisar pago
                </button>
                <button className={secondary} onClick={() => setPaying(null)}>
                  Cancelar
                </button>
              </div>
            )}
          </section>
        ) : null}
        <PaymentCorrections key={selectedMonth} data={data} rows={rows} busy={busy} send={send}/>
        <details className="rounded-2xl border border-slate-200 bg-white p-5">
          <summary className="cursor-pointer font-semibold">
            Egresos y trazabilidad
          </summary>
          <p className="mt-2 text-sm text-slate-500">
            Últimos 100 egresos manuales o del circuito desde su inicio.
          </p>
          {data.movements.map((m) => (
            <div
              key={m.id}
              className="mt-3 flex flex-wrap justify-between gap-3 border-t border-slate-100 pt-3 text-sm"
            >
              <span>
                #{m.id} · {m.concept}
                <small className="block text-slate-500">
                  {m.account} · {m.date} ·{" "}
                  {m.linked ? "Vinculado a obligación" : "Sin vincular"}
                </small>
              </span>
              <strong className="tabular-nums">− {money(m.amountCents)}</strong>
            </div>
          ))}
        </details>
      </div>
    </Container>
  );
}
