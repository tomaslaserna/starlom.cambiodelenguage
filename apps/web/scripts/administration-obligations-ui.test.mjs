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
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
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

const obligations = {
  today: "2026-11-24",
  total: 540000,
  estimated: 100000,
  overdue: 120000,
  dueToday: 80000,
  dueSevenDays: 340000,
  byCurrency: [{ currency: "ARS", balance: 540000 }],
  next: null,
  qualityIssues: [],
  sourceLabel: "Obligaciones pendientes",
  href: "/administration/obligations?month=2026-11",
  rows: [
    { key: "costo_mensual:11111111-1111-4111-8111-111111111111", id: "11111111-1111-4111-8111-111111111111", kind: "salary", costId: "salary:1", source: "costo_mensual", sourceLabel: "Sueldos", concept: "Sueldo noviembre", beneficiary: "Empleado", original: 100000, paid: 30000, balance: 70000, currency: "ARS", dueDate: "2026-11-24", bucket: "today", status: "partial", accountId: null, instrumentId: null, sourceObligationId: null, estimated: false, scheduledAmount: 0, scheduledDate: null, href: "#" },
    { key: "compra:22222222-2222-4222-8222-222222222222", id: "22222222-2222-4222-8222-222222222222", kind: "supplier", costId: null, source: "compra", sourceLabel: "Compra a proveedor", concept: "Compra de papel", beneficiary: "Proveedor Papel", original: 250000, paid: 50000, balance: 200000, currency: "ARS", dueDate: "2026-11-20", bucket: "overdue", status: "partial", accountId: null, instrumentId: null, sourceObligationId: null, estimated: false, scheduledAmount: 0, scheduledDate: null, href: "#" },
    { key: "echeq:91", id: "91", kind: "echeq", costId: null, source: "echeq", sourceLabel: "E-cheq emitido", concept: "Débito E-cheq 55", beneficiary: "Proveedor", original: 270000, paid: 0, balance: 270000, currency: "ARS", dueDate: "2026-11-28", bucket: "sevenDays", status: "issued", accountId: "1", instrumentId: null, sourceObligationId: "33333333-3333-4333-8333-333333333333", estimated: false, scheduledAmount: 0, scheduledDate: null, href: "#" },
    { key: "costo_mensual:33333333-3333-4333-8333-333333333333", id: "33333333-3333-4333-8333-333333333333", kind: "occasional", costId: "expense:occasional:1", source: "costo_mensual", sourceLabel: "Gasto ocasional", concept: "Reparación", beneficiary: "Taller", original: 270000, paid: 0, balance: 270000, currency: "ARS", dueDate: "2026-11-28", bucket: "closed", status: "instrumented", accountId: null, instrumentId: "91", sourceObligationId: null, estimated: false, scheduledAmount: 0, scheduledDate: null, href: "#" },
  ],
};

