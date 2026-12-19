import { Card, CardContent, CardHeader, CardTitle, StatusBadge } from "@/components/ui";
import type { ManagerialResults } from "@/lib/administration-daily-read";
import { formatCurrency, formatDate } from "@/lib/format";
import { groupOccasionalExpenses } from "@/lib/occasional-expense-groups";
import { administrationPaths } from "../administration-routes";
import { OccasionalExpensePanel } from "./occasional-expense-panel";
import { RecurringCostsPanel, type RecurringCostManagement, type SalarySettlement } from "./recurring-costs-panel";

type TreasuryAccountOption = { id: string; name: string; currency: string };

function amount(value: number | null, negative = false) {
  if (value === null) return "No disponible";
  return formatCurrency(negative ? -value : value);
}

function comparison(value: number | null) {
  if (value === null) return "Sin base comparable";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toLocaleString("es-AR", { maximumFractionDigits: 1 })}% vs. mes anterior`;
}

export function ResultsWorkspace({
  accounts,
  canCreateExpense,
  canLeavePending,
  canPayNow,
  canPaySalaries = false,
  data,
  month,
  notice,
  requestId,
  recurringManagement,
  salaryRequestIds,
  salarySettlements,
  today,
}: {
  accounts: TreasuryAccountOption[];
  canCreateExpense: boolean;
  canLeavePending: boolean;
  canPayNow: boolean;
  canPaySalaries?: boolean;
  data: ManagerialResults;
  month: string;
  notice?: string;
  requestId: string;
  recurringManagement: RecurringCostManagement | null;
  salaryRequestIds?: Record<string, string>;
  salarySettlements?: Record<string, SalarySettlement>;
  today: string;
}) {
  const lines = [
    ["Ventas netas", data.netSales, false],
    ["Costo de mercadería vendida", data.cogs, true],
    ["Margen bruto", data.grossMargin, false],
    ["Gastos operativos recurrentes", data.recurringCosts, true],
    ["Gastos ocasionales", data.occasionalCosts, true],
    ["Resultado gerencial", data.result, false],
  ] as const;
  const confidenceIssue = data.missingCostSales > 0 || data.pendingCosts > 0 || data.qualityIssues.length > 0;
  const occasionalGroups = groupOccasionalExpenses(data.occasionalExpenses);

  return (
    <div className="grid gap-5">
      {notice ? <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900" role="status">{notice}</p> : null}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap gap-2">
            <StatusBadge tone="accent">Resultado operativo</StatusBadge>
            <StatusBadge tone={confidenceIssue ? "warning" : "success"}>{confidenceIssue ? "Requiere revisión" : "Datos completos"}</StatusBadge>
          </div>
          <h2 className="mt-3 text-2xl font-black tracking-[-0.03em] text-[color:var(--foreground)]">Resultado gerencial del período</h2>
          <p className="mt-1 text-sm text-[color:var(--muted)]">Ventas menos mercadería, gastos recurrentes y gastos ocasionales. No representa el saldo de caja.</p>
        </div>
        <form action={administrationPaths.results} className="flex items-end gap-2">
          <label className="grid gap-1 text-sm font-bold" htmlFor="results-month">Período
            <input className="h-10 rounded-lg border border-[color:var(--border)] bg-[color:var(--panel)] px-3" defaultValue={month} id="results-month" name="month" type="month" />
          </label>
          <button className="h-10 rounded-lg bg-[color:var(--accent)] px-4 text-sm font-bold text-white" type="submit">Ver</button>
        </form>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(300px,0.85fr)]">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <CardTitle>Cómo se forma el resultado</CardTitle>
              <div className="text-right"><p className="text-xs text-[color:var(--muted)]">Margen bruto</p><strong>{data.marginPercent === null ? "Sin base" : `${data.marginPercent.toLocaleString("es-AR", { maximumFractionDigits: 1 })}%`}</strong></div>
            </div>
          </CardHeader>
          <CardContent className="grid gap-0">
            {lines.map(([label, value, negative], index) => (
              <div className={`flex items-center justify-between gap-4 border-t border-[color:var(--border)] py-3 first:border-t-0 ${index === 2 ? "mb-2 border-b font-bold" : ""} ${index === 5 ? "mt-2 rounded-xl bg-[color:var(--background)] px-4 text-lg font-black" : ""}`} key={label}>
                <span>{label}</span><span className="whitespace-nowrap font-mono tabular-nums">{amount(value, negative)}</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="grid content-start gap-3">
          <Card>
            <CardHeader><CardTitle>Lectura del período</CardTitle></CardHeader>
            <CardContent className="grid gap-3 text-sm">
              <div><span className="text-[color:var(--muted)]">Variación del resultado</span><strong className="mt-1 block text-lg">{comparison(data.changePercent)}</strong></div>
              <div><span className="text-[color:var(--muted)]">Crédito fiscal de gastos ocasionales</span><strong className="mt-1 block text-lg">{amount(data.vatCredit)}</strong></div>
              {confidenceIssue ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
                  <p>Hay datos incompletos: {data.missingCostSales} ventas sin costo y {data.pendingCosts} gastos recurrentes pendientes de confirmar.</p>
                  {data.qualityIssues.length ? (
                    <ul className="mt-2 list-disc space-y-1 pl-5">
                      {data.qualityIssues.map((issue) => <li key={`${issue.kind}:${issue.href}`}>
                        {issue.label} {issue.kind === "contractBlocked" ? <a className="font-bold underline" href={issue.href}>Revisar contrato</a> : null}
                      </li>)}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>
          {canCreateExpense && (canPayNow || canLeavePending) ? (
            <OccasionalExpensePanel accounts={accounts} canLeavePending={canLeavePending} canPayNow={canPayNow} month={month} requestId={requestId} today={today} />
          ) : canCreateExpense ? (
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">Podés editar Resultados, pero necesitás permiso de Tesorería o de Obligaciones para resolver el pago del gasto.</p>
          ) : null}
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Gastos operativos recurrentes</CardTitle></CardHeader>
          <CardContent className="grid gap-4">
            <div className="grid gap-3">
              <RecurringCostsPanel accounts={accounts} canPaySalaries={canPaySalaries} items={data.recurringItems} management={recurringManagement} month={month} salaryRequestIds={salaryRequestIds} salarySettlements={salarySettlements} today={today} />
              {data.contractItems?.map((item) => (
                <a className="flex items-center justify-between gap-4 rounded-xl border border-[color:var(--border)] px-4 py-3" href={item.href} key={item.installmentId}>
                  <div>
                    <strong className="underline">{item.name} · Cuota {item.installmentNumber}</strong>
                    <p className="mt-0.5 text-xs text-[color:var(--muted)]">
                      {item.treatment === "debt_amortization" ? "Intereses del préstamo" : "Gasto de contrato"}
                      {item.currency !== "ARS" ? ` · ${item.currency} no se suma al resultado en pesos` : ""}
                    </p>
                  </div>
                  <strong className="whitespace-nowrap font-mono">{formatCurrency(item.totalCents / 100, item.currency)}</strong>
                </a>
              ))}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Gastos ocasionales</CardTitle></CardHeader>
          <CardContent className="grid gap-2">
            {occasionalGroups.length ? occasionalGroups.map((group) => (
              <div className="rounded-xl border border-[color:var(--border)] px-4 py-3" key={group.key}>
                <div className="flex items-start justify-between gap-4">
                  <div><strong>{group.concept}</strong><p className="mt-0.5 text-xs text-[color:var(--muted)]">{group.entries.length} {group.entries.length === 1 ? "movimiento" : "movimientos"} · {group.settlement === "paid" ? "Pagado" : group.settlement === "pending" ? "Pendiente" : "Pago mixto"}</p></div>
                  <strong className="whitespace-nowrap font-mono">{formatCurrency(group.recognized)}</strong>
                </div>
                <details className="mt-2 text-sm text-[color:var(--muted)]">
                  <summary className="cursor-pointer font-semibold">Ver detalle</summary>
                  <div className="mt-2 grid gap-2">
                    {group.entries.map((item) => <div className="flex flex-wrap justify-between gap-2" key={item.costId}><span>{formatDate(item.date)} · {item.detail}</span><span>{formatCurrency(item.recognized)}</span></div>)}
                  </div>
                </details>
                <p className="mt-2 text-xs text-[color:var(--muted)]">Importe final {formatCurrency(group.gross)} · IVA separado {formatCurrency(group.vatCredit)}</p>
              </div>
            )) : <p className="text-sm text-[color:var(--muted)]">No hay gastos ocasionales registrados para el período.</p>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
