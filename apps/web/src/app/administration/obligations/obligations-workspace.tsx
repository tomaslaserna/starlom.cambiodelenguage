import { Card, CardContent, CardHeader, CardTitle, StatusBadge } from "@/components/ui";
import type { UnifiedObligationsData } from "@/lib/administration-daily-read";
import { formatDate } from "@/lib/format";
import type { OutgoingEcheq } from "@/lib/outgoing-echeqs-read";
import { administrationPaths } from "../administration-routes";
import { EcheqList } from "./echeq-list";
import { ObligationEcheqPanel } from "./echeq-panel";
import { PaymentPanel } from "./payment-panel";
import { SalaryPaymentPanel } from "./salary-payment-panel";

type Filters = { type?: string; due?: string; beneficiary?: string; account?: string };
type Account = { id: string; name: string; currency: string; accountType?: string };

function money(value: number | null, currency = "ARS") {
  if (value === null) return "Importe pendiente de confirmar";
  return new Intl.NumberFormat("es-AR", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
}
const bucketLabels: Record<string, string> = { overdue: "Vencida", today: "Vence hoy", sevenDays: "Próximos 7 días", later: "Próxima", undated: "Sin vencimiento", closed: "Cerrada / reemplazada", estimate: "Estimado" };

export function ObligationsWorkspace({ accounts, canWrite, canWriteSalaries = false, canConfirmSalaries = canWrite && canWriteSalaries, canDebit = canWrite, data, echeqs, echeqRequestIds, filters = {}, month, notice, readOnlyReason, requestIds, selectedEcheq, today }: {
  accounts: Account[];
  canDebit?: boolean;
  canConfirmSalaries?: boolean;
  canWrite: boolean;
  canWriteSalaries?: boolean;
  data: UnifiedObligationsData;
  echeqs?: OutgoingEcheq[];
  echeqRequestIds?: Record<string, string>;
  filters?: Filters;
  month: string;
  notice?: string;
  readOnlyReason?: "historical";
  requestIds: Record<string, string>;
  selectedEcheq?: string;
  today: string;
}) {
  const monthLabel = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });
  const rows = data.rows.filter((row) =>
    (!filters.type || row.kind === filters.type) &&
    (!filters.due || row.bucket === filters.due) &&
    (!filters.beneficiary || `${row.beneficiary} ${row.concept}`.toLocaleLowerCase("es").includes(filters.beneficiary.toLocaleLowerCase("es"))) &&
    (!filters.account || row.accountId === filters.account),
  );
  const supported = (row: UnifiedObligationsData["rows"][number]) =>
    row.bucket !== "closed" && row.balance !== null && row.balance > 0
    && (data.canInstrument !== false || !["costo_mensual", "contrato"].includes(row.source))
    && ["costo_mensual", "contrato", "compra", "echeq", "impuesto", "servicio", "manual"].includes(row.source)
    && (!(row.salaryPeriod || row.costId?.startsWith("salary:")) || canWriteSalaries);
  const listedEcheqs = new Set(echeqs?.map((instrument) => instrument.id));
  const agendaParams = new URLSearchParams({ month });
  for (const [name, value] of Object.entries(filters)) {
    if (value) agendaParams.set(name, value);
  }

  return <div className="grid gap-5">
    {notice ? <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900" role="status">{notice}</p> : null}
    {readOnlyReason === "historical" ? <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950" role="status">Este período anterior es sólo de consulta. La agenda se calcula al día de hoy y los pagos se registran únicamente desde el mes actual.</p> : null}
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><StatusBadge tone="accent">Agenda de pagos</StatusBadge><h2 className="mt-3 text-2xl font-black tracking-[-0.03em]">Obligaciones</h2><p className="mt-1 text-sm text-[color:var(--muted)]">Cuotas bancarias, proveedores, contratos, impuestos y E-cheqs en una sola lista operativa.</p></div>
      <form action={administrationPaths.obligations} className="flex items-end gap-2"><label className="grid gap-1 text-sm font-bold">Período<input className="h-10 rounded-lg border border-[color:var(--border)] bg-[color:var(--panel)] px-3" defaultValue={month} name="month" type="month" /></label><button className="h-10 rounded-lg bg-[color:var(--accent)] px-4 text-sm font-bold text-white" type="submit">Ver</button></form>
    </div>

    <section aria-label="Resumen de obligaciones" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      {[
        ["Total pendiente", data.total, "ARS"], ["Vencido", data.overdue, "ARS"], ["Vence hoy", data.dueToday, "ARS"], ["Próximos 7 días", data.dueSevenDays, "ARS"], ["Próximo compromiso", data.next?.balance ?? null, data.next?.currency ?? "ARS"],
      ].map(([label, value, currency]) => <Card key={String(label)}><CardHeader><CardTitle>{label}</CardTitle></CardHeader><CardContent><strong className="text-xl tabular-nums">{money(value as number | null, String(currency))}</strong>{label === "Próximo compromiso" && data.next ? <p className="mt-1 text-xs text-[color:var(--muted)]">{data.next.beneficiary} · {data.next.dueDate ? formatDate(data.next.dueDate) : "sin fecha"}</p> : null}</CardContent></Card>)}
    </section>
    {data.byCurrency.filter((entry) => entry.currency !== "ARS").map((entry) => <p className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm" key={entry.currency}>Pendiente en {entry.currency}: <strong>{money(entry.balance, entry.currency)}</strong>. No se convierte ni suma al total ARS.</p>)}
    {data.qualityIssues.map((issue) => <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950" key={`${issue.kind}:${issue.href}`}>
      {issue.label} {issue.kind === "contractBlocked" ? <a className="font-bold underline" href={issue.href}>Revisar contrato</a> : null}
    </p>)}

    <Card><CardHeader><CardTitle>Buscar y ordenar la agenda</CardTitle></CardHeader><CardContent>
      <form action={administrationPaths.obligations} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <input name="month" type="hidden" value={month} />
        <label className="grid gap-1 text-xs font-bold">Filtrar por tipo<select className="h-10 rounded-lg border border-[color:var(--border)] px-3" defaultValue={filters.type ?? ""} name="type"><option value="">Todos los tipos</option>{[...new Map(data.rows.map((row) => [row.kind, row.sourceLabel])).entries()].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-bold">Filtrar por vencimiento<select className="h-10 rounded-lg border border-[color:var(--border)] px-3" defaultValue={filters.due ?? ""} name="due"><option value="">Todos los vencimientos</option>{Object.entries(bucketLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-bold">Filtrar por beneficiario<input className="h-10 rounded-lg border border-[color:var(--border)] px-3" defaultValue={filters.beneficiary ?? ""} name="beneficiary" placeholder="Nombre o concepto" /></label>
        <label className="grid gap-1 text-xs font-bold">Cuenta prevista<select className="h-10 rounded-lg border border-[color:var(--border)] px-3" defaultValue={filters.account ?? ""} name="account"><option value="">Todas las cuentas</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
        <button className="mt-auto h-10 rounded-lg border border-[color:var(--border)] px-4 text-sm font-bold" type="submit">Filtrar</button>
      </form>
    </CardContent></Card>

    {echeqs ? <EcheqList
      canDebit={canDebit && !readOnlyReason}
      canReverse={canWrite && !readOnlyReason}
      canWriteSalaries={canWriteSalaries}
      instruments={echeqs}
      month={month}
      requestIds={echeqRequestIds}
      selectedId={selectedEcheq}
      today={today}
    /> : null}

    <section className="grid gap-3" aria-label="Lista de obligaciones">
      {rows.length ? rows.map((row) => {
        const projectedSalary = row.source === "sueldo" && row.estimated;
        const salaryPeriod = row.salaryPeriod ?? today.slice(0, 7);
        const salaryPeriodLabel = projectedSalary ? monthLabel.format(new Date(`${salaryPeriod}-01T00:00:00Z`)) : "";
        const salaryBase = row.original ?? 0;
        const canConfirm = projectedSalary && canConfirmSalaries && data.canInstrument !== false && !readOnlyReason
          && salaryPeriod <= month && month === today.slice(0, 7) && salaryBase > 0 && row.bucket !== "closed";

        const listedInstrument = row.source === "echeq" && listedEcheqs.has(row.id);
        const costAnchor = row.source === "costo_mensual" || row.source === "contrato" ? `obligation-${row.id}` : undefined;
        return <article className={`grid scroll-mt-6 gap-4 rounded-2xl border p-4 lg:grid-cols-[minmax(0,1fr)_auto] ${row.bucket === "closed" ? "border-slate-200 bg-slate-50 opacity-80" : "border-[color:var(--border)] bg-[color:var(--panel)]"}`} id={costAnchor} key={row.key}>
          <div className="grid gap-3">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap gap-2"><StatusBadge tone={row.bucket === "overdue" ? "danger" : row.bucket === "today" || row.bucket === "estimate" ? "warning" : row.bucket === "closed" ? "neutral" : "accent"}>{bucketLabels[row.bucket] ?? row.bucket}</StatusBadge><StatusBadge tone="neutral">{row.sourceLabel}</StatusBadge></div><h3 className="mt-2 font-black">{row.beneficiary}</h3><p className="text-sm text-[color:var(--muted)]">{projectedSalary ? `Sueldo correspondiente a ${salaryPeriodLabel}` : row.concept}</p></div><div className="text-right"><strong className="text-lg tabular-nums">{money(row.balance, row.currency ?? "ARS")}</strong><p className="text-xs text-[color:var(--muted)]">{row.dueDate ? `${projectedSalary ? "Vencimiento estimado" : "Vence"} ${formatDate(row.dueDate)}` : "Sin vencimiento"}</p></div></div>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4"><div><dt className="text-xs text-[color:var(--muted)]">Original</dt><dd className="font-bold">{money(row.original, row.currency ?? "ARS")}</dd></div><div><dt className="text-xs text-[color:var(--muted)]">Pagado</dt><dd className="font-bold">{money(row.paid, row.currency ?? "ARS")}</dd></div><div><dt className="text-xs text-[color:var(--muted)]">{projectedSalary ? "Pendiente de confirmar" : "Pendiente"}</dt><dd className="font-bold">{money(row.balance, row.currency ?? "ARS")}</dd></div><div><dt className="text-xs text-[color:var(--muted)]">Origen</dt><dd className="font-bold">{row.sourceLabel}</dd></div></dl>
            {row.contractId ? <a className="text-sm font-bold underline" href={row.href}>Ver contrato · Cuota {row.installmentNumber}</a> : null}
            {row.instrumentId ? <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm"><strong>Instrumentada con E-cheq #{row.instrumentId}.</strong> El pasivo se cuenta una sola vez; el E-cheq representa ahora el compromiso a cubrir.</p> : null}
            {row.sourceObligationId ? <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm">Este E-cheq reemplaza la obligación original #{row.sourceObligationId}; ambos quedan visibles para trazabilidad.</p> : null}
          </div>
          <div className="w-full lg:w-80">{canConfirm ? <SalaryPaymentPanel
            accounts={accounts}
            baseAmount={salaryBase}
            beneficiary={row.beneficiary}
            canPay={canWrite && canWriteSalaries}
            period={salaryPeriod}
            periodLabel={salaryPeriodLabel}
            requestId={requestIds[row.key]}
            salaryCostId={row.costId ?? `salary:${row.id}`}
            today={today}
          /> : listedInstrument ? <a className="text-sm font-bold underline" href={`${administrationPaths.obligations}?${agendaParams}&echeq=${encodeURIComponent(row.id)}#echeq-${encodeURIComponent(row.id)}`}>Ver E-cheq</a> : (row.source === "echeq" ? canDebit : canWrite) && supported(row) ? <PaymentPanel accounts={accounts} month={month} requestId={requestIds[row.key]} row={row} today={today} /> : row.bucket === "closed" ? <p className="text-sm text-[color:var(--muted)]">No requiere otro pago.</p> : <p className="text-sm text-[color:var(--muted)]">{canWrite && row.costId?.startsWith("salary:") ? "Requiere permiso para pagar sueldos." : "Sólo lectura."}</p>}</div>
          {data.canInstrument && canWrite && !readOnlyReason && supported(row) && costAnchor && row.balance && row.currency ?
            <ObligationEcheqPanel accounts={accounts.filter(a => a.currency === row.currency && a.accountType === "bank")}
              balance={row.balance} beneficiary={row.beneficiary} currency={row.currency} obligationId={row.id}
              paid={row.paid} requestId={requestIds[row.key]} today={today} /> : null}
        </article>;
      }) : <p className="rounded-xl border border-dashed border-[color:var(--border)] p-8 text-center text-sm text-[color:var(--muted)]">No hay obligaciones para estos filtros.</p>}
    </section>
  </div>;
}
