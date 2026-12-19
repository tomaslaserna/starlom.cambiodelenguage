import { getAccountsPayable, getAdminMetrics } from "./admin-metrics";
import { readOutgoingEcheqSchema } from "./outgoing-echeqs-read";
import { materializeDueContractInstallments } from "./administration-contracts";
import { dailyDate } from "./administration-daily-inputs";
import { readCostObligations } from "./cost-obligations-core";
import { readOccasionalExpenses } from "./cost-obligations-read";
import { queryWithCompanyContext, withCompanyContext, withCompanyReadSnapshot } from "./db";
import {
  getBankReconciliationSummary,
  readEcheqReconciliationIssues,
  readTreasuryPeriodMovements,
} from "./finance";
import { shiftMonthKey } from "./month-range";
import { hasContractInstallments, readContractCostItems, readMonthlyCostLedger } from "./monthly-cost-ledger";
import { salaryCostAliases } from "./monthly-cost-erp-domain";
import { readCostMonth, type CostMonthRow } from "./monthly-costs";
import { listScheduledOperatingCosts } from "./profitability";
import type { Period } from "./period-range";
import { localDateIso } from "./timezone";
import { readTreasuryAccounts } from "./treasury-read";
import { readFiscalVatSummaryIfAvailable } from "./fiscal-ledger";
import { buildTreasuryTaxPosition } from "./treasury-tax-position";

function cents(value: number | string) {
  const result = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(result)) throw Error("Importe fuera del rango admitido");
  return result;
}

function sumCents(values: number[]) {
  const sum = values.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(sum)) throw Error("Total fuera del rango admitido");
  return sum;
}

function section(name: "treasury" | "results" | "obligations" | "contracts", month: string) {
  return `/administration/${name}?month=${encodeURIComponent(month)}`;
}

function contractHref(contractId: string, month: string) {
  return section("contracts", month) + "&contract=" + encodeURIComponent(contractId);
}

// The page supplies an actor only after checking payables write permission.
// Commit the materializer before entering the repeatable-read, read-only snapshot.
async function refreshContracts(companyId: number, month: string, today: string, actor?: string): Promise<Priority[]> {
  if (!actor || month !== today.slice(0, 7) || !await hasContractInstallments(companyId)) return [];
  const result = await withCompanyContext(companyId, tx =>
    materializeDueContractInstallments(tx, companyId, actor, today));
  return (result.blocked ?? []).map(item => ({
    kind: "contractBlocked", label: item.message, sourceLabel: "Contrato",
    href: contractHref(item.contractId, item.period),
  }));
}

