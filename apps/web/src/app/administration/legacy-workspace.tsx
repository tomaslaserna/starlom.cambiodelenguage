import { ProjectionSummary } from "./projection-summary";
import { getCollectionsBreakdown } from "@/lib/treasury-read";
import { monthRange as collectionMonthRange } from "@/lib/month-range";
import Link from "next/link";
import type { ReactNode } from "react";
import { getAdministrationMonthClosure } from "@/lib/administration-closure";
import {
  AppIcon,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
  Field,
  Input,
  MoneyInput,
  Select,
  StatCard,
  StatusBadge,
  TableHoverActionMenu,
  cn,
} from "@/components/ui";
import {
  getAccountsPayable,
  getAccumulatedOperatingResult,
  getAdministrationPositionMetrics,
  getCashflow,
  getManagerialResultMetrics,
} from "@/lib/admin-metrics";
import { requireStaffSession, type AuthSession } from "@/lib/auth";
import { getBankReconciliationSummary, getBankReconciliationWorkspace, getTreasuryBalances, getTreasuryBalanceTotals } from "@/lib/finance";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { currentMonth } from "@/lib/month-range";
import { requirePagePermission } from "@/lib/page-auth";
import { readMonthlyCostStatus } from "@/lib/monthly-cost-aggregates";
import { periodLabel, type Period } from "@/lib/period-range";
import { getBreakEvenStatus, listScheduledOperatingCosts } from "@/lib/profitability";
import {
  ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION,
  ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION,
  ADMIN_BALANCE_READ_PERMISSION,
  ADMIN_BALANCE_WRITE_PERMISSION,
  ADMIN_METRICS_READ_PERMISSION,
  ADMIN_METRICS_WRITE_PERMISSION,
  ADMIN_SALARIES_READ_PERMISSION,
  ADMIN_TREASURY_READ_PERMISSION,
  ADMIN_TREASURY_WRITE_PERMISSION,
  sessionAllows,
} from "@/lib/route-auth";
import { localDateIso } from "@/lib/timezone";
import {
  archiveAdministrationCostAction,
  closeAdministrationMonthAction,
  createAdministrationCostAction,
  createAdministrationPayableAction,
  scheduleAdministrationSupplierPaymentAction,
  reopenAdministrationMonthAction,
  setAdministrationCostMonthAction,
  updateAdministrationCostAction,
} from "./actions";
import { AdministrationDemo } from "./administration-demo";
import { TreasuryWorkspace } from "./treasury-workspace";
import { administrationHref, administrationPaths, validAdministrationMonth, type AdministrationSearchParams, type AdministrationView } from "./administration-routes";
import { isLocalAdministrationDemo } from "./local-demo";
import { canAccessCostPayments } from "./payment-workspace-access";

const viewLabels: Record<AdministrationView, string> = {
  overview: "Administración",
  results: "Resultados",
  treasury: "Tesorería",
  obligations: "Obligaciones",
};

const viewPermissions = {
  overview: ADMIN_BALANCE_READ_PERMISSION,
  results: ADMIN_METRICS_READ_PERMISSION,
  treasury: ADMIN_TREASURY_READ_PERMISSION,
  obligations: ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION,
};

