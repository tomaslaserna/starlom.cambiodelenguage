import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { unstable_getResponseFromNextConfig } = require("next/experimental/testing/server");
const webRoot = fileURLToPath(new URL("../", import.meta.url));

function loadWebModule(file, substitutes = new Map(), modules = new Map()) {
  const path = [file, `${file}.ts`, `${file}.tsx`].find(existsSync);
  assert.ok(path, `Expected source module ${file}`);
  if (modules.has(path)) return modules.get(path).exports;
  const loaded = { exports: {} };
  modules.set(path, loaded);
  const source = readFileSync(path, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const localRequire = (specifier) => {
    if (substitutes.has(specifier)) return substitutes.get(specifier);
    if (specifier.startsWith("@/")) {
      return loadWebModule(resolve(webRoot, "src", specifier.slice(2)), substitutes, modules);
    }
    if (specifier.startsWith(".")) {
      return loadWebModule(resolve(dirname(path), specifier), substitutes, modules);
    }
    return require(specifier);
  };
  Function("module", "exports", "require", compiled)(loaded, loaded.exports, localRequire);
  return loaded.exports;
}

const destinations = [
  { href: "/administration", label: "Administración", permission: "admin.balance.ver" },
  { href: "/administration/results", label: "Resultados", permission: "admin.metricas.ver" },
  { href: "/administration/treasury", label: "Tesorería", permission: "admin.tesoreria.ver" },
  { href: "/administration/obligations", label: "Obligaciones", permission: "admin.cuentas_por_pagar.ver" },
  { href: "/administration/contracts", label: "Contratos", permission: "admin.cuentas_por_pagar.ver" },
];
const allPermissions = destinations.map(({ permission }) => permission);

function renderSidebar(pathname, query, permissions = allPermissions, indicators = {}) {
  const substitutes = new Map([
    ["next/navigation", { usePathname: () => pathname, useSearchParams: () => new URLSearchParams(query) }],
    ["@/components/ui", { AppIcon: () => null, cn: (...classes) => classes.join(" ") }],
    ["@/lib/auth", {}],
    ["@/lib/db", {}],
  ]);
  const { authorizedNavigationSections, emptyNavigationIndicators } = loadWebModule(resolve(webRoot, "src/lib/navigation.ts"), substitutes);
  const { ShellNavigation } = loadWebModule(resolve(webRoot, "src/components/shell-navigation.tsx"), substitutes);
  const sections = authorizedNavigationSections({ allowedPermissionKeys: new Set(permissions) })
    .filter(({ label }) => label === "Administración");
  return renderToStaticMarkup(createElement(ShellNavigation, {
    active: pathname.startsWith("/administration") ? "administration" : "home",
    sections,
    indicators: { ...emptyNavigationIndicators(), ...indicators },
  }));
}

function anchors(markup) {
  return [...markup.matchAll(/<a\b([^>]*)>.*?<span[^>]*>([^<]*)<\/span>.*?<\/a>/g)]
    .map(([, attrs, label]) => ({ href: attrs.match(/\bhref="([^"]+)"/)?.[1], label }));
}

test("renders the five Administration destinations as actual anchors carrying the selected month", () => {
  const markup = renderSidebar("/administration/results", "month=2026-11&notice=guardado");
  assert.deepEqual(anchors(markup), destinations.map(({ href, label }) => ({ href: `${href}?month=2026-11`, label })));
  assert.match(markup, /<a aria-current="page"[^>]*href="\/administration\/results\?month=2026-11"/);
});

test("marks Contracts as current and shows its actionable count on the link", () => {
  const markup = renderSidebar("/administration/contracts", "month=2026-11&contract=selected", ["admin.cuentas_por_pagar.ver"], { contracts: 2 });
  assert.match(markup, /<a aria-current="page"[^>]*href="\/administration\/contracts\?month=2026-11"[^>]*>.*?Contratos.*?>2<\/span>.*?<\/a>/);
  assert.deepEqual(anchors(markup), [
    { href: "/administration/obligations?month=2026-11", label: "Obligaciones" },
    { href: "/administration/contracts?month=2026-11", label: "Contratos" },
  ]);
});

test("does not carry invalid or unrelated month selections into Administration links", () => {
  const expected = destinations.map(({ href, label }) => ({ href, label }));
  assert.deepEqual(anchors(renderSidebar("/administration/treasury", "month=2026-13")), expected);
  assert.deepEqual(anchors(renderSidebar("/administration/treasury", "month=2026-11&month=2026-12")), expected);
  assert.deepEqual(anchors(renderSidebar("/sales", "month=2026-11")), expected);
});

test("omits destinations without their read permission from the server-authorized sidebar", () => {
  assert.deepEqual(anchors(renderSidebar("/administration/treasury", "month=2026-11", ["admin.tesoreria.ver"])), [
    { href: "/administration/treasury?month=2026-11", label: "Tesorería" },
  ]);
  assert.deepEqual(anchors(renderSidebar("/sales", "", [])), []);
});

test("redirects old finance routes with a temporary status while preserving the month", async () => {
  const { default: nextConfig } = loadWebModule(resolve(webRoot, "next.config.ts"));
  for (const [source, destination] of [
    ["/balance", "/administration/results"],
    ["/cash", "/administration/treasury"],
    ["/rentabilidad", "/administration/results"],
    ["/treasury/cash-flow", "/administration/treasury"],
    ["/treasury/accounts-payable", "/administration/obligations"],
  ]) {
    const response = await unstable_getResponseFromNextConfig({
      url: `https://starlim.test${source}?month=2026-11`,
      nextConfig,
    });
    assert.equal(response.status, 307, source);
    assert.equal(response.headers.get("location"), `https://starlim.test${destination}?month=2026-11`, source);
  }
});

function loadPage(file, permissions, overrides = new Map()) {
  const substitutes = new Map([
    ["@/lib/auth", { requireStaffSession: async () => ({ role: "administrative", companyId: "1" }) }],
    ["@/lib/db", { queryWithCompanyContext: async () => { throw new Error("Unexpected finance read"); } }],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION: { resource: "admin.cuentas_por_pagar", action: "ver" },
      ADMIN_BALANCE_READ_PERMISSION: { resource: "admin.balance", action: "ver" },
      ADMIN_BALANCE_WRITE_PERMISSION: { resource: "admin.balance", action: "editar" },
      ADMIN_METRICS_READ_PERMISSION: { resource: "admin.metricas", action: "ver" },
      ADMIN_METRICS_WRITE_PERMISSION: { resource: "admin.metricas", action: "editar" },
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: { resource: "admin.cuentas_por_pagar", action: "editar" },
      ADMIN_SALARIES_READ_PERMISSION: { resource: "admin.sueldos", action: "ver" },
      ADMIN_TREASURY_READ_PERMISSION: { resource: "admin.tesoreria", action: "ver" },
      ADMIN_TREASURY_WRITE_PERMISSION: { resource: "admin.tesoreria", action: "editar" },
      sessionAllows: async (_session, required) => required.some((permission) => permission && permissions.includes(`${permission.resource}.${permission.action}`)),
    }],
    ["@/components/module-page", {}],
    ["@/components/ui", { cn: (...classes) => classes.join(" ") }],
    ["@/lib/admin-metrics", { getAccountsPayable: () => { throw new Error("Unexpected finance read"); } }],
    ["@/lib/finance", { getBalanceDashboard: () => { throw new Error("Unexpected finance read"); } }],
    ["@/lib/administration-closure", {}],
    ["@/lib/monthly-cost-ledger", {}],
    ["@/lib/profitability", {}],
    ["@/lib/treasury-read", {}],
    ["./actions", {}],
    ["./workspace", { CostObligationsWorkspace: () => null, ErpMonthlyCostsWorkspace: () => null }],
    ["./obligations-workspace", { ObligationsWorkspace: (props) => createElement("div", null, JSON.stringify(props.data)) }],
    ["./treasury-workspace", {}],
  ]);
  return loadWebModule(resolve(webRoot, "src/app/administration", file), new Map([...substitutes, ...overrides])).default;
}

function* elements(tree) {
  if (Array.isArray(tree)) {
    for (const child of tree) yield* elements(child);
  } else if (tree?.props) {
    yield tree;
    yield* elements(tree.props.children);
  }
}

function textContent(tree) {
  if (Array.isArray(tree)) return tree.map(textContent).join(" ");
  if (tree?.props) return textContent(tree.props.children);
  return typeof tree === "string" || typeof tree === "number" ? String(tree) : "";
}

function financialReads() {
  const calls = [];
  const record = (name, value) => async () => { calls.push(name); return value; };
  const metrics = { sales: { current: 100, grossCurrent: 121, deltaPercent: null }, margin: { grossCost: 50, grossProfit: 50, operatingCosts: 20, scheduledCosts: 15, payrollCosts: 5, operatingResult: 30 }, stock: { value: 80, units: 8 }, receivables: { openTotal: 60 } };
  const reconciliation = { ready: false, pendingLines: 912, partialLines: 7, activeAccounts: 1, coveragePercent: 25 };
  const substitutes = new Map([
    ["@/lib/administration-daily-read", {
      readAdministrationOverview: record("daily overview", {
        month: "2026-11", asOf: "2026-11-24", available: 100, receivables: 60, stock: 80,
        obligations: 0, estimatedObligations: 0, patrimony: 240, result: 30, salaryComplete: true,
        availability: { available: null, obligations: null, stock: null, patrimony: null },
        foreignBalances: [], foreignPositions: [], priorities: [],
        sources: { available: "#", receivables: "#", stock: "#", obligations: "#", patrimony: "#", result: "#" },
      }),
      readManagerialResults: record("daily results", {
        month: "2026-11", netSales: 100, cogs: 50, grossMargin: 50, marginPercent: 50,
        recurringCosts: 15, occasionalCosts: 5, vatCredit: 1, result: 30,
        payrollCosts: 0, previousResult: 20, changePercent: 50, missingCostSales: 0,
        pendingCosts: 0, recurringItems: [{
          id: "salary:reserved", name: "Sueldo Persona Reservada", source: "salary", sourceLabel: "Sueldos",
          status: "included", totalCents: 5000, href: "/administration/results?month=2026-11&cost=salary%3Areserved",
        }], occasionalExpenses: [], qualityIssues: [],
        sourceLabel: "Resultado gerencial", href: "/administration/results?month=2026-11",
      }),
      readTreasuryWorkspace: record("daily treasury", {
        period: { kind: "month", key: "2026-11" }, asOf: "2026-11-24", accounts: [], byCurrency: [], movements: [],
        differences: [], pendingReconciliations: 0, sourceLabel: "Cuentas de tesorería",
        href: "/administration/treasury?month=2026-11",
      }),
      readUnifiedObligations: async (_company, _today, { includeSalaries = true } = {}) => {
        calls.push("payables");
        return {
          today: "2026-11-24", total: 0, estimated: 0, overdue: 0, dueToday: 0, dueSevenDays: 0,
          byCurrency: [], next: null, qualityIssues: [], sourceLabel: "Obligaciones pendientes", href: "/administration/obligations?month=2026-11",
          rows: includeSalaries ? [{ key: "sueldo:reserved", id: "reserved", kind: "salary", costId: null, salaryPeriod: "2026-11", source: "sueldo", sourceLabel: "Sueldos", concept: "Sueldo", beneficiary: "Sueldo Persona Reservada", original: 1234, paid: 300, balance: 934, currency: "ARS", dueDate: "2026-12-01", bucket: "estimate", status: "sueldo", accountId: null, instrumentId: null, sourceObligationId: null, estimated: true, scheduledAmount: 0, scheduledDate: null, href: "#" }] : [],
        };
      },
    }],
    ["@/lib/outgoing-echeqs-read", { readOutgoingEcheqs: record("outgoing instruments", []) }],
    ["@/lib/admin-metrics", {
      getAdministrationPositionMetrics: record("position", { stock: metrics.stock, receivables: metrics.receivables }),
      getManagerialResultMetrics: record("results", { sales: metrics.sales, margin: metrics.margin }),
      getAccountsPayable: record("payables", { data: [], meta: { total: 0, count: 0 } }),
      getAccumulatedOperatingResult: record("accumulated", { months: 1, startMonth: "2026-11", operatingResult: 30 }),
      getCashflow: record("cashflow", {}),
    }],
    ["@/lib/finance", {
      getBalanceDashboard: record("combined dashboard", { metrics }),
      getTreasuryBalances: record("treasury", { meta: { available: 100, echecks: 0, total: 100 } }),
      getTreasuryBalanceTotals: record("treasury totals", { available: 100, echecks: 0, total: 100 }),
      getBankReconciliationSummary: record("reconciliation", reconciliation),
      getBankReconciliationWorkspace: record("reconciliation records", {}),
    }],
    ["@/lib/administration-closure", { getAdministrationMonthClosure: record("closure", null) }],
    ["@/lib/monthly-cost-ledger", {
      readMonthlyCostLedger: record("cost ledger", null),
    }],
    ["@/lib/monthly-cost-aggregates", { readMonthlyCostStatus: record("cost status", { initialized: false, totals: null }) }],
    ["@/lib/profitability", {
      getBreakEvenStatus: record("profitability", { complete: true }),
      listScheduledOperatingCosts: record("costs", []),
    }],
    ["@/lib/treasury-read", {
      getCollectionsBreakdown: record("collections", {}),
      readTreasuryAccounts: record("daily accounts", []),
    }],
    ["./treasury-workspace", { TreasuryWorkspace: () => null }],
  ]);
  return { calls, substitutes };
}

test("a single destination permission authorizes only reads needed by that destination", async () => {
  for (const [file, permission, expected] of [
    ["page.tsx", "admin.balance.ver", ["daily overview"]],
    ["results/page.tsx", "admin.metricas.ver", ["daily results"]],
    ["treasury/page.tsx", "admin.tesoreria.ver", ["daily treasury", "outgoing instruments"]],
    ["obligations/page.tsx", "admin.cuentas_por_pagar.ver", ["outgoing instruments", "payables"]],
  ]) {
    const { calls, substitutes } = financialReads();
    await loadPage(file, [permission], substitutes)({ searchParams: Promise.resolve({ month: "2026-11" }) });
    assert.deepEqual(calls.sort(), expected, file);
  }
});

test("Overview totals never open the detailed Treasury workspace reader", async () => {
  const { calls, substitutes } = financialReads();
  const page = loadPage("page.tsx", ["admin.balance.ver", "admin.tesoreria.ver"], substitutes);
  await page({ searchParams: Promise.resolve({ month: "2026-11" }) });
  assert.deepEqual(calls, ["daily overview"]);
});

test("Obligations includes the shared salary debt only for users allowed to read payroll", async () => {
  for (const canReadSalaries of [false, true]) {
    const { substitutes } = financialReads();
    const permissions = ["admin.cuentas_por_pagar.ver"];
    if (canReadSalaries) permissions.push("admin.sueldos.ver");
    const selected = [];
    substitutes.set("@/lib/administration-daily-read", {
      readUnifiedObligations: async (_company, _today, options) => {
        selected.push(options?.includeSalaries);
        return { today: "2026-11-24", total: 0, estimated: 0, overdue: 0, dueToday: 0, dueSevenDays: 0, byCurrency: [], next: null, qualityIssues: [], sourceLabel: "Obligaciones pendientes", href: "#", rows: [] };
      },
    });
    substitutes.set("@/lib/outgoing-echeqs-read", {
      readOutgoingEcheqs: async (_company, includeSalaries) => {
        selected.push(includeSalaries);
        return [];
      },
    });
    const page = loadPage("obligations/page.tsx", permissions, substitutes);
    await page({ searchParams: Promise.resolve({ month: "2026-11" }) });
    assert.deepEqual(selected, [canReadSalaries, canReadSalaries]);
  }
});

test("Treasury passes salary visibility to both the movement and instrument readers", async () => {
  for (const includeSalaries of [false, true]) {
    const { substitutes } = financialReads();
    const permissions = ["admin.tesoreria.ver"];
    if (includeSalaries) permissions.push("admin.sueldos.ver");
    const selected = [];
    substitutes.set("@/lib/administration-daily-read", {
      readTreasuryWorkspace: async (_company, _period, _today, options) => {
        selected.push(["movements", options?.includeSalaries]);
        return { accounts: [] };
      },
    });
    substitutes.set("@/lib/outgoing-echeqs-read", {
      readOutgoingEcheqs: async (_company, canReadSalaries) => {
        selected.push(["instruments", canReadSalaries]);
        return [];
      },
    });
    const page = loadPage("treasury/page.tsx", permissions, substitutes);
    await page({ searchParams: Promise.resolve({ month: "2026-11" }) });
    assert.deepEqual(selected, [["movements", includeSalaries], ["instruments", includeSalaries]]);
  }
});

test("the legacy payables API applies the same salary visibility as the Obligations page", async () => {
  const { GET } = loadWebModule(resolve(webRoot, "src/app/api/admin/accounts-payable/route.ts"), new Map([
    ["@/lib/route-auth", {
      ADMIN_SALARIES_READ_PERMISSION: { resource: "admin.sueldos", action: "ver" },
      requireApiSession: async () => ({ companyId: 1 }),
      sessionAllows: async () => false,
    }],
    ["@/lib/admin-metrics", {
      getAccountsPayable: async (_company, _today, _costs, { includeSalaries } = { includeSalaries: true }) =>
        includeSalaries ? ["Proveedor", "Empleado reservado"] : ["Proveedor"],
    }],
    ["@/lib/api-response", { ok: (data) => data, handleApiError: (error) => { throw error; } }],
  ]));
  assert.deepEqual(await GET(), ["Proveedor"]);
});

test("Results removes the legacy close conditions and does not open Treasury evidence", async () => {
  const { substitutes, calls } = financialReads();
  const page = loadPage("results/page.tsx", ["admin.metricas.ver", "admin.balance.editar"], substitutes);
  const output = await page({ searchParams: Promise.resolve({ month: "2026-11" }) });
  assert.doesNotMatch(textContent(output), /Condiciones de cierre/);
  assert.equal(calls.includes("reconciliation"), false);
  assert.equal(calls.includes("reconciliation records"), false);
});

test("Results reads account names only when the expense writer can pay from Treasury", async () => {
  for (const canPayNow of [false, true]) {
    const permissions = ["admin.metricas.ver", "admin.metricas.editar"];
    if (canPayNow) permissions.push("admin.tesoreria.editar");
    const { calls, substitutes } = financialReads();
    const page = loadPage("results/page.tsx", permissions, substitutes);
    await page({ searchParams: Promise.resolve({ month: "2026-11" }) });
    assert.equal(calls.includes("daily accounts"), canPayNow);
    assert.equal(calls.includes("reconciliation"), false);
  }
});

test("Results keeps individual salary rows hidden without the salary read permission", async () => {
  for (const canReadSalaries of [false, true]) {
    const permissions = ["admin.metricas.ver"];
    if (canReadSalaries) permissions.push("admin.sueldos.ver");
    const { substitutes } = financialReads();
    const page = loadPage("results/page.tsx", permissions, substitutes);
    const output = await page({ searchParams: Promise.resolve({ month: "2026-11" }) });
    assert.equal(output.props.data.recurringItems.some(({ name }) => name.includes("Persona Reservada")), canReadSalaries);
  }
});

test("Results keeps a reconciled advance on a newly created salary without requiring a legacy cost id", async () => {
  const { substitutes } = financialReads();
  const page = loadPage("results/page.tsx", ["admin.metricas.ver", "admin.sueldos.ver"], substitutes);
  const output = await page({ searchParams: Promise.resolve({ month: "2026-11" }) });
  assert.deepEqual(output.props.salarySettlements["salary:reserved"], {
    status: "pending", beneficiary: "Sueldo Persona Reservada", period: "2026-11",
    original: 1234, paid: 300, balance: 934, obligationId: undefined, source: "sueldo",
    accountId: null, currency: "ARS",
  });
});

test("the scoped metrics readers query only their section's source tables", async () => {
  const sql = [];
  const db = { queryWithCompanyContext: async (_companyId, query) => {
    sql.push(query);
    return { rows: [{ stock_value: "80", stock_units: "8", stock_products: "1", stock_missing_costs: "0", open_sales_total: "60" }] };
  } };
  const modules = new Map([
    ["@/lib/db", db],
    ["@/lib/cost-obligations", {}],
    ["@/lib/monthly-cost-ledger", { monthlyCostAdjustment: async () => ({ expenses: 0, salaries: 0 }) }],
    ["@/lib/monthly-cost-aggregates", { readMonthlyCostAdjustment: async () => ({ expenses: 0, salaries: 0 }) }],
    ["@/lib/supplier-payments-core", {}],
    ["@/lib/cashflow-read", {}],
  ]);
  const readers = loadWebModule(resolve(webRoot, "src/lib/admin-metrics.ts"), modules);
  assert.equal(typeof readers.getAdministrationPositionMetrics, "function");
  await readers.getAdministrationPositionMetrics(1);
  assert.match(sql[0], /FROM current_account_movements/);
  assert.match(sql[0], /JOIN stock_movements/);
  assert.doesNotMatch(sql[0], /FROM (?:admin_sueldos_config|costos_operativos|payments|purchases)\b/);

  await readers.getManagerialResultMetrics(1, { kind: "month", key: "2026-11" });
  assert.match(sql[1], /FROM costos_operativos/);
  assert.doesNotMatch(sql[1], /(?:FROM (?:current_account_movements|payments|purchases)|JOIN stock_movements)\b/);
});

test("Costs receives the same payment eligibility as the payment section", async (t) => {
  const previousFlag = process.env.COST_OBLIGATIONS_ENABLED;
  t.after(() => {
    if (previousFlag === undefined) delete process.env.COST_OBLIGATIONS_ENABLED;
    else process.env.COST_OBLIGATIONS_ENABLED = previousFlag;
  });
  const required = ["admin.metricas.ver", "admin.sueldos.ver"];
  const request = { searchParams: Promise.resolve({ month: "2026-11" }) };
  for (const [flag, additional, eligible] of [
    ["true", [], false],
    ["true", ["admin.tesoreria.ver"], false],
    ["true", ["admin.tesoreria.ver", "admin.cuentas_por_pagar.ver"], true],
    ["false", ["admin.tesoreria.ver", "admin.cuentas_por_pagar.ver"], false],
  ]) {
    process.env.COST_OBLIGATIONS_ENABLED = flag;
    const page = loadPage("costs/page.tsx", [...required, ...additional]);
    assert.equal((await page(request)).props.canAccessPayments, eligible);
  }
});

function renderMonthWorkspace(workspace, url, canAccessPayments = true) {
  const initialMonth = "2026-11";
  const isCosts = workspace === "costs";
  const data = isCosts
    ? { state: { baselineMonth: "2026-12", capturedAt: "2026-12-01", snapshots: {} } }
    : { month: initialMonth, baselineMonth: "2026-01", obligations: [], costs: [], movements: [], legacySalaries: [] };
  let stateIndex = 0;
  const substitutes = new Map([
    ["react", {
      useState: (value) => [stateIndex++ === (isCosts ? 0 : 1) ? data : value, () => {}],
      useEffect: () => {},
      useRef: (value) => ({ current: value }),
      useCallback: (callback) => callback,
    }],
    ["next/navigation", { useSearchParams: () => new URL(url).searchParams }],
    ["@/components/ui", {}],
    ["./create-form", {}],
    ["./supplier-payments", {}],
    ["./payment-corrections", {}],
  ]);
  const name = isCosts ? "ErpMonthlyCostsWorkspace" : "CostObligationsWorkspace";
  const component = loadWebModule(resolve(webRoot, "src/app/administration", workspace, "workspace.tsx"), substitutes)[name];
  return component({ endpoint: "/fixture", initialMonth, canAccessPayments });
}

test("changing the month in costs or payments updates the sidebar URL without adding history entries", (t) => {
  const originalWindow = globalThis.window;
  t.after(() => { if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow; });
  for (const [workspace, path, selector] of [
    ["costs", "/administration/costs?month=2026-11#costos", "Mes de consulta"],
    ["obligations", "/administration/obligations?section=payments&month=2026-11#pagos", "Mes del costo"],
  ]) {
    const url = `https://starlim.test${path}`;
    const updates = [];
    globalThis.window = { location: new URL(url), history: { replaceState: (_state, _unused, href) => updates.push(href) } };
    const input = [...elements(renderMonthWorkspace(workspace, url))].find(({ props }) => props["aria-label"] === selector);
    input.props.onChange({ currentTarget: { value: "2026-10" }, target: { value: "2026-10" } });
    input.props.onChange({ currentTarget: { value: "2026-13" }, target: { value: "2026-13" } });
    assert.deepEqual(updates, [path.replace("2026-11", "2026-10")], workspace);
  }
});

test("the payment selector is bounded and refuses out-of-range formatted months", (t) => {
  const originalWindow = globalThis.window;
  t.after(() => { if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow; });
  const url = "https://starlim.test/administration/obligations?section=payments&month=2026-11";
  const updates = [];
  globalThis.window = { location: new URL(url), history: { replaceState: (_state, _unused, href) => updates.push(href) } };
  const input = [...elements(renderMonthWorkspace("obligations", url))].find(({ props }) => props["aria-label"] === "Mes del costo");
  input.props.onChange({ currentTarget: { value: "2100-01" }, target: { value: "2100-01" } });
  input.props.onChange({ currentTarget: { value: "2025-12" }, target: { value: "2025-12" } });
  assert.deepEqual(updates, []);
  assert.equal(input.props.min, "2026-01");
  assert.equal(input.props.max, "2099-12");
});

test("the Costs payment link is rendered only for the server-provided eligibility", () => {
  const url = "https://starlim.test/administration/costs?month=2026-11";
  for (const canAccessPayments of [false, true]) {
    const output = renderMonthWorkspace("costs", url, canAccessPayments);
    const paymentLinks = [...elements(output)].filter(({ props }) => props.href?.includes("section=payments"));
    assert.equal(paymentLinks.length, canAccessPayments ? 1 : 0);
  }
});

test("redirects legacy views to canonical paths and preserves the selected month and action notice", async () => {
  const overview = loadPage("page.tsx", allPermissions);
  for (const [view, href] of [
    ["control", "/administration"],
    ["equity", "/administration"],
    ["results", "/administration/results"],
    ["treasury", "/administration/treasury"],
    ["obligations", "/administration/obligations"],
  ]) {
    await assert.rejects(overview({ searchParams: Promise.resolve({ view, month: "2026-11", notice: "Pago guardado" }) }), {
      digest: `NEXT_REDIRECT;replace;${href}?month=2026-11&notice=Pago+guardado;307;`,
    });
  }
  await assert.rejects(overview({ searchParams: Promise.resolve({ view: "treasury", month: "2026-13" }) }), {
    digest: "NEXT_REDIRECT;replace;/administration/treasury;307;",
  });
});

test("a direct request to any destination enforces its server read permission before financial reads", async () => {
  for (const [file, excluded] of [
    ["page.tsx", "admin.balance.ver"],
    ["results/page.tsx", "admin.metricas.ver"],
    ["treasury/page.tsx", "admin.tesoreria.ver"],
    ["obligations/page.tsx", "admin.cuentas_por_pagar.ver"],
  ]) {
    const page = loadPage(file, allPermissions.filter((permission) => permission !== excluded));
    await assert.rejects(page({ searchParams: Promise.resolve({}) }), {
      digest: "NEXT_REDIRECT;replace;/;307;",
    });
  }
});

test("the canonical obligations page ignores the retired transitional section", async () => {
  const { substitutes } = financialReads();
  const page = loadPage("obligations/page.tsx", ["admin.cuentas_por_pagar.ver"], substitutes);
  const output = await page({ searchParams: Promise.resolve({ section: "payments", month: "2026-11" }) });
  assert.equal(output.props.month, "2026-11");
  assert.ok(output.props.data);
});