async function resultPeriod(companyId: number, month: string, hasExpenses: boolean) {
  dailyDate.parse(month + "-01");
  const metrics = await getAdminMetrics(companyId, { kind: "month", key: month });
  const ledger = await readMonthlyCostLedger(companyId);
  const costs = ledger && month >= ledger.state.baselineMonth ? readCostMonth(ledger.state, month) : null;
  const legacyCosts = costs ? [] : await listScheduledOperatingCosts(companyId, month);
  const expenses = hasExpenses
    ? await withCompanyContext(companyId, (tx) => readOccasionalExpenses(tx, companyId, month))
    : [];
  const href = section("results", month);
  const qualityIssues: Priority[] = hasExpenses
    ? []
    : [
        {
          kind: "expenseMetadata",
          label: "El detalle de gastos ocasionales todavía no está disponible",
          sourceLabel: "Gastos ocasionales",
          href,
        },
      ];
  const costNames = new Map(costs?.rows.map((r) => [r.id, r.name]));
  const occasionalExpenses = expenses.map((e) => ({
    costId: e.costId,
    concept: costNames.get(e.costId) ?? e.detail,
    detail: e.detail,
    date: e.date,
    gross: Number(e.gross) / 100,
    recognized: Number(e.recognized) / 100,
    vatCredit: Number(e.vatCredit) / 100,
    settlement: e.settlement,
    obligationId: e.obligationId,
    movementId: e.movementId,
    sourceLabel: "Gasto ocasional",
    href: href + "&cost=" + encodeURIComponent(e.costId),
  }));
  const occasional = sumCents(expenses.map((e) => Number(e.recognized)));
  const expenseIds = new Set(expenses.map((e) => e.costId));
  const legacyRows = legacyCosts
    .filter((cost) => !cost.payrollEmployee)
    .map(
      (cost): CostMonthRow => ({
        id: "expense:" + cost.id,
        name: cost.concept,
        source: "expense",
        versionFrom: cost.startMonth,
        amountCents: cents(cost.amount),
        provisionCents: 0,
        chargesCents: 0,
        totalCents: cost.included ? cents(cost.amount) : 0,
        status: cost.included ? "included" : cost.overrideIncluded === false ? "suspended" : "pending",
      }),
    );
  const recurringItems = (costs?.rows ?? legacyRows)
    .filter((r) => !expenseIds.has(r.id) && !["expired", "inactive"].includes(r.status))
    .map((r) => ({
      ...r,
      sourceLabel: r.source === "salary" ? "Sueldos" : "Costos mensuales",
      href: href + "&cost=" + encodeURIComponent(r.id),
    }));
  const net = cents(metrics.sales.current);
  const cogs = metrics.missingCostSales ? null : cents(metrics.margin.grossCost);
  const gross = cogs === null ? null : net - cogs;
  // The monthly cost ledger already recognizes every occasional expense once.
  const operating = cents(metrics.margin.operatingCosts);
  const pendingCosts =
    costs?.pending ??
    legacyCosts.filter((cost) => cost.durationMonths === null && !cost.included && !cost.payrollEmployee)
      .length;
  const result = gross === null || pendingCosts ? null : (gross - operating) / 100;
  return {
    metrics,
    summary: {
      month,
      netSales: net / 100,
      cogs: cogs === null ? null : cogs / 100,
      grossMargin: gross === null ? null : gross / 100,
      marginPercent: gross === null || !net ? null : (gross / net) * 100,
      recurringCosts: hasExpenses ? (operating - occasional) / 100 : null,
      payrollCosts: metrics.margin.payrollCosts,
      occasionalCosts: hasExpenses ? occasional / 100 : null,
      vatCredit: hasExpenses ? sumCents(expenses.map((e) => Number(e.vatCredit))) / 100 : null,
      result,
      qualityIssues,
      missingCostSales: metrics.missingCostSales,
      pendingCosts,
      recurringItems,
      occasionalExpenses,
      sourceLabel: "Resultado gerencial",
      href,
    },
  };
}

async function managerial(companyId: number, month: string) {
  const availability = await queryWithCompanyContext<{ ready: boolean }>(
    companyId,
    "SELECT to_regclass('public.admin_occasional_expenses') IS NOT NULL AS ready",
  );
  const current = await resultPeriod(companyId, month, availability.rows[0].ready);
  const previous = await resultPeriod(companyId, shiftMonthKey(month, -1), availability.rows[0].ready);
  const previousResult = previous.summary.result;
  const result = current.summary.result;
  return {
    metrics: current.metrics,
    results: {
      ...current.summary,
      previousResult,
      changePercent:
        result === null || previousResult === null || previousResult === 0
          ? null
          : ((cents(result) - cents(previousResult)) / Math.abs(cents(previousResult))) * 100,
    },
  };
}

export async function readManagerialResults(
  companyId: number, month: string,
  { today = localDateIso(), materializeAs, includeContracts = false }: {
    today?: string; materializeAs?: string; includeContracts?: boolean;
  } = {},
) {
  const blocked = await refreshContracts(companyId, month, today, materializeAs);
  return withCompanyReadSnapshot(companyId, async () => {
    const { results } = await managerial(companyId, month);
    const items = includeContracts ? await readContractCostItems(companyId, month) : [];
    const notices = !includeContracts && blocked.length ? [{
      kind: "contractsIncomplete",
      label: "No se pudieron generar todas las cuotas de contratos. Pedí una revisión a Administración.",
      sourceLabel: "Contratos",
      href: "",
    }] : blocked;
    return {
      ...results,
      contractItems: items.map(item => ({ ...item, href: contractHref(item.contractId, month) })),
      qualityIssues: [...results.qualityIssues, ...notices],
    };
  });
}
export type ManagerialResults = Awaited<ReturnType<typeof readManagerialResults>>;

