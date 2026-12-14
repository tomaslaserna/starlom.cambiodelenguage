import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { initialObligationPaymentState } from "../src/app/administration/obligations/state.ts";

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

const projectedRows = [
  { key: "impuesto:12", id: "12", kind: "tax", costId: null, source: "impuesto", sourceLabel: "Obligación fiscal", concept: "IVA noviembre", beneficiary: "ARCA / Contador", original: 150000, paid: 25000, balance: 125000, currency: "ARS", dueDate: "2026-11-24", bucket: "today", status: "partial", accountId: null, instrumentId: null, sourceObligationId: null, estimated: true, scheduledAmount: 0, scheduledDate: null, href: "#" },
  { key: "servicio:13", id: "13", kind: "service", costId: null, source: "servicio", sourceLabel: "Servicio", concept: "Internet", beneficiary: "Servicio / gasto operativo", original: 80000, paid: 0, balance: 80000, currency: "ARS", dueDate: "2026-11-24", bucket: "today", status: "proyectado", accountId: null, instrumentId: null, sourceObligationId: null, estimated: true, scheduledAmount: 0, scheduledDate: null, href: "#" },
  { key: "manual:14", id: "14", kind: "manual", costId: null, source: "manual", sourceLabel: "Obligación manual", concept: "Reparación", beneficiary: "Servicio / gasto operativo", original: 90000, paid: 0, balance: 90000, currency: "ARS", dueDate: "2026-11-24", bucket: "today", status: "proyectado", accountId: null, instrumentId: null, sourceObligationId: null, estimated: false, scheduledAmount: 0, scheduledDate: null, href: "#" },
];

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
  const cost = await actions.payObligationAction(initialObligationPaymentState, form("cost", "11111111-1111-4111-8111-111111111111", "41111111-1111-4111-8111-111111111111"));
  assert.equal(cost.status, "success");
  assert.equal(calls[0][0], "cost");
  assert.deepEqual(calls[0].at(-2), { obligationId: "11111111-1111-4111-8111-111111111111", requestId: "41111111-1111-4111-8111-111111111111", accountId: "1", date: "2026-11-24", amountCents: 2500000, expectedPaidCents: 3000000, allowNegativeConfirmed: false, reference: "Pago parcial" });
  const supplier = await actions.payObligationAction(initialObligationPaymentState, form("supplier", "22222222-2222-4222-8222-222222222222", "51111111-1111-4111-8111-111111111111"));
  assert.equal(supplier.status, "success");
  assert.equal(calls[1][0], "supplier");
  assert.equal(calls[1].at(-2).expectedPaidCents, 3000000);
  const chequeForm = form("echeq", "91", "61111111-1111-4111-8111-111111111111"); chequeForm.set("amount", "270.000,00"); chequeForm.set("expectedPaidCents", "0");
  const cheque = await actions.payObligationAction(initialObligationPaymentState, chequeForm);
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
  const warning = await actions.payObligationAction(initialObligationPaymentState, data);
  assert.equal(warning.status, "confirm-negative");
  assert.ok(warning.confirmationToken);
  assert.equal(warning.values.amount, "25.000,00");
  const saved = await actions.payObligationAction(warning, data);
  assert.equal(saved.status, "success");
});

