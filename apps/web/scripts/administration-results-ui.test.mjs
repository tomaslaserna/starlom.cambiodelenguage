import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import {
  initialOccasionalExpenseState,
  initialRecurringCostState,
} from "../src/app/administration/results/state.ts";

const require = createRequire(import.meta.url);
const webRoot = fileURLToPath(new URL("../", import.meta.url));

function loadWebModule(file, substitutes = new Map(), modules = new Map()) {
  const path = [file, `${file}.ts`, `${file}.tsx`, resolve(file, "index.ts"), resolve(file, "index.tsx")]
    .find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  assert.ok(path, `Expected source module ${file}`);
  if (modules.has(path)) return modules.get(path).exports;
  const loaded = { exports: {} };
  modules.set(path, loaded);
  const compiled = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const localRequire = (specifier) => {
    if (substitutes.has(specifier)) return substitutes.get(specifier);
    if (specifier.startsWith("@/")) return loadWebModule(resolve(webRoot, "src", specifier.slice(2)), substitutes, modules);
    if (specifier.startsWith(".")) return loadWebModule(resolve(dirname(path), specifier), substitutes, modules);
    return require(specifier);
  };
  Function("module", "exports", "require", compiled)(loaded, loaded.exports, localRequire);
  return loaded.exports;
}

const results = {
  month: "2026-11",
  netSales: 500000,
  cogs: 260000,
  grossMargin: 240000,
  marginPercent: 48,
  recurringCosts: 90000,
  contractItems: [],
  payrollCosts: 50000,
  occasionalCosts: 15000,
  vatCredit: 2100,
  result: 135000,
  previousResult: 120000,
  changePercent: 12.5,
  missingCostSales: 0,
  pendingCosts: 0,
  qualityIssues: [],
  sourceLabel: "Resultado gerencial",
  href: "/administration/results?month=2026-11",
  recurringItems: [{
    id: "expense:1",
    name: "Alquiler",
    source: "expense",
    status: "included",
    totalCents: 9000000,
    sourceLabel: "Costos mensuales",
    href: "/administration/results?month=2026-11&cost=expense%3A1",
  }],
  occasionalExpenses: [{
    costId: "expense:occasional:1",
    concept: "Reparación",
    detail: "Cambio de rulemán del autoelevador",
    date: "2026-11-20",
    gross: 12100,
    recognized: 10000,
    vatCredit: 2100,
    settlement: "paid",
    obligationId: null,
    movementId: "81",
    sourceLabel: "Gasto ocasional",
    href: "/administration/results?month=2026-11&cost=expense%3Aoccasional%3A1",
  }],
};

