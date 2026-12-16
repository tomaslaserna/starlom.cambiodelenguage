import { Card, CardContent, CardHeader, CardTitle, StatusBadge } from "@/components/ui";
import type { AdministrationOverview } from "@/lib/administration-daily-read";
import { formatCurrency, formatDate } from "@/lib/format";
import { administrationPaths } from "./administration-routes";
import { AdministrationReportPanel } from "./administration-report-panel";

export type AdministrationOverviewVisibility = {
  results: boolean;
  treasury: boolean;
  obligations: boolean;
};

type PrimaryMetric = {
  key: keyof AdministrationOverview["sources"];
  label: string;
  value: number | null;
  detail: string;
  unavailable: string;
  visible: boolean;
};

function priorityAllowed(href: string, visibility: AdministrationOverviewVisibility) {
  if (href.startsWith(administrationPaths.results)) return visibility.results;
  if (href.startsWith(administrationPaths.treasury)) return visibility.treasury;
  if (href.startsWith(administrationPaths.obligations) || href.startsWith(administrationPaths.contracts)) return visibility.obligations;
  return true;
}

function priorityRank(priority: AdministrationOverview["priorities"][number]) {
  if (priority.kind === "overdue") return 0;
  if (priority.kind === "today") return 1;
  if (priority.kind === "sevenDays" && priority.sourceLabel !== "E-cheq emitido") return 2;
  if (priority.kind === "sevenDays") return 3;
  if (priority.kind === "opening") return 4;
  if (priority.kind === "reconciliation" || priority.kind === "echeqDifference") return 5;
  if (priority.kind === "salesCost" || priority.kind === "stockCost") return 6;
  return 7;
}