test("a previous pending supplier payment is explained and links to its review queue", async () => {
  const pendingMessage = "Hay una solicitud anterior pendiente: revisala antes de crear otro pago";
  const substitutes = new Map([
    ["next/cache", { revalidatePath: () => {} }],
    ["@/lib/route-auth", { ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: {}, ADMIN_TREASURY_WRITE_PERMISSION: {}, ADMIN_SALARIES_WRITE_PERMISSION: {}, requireApiSession: async () => ({ companyId: 1, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }), requireSessionPermission: async () => {} }],
    ["@/lib/db", { withCompanyContext: async (_id, operation) => operation({ query: async () => ({ rows: [] }) }) }],
    ["@/lib/cost-obligations-core", { payCostObligation: async () => {} }],
    ["@/lib/supplier-payments-core", { writeSupplierPayment: async () => { throw Error(pendingMessage); } }],
    ["@/lib/finance", { settleOutgoingEcheq: async () => {} }],
    ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
  ]);
  const actions = loadWebModule(resolve(webRoot, "src/app/administration/obligations/actions"), substitutes);
  const data = new FormData();
  for (const [key, value] of Object.entries({ kind: "supplier", obligationId: "22222222-2222-4222-8222-222222222222", requestId: "51111111-1111-4111-8111-111111111111", month: "2026-11", accountId: "1", date: "2026-11-24", amount: "25.000,00", expectedPaidCents: "5000000", reference: "" })) data.set(key, value);

  const result = await actions.payObligationAction(initialObligationPaymentState, data);
  assert.equal(result.status, "error");
  assert.equal(result.message, pendingMessage);

  const { PaymentFeedback } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/payment-feedback"));
  const html = renderToStaticMarkup(createElement(PaymentFeedback, { state: result }));
  assert.match(html, /role="alert"/);
  assert.match(html, /solicitud anterior pendiente/);
  assert.match(html, /href="\/admin\/approvals"/);

  const panel = readFileSync(resolve(webRoot, "src/app/administration/obligations/payment-panel.tsx"), "utf8");
  assert.match(panel, /sticky bottom-0[\s\S]*<PaymentFeedback/);
});

test("taxes, services and manual obligations are payable inline and historical months are read-only", () => {
  const { ObligationsWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/obligations-workspace"));
  const current = { ...obligations, rows: projectedRows, next: projectedRows[0] };
  const html = renderToStaticMarkup(createElement(ObligationsWorkspace, {
    accounts: [{ id: "1", name: "Santander", currency: "ARS" }], canWrite: true, canWriteSalaries: false,
    data: current, filters: {}, month: "2026-11", requestIds: Object.fromEntries(projectedRows.map((row, index) => [row.key, `${index + 7}1111111-1111-4111-8111-111111111111`.slice(0, 36)])), today: "2026-11-24",
  }));
  assert.equal((html.match(/<button[^>]*>Pagar<\/button>/g) ?? []).length, 3);
  assert.doesNotMatch(html, /requiere confirmación en su circuito de origen/);
  const historical = renderToStaticMarkup(createElement(ObligationsWorkspace, {
    accounts: [], canWrite: false, canWriteSalaries: false, data: current, filters: {}, month: "2026-10",
    requestIds: {}, today: "2026-11-24", readOnlyReason: "historical",
  }));
  assert.match(historical, /período anterior es sólo de consulta/i);
  assert.doesNotMatch(historical, /<button[^>]*>Pagar<\/button>/);
});

test("the next commitment and payment panel use the row currency", () => {
  const { ObligationsWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/obligations-workspace"));
  const usd = { ...obligations.rows[2], currency: "USD", original: 300, balance: 300 };
  const html = renderToStaticMarkup(createElement(ObligationsWorkspace, {
    accounts: [{ id: "1", name: "Cuenta USD", currency: "USD" }], canWrite: true, canWriteSalaries: false,
    data: { ...obligations, total: 0, next: usd, rows: [usd], byCurrency: [{ currency: "USD", balance: 300 }] }, filters: {}, month: "2026-11", requestIds: { [usd.key]: "91111111-1111-4111-8111-111111111111" }, today: "2026-11-24",
  }));
  assert.match(html, /US\$|USD/);
  assert.doesNotMatch(html, /Pendiente actual:\s*\$\s*300/);
  assert.doesNotMatch(html, /Saldo restante:<\/strong>\s*\$\s*0/);
});

test("projected obligations dispatch through an authoritative typed command", async () => {
  const calls = [];
  const substitutes = new Map([
    ["next/cache", { revalidatePath: () => {} }],
    ["@/lib/route-auth", { ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: {}, ADMIN_TREASURY_WRITE_PERMISSION: {}, ADMIN_SALARIES_WRITE_PERMISSION: {}, requireApiSession: async () => ({ companyId: 1, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }), requireSessionPermission: async () => {} }],
    ["@/lib/db", { withCompanyContext: async (_id, operation) => operation({ query: async () => ({ rows: [] }) }) }],
    ["@/lib/administration-daily-core", { payProjectedObligation: async (...args) => calls.push(args) }],
    ["@/lib/cost-obligations-core", { payCostObligation: async () => {} }],
    ["@/lib/supplier-payments-core", { writeSupplierPayment: async () => {} }],
    ["@/lib/finance", { settleOutgoingEcheq: async () => {} }],
    ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
  ]);
  const actions = loadWebModule(resolve(webRoot, "src/app/administration/obligations/actions"), substitutes);
  const data = new FormData();
  for (const [key, value] of Object.entries({ kind: "projected", source: "impuesto", obligationId: "12", requestId: "71111111-1111-4111-8111-111111111111", month: "2026-11", accountId: "1", date: "2026-11-24", amount: "25.000,00", expectedPaidCents: "2500000", reference: "Pago parcial" })) data.set(key, value);
  const result = await actions.payObligationAction(initialObligationPaymentState, data);
  assert.equal(result.status, "success");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].at(-2), { source: "impuesto", sourceId: "12", requestId: "71111111-1111-4111-8111-111111111111", accountId: "1", date: "2026-11-24", amountCents: 2500000, expectedPaidCents: 2500000, allowNegativeConfirmed: false, reference: "Pago parcial" });
});