const movementLabels: Record<string, string> = {
  customer_payment: "Cobro de cliente",
  customer_payment_void: "Anulación de cobro",
  occasional_expense: "Gasto ocasional",
  monthly_cost_payment: "Pago de obligación",
  monthly_cost_reversal: "Reversión de pago",
  transfer: "Transferencia",
  outgoing_echeq_clearing: "Débito de E-cheq",
  outgoing_echeq_reversal: "Corrección de débito de E-cheq",
  echeq_clearing: "Acreditación de E-cheq",
  supplier_payment: "Pago a proveedor",
  manual: "Movimiento manual",
};

async function treasuryWorkspace(companyId: number, period: Period, asOf: string, includeSalaries: boolean, includeContracts = false) {
  dailyDate.parse(asOf);
  const month = period.kind === "month" ? period.key : asOf.slice(0, 7);
  const href = section("treasury", month);
  const balances = await readTreasuryAccounts(companyId, asOf, true);
  const activity = await readTreasuryPeriodMovements(companyId, period, asOf, includeSalaries, includeContracts);
  const periodFlows = new Map<string, { inflow: number; outflow: number }>();
  const movements = activity.flatMap((m) => {
    const amount = Number(m.cents);
    const flows = periodFlows.get(m.accountId) ?? { inflow: 0, outflow: 0 };
    flows[m.direction] += amount;
    periodFlows.set(m.accountId, flows);
    if (m.restricted) return [];
    return {
      id: m.id,
      accountId: m.accountId,
      account: m.account,
      currency: m.currency,
      date: m.date,
      direction: m.direction,
      amount: amount / 100,
      concept: m.concept,
      reference: m.reference,
      sourceType: m.sourceType,
      sourceId: m.sourceId,
      sourceLabel: movementLabels[m.sourceType] ?? m.sourceType,
      href: href + "&movement=" + m.id,
    };
  });
  const accounts = balances.map((a) => {
    const flow = periodFlows.get(a.account_id);
    return {
      id: a.account_id,
      name: a.account,
      accountType: a.account_type,
      institution: a.institution,
      currency: a.currency,
      balance: a.statement_date ? cents(a.balance) / 100 : null,
      recordedBalance: cents(a.balance) / 100,
      statementDate: a.statement_date,
      inflows: (flow?.inflow ?? 0) / 100,
      outflows: (flow?.outflow ?? 0) / 100,
      lastActivity: a.last_activity,
      sourceLabel: a.account,
      href: href + "&account=" + a.account_id,
    };
  });
  const currencies = [...new Set(accounts.map((a) => a.currency))].sort();
  const byCurrency = currencies.map((currency) => {
    const group = accounts.filter((a) => a.currency === currency);
    const recordedBalance = sumCents(group.map((a) => cents(a.recordedBalance))) / 100;
    const missingOpening = group.filter((a) => a.balance === null).length;
    return { currency, balance: missingOpening ? null : recordedBalance, recordedBalance, missingOpening };
  });
  const reconciliation = await getBankReconciliationSummary(companyId, period);
  const vat = await readFiscalVatSummaryIfAvailable(companyId, month);
  const taxPosition = buildTreasuryTaxPosition({
    vat,
    accounts: balances.map((account) => ({
      id: account.account_id,
      accountType: account.account_type,
      currency: account.currency,
    })),
    movements: activity.map((movement) => ({
      accountId: movement.accountId,
      currency: movement.currency,
      direction: movement.direction,
      amount: Number(movement.cents) / 100,
      concept: movement.concept,
      sourceType: movement.sourceType,
    })),
  });
  const differences = (await readEcheqReconciliationIssues(companyId)).rows.map((r) => ({
    paymentId: r.payment_id,
    reference: r.reference,
    difference: Number(r.difference),
    sourceLabel: "Conciliación de E-cheqs",
    href: href + "&payment=" + r.payment_id,
  }));
  return {
    period,
    asOf,
    accounts,
    byCurrency,
    movements,
    differences,
    pendingReconciliations: reconciliation.pendingLines + reconciliation.partialLines,
    taxPosition,
    sourceLabel: "Cuentas de tesorería",
    href,
  };
}