function percentage(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "Sin base comparable";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toLocaleString("es-AR", { maximumFractionDigits: 1 })}% vs. período anterior`;
}

function daysFromToday(date: string | null, today: string) {
  if (!date) return Number.POSITIVE_INFINITY;
  const target = new Date(`${date.slice(0, 10)}T12:00:00`);
  const base = new Date(`${today}T12:00:00`);
  return Math.floor((target.getTime() - base.getTime()) / 86_400_000);
}

function sourceLabel(source: string) {
  return {
    compra: "Proveedor",
    sueldo: "Sueldo",
    impuesto: "Impuesto",
    servicio: "Costo operativo",
    costo_mensual: "Costo mensual",
    echeq: "E-cheq emitido",
  }[source] ?? source;
}

function ConfidenceNote({ children, tone = "warning" }: { children: ReactNode; tone?: "warning" | "info" | "success" }) {
  const classes = {
    warning: "border-amber-200 bg-amber-50 text-amber-950",
    info: "border-sky-200 bg-sky-50 text-sky-950",
    success: "border-emerald-200 bg-emerald-50 text-emerald-950",
  }[tone];

  return (
    <div className={cn("flex items-start gap-3 rounded-xl border px-4 py-3 text-sm", classes)}>
      <AppIcon className="mt-0.5 h-5 w-5 shrink-0" name={tone === "success" ? "trend" : "warning"} />
      <div>{children}</div>
    </div>
  );
}

export async function LegacyAdministrationWorkspace({ params, view }: {
  params: AdministrationSearchParams;
  view: AdministrationView;
}) {
  const month = validAdministrationMonth(params.month ?? params.period) ?? currentMonth();

  if (isLocalAdministrationDemo()) {
    return <AdministrationDemo month={month} view={view} />;
  }

  const session = await requireStaffSession();
  await requirePagePermission(session, [viewPermissions[view]]);
  const period: Period = { kind: "month", key: month };
  const today = localDateIso();
  const renderView = {
    overview: renderOverview,
    results: renderResults,
    treasury: renderTreasury,
    obligations: renderObligations,
  }[view];
  const content = await renderView(session, period, today);
  let closeError: string | undefined;
  if (view === "results") {
    if (params.closeError === "checks") {
      closeError = "No se pudo cerrar el período. Revisá las condiciones de cierre y, si hace falta, pedí a Tesorería que verifique la conciliación antes de reintentar.";
    } else if (params.closeError === "already-closed") {
      closeError = "El período ya está cerrado. Consultá el cierre registrado en Condiciones de cierre.";
    }
  }

  return (
    <div className="grid gap-5">
        {closeError ? (
          <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-950">
            {closeError}
          </div>
        ) : null}
        {typeof params.notice === "string" && params.notice ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
            {params.notice}
          </div>
        ) : null}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone="accent">Administración V2</StatusBadge>
              <StatusBadge tone="warning">Datos operativos · sin cierre contable</StatusBadge>
            </div>
            <h2 className="mt-3 text-2xl font-extrabold tracking-[-0.03em] text-[#0f172a]">
              {viewLabels[view]} · {periodLabel(period)}
            </h2>
            <p className="mt-1 max-w-3xl text-sm text-[#64748b]">
              Una sola lectura para decidir. Cada cifra indica si representa resultado, liquidez, obligación o patrimonio.
            </p>
          </div>
          <form action={administrationPaths[view]} className="flex min-w-0 flex-wrap items-end gap-2">
            <Field htmlFor="administration-month" label="Período de análisis">
              <Input defaultValue={month} id="administration-month" name="month" type="month" />
            </Field>
            <button className="h-10 rounded-lg bg-[#0b63d8] px-4 text-sm font-bold text-white hover:bg-[#084fae]" type="submit">
              Ver
            </button>
          </form>
        </div>
      {content}
    </div>
  );
}

async function renderOverview(session: AuthSession, period: Period, today: string) {
  const [canReadResults, canReadTreasury, canReadObligations, canReadSalaries] = await Promise.all([
    sessionAllows(session, [ADMIN_METRICS_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_TREASURY_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_SALARIES_READ_PERMISSION]),
  ]);
  const { companyId } = session;
  const month = period.key;
  const [metrics, treasury, payables, cashflow, profitability, reconciliation] = await Promise.all([
    getAdministrationPositionMetrics(companyId),
    canReadTreasury ? getTreasuryBalanceTotals(companyId, today) : null,
    canReadObligations ? getAccountsPayable(companyId, today, undefined, { includeSalaries: canReadSalaries }) : null,
    canReadTreasury && canReadObligations && canReadSalaries ? getCashflow(companyId, today) : null,
    canReadResults ? getBreakEvenStatus(companyId, month) : null,
    canReadTreasury ? getBankReconciliationSummary(companyId, period) : null,
  ]);
  const overduePayables = payables?.data.filter((item) => daysFromToday(item.date, today) < 0) ?? [];
  const dueSoonPayables = payables?.data.filter((item) => {
    const days = daysFromToday(item.date, today);
    return days >= 0 && days <= 7;
  }) ?? [];
  const assets = (treasury?.total ?? 0) + metrics.receivables.openTotal + metrics.stock.value;
  const liabilities = payables?.meta.total ?? 0;
  const netEquity = assets - liabilities;

  return (
    <>
      <div className="grid gap-5">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {treasury ? <StatCard detail={`${formatCurrency(treasury.available)} en cuentas · ${formatCurrency(treasury.echecks)} en E-cheqs`} label="Tesorería registrada" tone="accent" value={formatCurrency(treasury.total)} /> : null}
          {payables ? <StatCard detail={`${payables.meta.count} obligaciones abiertas`} label={canReadSalaries ? "Por pagar" : "Obligaciones visibles"} tone={overduePayables.length > 0 ? "danger" : "warning"} value={formatCurrency(payables.meta.total)} /> : null}
          <StatCard detail="Saldo de cuentas corrientes" label="Por cobrar" tone="info" value={formatCurrency(metrics.receivables.openTotal)} />
          <StatCard detail={`${formatNumber(metrics.stock.units)} unidades`} label="Stock valorizado" value={formatCurrency(metrics.stock.value)} />
        </div>

        <div className="grid gap-5 xl:grid-cols-[1.15fr_0.85fr]">
          {canReadResults || canReadTreasury || canReadObligations ? <Card>
            <CardHeader><CardTitle>Prioridades de hoy</CardTitle></CardHeader>
            <CardContent className="grid gap-3">
              {canReadObligations && (overduePayables.length > 0 ? (
                <Link className="flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3" href={administrationHref(administrationPaths.obligations, month)}>
                  <div><div className="font-bold text-red-900">{overduePayables.length} obligaciones vencidas</div><div className="mt-0.5 text-sm text-red-700">Revisar y programar pagos pendientes.</div></div>
                  <strong className="whitespace-nowrap text-red-900">{formatCurrency(overduePayables.reduce((sum, item) => sum + item.balance, 0))}</strong>
                </Link>
              ) : (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900"><strong>{canReadSalaries ? "No hay obligaciones vencidas." : "No hay obligaciones visibles vencidas."}</strong></div>
              ))}

              {canReadObligations && dueSoonPayables.length > 0 ? (
                <Link className="flex items-center justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3" href={administrationHref(administrationPaths.obligations, month)}>
                  <div><div className="font-bold text-amber-950">{dueSoonPayables.length} pagos vencen en 7 días</div><div className="mt-0.5 text-sm text-amber-800">Confirmar fondos y fecha de pago.</div></div>
                  <strong className="whitespace-nowrap text-amber-950">{formatCurrency(dueSoonPayables.reduce((sum, item) => sum + item.balance, 0))}</strong>
                </Link>
              ) : null}

              {profitability && !profitability.complete ? (
                <Link className="flex items-center justify-between gap-4 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3" href={administrationHref(administrationPaths.results, month)}>
                  <div><div className="font-bold text-sky-950">Rentabilidad todavía parcial</div><div className="mt-0.5 text-sm text-sky-800">{profitability.missingCostSales} ventas no tienen costo comprobable.</div></div>
                  <strong className="whitespace-nowrap text-sky-950">{profitability.costCoveragePercent.toLocaleString("es-AR", { maximumFractionDigits: 1 })}% cubierto</strong>
                </Link>
              ) : null}

              {reconciliation && !reconciliation.ready ? (
                <Link className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3" href={administrationHref(administrationPaths.treasury, month)}>
                  <div><div className="font-bold text-slate-900">Conciliación bancaria incompleta</div><div className="mt-0.5 text-sm text-slate-600">{reconciliation.activeAccounts === 0 ? "No hay cuentas bancarias activas." : `${reconciliation.pendingLines + reconciliation.partialLines} movimientos necesitan revisión.`}</div></div>
                  <StatusBadge tone="warning">{reconciliation.coveragePercent.toLocaleString("es-AR", { maximumFractionDigits: 1 })}%</StatusBadge>
                </Link>
              ) : null}
            </CardContent>
          </Card> : null}

          {cashflow ? <Card>
            <CardHeader><CardTitle>Liquidez próxima</CardTitle></CardHeader>
            <CardContent className="grid gap-3">
              <ProjectionSummary cashflow={cashflow} />
            </CardContent>
          </Card> : null}
        </div>

      </div>
      {treasury && payables && canReadSalaries ? (
        <div className="grid gap-5">
          <ConfidenceNote><strong>Estimación patrimonial operativa.</strong> No es una valuación comercial ni un balance contable. Falta incorporar conciliación bancaria, impuestos y otros pasivos no registrados antes de certificarla.</ConfidenceNote>
          <div className="grid gap-3 md:grid-cols-3">
            <StatCard detail="Caja + cuentas por cobrar + stock" label="Activos observables" tone="accent" value={formatCurrency(assets)} />
            <StatCard detail={`${payables.meta.count} obligaciones registradas`} label="Pasivos observables" tone="warning" value={formatCurrency(liabilities)} />
            <StatCard detail="Activos menos pasivos registrados" label="Patrimonio neto estimado" tone={netEquity >= 0 ? "success" : "danger"} value={formatCurrency(netEquity)} />
          </div>
          <div className="grid gap-5 xl:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>Activos observables</CardTitle></CardHeader>
              <DataTable caption="Composición de activos" className="rounded-none border-0 shadow-none" tableLabel="Activos observables"><DataTableBody>
                {[["Caja operativa", treasury.total], ["Cuentas por cobrar", metrics.receivables.openTotal], ["Stock valorizado", metrics.stock.value], ["Total activos", assets]].map(([label, amount], index) => (
                  <DataTableRow className={index === 3 ? "bg-[#f8fafc] font-bold" : ""} key={String(label)}><DataTableCell>{label}</DataTableCell><DataTableCell align="right" className="font-mono">{formatCurrency(Number(amount))}</DataTableCell></DataTableRow>
                ))}
              </DataTableBody></DataTable>
            </Card>
            <Card>
              <CardHeader><CardTitle>Pasivos observables</CardTitle></CardHeader>
              <DataTable caption="Composición de pasivos" className="rounded-none border-0 shadow-none" tableLabel="Pasivos observables"><DataTableBody>
                {Object.entries(payables.data.reduce<Record<string, number>>((groups, item) => { const label = sourceLabel(item.source); groups[label] = (groups[label] ?? 0) + item.balance; return groups; }, {})).map(([label, amount]) => (
                  <DataTableRow key={label}><DataTableCell>{label}</DataTableCell><DataTableCell align="right" className="font-mono">{formatCurrency(amount)}</DataTableCell></DataTableRow>
                ))}
                <DataTableRow className="bg-[#f8fafc] font-bold"><DataTableCell>Total pasivos</DataTableCell><DataTableCell align="right" className="font-mono">{formatCurrency(liabilities)}</DataTableCell></DataTableRow>
              </DataTableBody></DataTable>
            </Card>
          </div>
        </div>
      ) : null}
    </>
  );
}

async function renderResults(session: AuthSession, period: Period, today: string) {
  const [canReadTreasury, canReadSalaries, canWriteMetrics, canClosePeriods] = await Promise.all([
    sessionAllows(session, [ADMIN_TREASURY_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_SALARIES_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_METRICS_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_BALANCE_WRITE_PERMISSION]),
  ]);
  const { companyId } = session;
  const month = period.key;
  const [metrics, profitability, operatingCosts, accumulated, reconciliation, closure, costStatus] = await Promise.all([
    getManagerialResultMetrics(companyId, period),
    getBreakEvenStatus(companyId, month),
    listScheduledOperatingCosts(companyId, month, canReadSalaries),
    getAccumulatedOperatingResult(companyId, month),
    canReadTreasury ? getBankReconciliationSummary(companyId, period) : null,
    getAdministrationMonthClosure(companyId, month),
    readMonthlyCostStatus(companyId, month),
  ]);
  const grossMarginPercent = metrics.sales.current > 0
    ? (metrics.margin.grossProfit / metrics.sales.current) * 100
    : 0;
  const suspendedIndefiniteCosts = operatingCosts.filter((cost) => cost.durationMonths === null && !cost.included && !cost.payrollEmployee);
  const pendingCostCount = costStatus.totals?.pending ?? suspendedIndefiniteCosts.length;
  const payrollDuplicates = operatingCosts.filter((cost) => cost.payrollEmployee);
  const closeChecks = [
    { label: "Período finalizado", ready: month < today.slice(0, 7), detail: month < today.slice(0, 7) ? "Mes terminado" : "El mes sigue en curso" },
    { label: "Costos de ventas completos", ready: profitability.complete, detail: profitability.complete ? "Todos los remitos tienen costo comprobable" : `${profitability.missingCostSales} ventas sin costo` },
    { label: "Costos fijos confirmados", ready: pendingCostCount === 0, detail: pendingCostCount === 0 ? "No quedan costos indefinidos suspendidos" : `${pendingCostCount} costos requieren decisión` },
  ];
  if (reconciliation) closeChecks.push({
    label: "Conciliación bancaria completa",
    ready: reconciliation.ready,
    detail: reconciliation.ready ? "Extractos sin diferencias pendientes" : `${reconciliation.pendingLines + reconciliation.partialLines} movimientos a revisar`,
  });
  const hasKnownCloseBlockers = closeChecks.some((check) => !check.ready);

  return (
    <div className="grid gap-5">
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,250px),1fr))] gap-3">
        <StatCard compact detail={percentage(metrics.sales.deltaPercent)} label="Ventas netas" tone="accent" value={formatCurrency(metrics.sales.current)} />
        <StatCard compact detail={`${grossMarginPercent.toLocaleString("es-AR", { maximumFractionDigits: 1 })}% sobre ventas netas`} label="Margen bruto" tone="success" value={formatCurrency(metrics.margin.grossProfit)} />
        <StatCard compact detail="Gastos del período + RRHH, sin duplicados" label="Costos operativos" tone="warning" value={formatCurrency(metrics.margin.operatingCosts)} />
        <StatCard compact label="Resultado operativo" tone={metrics.margin.operatingResult >= 0 ? "success" : "danger"} value={formatCurrency(metrics.margin.operatingResult)} />
        <StatCard compact detail={`${accumulated.months} meses · desde ${accumulated.startMonth}`} label="Rentabilidad acumulada" tone={accumulated.operatingResult >= 0 ? "success" : "danger"} value={formatCurrency(accumulated.operatingResult)} />
      </div>
      {!profitability.complete ? (
        <ConfidenceNote><strong>Resultado provisional.</strong> Faltan costos en {profitability.missingCostSales} ventas que representan {formatCurrency(profitability.missingCostRevenue)}. La cobertura comprobable es {profitability.costCoveragePercent.toLocaleString("es-AR", { maximumFractionDigits: 1 })}%.</ConfidenceNote>
      ) : (
        <ConfidenceNote tone="success"><strong>Costo de mercadería completo.</strong> Todas las ventas tienen costo comprobable. El cierre también requiere confirmar gastos y conciliación bancaria.</ConfidenceNote>
      )}
      {canReadSalaries ? <a className="block rounded-xl border border-blue-200 bg-white p-4 font-semibold text-blue-700" href={administrationHref("/administration/costs", month)}>Sueldos y costos por mes · guardar y editar con vigencia</a> : null}
      {canWriteMetrics && !costStatus.initialized ? <Card>
        <CardHeader><CardTitle>Agregar costo programado</CardTitle></CardHeader>
        <CardContent>
          <form action={createAdministrationCostAction} className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4 xl:items-end">
            <input name="month" type="hidden" value={month} />
            <Field className="sm:col-span-2" htmlFor="admin-cost-concept" label="Concepto" required><Input id="admin-cost-concept" name="concept" required /></Field>
            <Field htmlFor="admin-cost-amount" label="Monto" required><MoneyInput id="admin-cost-amount" min="0.01" name="amount" required /></Field>
            <Field htmlFor="admin-cost-type" label="Etiqueta" required><Select defaultValue="fijo" id="admin-cost-type" name="costType" required><option value="fijo">Fijo</option><option value="variable">Variable</option><option value="unico">Único</option></Select></Field>
            <Field htmlFor="admin-cost-start" label="Desde" required><Input className="min-w-0 max-w-full" defaultValue={month} id="admin-cost-start" name="startMonth" required type="month" /></Field>
            <Field className="xl:col-span-2" htmlFor="admin-cost-duration" label="Duración" required><Select defaultValue="indefinite" id="admin-cost-duration" name="durationMonths" required><option value="1">1 mes</option><option value="2">2 meses</option><option value="3">3 meses</option><option value="6">6 meses</option><option value="12">12 meses</option><option value="indefinite">Indefinido, confirmar cada mes</option></Select></Field>
            <Button className="w-full sm:col-span-2 xl:col-span-1" type="submit">Guardar costo</Button>
          </form>
        </CardContent>
      </Card> : null}
      <Card>
        <CardHeader><div className="flex flex-wrap items-center justify-between gap-2"><CardTitle>Costos del período</CardTitle><span className="text-xs text-[#64748b]">Los indefinidos quedan suspendidos al cambiar de mes hasta confirmarlos.</span></div></CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <div><p className="text-sm text-[#64748b]">Gastos incluidos</p><strong className="tabular-nums">{formatCurrency(metrics.margin.scheduledCosts)}</strong></div>
          <div><p className="text-sm text-[#64748b]">Sueldos, aguinaldo y cargas · RRHH</p><strong className="tabular-nums">{formatCurrency(metrics.margin.payrollCosts)}</strong></div>
          <div><p className="text-sm text-[#64748b]">Total operativo</p><strong className="tabular-nums">{formatCurrency(metrics.margin.operatingCosts)}</strong></div>
          {payrollDuplicates.length ? <p className="sm:col-span-3 text-sm text-amber-800">{payrollDuplicates.length} registros manuales de sueldo coinciden en nombre e importe con RRHH. Se conservan para consulta y se cuentan una sola vez desde RRHH.</p> : null}
        </CardContent>
        {!costStatus.initialized ? <DataTable caption="Costos operativos programados" className="rounded-none border-0 shadow-none" minWidth="1050px" tableLabel="Costos programados">
          <DataTableHeader><DataTableRow><DataTableHead>Concepto</DataTableHead><DataTableHead>Etiqueta</DataTableHead><DataTableHead>Vigencia</DataTableHead><DataTableHead>Estado</DataTableHead><DataTableHead align="right">Monto</DataTableHead><DataTableHead align="center">Acciones</DataTableHead></DataTableRow></DataTableHeader>
          <DataTableBody>
            {operatingCosts.length === 0 ? <DataTableRow><DataTableCell className="py-8 text-center text-[#64748b]" colSpan={6}>No hay costos configurados para este período.</DataTableCell></DataTableRow> : operatingCosts.map((cost) => {
              const duration = cost.durationMonths === null ? "Indefinido" : cost.durationMonths === 1 ? "1 mes" : `${cost.durationMonths} meses`;
              return (
                <DataTableRow className={cost.included ? "" : "bg-[#f8fafc] text-[#94a3b8]"} key={cost.id}>
                  <DataTableCell className="font-bold">{cost.concept}</DataTableCell>
                  <DataTableCell><StatusBadge tone={cost.costType === "fijo" ? "accent" : cost.costType === "variable" ? "warning" : "neutral"}>{cost.costType === "unico" ? "Único" : cost.costType === "fijo" ? "Fijo" : "Variable"}</StatusBadge></DataTableCell>
                  <DataTableCell>Desde {cost.startMonth} · {duration}</DataTableCell>
                  <DataTableCell><StatusBadge tone={cost.included ? "success" : "neutral"}>{cost.payrollEmployee ? "Contado en RRHH" : cost.included ? "Incluido" : "Suspendido"}</StatusBadge></DataTableCell>
                  <DataTableCell align="right" className="font-mono font-bold">{formatCurrency(cost.amount)}</DataTableCell>
                  <DataTableCell align="center">
                    {canWriteMetrics ? <div className="flex flex-wrap justify-center gap-2">
                      {!cost.payrollEmployee ? <form action={setAdministrationCostMonthAction}><input name="id" type="hidden" value={cost.id} /><input name="month" type="hidden" value={month} /><input name="included" type="hidden" value={String(!cost.included)} /><Button size="sm" type="submit" variant="secondary">{cost.included ? "Suspender" : "Incluir"}</Button></form> : null}
                      <TableHoverActionMenu label={`Editar ${cost.concept}`} width={360}>
                        <form action={updateAdministrationCostAction} className="grid gap-2">
                          <input name="id" type="hidden" value={cost.id} /><input name="month" type="hidden" value={month} />
                          <Field htmlFor={`cost-${cost.id}-concept`} label="Concepto"><Input defaultValue={cost.concept} id={`cost-${cost.id}-concept`} name="concept" required /></Field>
                          <Field htmlFor={`cost-${cost.id}-amount`} label="Monto"><MoneyInput defaultValue={cost.amount} id={`cost-${cost.id}-amount`} min="0.01" name="amount" required /></Field>
                          <div className="grid grid-cols-2 gap-2"><Field htmlFor={`cost-${cost.id}-type`} label="Etiqueta"><Select defaultValue={cost.costType} id={`cost-${cost.id}-type`} name="costType"><option value="fijo">Fijo</option><option value="variable">Variable</option><option value="unico">Único</option></Select></Field><Field htmlFor={`cost-${cost.id}-start`} label="Desde"><Input defaultValue={cost.startMonth} id={`cost-${cost.id}-start`} name="startMonth" type="month" /></Field></div>
                          <Field htmlFor={`cost-${cost.id}-duration`} label="Duración"><Select defaultValue={cost.durationMonths === null ? "indefinite" : String(cost.durationMonths)} id={`cost-${cost.id}-duration`} name="durationMonths"><option value="1">1 mes</option><option value="2">2 meses</option><option value="3">3 meses</option><option value="6">6 meses</option><option value="12">12 meses</option><option value="indefinite">Indefinido</option></Select></Field>
                          <Button className="w-full" size="sm" type="submit">Guardar cambios</Button>
                        </form>
                        <form action={archiveAdministrationCostAction} className="mt-2"><input name="id" type="hidden" value={cost.id} /><input name="month" type="hidden" value={month} /><Button className="w-full text-red-700" size="sm" type="submit" variant="secondary">Archivar</Button></form>
                      </TableHoverActionMenu>
                    </div> : <span className="text-xs text-[#94a3b8]">Solo lectura</span>}
                  </DataTableCell>
                </DataTableRow>
              );
            })}
          </DataTableBody>
        </DataTable> : <p className="p-4 text-sm text-slate-500">El detalle y los cambios se administran en Costos por mes.</p>}
      </Card>
      <Card>
        <CardHeader><CardTitle>Resultado gerencial del período</CardTitle></CardHeader>
        <DataTable caption="Resultado económico del período" className="rounded-none border-0 shadow-none" tableLabel="Resultado económico">
          <DataTableBody>
            {[
              ["Ventas brutas entregadas", metrics.sales.grossCurrent],
              ["Ventas netas", metrics.sales.current],
              ["Costo de mercadería vendida", -metrics.margin.grossCost],
              ["Margen bruto", metrics.margin.grossProfit],
              ["Gastos operativos incluidos", -metrics.margin.scheduledCosts],
              ["Sueldos, aguinaldo y cargas (costos por mes)", -metrics.margin.payrollCosts],
              ["Resultado operativo", metrics.margin.operatingResult],
            ].map(([label, amount], index) => (
              <DataTableRow className={index === 3 || index === 6 ? "bg-[#f8fafc] font-bold" : ""} key={String(label)}><DataTableCell>{label}</DataTableCell><DataTableCell align="right" className="font-mono">{formatCurrency(Number(amount))}</DataTableCell></DataTableRow>
            ))}
          </DataTableBody>
        </DataTable>
      </Card>
      <Card>
        <CardHeader><div className="flex flex-wrap items-center justify-between gap-2"><CardTitle>Condiciones de cierre</CardTitle>{reconciliation ? <StatusBadge tone={hasKnownCloseBlockers ? "warning" : "success"}>{hasKnownCloseBlockers ? "Cierre bloqueado" : "Listo para cerrar"}</StatusBadge> : null}</div></CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-3">
          {closeChecks.map((check) => (
            <div className={cn("rounded-xl border p-4", check.ready ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50")} key={check.label}>
              <div className="flex items-center justify-between gap-3"><strong>{check.label}</strong><StatusBadge tone={check.ready ? "success" : "warning"}>{check.ready ? "OK" : "Revisar"}</StatusBadge></div>
              <p className="mt-2 text-xs text-[#64748b]">{check.detail}</p>
            </div>
          ))}
          {closure ? (
            <div className="md:col-span-3 flex flex-wrap items-end justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <div><strong className="text-emerald-950">Período cerrado · versión {closure.version}</strong><p className="mt-1 text-xs text-emerald-800">Cerrado por {closure.closedByUsername || "administración"} el {formatDate(closure.closedAt)}. La fotografía queda preservada aunque luego se reabra.</p></div>
              {canClosePeriods ? <form action={reopenAdministrationMonthAction} className="flex flex-wrap items-end gap-2"><input name="month" type="hidden" value={month} /><Field htmlFor="admin-reopen-reason" label="Motivo de reapertura" required><Input id="admin-reopen-reason" minLength={5} name="reason" required /></Field><Button type="submit" variant="secondary">Reabrir período</Button></form> : null}
            </div>
          ) : canClosePeriods ? (
            <form action={closeAdministrationMonthAction} className="md:col-span-3 flex flex-wrap items-end justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 p-4">
              <input name="month" type="hidden" value={month} />
              <div><strong className="text-sky-950">Crear cierre gerencial</strong><p className="mt-1 text-xs text-sky-800">Guarda el resultado del mes y las evidencias. Caja, créditos, stock y obligaciones se adjuntan como posición actual a la fecha de captura, no como saldo histórico del fin de mes.</p></div>
              {!reconciliation ? <p className="text-xs text-sky-900">El servidor verifica la conciliación bancaria al enviar el cierre.</p> : null}
              <div className="flex flex-wrap items-end gap-2"><Field htmlFor="admin-close-notes" label="Nota opcional"><Input id="admin-close-notes" name="notes" /></Field><Button type="submit" disabled={hasKnownCloseBlockers}>Cerrar {periodLabel(period)}</Button></div>
            </form>
          ) : (
            <p className="md:col-span-3 text-xs text-[#64748b]">El cierre requiere las verificaciones del período y los permisos correspondientes.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

async function renderTreasury(session: AuthSession, period: Period, today: string) {
  const [canReadObligations, canReadSalaries, canWriteTreasury] = await Promise.all([
    sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_SALARIES_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_TREASURY_WRITE_PERMISSION]),
  ]);
  const { companyId } = session;
  const month = period.key;
  const { start, endExclusive } = collectionMonthRange(month);
  const [treasury, cashflow, reconciliation, reconciliationWorkspace, collections] = await Promise.all([
    getTreasuryBalances(companyId),
    canReadObligations && canReadSalaries ? getCashflow(companyId, today) : null,
    getBankReconciliationSummary(companyId, period),
    getBankReconciliationWorkspace(companyId, period),
    getCollectionsBreakdown(companyId, start, endExclusive, today),
  ]);

  return (
    <TreasuryWorkspace
      collections={collections}
      treasury={treasury}
      cashflow={cashflow}
      reconciliation={reconciliation}
      reconciliationWorkspace={reconciliationWorkspace}
      canWriteTreasury={canWriteTreasury}
      month={month}
      today={today}
      period={period}
    />
  );
}

async function renderObligations(session: AuthSession, period: Period, today: string) {
  const [canWritePayables, canReadSalaries, canOpenPaymentWorkspace] = await Promise.all([
    sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_SALARIES_READ_PERMISSION]),
    canAccessCostPayments(session),
  ]);
  const month = period.key;
  const payables = await getAccountsPayable(session.companyId, today, undefined, { includeSalaries: canReadSalaries });
  const overduePayables = payables.data.filter((item) => daysFromToday(item.date, today) < 0);
  const dueSoonPayables = payables.data.filter((item) => {
    const days = daysFromToday(item.date, today);
    return days >= 0 && days <= 7;
  });
  const paymentsHref = administrationHref(`${administrationPaths.obligations}?section=payments`, month);

  return (
    <div className="grid gap-5">
      {canWritePayables ? <Card>
        <CardHeader><CardTitle>Registrar obligación manual</CardTitle></CardHeader>
        <CardContent>
          <form action={createAdministrationPayableAction} className="grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(260px,1fr)_180px_180px_auto] xl:items-end">
            <input name="month" type="hidden" value={month} />
            <Field htmlFor="admin-payable-concept" label="Concepto o beneficiario" required><Input id="admin-payable-concept" name="concept" required /></Field>
            <Field htmlFor="admin-payable-amount" label="Monto" required><MoneyInput id="admin-payable-amount" min="0.01" name="amount" required /></Field>
            <Field htmlFor="admin-payable-date" label="Vencimiento" required><Input defaultValue={today} id="admin-payable-date" name="date" required type="date" /></Field>
            <Button type="submit">Agregar obligación</Button>
          </form>
        </CardContent>
      </Card> : null}
      <div className="grid gap-3 md:grid-cols-3">
        <StatCard detail={`${payables.meta.count} registros`} label={canReadSalaries ? "Total pendiente" : "Pendiente visible"} tone="warning" value={formatCurrency(payables.meta.total)} />
        <StatCard detail={`${overduePayables.length} obligaciones`} label="Vencido" tone={overduePayables.length > 0 ? "danger" : "success"} value={formatCurrency(overduePayables.reduce((sum, item) => sum + item.balance, 0))} />
        <StatCard detail={`${dueSoonPayables.length} obligaciones`} label="Próximos 7 días" tone="info" value={formatCurrency(dueSoonPayables.reduce((sum, item) => sum + item.balance, 0))} />
      </div>
      <Card>
        <CardHeader><CardTitle>Agenda unificada de pagos</CardTitle>{canOpenPaymentWorkspace ? <a className="text-sm font-semibold text-blue-600" href={paymentsHref}>Gastos, sueldos y pagos</a> : null}</CardHeader>
        <DataTable caption="Obligaciones pendientes ordenadas por vencimiento" className="rounded-none border-0 shadow-none" minWidth="1080px" tableLabel="Agenda de obligaciones">
          <DataTableHeader><DataTableRow><DataTableHead>Vencimiento</DataTableHead><DataTableHead>Tipo</DataTableHead><DataTableHead>Beneficiario</DataTableHead><DataTableHead>Concepto</DataTableHead><DataTableHead>Estado</DataTableHead><DataTableHead align="right">Saldo</DataTableHead><DataTableHead align="center">Acciones</DataTableHead></DataTableRow></DataTableHeader>
          <DataTableBody>
            {payables.data.map((item) => {
              const days = daysFromToday(item.date, today);
              const tone = days < 0 ? "danger" : days <= 7 ? "warning" : "neutral";
              return <DataTableRow key={`${item.source}-${item.id}`}><DataTableCell className="whitespace-nowrap">{formatDate(item.date)}</DataTableCell><DataTableCell>{sourceLabel(item.source)}</DataTableCell><DataTableCell className="font-medium">{item.provider}</DataTableCell><DataTableCell>{item.concept}</DataTableCell><DataTableCell><StatusBadge tone={tone}>{days < 0 ? "Vencido" : days <= 7 ? "Próximo" : item.status}</StatusBadge></DataTableCell><DataTableCell align="right" className="whitespace-nowrap font-mono">{formatCurrency(item.balance)}</DataTableCell><DataTableCell align="center">{canWritePayables && item.source === "compra" && item.balance > item.scheduledAmount ? (process.env.UNIFIED_PAYMENTS_ENABLED === "true" ? (canOpenPaymentWorkspace ? <a className="text-sm font-semibold text-blue-600" href={paymentsHref}>Programar o pagar</a> : null) : <TableHoverActionMenu label={`Programar pago de ${item.provider}`} width={330}><form action={scheduleAdministrationSupplierPaymentAction} className="grid gap-2"><input name="id" type="hidden" value={item.id} /><input name="month" type="hidden" value={month} /><input name="notes" type="hidden" value="Programado desde Administración V2" /><Field htmlFor={`admin-payable-${item.id}-amount`} label="Monto"><MoneyInput defaultValue={(item.balance - item.scheduledAmount).toFixed(2)} id={`admin-payable-${item.id}-amount`} min="0.01" name="amount" required /></Field><Field htmlFor={`admin-payable-${item.id}-date`} label="Fecha"><Input defaultValue={item.scheduledDate ?? today} id={`admin-payable-${item.id}-date`} name="date" required type="date" /></Field><Button className="w-full" size="sm" type="submit">Programar pago</Button></form></TableHoverActionMenu>) : <span className="text-xs text-[#94a3b8]">—</span>}</DataTableCell></DataTableRow>;
            })}
          </DataTableBody>
        </DataTable>
      </Card>
    </div>
  );
}