test("Results renders the six-step managerial waterfall and the complete inline occasional-expense flow", () => {
  const { ResultsWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/results/results-workspace"));
  const html = renderToStaticMarkup(createElement(ResultsWorkspace, {
    accounts: [{ id: "1", name: "Santander", currency: "ARS" }],
    canCreateExpense: true,
    canLeavePending: true,
    canPayNow: true,
    data: {
      ...results,
      recurringItems: [
        ...results.recurringItems,
        {
          id: "salary:1",
          name: "Sueldo · Persona autorizada",
          source: "salary",
          status: "included",
          totalCents: 5000000,
          sourceLabel: "Sueldos mensuales",
          href: "/administration/results?month=2026-11&cost=salary%3A1",
        },
      ],
    },
    month: "2026-11",
    requestId: "11111111-1111-4111-8111-111111111111",
    today: "2026-12-24",
    recurringManagement: {
      canInitialize: false,
      initialized: true,
      revision: 4,
      effectiveMonth: "2026-11",
      selectedMonth: "2026-11",
      locked: false,
      items: [{
        id: "expense:1",
        name: "Alquiler",
        source: "expense",
        editable: true,
        amountCents: 9000000,
        totalCents: 9000000,
        status: "included",
        durationMonths: null,
      }],
    },
  }));

  assert.match(html, /Resultado gerencial del período/);
  const labels = [
    "Ventas netas",
    "Costo de mercadería vendida",
    "Margen bruto",
    "Gastos operativos recurrentes",
    "Gastos ocasionales",
    "Resultado gerencial",
  ];
  let cursor = -1;
  for (const label of labels) {
    const next = html.indexOf(label, cursor + 1);
    assert.ok(next > cursor, `${label} appears once in waterfall order`);
    cursor = next;
  }
  assert.match(html, /\+ Gasto ocasional/);
  assert.match(html, /data-panel-size="large"/);
  assert.match(html, /<select[^>]*id="occasional-concept"/);
  assert.match(html, /Comida/);
  assert.match(html, /Ferretería/);
  assert.doesNotMatch(html, /<input[^>]*id="occasional-concept"/);
  assert.match(html, /Detalle.*obligatorio/s);
  assert.match(html, /IVA recuperable/);
  assert.match(html, /Alícuota de IVA/);
  assert.match(html, /Pagado ahora/);
  assert.match(html, /Pendiente de pago/);
  assert.match(html, /Cuenta de salida/);
  assert.match(html, /Vencimiento/);
  assert.match(html, /value="2026-11-30"/);
  assert.match(html, /min="2026-11-01"/);
  assert.match(html, /max="2026-11-30"/);
  assert.doesNotMatch(html, /Administrar gastos recurrentes/);
  assert.match(html, /Sueldo · Persona autorizada/);
  assert.match(html, /Acciones de Alquiler/);
  assert.match(html, /Editar concepto e importe/);
  assert.match(html, /Desactivar desde noviembre/);
  assert.doesNotMatch(html, /Eliminar desde noviembre/);
  assert.match(html, /90\.000,00/);
  assert.equal((html.match(/>Alquiler</g) ?? []).length, 1, "el gasto recurrente no se duplica");
  assert.doesNotMatch(html, /Condiciones de cierre/);
  assert.doesNotMatch(html, /href="\/(?:cash|balance|rentabilidad|treasury\/accounts-payable)/);
});

test("the occasional-expense panel closes after every successful submission, but stays open after errors", () => {
  const { occasionalExpensePanelTransition } = loadWebModule(resolve(webRoot, "src/app/administration/results/occasional-expense-panel"));

  assert.equal(typeof occasionalExpensePanelTransition, "function");
  assert.deepEqual(
    occasionalExpensePanelTransition({ open: true, wasPending: true, pending: false, status: "success" }),
    { open: false, reset: true, wasPending: false },
  );
  assert.deepEqual(
    occasionalExpensePanelTransition({ open: true, wasPending: true, pending: false, status: "error" }),
    { open: true, reset: false, wasPending: false },
  );
  assert.deepEqual(
    occasionalExpensePanelTransition({ open: true, wasPending: false, pending: false, status: "success" }),
    { open: true, reset: false, wasPending: false },
  );
});

test("Results keeps an inactive recurring cost visible so it can be reactivated", () => {
  const { RecurringCostsPanel } = loadWebModule(resolve(webRoot, "src/app/administration/results/recurring-costs-panel"));
  const html = renderToStaticMarkup(createElement(RecurringCostsPanel, {
    items: [],
    management: {
      canInitialize: false,
      initialized: true,
      revision: 5,
      effectiveMonth: "2026-12",
      selectedMonth: "2026-12",
      locked: false,
      items: [{
        id: "expense:inactive",
        name: "Marketing",
        source: "expense",
        editable: true,
        amountCents: 12000000,
        totalCents: 0,
        status: "inactive",
        durationMonths: null,
      }],
    },
  }));

  assert.match(html, /Marketing/);
  assert.match(html, /120\.000,00/);
  assert.match(html, /Activar desde diciembre/);
});

test("Results pays current salaries inline and greys each one only after that month is paid", () => {
  const substitutes = new Map([
    ["../obligations/salary-payment-panel", { SalaryPaymentPanel: ({ beneficiary }) => createElement("button", null, `Pagar sueldo de ${beneficiary}`) }],
    ["../obligations/payment-panel", { PaymentPanel: ({ row }) => createElement("button", null, `Completar sueldo de ${row.beneficiary}`) }],
  ]);
  const { RecurringCostsPanel } = loadWebModule(
    resolve(webRoot, "src/app/administration/results/recurring-costs-panel"),
    substitutes,
  );
  const base = {
    items: [{ id: "salary:7", name: "Matías", source: "salary", sourceLabel: "Sueldos", totalCents: 80000000, status: "included" }],
    management: null,
    accounts: [{ id: "1", name: "Santander", currency: "ARS" }],
    canPaySalaries: true,
    month: "2026-12",
    today: "2026-12-18",
    salaryRequestIds: { "salary:7": "11111111-1111-4111-8111-111111111111" },
  };
  const pending = renderToStaticMarkup(createElement(RecurringCostsPanel, {
    ...base,
    salarySettlements: { "salary:7": { status: "pending", beneficiary: "Matías", period: "2026-12", original: 800000, paid: 0, balance: 800000 } },
  }));
  assert.match(pending, /Pagar sueldo de Matías/);
  assert.doesNotMatch(pending, /Sueldo pagado/);

  const paid = renderToStaticMarkup(createElement(RecurringCostsPanel, {
    ...base,
    salarySettlements: { "salary:7": { status: "paid", beneficiary: "Matías", period: "2026-12", original: 800000, paid: 800000, balance: 0 } },
  }));
  assert.match(paid, /Sueldo pagado/);
  assert.match(paid, /bg-slate-100/);
  assert.doesNotMatch(paid, /Pagar sueldo de Matías/);
});

test("Results identifies interest separately and keeps foreign installments out of the peso total", () => {
  const { ResultsWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/results/results-workspace"));
  const html = renderToStaticMarkup(createElement(ResultsWorkspace, {
    accounts: [], canCreateExpense: false, canLeavePending: false, canPayNow: false,
    month: "2026-11", today: "2026-11-24", recurringManagement: null,
    data: { ...results, contractItems: [
      { installmentId: "1", installmentNumber: 2, name: "Préstamo comercial", currency: "ARS",
        treatment: "debt_amortization", totalCents: 599, href: "/administration/contracts?contract=loan" },
      { installmentId: "2", installmentNumber: 1, name: "Seguro en dólares", currency: "USD",
        treatment: "expense", totalCents: 8400, href: "/administration/contracts?contract=insurance" },
    ] },
  }));
  assert.match(html, /href="\/administration\/contracts\?contract=loan"/);
  assert.match(html, /Préstamo comercial.*[Ii]ntereses.*5,99/s);
  assert.match(html, /Seguro en dólares.*USD.*(?:fuera|no se suma|no incluido)/is);
});

test("Results offers inline monthly-cost initialization before recurring expenses become editable", () => {
  const { ResultsWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/results/results-workspace"));
  const html = renderToStaticMarkup(createElement(ResultsWorkspace, {
    accounts: [],
    canCreateExpense: true,
    canLeavePending: false,
    canPayNow: false,
    data: results,
    month: "2026-11",
    requestId: "11111111-1111-4111-8111-111111111111",
    today: "2026-11-24",
    recurringManagement: {
      canInitialize: true,
      initialized: false,
      revision: 0,
      effectiveMonth: "2026-11",
      selectedMonth: "2026-11",
      locked: false,
      items: [],
    },
  }));
  assert.match(html, /Iniciar gestión mensual/);
  assert.match(html, /name="selectedMonth" value="2026-11"/);
  assert.match(html, /name="intent"/);
  assert.match(html, /value="initialize"/);
});

test("Results explains authoritative quality issues instead of showing only zero counters", () => {
  const { ResultsWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/results/results-workspace"));
  const html = renderToStaticMarkup(createElement(ResultsWorkspace, {
    accounts: [],
    canCreateExpense: false,
    canLeavePending: false,
    canPayNow: false,
    data: {
      ...results,
      qualityIssues: [{
        kind: "expenseMetadata",
        label: "El detalle de gastos ocasionales todavía no está disponible",
        sourceLabel: "Gastos ocasionales",
        href: "/administration/results?month=2026-11",
      }],
    },
    month: "2026-11",
    requestId: "11111111-1111-4111-8111-111111111111",
    today: "2026-11-24",
    recurringManagement: null,
  }));
  assert.match(html, /El detalle de gastos ocasionales todavía no está disponible/);
});

test("the occasional-expense action keeps validation errors inline and revalidates all Administration destinations once on success", async () => {
  const revalidated = [];
  const writes = [];
  const permissions = {
    metrics: { resource: "admin.metricas", action: "editar" },
    treasury: { resource: "admin.tesoreria", action: "editar" },
    payables: { resource: "admin.cuentas_por_pagar", action: "editar" },
  };
  const substitutes = new Map([
    ["next/cache", { revalidatePath: (path) => revalidated.push(path) }],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: permissions.payables,
      ADMIN_METRICS_WRITE_PERMISSION: permissions.metrics,
      ADMIN_TREASURY_WRITE_PERMISSION: permissions.treasury,
      requireApiSession: async (required) => {
        assert.deepEqual(required, [permissions.metrics]);
        return { companyId: 1, userId: "22222222-2222-4222-8222-222222222222" };
      },
      requireSessionPermission: async (_session, required) => {
        assert.ok(required[0] === permissions.treasury || required[0] === permissions.payables);
      },
    }],
    ["@/lib/db", { withCompanyContext: async (companyId, operation) => operation({ companyId }) }],
    ["@/lib/administration-daily-core", {
      createOccasionalExpense: async (tx, companyId, actor, input, today) => {
        writes.push({ tx, companyId, actor, input, today });
        return { costId: "expense:occasional:1", obligationId: null, movementId: "1" };
      },
    }],
    ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
  ]);
  const { createOccasionalExpenseAction } = loadWebModule(
    resolve(webRoot, "src/app/administration/results/actions"),
    substitutes,
  );

  const invalid = new FormData();
  invalid.set("month", "2026-11");
  invalid.set("requestId", "11111111-1111-4111-8111-111111111111");
  invalid.set("date", "2026-11-20");
  invalid.set("concept", "Reparación");
  invalid.set("amount", "121,00");
  invalid.set("detail", "");
  invalid.set("vatRate", "21");
  invalid.set("vatRecoverable", "on");
  invalid.set("settlementMode", "paid");
  invalid.set("accountId", "1");
  const errorState = await createOccasionalExpenseAction(initialOccasionalExpenseState, invalid);
  assert.equal(errorState.status, "error");
  assert.match(errorState.message, /detalle/i);
  assert.deepEqual(writes, []);
  assert.deepEqual(revalidated, []);

  invalid.set("detail", "Cambio de rulemán");
  invalid.set("date", "2026-12-01");
  const wrongMonth = await createOccasionalExpenseAction(errorState, invalid);
  assert.equal(wrongMonth.status, "error");
  assert.match(wrongMonth.message, /período seleccionado/i);
  assert.deepEqual(writes, []);
  assert.deepEqual(revalidated, []);

  invalid.set("date", "2026-11-20");
  const successState = await createOccasionalExpenseAction(errorState, invalid);
  assert.deepEqual(successState, { status: "success", message: "Gasto ocasional registrado" });
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].input, {
    requestId: "11111111-1111-4111-8111-111111111111",
    date: "2026-11-20",
    concept: "Reparación",
    detail: "Cambio de rulemán",
    grossCents: 12100,
    vatRate: 21,
    vatRecoverable: true,
    settlementMode: "paid",
    accountId: "1",
    allowNegativeConfirmed: false,
  });
  const administrationPaths = [
    "/administration",
    "/administration/results",
    "/administration/treasury",
    "/administration/obligations",
    "/administration/contracts",
  ];
  assert.deepEqual(revalidated, administrationPaths);
});

test("unexpected occasional-expense failures are logged server-side and hidden from the browser", async () => {
  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args);
  try {
    const substitutes = new Map([
      ["next/cache", { revalidatePath: () => {} }],
      ["@/lib/route-auth", {
        ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: {},
        ADMIN_METRICS_WRITE_PERMISSION: {},
        ADMIN_TREASURY_WRITE_PERMISSION: {},
        requireApiSession: async () => ({ companyId: 1, userId: "22222222-2222-4222-8222-222222222222" }),
        requireSessionPermission: async () => {},
      }],
      ["@/lib/db", { withCompanyContext: async (_companyId, operation) => operation({}) }],
      ["@/lib/administration-daily-core", {
        createOccasionalExpense: async () => { throw new Error("password=secret SQLSTATE 23505"); },
      }],
      ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
    ]);
    const { createOccasionalExpenseAction } = loadWebModule(
      resolve(webRoot, "src/app/administration/results/actions"),
      substitutes,
    );
    const form = new FormData();
    form.set("month", "2026-11");
    form.set("requestId", "11111111-1111-4111-8111-111111111111");
    form.set("date", "2026-11-20");
    form.set("concept", "Reparación");
    form.set("amount", "121,00");
    form.set("detail", "Cambio de rulemán");
    form.set("vatRate", "21");
    form.set("settlementMode", "paid");
    form.set("accountId", "1");
    const state = await createOccasionalExpenseAction(initialOccasionalExpenseState, form);
    assert.deepEqual(state, { status: "error", message: "No se pudo registrar el gasto ocasional. Intentá nuevamente." });
    assert.doesNotMatch(state.message, /password|SQLSTATE/i);
    assert.equal(logged.length, 1);
  } finally {
    console.error = originalError;
  }
});