export function readTreasuryWorkspace(
  companyId: number, period: Period, asOf = localDateIso(),
  { includeSalaries = true, includeContracts = false }: { includeSalaries?: boolean; includeContracts?: boolean } = {},
) {
  return withCompanyReadSnapshot(companyId, () => treasuryWorkspace(companyId, period, asOf, includeSalaries, includeContracts));
}
export type TreasuryWorkspaceData = Awaited<ReturnType<typeof readTreasuryWorkspace>>;

const obligationLabels = {
  contract: "Contrato",
  salary: "Sueldos",
  supplier: "Compra a proveedor",
  echeq: "E-cheq emitido",
  tax: "Obligación fiscal",
  service: "Servicio",
  occasional: "Gasto ocasional",
  manual: "Obligación manual",
};
type ObligationKind = keyof typeof obligationLabels;
type DueBucket = "overdue" | "today" | "sevenDays" | "later" | "undated" | "closed";

function dueBucket(date: string | null, open: boolean, today: string, limit: string): DueBucket {
  if (!open) return "closed";
  if (!date) return "undated";
  if (date < today) return "overdue";
  if (date === today) return "today";
  return date <= limit ? "sevenDays" : "later";
}

async function unifiedObligations(
  companyId: number,
  today: string,
  month = today.slice(0, 7),
  includeSalaries = true,
) {
  dailyDate.parse(today);
  const schema = await readOutgoingEcheqSchema(companyId);
  const costs = schema.costs
    ? await withCompanyContext(companyId, (tx) =>
        readCostObligations(tx, companyId, schema.sourceColumns, includeSalaries),
      )
    : [];
  const { data } = await getAccountsPayable(companyId, today, costs, { includeSalaries });
  // A salary becomes due on the first day of the following month. Keep each
  // unconfirmed, open earned period available on today's operational page.
  if (includeSalaries && schema.costs && schema.ledger) {
    const ledger = await readMonthlyCostLedger(companyId);
    if (ledger && ledger.state.baselineMonth < month) {
      const { rows } = await queryWithCompanyContext<{ period: string; employee: string | null }>(companyId,
        `SELECT to_char(month,'YYYY-MM') AS period, NULL AS employee
           FROM admin_finance_monthly_closures WHERE empresa_id=$1 AND status='closed'
         UNION ALL
         SELECT to_char(m.periodo,'YYYY-MM'), 'salary:'||c.id::text
           FROM admin_sueldo_movimientos m JOIN admin_sueldos_config c
             ON c.empresa_id=m.empresa_id AND c.profile_id=m.profile_id
          WHERE m.empresa_id=$1 AND m.tipo IN ('pago','retiro') AND m.monto<>0`, [companyId]);
      const excluded = new Set(rows.map(row => row.period + ":" + (row.employee ?? "")));
      for (const cost of costs) if (!cost.cancelled) {
        for (const costId of salaryCostAliases(ledger.state, cost.costId)) excluded.add(cost.month + ":" + costId);
      }
      for (let earned = ledger.state.baselineMonth; earned < month; earned = shiftMonthKey(earned, 1)) {
        if (excluded.has(earned + ":")) continue;
        for (const row of readCostMonth(ledger.state, earned).rows) {
          if (row.source !== "salary" || row.status !== "included" || row.amountCents <= 0 || excluded.has(earned + ":" + row.id)) continue;
          data.push({
            id: row.id.slice(7) + ":" + earned, costId: row.id, provider: row.name,
            concept: "Sueldo base estimado · pendiente de confirmar", source: "sueldo", status: "sueldo",
            total: row.amountCents / 100, paid: 0, balance: row.amountCents / 100,
            date: shiftMonthKey(earned, 1) + "-01", scheduledAmount: 0, scheduledDate: null,
          });
        }
      }
    }
  }
  const instruments = new Map(
    data
      .filter((r) => r.sourceObligationId && ["issued", "accepted", "cleared"].includes(r.status))
      .map((r) => [r.sourceObligationId, String(r.id)]),
  );
  const costsById = new Map(costs.map((cost) => [String(cost.id), cost]));
  const end = new Date(today + "T12:00:00Z");
  end.setUTCDate(end.getUTCDate() + 7);
  const limit = end.toISOString().slice(0, 10);
  const href = section("obligations", month);
  const qualityIssues: Priority[] = [];
  if (!schema.costs)
    qualityIssues.push({
      kind: "costObligations",
      label: "Falta el registro de obligaciones de costos",
      sourceLabel: "Obligaciones de costos",
      href,
    });
  if (!schema.sourceColumns)
    qualityIssues.push({
      kind: "instrumentLinks",
      label: "El vínculo entre E-cheqs y obligaciones todavía no está disponible",
      sourceLabel: "E-cheqs emitidos",
      href,
    });
  const kinds: Record<string, ObligationKind> = {
    contrato: "contract",
    compra: "supplier",
    echeq: "echeq",
    sueldo: "salary",
    impuesto: "tax",
    servicio: "service",
  };
  const rows = data
    .map((r) => {
      let kind = kinds[r.source] ?? "manual";
      const linkedCost = r.sourceObligationId ? costsById.get(String(r.sourceObligationId)) : undefined;
      const costId = r.costId ?? linkedCost?.costId;
      const cost = linkedCost ?? costsById.get(String(r.id));
      if (r.source !== "echeq" && cost?.salarySensitive) kind = "salary";
      if (r.source !== "echeq" && costId?.startsWith("expense:occasional:")) kind = "occasional";
      const id = String(r.id);
      const balance = r.amountUnknown ? null : cents(r.balance) / 100;
      const bucket = r.source === "sueldo"
        ? balance !== null && balance <= 0 ? "closed" as const : "estimate" as const
        : dueBucket(r.date, balance === null || balance > 0, today, limit);
      const status = balance !== null && balance > 0 && r.paid > 0 ? "partial" : r.status;
      const currency = ["echeq", "costo_mensual", "contrato"].includes(r.source) ? (r.currency ?? null) : "ARS";
      const key = r.source + ":" + id;
      return {
        key,
        id,
        kind,
        costId: costId ?? null,
        contractId: r.contractId ?? null,
        installmentId: r.installmentId ?? null,
        installmentNumber: r.installmentNumber ?? null,
        salaryPeriod: r.source === "sueldo" && r.date ? shiftMonthKey(r.date.slice(0, 7), -1) : cost?.salarySensitive ? cost.month : null,
        source: r.source,
        sourceLabel: obligationLabels[kind],
        concept: r.concept,
        beneficiary: r.provider,
        original: r.amountUnknown ? null : cents(r.total) / 100,
        paid: cents(r.paid) / 100,
        currency,
        balance,
        dueDate: r.date,
        bucket,
        status,
        accountId: r.accountId ?? null,
        instrumentId: instruments.get(id) ?? null,
        sourceObligationId: r.sourceObligationId ?? null,
        estimated: ["sueldo", "impuesto", "servicio"].includes(r.source),
        scheduledAmount: r.scheduledAmount,
        scheduledDate: r.scheduledDate,
        href: r.contractId ? contractHref(r.contractId, month) : href + "&item=" + encodeURIComponent(key),
      };
    })
    .sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.key.localeCompare(b.key));
  const debtRows = rows;
  function totalFor(currency: string, bucket?: DueBucket, estimatesOnly = false) {
    if (!schema.costs) return null;
    const group = (estimatesOnly ? rows : debtRows).filter(
      (r) =>
        r.bucket !== "closed" &&
        (!estimatesOnly || r.estimated) &&
        (!bucket || r.bucket === bucket) &&
        (r.currency === currency || r.currency === null),
    );
    if (group.some((r) => r.balance === null || r.currency === null)) return null;
    return sumCents(group.map((r) => cents(r.balance!))) / 100;
  }
  return {
    today,
    rows,
    qualityIssues,
    canInstrument: schema.sourceColumns && schema.costs && schema.ledger,
    total: totalFor("ARS"),
    estimated: totalFor("ARS", undefined, true),
    overdue: totalFor("ARS", "overdue"),
    dueToday: totalFor("ARS", "today"),
    dueSevenDays: totalFor("ARS", "sevenDays"),
    byCurrency: [...new Set(rows.map((r) => r.currency).filter((c) => c !== null))]
      .sort()
      .map((currency) => ({ currency, balance: totalFor(currency) })),
    next: debtRows.find((r) => r.bucket === "today" || r.bucket === "sevenDays" || r.bucket === "later") ?? null,
    sourceLabel: "Obligaciones pendientes",
    href,
  };
}