test("a salary-linked E-cheq requires salary write permission", async () => {
  const permissions = [];
  const salaryPermission = {};
  const substitutes = new Map([
    ["next/cache", { revalidatePath: () => {} }],
    ["@/lib/route-auth", { ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: {}, ADMIN_TREASURY_WRITE_PERMISSION: {}, ADMIN_SALARIES_WRITE_PERMISSION: salaryPermission, requireApiSession: async () => ({ companyId: 1, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }), requireSessionPermission: async (_session, required) => permissions.push(required) }],
    ["@/lib/db", { withCompanyContext: async (_id, operation) => operation({ query: async () => ({ rows: [{ amount_cents: "27000000", account_id: "1", status: "issued", source_cost_id: "salary:9" }] }) }) }],
    ["@/lib/administration-daily-core", { payProjectedObligation: async () => {} }],
    ["@/lib/cost-obligations-core", { payCostObligation: async () => {} }],
    ["@/lib/supplier-payments-core", { writeSupplierPayment: async () => {} }],
    ["@/lib/finance", { settleOutgoingEcheq: async () => {} }],
    ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
  ]);
  const actions = loadWebModule(resolve(webRoot, "src/app/administration/obligations/actions"), substitutes);
  const data = new FormData();
  for (const [key, value] of Object.entries({ kind: "echeq", obligationId: "91", requestId: "81111111-1111-4111-8111-111111111111", month: "2026-11", accountId: "1", date: "2026-11-24", amount: "270.000,00", expectedPaidCents: "0", reference: "" })) data.set(key, value);
  const result = await actions.payObligationAction(initialObligationPaymentState, data);
  assert.equal(result.status, "success");
  assert.ok(permissions.some((required) => required.includes(salaryPermission)));
});

test("a salary-linked E-cheq remains visible but hides payment without salary write", () => {
  const { ObligationsWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/obligations-workspace"));
  const cheque = { ...obligations.rows[2], costId: "salary:9" };
  const html = renderToStaticMarkup(createElement(ObligationsWorkspace, {
    accounts: [{ id: "1", name: "Santander", currency: "ARS" }], canWrite: true, canWriteSalaries: false,
    data: { ...obligations, rows: [cheque], next: cheque }, filters: {}, month: "2026-11",
    requestIds: { [cheque.key]: "91111111-1111-4111-8111-111111111111" }, today: "2026-11-24",
  }));
  assert.match(html, /E-cheq emitido/);
  assert.match(html, /Requiere permiso para pagar sueldos/);
  assert.doesNotMatch(html, /<summary[^>]*>Pagar<\/summary>/);
});
