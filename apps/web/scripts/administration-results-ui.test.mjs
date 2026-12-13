import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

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
    data: results,
    month: "2026-11",
    requestId: "11111111-1111-4111-8111-111111111111",
    today: "2026-11-24",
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
  assert.match(html, /Detalle.*obligatorio/s);
  assert.match(html, /IVA recuperable/);
  assert.match(html, /Alícuota de IVA/);
  assert.match(html, /Pagado ahora/);
  assert.match(html, /Pendiente de pago/);
  assert.match(html, /Cuenta de salida/);
  assert.match(html, /Vencimiento/);
  assert.doesNotMatch(html, /Condiciones de cierre/);
  assert.doesNotMatch(html, /href="\/(?:cash|balance|rentabilidad|treasury\/accounts-payable)/);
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
  const { createOccasionalExpenseAction, initialOccasionalExpenseState } = loadWebModule(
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
  assert.deepEqual(revalidated, [
    "/administration",
    "/administration/results",
    "/administration/treasury",
    "/administration/obligations",
  ]);
});