type ObligationReadOptions = { includeSalaries?: boolean; materializeAs?: string };

export async function readUnifiedObligations(
  companyId: number,
  today: string,
  { includeSalaries = true, materializeAs }: ObligationReadOptions = {},
) {
  const month = today.slice(0, 7);
  const blocked = await refreshContracts(companyId, month, today, materializeAs);
  return withCompanyReadSnapshot(companyId, async () => {
    const data = await unifiedObligations(companyId, today, month, includeSalaries);
    return { ...data, qualityIssues: [...data.qualityIssues, ...blocked] };
  });
}
export type UnifiedObligationsData = Awaited<ReturnType<typeof readUnifiedObligations>>;

type Priority = { kind: string; label: string; sourceLabel: string; href: string };
export async function readAdministrationOverview(
  companyId: number,
  month: string,
  today: string,
  { includeSalaries = true, materializeAs }: ObligationReadOptions = {},
) {
  const blocked = await refreshContracts(companyId, month, today, materializeAs);
  return withCompanyReadSnapshot(companyId, async () => {
    const { metrics, results } = await managerial(companyId, month);
    const treasury = await treasuryWorkspace(companyId, { kind: "month", key: month }, today, includeSalaries);
    const currentMonth = today.slice(0, 7);
    const debts = await unifiedObligations(companyId, today, currentMonth, includeSalaries);
    const arsTreasury = treasury.byCurrency.find((g) => g.currency === "ARS");
    const available = arsTreasury?.balance ?? null;
    const stock = metrics.stock.missingCosts ? null : cents(metrics.stock.value) / 100;
    const receivables = cents(metrics.receivables.openTotal) / 100;
    const obligations = debts.total;
    const salaryComplete = includeSalaries;
    const missingObligationRegister = debts.qualityIssues.some((issue) => issue.kind === "costObligations");
    const openDebtRows = debts.rows.filter((row) => row.bucket !== "closed");
    const availability = {
      available: !arsTreasury
        ? ("no-ars-account" as const)
        : arsTreasury.balance === null
          ? ("missing-opening-balance" as const)
          : null,
      obligations: !salaryComplete
        ? ("salaries-hidden" as const)
        : missingObligationRegister
          ? ("missing-obligation-register" as const)
          : openDebtRows.some((row) => row.currency === null)
            ? ("missing-obligation-currency" as const)
            : openDebtRows.some((row) => row.balance === null)
              ? ("missing-obligation-amount" as const)
              : null,
      stock: stock === null ? ("missing-stock-cost" as const) : null,
      patrimony: !salaryComplete
        ? ("salaries-hidden" as const)
        : available === null
          ? (!arsTreasury ? ("no-ars-account" as const) : ("missing-opening-balance" as const))
          : stock === null
            ? ("missing-stock-cost" as const)
            : obligations === null
              ? missingObligationRegister
                ? ("missing-obligation-register" as const)
                : openDebtRows.some((row) => row.currency === null)
                  ? ("missing-obligation-currency" as const)
                  : ("missing-obligation-amount" as const)
              : null,
    };
    const patrimony =
      !salaryComplete || available === null || stock === null || obligations === null
        ? null
        : sumCents([cents(available), cents(receivables), cents(stock), -cents(obligations)]) / 100;
    const priorities: Priority[] = [];
    for (const r of openDebtRows) {
      if (r.bucket === "later" && r.balance !== null && r.currency !== null)
        continue;
      const missing =
        r.balance === null
          ? "Falta el importe"
          : r.currency === null
            ? "Falta la moneda"
            : r.bucket === "undated"
              ? "Falta el vencimiento"
              : "";
      priorities.push({
        kind: r.bucket,
        label: [missing, r.beneficiary, r.concept].filter(Boolean).join(" · "),
        sourceLabel: r.sourceLabel,
        href: r.href,
      });
    }
    for (const a of treasury.accounts.filter((a) => a.balance === null)) {
      priorities.push({
        kind: "opening",
        label: "Falta el saldo inicial de " + a.name,
        sourceLabel: a.sourceLabel,
        href: a.href,
      });
    }
    if (!treasury.accounts.some((a) => a.currency === "ARS"))
      priorities.push({
        kind: "opening",
        label: "Sin cuenta activa en pesos",
        sourceLabel: treasury.sourceLabel,
        href: treasury.href,
      });
    if (treasury.pendingReconciliations)
      priorities.push({
        kind: "reconciliation",
        label: `${treasury.pendingReconciliations} líneas de extracto por conciliar`,
        sourceLabel: treasury.sourceLabel,
        href: treasury.href,
      });
    for (const issue of treasury.differences)
      priorities.push({
        kind: "echeqDifference",
        label: "Revisar diferencia en el cobro " + (issue.reference || issue.paymentId),
        sourceLabel: issue.sourceLabel,
        href: issue.href,
      });
    if (metrics.stock.missingCosts)
      priorities.push({
        kind: "stockCost",
        label: `${metrics.stock.missingCosts} productos con stock sin costo`,
        sourceLabel: "Stock valorizado",
        href: "/products",
      });
    if (results.missingCostSales)
      priorities.push({
        kind: "salesCost",
        label: `${results.missingCostSales} ventas con costo incompleto`,
        sourceLabel: results.sourceLabel,
        href: results.href,
      });
    if (results.pendingCosts)
      priorities.push({
        kind: "pendingCosts",
        label: `${results.pendingCosts} gastos por confirmar`,
        sourceLabel: results.sourceLabel,
        href: results.href,
      });
    priorities.push(...results.qualityIssues, ...debts.qualityIssues, ...blocked);
    const foreignCurrencies = [
      ...new Set([
        ...treasury.byCurrency.map((group) => group.currency),
        ...debts.byCurrency.map((group) => group.currency),
      ]),
    ]
      .filter((currency) => currency !== "ARS")
      .sort();
    const foreignPositions = foreignCurrencies.map((currency) => {
      const treasuryGroup = treasury.byCurrency.find((group) => group.currency === currency);
      const debtGroup = debts.byCurrency.find((group) => group.currency === currency);
      const assets = treasuryGroup?.balance ?? (treasuryGroup ? null : 0);
      const foreignObligations = debtGroup?.balance ?? (debtGroup ? null : 0);
      return {
        currency,
        assets,
        obligations: foreignObligations,
        net:
          salaryComplete && assets !== null && foreignObligations !== null
            ? sumCents([cents(assets), -cents(foreignObligations)]) / 100
            : null,
      };
    });
    return {
      month,
      asOf: today,
      available,
      receivables,
      stock,
      obligations,
      estimatedObligations: debts.estimated,
      patrimony,
      result: results.result,
      salaryComplete,
      availability,
      foreignBalances: treasury.byCurrency.filter((g) => g.currency !== "ARS"),
      foreignPositions,
      priorities,
      sources: {
        available: treasury.href,
        receivables: "/payments/accounts",
        stock: "/products",
        obligations: debts.href,
        patrimony: "/administration?month=" + month,
        result: results.href,
      },
    };
  });
}
export type AdministrationOverview = Awaited<ReturnType<typeof readAdministrationOverview>>;