test("recurring management edits expenses and salaries from the selected month with the proper permission", async () => {
  const commands = [];
  const revalidated = [];
  const ledger = {
    state: {
      revision: 7,
      companyId: 1,
      baselineMonth: "2026-10",
      costs: [
        { id: "salary:1", source: "salary", name: "Persona", start: "2026-10", durationMonths: null, versions: [] },
        { id: "expense:2", source: "expense", name: "Alquiler", start: "2026-10", durationMonths: null, versions: [] },
      ],
      snapshots: {},
    },
  };
  const salaryPermission = { resource: "admin.sueldos", action: "editar" };
  const checkedPermissions = [];
  const substitutes = new Map([
    ["next/cache", { revalidatePath: (path) => revalidated.push(path) }],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: {},
      ADMIN_METRICS_WRITE_PERMISSION: { resource: "admin.metricas", action: "editar" },
      ADMIN_SALARIES_WRITE_PERMISSION: salaryPermission,
      ADMIN_TREASURY_WRITE_PERMISSION: {},
      requireApiSession: async () => ({ companyId: 1, userId: "22222222-2222-4222-8222-222222222222" }),
      requireSessionPermission: async (_session, permission) => { checkedPermissions.push(permission); },
    }],
    ["@/lib/monthly-cost-ledger", {
      readMonthlyCostLedger: async () => ledger,
      mutateMonthlyCostLedger: async (_companyId, _userId, command) => { commands.push(command); return ledger.state; },
    }],
    ["@/lib/db", { withCompanyContext: async () => {} }],
    ["@/lib/administration-daily-core", { createOccasionalExpense: async () => {} }],
    ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
  ]);
  const { manageRecurringCostAction } = loadWebModule(
    resolve(webRoot, "src/app/administration/results/actions"),
    substitutes,
  );
  const salary = new FormData();
  salary.set("selectedMonth", "2026-11");
  salary.set("effectiveMonth", "2026-11");
  salary.set("expectedRevision", "7");
  salary.set("costId", "salary:1");
  salary.set("intent", "archive");
  salary.set("amount", "100");
  salary.set("name", "Persona");
  const archived = await manageRecurringCostAction(initialRecurringCostState, salary);
  assert.deepEqual(archived, { status: "success", message: "Gasto recurrente desactivado" });

  const expense = new FormData();
  expense.set("selectedMonth", "2026-11");
  expense.set("effectiveMonth", "2026-11");
  expense.set("expectedRevision", "7");
  expense.set("costId", "expense:2");
  expense.set("intent", "edit");
  expense.set("amount", "90.000,00");
  expense.set("name", "Alquiler depósito");
  const saved = await manageRecurringCostAction(initialRecurringCostState, expense);
  assert.deepEqual(saved, { status: "success", message: "Gasto recurrente actualizado" });
  assert.deepEqual(commands, [{
    intent: "edit",
    id: "salary:1",
    month: "2026-11",
    name: "Persona",
    amountCents: 10000,
    active: false,
    expectedRevision: 7,
  }, {
    intent: "edit",
    id: "expense:2",
    month: "2026-11",
    name: "Alquiler depósito",
    amountCents: 9000000,
    active: true,
    expectedRevision: 7,
  }]);
  assert.deepEqual(checkedPermissions, [[salaryPermission]]);
  const administrationPaths = [
    "/administration",
    "/administration/results",
    "/administration/treasury",
    "/administration/obligations",
    "/administration/contracts",
  ];
  assert.deepEqual(revalidated, [...administrationPaths, ...administrationPaths]);
});