test("Obligations renders unified buckets, linked instruments, filters and inline payment", () => {
  const { ObligationsWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/obligations-workspace"));
  const html = renderToStaticMarkup(createElement(ObligationsWorkspace, {
    accounts: [{ id: "1", name: "Santander", currency: "ARS" }], canWrite: true, data: obligations,
    filters: {}, month: "2026-11", requestIds: Object.fromEntries(obligations.rows.map((row, index) => [row.key, `${index + 1}1111111-1111-4111-8111-111111111111`.slice(0, 36)])), today: "2026-11-24",
  }));
  for (const label of ["Total pendiente", "Vencido", "Vence hoy", "Próximos 7 días", "Sueldos", "Compra a proveedor", "E-cheq emitido", "Gasto ocasional"]) assert.match(html, new RegExp(label));
  assert.match(html, /Instrumentada con E-cheq/);
  assert.match(html, /El pasivo se cuenta una sola vez/);
  assert.match(html, /Filtrar por tipo/);
  assert.match(html, /Filtrar por vencimiento/);
  assert.match(html, /Filtrar por beneficiario/);
  assert.match(html, /name="month" value="2026-11"/);
  assert.match(html, /Pagar/);
  assert.match(html, /Pago parcial o total/);
  assert.match(html, /Saldo restante/);
  assert.match(html, /Cuenta de salida/);
  assert.match(html, /Débito real del E-cheq/);
  assert.doesNotMatch(html, /href="[^\"]*(?:payments|cost-obligations|supplier-payments)/);
  assert.doesNotMatch(html, /name="allowNegativeConfirmed"/);
});

test("typed actions dispatch cost, supplier and E-cheq payments and preserve concurrency inputs", async () => {
  const calls = [];
  const permission = { payables: {}, treasury: {}, salary: {} };
  const substitutes = new Map([
    ["next/cache", { revalidatePath: () => {} }],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: permission.payables, ADMIN_TREASURY_WRITE_PERMISSION: permission.treasury, ADMIN_SALARIES_WRITE_PERMISSION: permission.salary,
      requireApiSession: async () => ({ companyId: 1, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }), requireSessionPermission: async () => {},
    }],
    ["@/lib/db", { withCompanyContext: async (_id, operation) => operation({ query: async (sql) => ({ rows: String(sql).includes("admin_outgoing_echeqs") ? [{ amount_cents: "27000000", account_id: "1", status: "issued" }] : [{ cost_id: "expense:1" }] }) }) }],
    ["@/lib/cost-obligations-core", { payCostObligation: async (...args) => calls.push(["cost", ...args]) }],
    ["@/lib/supplier-payments-core", { writeSupplierPayment: async (...args) => calls.push(["supplier", ...args]) }],
    ["@/lib/finance", { settleOutgoingEcheq: async (...args) => calls.push(["echeq", ...args]) }],
    ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
  ]);
  const actions = loadWebModule(resolve(webRoot, "src/app/administration/obligations/actions"), substitutes);
  const form = (kind, id, requestId) => {
    const result = new FormData();
    result.set("kind", kind); result.set("obligationId", id); result.set("requestId", requestId); result.set("month", "2026-11");
    result.set("accountId", "1"); result.set("date", "2026-11-24"); result.set("amount", "25.000,00"); result.set("expectedPaidCents", "3000000"); result.set("reference", "Pago parcial");
    return result;
  };
  const cost = await actions.payObligationAction(actions.initialObligationPaymentState, form("cost", "11111111-1111-4111-8111-111111111111", "41111111-1111-4111-8111-111111111111"));
  assert.equal(cost.status, "success");
  assert.equal(calls[0][0], "cost");
  assert.deepEqual(calls[0].at(-2), { obligationId: "11111111-1111-4111-8111-111111111111", requestId: "41111111-1111-4111-8111-111111111111", accountId: "1", date: "2026-11-24", amountCents: 2500000, expectedPaidCents: 3000000, allowNegativeConfirmed: false, reference: "Pago parcial" });
  const supplier = await actions.payObligationAction(actions.initialObligationPaymentState, form("supplier", "22222222-2222-4222-8222-222222222222", "51111111-1111-4111-8111-111111111111"));
  assert.equal(supplier.status, "success");
  assert.equal(calls[1][0], "supplier");
  assert.equal(calls[1].at(-2).expectedPaidCents, 3000000);
  const chequeForm = form("echeq", "91", "61111111-1111-4111-8111-111111111111"); chequeForm.set("amount", "270.000,00"); chequeForm.set("expectedPaidCents", "0");
  const cheque = await actions.payObligationAction(actions.initialObligationPaymentState, chequeForm);
  assert.equal(cheque.status, "success");
  assert.equal(calls[2][0], "echeq");
  assert.deepEqual(calls[2].at(-1), { echeqId: "91", settlementDate: "2026-11-24", allowNegativeConfirmed: false });
});

test("negative obligation payment requires a signed retry and preserves values", async () => {
  const permission = { payables: {}, treasury: {}, salary: {} };
  const substitutes = new Map([
    ["next/cache", { revalidatePath: () => {} }],
    ["@/lib/route-auth", { ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: permission.payables, ADMIN_TREASURY_WRITE_PERMISSION: permission.treasury, ADMIN_SALARIES_WRITE_PERMISSION: permission.salary, requireApiSession: async () => ({ companyId: 1, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }), requireSessionPermission: async () => {} }],
    ["@/lib/db", { withCompanyContext: async (_id, operation) => operation({ query: async () => ({ rows: [{ cost_id: "expense:1" }] }) }) }],
    ["@/lib/cost-obligations-core", { payCostObligation: async (...args) => { if (!args.at(-2).allowNegativeConfirmed) throw Error("Saldo insuficiente. Confirmá para dejar el saldo negativo."); } }],
    ["@/lib/supplier-payments-core", { writeSupplierPayment: async () => {} }],
    ["@/lib/finance", { settleOutgoingEcheq: async () => {} }],
    ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
  ]);
  const actions = loadWebModule(resolve(webRoot, "src/app/administration/obligations/actions"), substitutes);
  const data = new FormData();
  for (const [key, value] of Object.entries({ kind: "cost", obligationId: "11111111-1111-4111-8111-111111111111", requestId: "41111111-1111-4111-8111-111111111111", month: "2026-11", accountId: "1", date: "2026-11-24", amount: "25.000,00", expectedPaidCents: "3000000", reference: "Pago parcial" })) data.set(key, value);
  data.set("allowNegativeConfirmed", "on");
  const warning = await actions.payObligationAction(actions.initialObligationPaymentState, data);
  assert.equal(warning.status, "confirm-negative");
  assert.ok(warning.confirmationToken);
  assert.equal(warning.values.amount, "25.000,00");
  const saved = await actions.payObligationAction(warning, data);
  assert.equal(saved.status, "success");
});