function foreignAmount(currency: string, value: number | null) {
  if (value === null) return "No disponible";
  try {
    return new Intl.NumberFormat("es-AR", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
  } catch {
    return `${currency} ${value.toLocaleString("es-AR", { maximumFractionDigits: 2 })}`;
  }
}

function tone(kind: string) {
  if (kind === "overdue") return "border-red-200 bg-red-50 text-red-950";
  if (kind === "today" || kind === "sevenDays") return "border-amber-200 bg-amber-50 text-amber-950";
  return "border-[color:var(--border)] bg-[color:var(--panel)] text-[color:var(--foreground)]";
}

function unavailableMessage(
  metric: "available" | "obligations" | "stock" | "patrimony",
  reason: AdministrationOverview["availability"][typeof metric],
) {
  if (reason === "no-ars-account") return "No hay una cuenta activa en pesos en Tesorería.";
  if (reason === "missing-opening-balance") return "Falta completar el saldo inicial de una cuenta en pesos.";
  if (reason === "missing-obligation-register") return "El registro estructural de obligaciones no está disponible.";
  if (reason === "missing-obligation-currency") return "Hay obligaciones abiertas sin moneda confirmada.";
  if (reason === "missing-obligation-amount") return "Hay obligaciones abiertas sin importe confirmado.";
  if (reason === "missing-stock-cost") return "Hay productos con stock sin costo; revisalos para completar la valuación.";
  if (reason === "salaries-hidden")
    return metric === "obligations"
      ? "Obligaciones visibles, sin sueldos por falta de permiso."
      : "No disponible sin permiso para ver sueldos; no se muestra una cifra patrimonial parcial.";
  return "La fuente necesaria no está disponible.";
}

export function OverviewWorkspace({
  data,
  month,
  visibility,
  canDownloadReport=false,
  reports=[],
  today,
}: {
  data: AdministrationOverview;
  month: string;
  visibility: AdministrationOverviewVisibility;
  canDownloadReport?: boolean;
  reports?: {id:string;period:string;version:number;generatedAt:string;generatedBy:string}[];
  today?: string;
}) {
  const patrimonyPermission = visibility.treasury && visibility.obligations;
  const metrics: PrimaryMetric[] = [
    {
      key: "available",
      label: "Disponible en cuentas",
      value: data.available,
      detail: "Saldos registrados en cuentas activas en ARS.",
      unavailable: unavailableMessage("available", data.availability.available),
      visible: visibility.treasury,
    },
    {
      key: "receivables",
      label: "Cuentas por cobrar",
      value: data.receivables,
      detail: "Saldo abierto de cuentas corrientes de clientes.",
      unavailable: "La fuente de cuentas por cobrar no está disponible.",
      visible: true,
    },
    {
      key: "stock",
      label: "Stock valorizado",
      value: data.stock,
      detail: "Existencias valorizadas con costo comprobable.",
      unavailable: unavailableMessage("stock", data.availability.stock),
      visible: true,
    },
    {
      key: "obligations",
      label: "Obligaciones pendientes",
      value: data.obligations,
      detail: data.salaryComplete
        ? "Pasivos abiertos registrados, sin duplicar obligaciones instrumentadas."
        : "Obligaciones visibles, sin sueldos por falta de permiso.",
      unavailable: unavailableMessage("obligations", data.availability.obligations),
      visible: visibility.obligations,
    },
    {
      key: "patrimony",
      label: "Patrimonio neto observable",
      value: patrimonyPermission && data.salaryComplete ? data.patrimony : null,
      detail: "Disponible + créditos + stock − obligaciones registradas.",
      unavailable: patrimonyPermission
        ? unavailableMessage("patrimony", data.availability.patrimony)
        : "El patrimonio requiere completar Tesorería y Obligaciones; no se muestra una cifra parcial.",
      visible: true,
    },
    {
      key: "result",
      label: "Resultado gerencial del mes",
      value: data.result,
      detail: "Ventas menos mercadería y gastos del período.",
      unavailable: "El resultado tiene ventas sin costo o gastos pendientes de confirmar.",
      visible: visibility.results,
    },
  ];
  const priorities = data.priorities
    .filter((priority) => priorityAllowed(priority.href, visibility))
    .map((priority, index) => ({ priority, index }))
    .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.index - b.index)
    .map(({ priority }) => priority);

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap gap-2">
            <StatusBadge tone="accent">Control diario</StatusBadge>
            <StatusBadge tone={priorities.length ? "warning" : "success"}>
              {priorities.length ? `${priorities.length} prioridades` : "Sin pendientes visibles"}
            </StatusBadge>
          </div>
          <h2 className="mt-3 text-2xl font-black tracking-[-0.03em] text-[color:var(--foreground)]">Posición económica y financiera</h2>
          <p className="mt-1 text-sm text-[color:var(--muted)]">Posición observable al {formatDate(data.asOf)}. Es una lectura operativa, no un balance contable certificado.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
        {canDownloadReport&&today?<AdministrationReportPanel reports={reports} today={today}/>:null}
        <form action={administrationPaths.overview} className="flex items-end gap-2">
          <label className="grid gap-1 text-sm font-bold" htmlFor="overview-month">Período
            <input className="h-10 rounded-lg border border-[color:var(--border)] bg-[color:var(--panel)] px-3" defaultValue={month} id="overview-month" name="month" type="month" />
          </label>
          <button className="h-10 rounded-lg bg-[color:var(--accent)] px-4 text-sm font-bold text-white" type="submit">Ver</button>
        </form>
        </div>
      </div>

      <section aria-labelledby="overview-primary-heading">
        <h3 className="sr-only" id="overview-primary-heading">Resumen principal</h3>
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] gap-3">
          {metrics.filter((metric) => metric.visible).map((metric) => (
            <a className="group rounded-2xl border border-[color:var(--border)] bg-[color:var(--panel)] p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" href={data.sources[metric.key]} key={metric.key}>
              <span className="text-xs font-bold uppercase tracking-[0.08em] text-[color:var(--muted)]">{metric.label}</span>
              <strong className="mt-2 block text-2xl font-black tracking-[-0.03em]">
                {metric.value === null ? "No disponible" : formatCurrency(metric.value)}
              </strong>
              <span className={`mt-2 block text-sm ${metric.value === null ? "font-semibold text-amber-800" : "text-[color:var(--muted)]"}`}>
                {metric.value === null ? metric.unavailable : metric.detail}
              </span>
              <span className="mt-3 block text-sm font-bold text-blue-700">Ver origen →</span>
            </a>
          ))}
        </div>
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(300px,0.8fr)]">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CardTitle>Prioridades de intervención</CardTitle>
              <span className="text-xs text-[color:var(--muted)]">Ordenadas por urgencia</span>
            </div>
          </CardHeader>
          <CardContent className="grid gap-2">
            {priorities.length ? priorities.map((priority, index) => (
              <a className={`grid gap-1 rounded-xl border px-4 py-3 transition hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${tone(priority.kind)}`} href={priority.href} key={`${priority.kind}:${priority.href}:${index}`}>
                <span className="text-sm font-bold">{priority.label}</span>
                <span className="text-xs opacity-75">Origen: {priority.sourceLabel} · Revisar →</span>
              </a>
            )) : (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-4 text-sm text-emerald-950">
                <strong>No hay intervenciones pendientes con la información disponible.</strong>
                <p className="mt-1">La portada no detecta vencimientos ni datos incompletos que requieran acción.</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Lectura patrimonial</CardTitle></CardHeader>
          <CardContent className="grid gap-4 text-sm">
            <p>La posición principal considera únicamente activos y pasivos observables en ARS. No reconstruye patrimonio histórico.</p>
            {(visibility.treasury || visibility.obligations) && data.foreignPositions.length ? (
              <div className="grid gap-2 border-t border-[color:var(--border)] pt-4">
                <strong>Posición en otras monedas</strong>
                {data.foreignPositions.map((group) => (
                  <div className="grid gap-2 rounded-xl border border-[color:var(--border)] p-3" key={group.currency}>
                    <strong>{group.currency}</strong>
                    {visibility.treasury ? (
                      <div className="flex items-center justify-between gap-4">
                        <span>Disponible</span>
                        <span className="font-mono font-bold tabular-nums">{foreignAmount(group.currency, group.assets)}</span>
                      </div>
                    ) : null}
                    {visibility.obligations ? (
                      <div className="flex items-center justify-between gap-4">
                        <span>Obligaciones{data.salaryComplete ? "" : " visibles, sin sueldos"}</span>
                        <span className="font-mono font-bold tabular-nums">{foreignAmount(group.currency, group.obligations)}</span>
                      </div>
                    ) : null}
                    {visibility.treasury && visibility.obligations ? (
                      <div className="flex items-center justify-between gap-4 border-t border-[color:var(--border)] pt-2">
                        <span>Posición neta</span>
                        <span className="font-mono font-bold tabular-nums">{foreignAmount(group.currency, group.net)}</span>
                      </div>
                    ) : null}
                  </div>
                ))}
                <p className="text-xs text-[color:var(--muted)]">No se convierte ni se suma al patrimonio principal en ARS.</p>
              </div>
            ) : visibility.treasury || visibility.obligations ? (
              <p className="border-t border-[color:var(--border)] pt-4 text-[color:var(--muted)]">No hay activos ni obligaciones visibles en otras monedas.</p>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