test("recurring expense management initializes the authoritative ledger inline with salary-write permission", async () => {
  const initialized = [];
  const permissions = {
    metrics: { resource: "admin.metricas", action: "editar" },
    salaries: { resource: "admin.sueldos", action: "editar" },
  };
  const substitutes = new Map([
    ["next/cache", { revalidatePath: () => {} }],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: {},
      ADMIN_METRICS_WRITE_PERMISSION: permissions.metrics,
      ADMIN_SALARIES_WRITE_PERMISSION: permissions.salaries,
      ADMIN_TREASURY_WRITE_PERMISSION: {},
      requireApiSession: async (required) => {
        assert.deepEqual(required, [permissions.metrics]);
        return { companyId: 1, userId: "22222222-2222-4222-8222-222222222222" };
      },
      requireSessionPermission: async (_session, required) => {
        assert.deepEqual(required, [permissions.salaries]);
      },
    }],
    ["@/lib/monthly-cost-ledger", {
      initializeMonthlyCostLedger: async (companyId, userId, month) => {
        initialized.push({ companyId, userId, month });
        return { companyId, revision: 0 };
      },
      readMonthlyCostLedger: async () => null,
      mutateMonthlyCostLedger: async () => { throw new Error("unexpected mutation"); },
    }],
    ["@/lib/db", { withCompanyContext: async () => {} }],
    ["@/lib/administration-daily-core", { createOccasionalExpense: async () => {} }],
    ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
  ]);
  const { manageRecurringCostAction } = loadWebModule(
    resolve(webRoot, "src/app/administration/results/actions"),
    substitutes,
  );
  const form = new FormData();
  form.set("selectedMonth", "2026-11");
  form.set("effectiveMonth", "2026-11");
  form.set("expectedRevision", "0");
  form.set("intent", "initialize");
  const state = await manageRecurringCostAction(initialRecurringCostState, form);
  assert.deepEqual(state, { status: "success", message: "Gestión mensual iniciada" });
  assert.deepEqual(initialized, [{ companyId: 1, userId: "22222222-2222-4222-8222-222222222222", month: "2026-11" }]);
});

test("Obligations groups the current payroll into one monthly summary and keeps paid salaries out of the ordinary agenda", () => {
  const { ObligationsWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/obligations-workspace"));
  const salary = (id, beneficiary, original, paid, balance, bucket) => ({
    key: `sueldo:${id}`, id, kind: "salary", costId: `salary:${id}`, salaryPeriod: "2026-12",
    source: "sueldo", sourceLabel: "Sueldos", concept: "Sueldo base estimado · pendiente de confirmar",
    beneficiary, original, paid, balance, currency: "ARS", dueDate: "2027-01-01", bucket,
    status: balance ? "sueldo" : "paid", accountId: null, instrumentId: null, sourceObligationId: null,
    estimated: true, scheduledAmount: 0, scheduledDate: null, href: "#",
  });
  const supplier = {
    key: "compra:7", id: "7", kind: "supplier", costId: null, salaryPeriod: null,
    source: "compra", sourceLabel: "Proveedores", concept: "Compra mensual", beneficiary: "Proveedor visible",
    original: 100, paid: 0, balance: 100, currency: "ARS", dueDate: "2026-12-20", bucket: "later",
    status: "pendiente", accountId: null, instrumentId: null, sourceObligationId: null, estimated: false,
    scheduledAmount: 0, scheduledDate: null, href: "#",
  };
  const rows = [
    salary("1", "Augusto Finocchietti", 2000000, 2000000, 0, "closed"),
    salary("2", "Francisco Valdes", 800000, 800000, 0, "closed"),
    salary("6", "Rodrigo Valerio", 1000000, 1000000, 0, "closed"),
    salary("matias", "Matias Ferrer", 800000, 300000, 500000, "estimate"),
    supplier,
  ];
  const html = renderToStaticMarkup(createElement(ObligationsWorkspace, {
    accounts: [], canWrite: false, canWriteSalaries: false, canConfirmSalaries: false,
    data: {
      today: "2026-12-19", rows, qualityIssues: [], canInstrument: true, total: 600000,
      estimated: 500000, overdue: 0, dueToday: 0, dueSevenDays: 0, byCurrency: [{ currency: "ARS", balance: 600000 }],
      next: supplier, sourceLabel: "Obligaciones pendientes", href: "#",
    },
    echeqs: [], echeqRequestIds: {}, month: "2026-12", requestIds: {}, today: "2026-12-19",
  }));
  assert.match(html, /Sueldos del mes/);
  assert.match(html, /3 de 4 pagados/);
  assert.match(html, /Pendiente[^<]*<\/[^>]+>[^$]*\$[^5]*500\.000/);
  assert.match(html, /Matias Ferrer/);
  assert.match(html, /Adelantado|Pagado[^$]*\$[^3]*300\.000/);
  assert.match(html, /Proveedor visible/);
  assert.equal((html.match(/Augusto Finocchietti/g) ?? []).length, 1);
  assert.match(html, /opacity-75/);
});

test("the salary payment form defaults to the remainder after a reconciled advance", () => {
  const { salaryConfirmationDefaults } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/salary-payment-panel"));
  assert.deepEqual(salaryConfirmationDefaults(800000, 300000), {
    amount: "500000,00",
    note: "Saldo luego de adelantos conciliados",
  });
  assert.deepEqual(salaryConfirmationDefaults(800000, 0), { amount: "800000,00", note: "" });
});
