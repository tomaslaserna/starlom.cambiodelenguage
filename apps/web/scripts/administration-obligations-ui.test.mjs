import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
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

test("the payment panel offers only accounts matching the contract currency", () => {
  const { PaymentPanel } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/payment-panel"));
  const html = renderToStaticMarkup(createElement(PaymentPanel, {
    accounts: [{ id: "1", name: "Pesos", currency: "ARS" }, { id: "2", name: "Dólares", currency: "USD" }],
    row: { ...obligations.rows[3], costId: "contract:demo:1", status: "pending", balance: 100, currency: "USD" },
    requestId: crypto.randomUUID(), month: "2026-11", today: "2026-11-24",
  }));
  assert.match(html, /Dólares · USD/);
  assert.doesNotMatch(html, /Pesos · ARS/);
});

test("Obligations shows outgoing E-cheq history and links to allocated purchases", () => {
  const { ObligationsWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/obligations-workspace"));
  const statuses = ["issued", "accepted", "cleared", "returned", "cancelled"];
  const html = renderToStaticMarkup(createElement(ObligationsWorkspace, {
    accounts: [], canWrite: false, data: obligations, month: "2026-11", requestIds: {}, today: "2026-11-24",
    echeqs: statuses.map((status, index) => ({
      id: String(index + 1), number: `901${index}`, status, beneficiary: "AFASON", supplierName: "AFASON Papel",
      supplierId: "71111111-1111-4111-8111-111111111111", dueDate: "2026-12-08",
      accountId: "1", accountName: "Cuenta corriente", bankName: "Santander", currency: "ARS", amount: 75,
      clearedOn: status === "cleared" ? "2026-11-23" : null,
      allocations: [{ purchaseId: "22222222-2222-4222-8222-222222222222", amount: 75 }],
    })),
  }));
  for (const label of ["E-cheqs emitidos", "Filtrar por estado", "Emitido", "Aceptado", "Debitado", "Rechazado", "Cancelado", "AFASON Papel", "Santander", "9014"]) assert.ok(html.includes(label), `Missing ${label}`);
  assert.match(html, /href="\/purchases\?q=22222222-2222-4222-8222-222222222222"/);
  assert.doesNotMatch(html, /href="[^"]*approvals/);
});

test("the agenda E-cheq link selects and focuses an issued instrument outside the active status filter", () => {
  const { ObligationsWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/obligations-workspace"), new Map([
    ["react", { ...React, useState: (initial) => React.useState(initial === "" ? "cleared" : initial) }],
  ]));
  const issued = {
    id: "91", number: "091911", status: "issued", beneficiary: "Proveedor",
    accountId: "1", accountName: "Cuenta corriente", bankName: "Santander", dueDate: "2026-11-28",
    currency: "ARS", amount: 270000, clearedOn: null, allocations: [],
  };
  const props = {
    accounts: [], canWrite: false, canDebit: true, data: obligations, month: "2026-11",
    today: "2026-11-24", filters: { type: "echeq" }, requestIds: {},
    echeqs: [issued, { ...issued, id: "92", number: "092922", status: "cleared", clearedOn: "2026-11-24" }],
    echeqRequestIds: { "91": crypto.randomUUID() },
  };
  const filtered = renderToStaticMarkup(createElement(ObligationsWorkspace, props));
  assert.doesNotMatch(filtered, /id="echeq-91"/);
  assert.match(filtered, /id="echeq-92"/);
  const [, href] = filtered.match(/href="([^"]+)">Ver E-cheq<\/a>/) ?? [];
  assert.ok(href, "The agenda must link to the hidden instrument.");
  const url = new URL(href.replaceAll("&amp;", "&"), "https://starlim.test/administration/obligations");
  assert.equal(url.searchParams.get("echeq"), "91");
  assert.equal(url.searchParams.get("type"), "echeq");
  assert.equal(url.hash, "#echeq-91");

  const focused = renderToStaticMarkup(createElement(ObligationsWorkspace, { ...props, selectedEcheq: url.searchParams.get("echeq") }));
  assert.match(focused, /<article(?=[^>]*id="echeq-91")(?=[^>]*aria-current="true")(?=[^>]*tabindex="-1")[^>]*>/);
  assert.match(focused, /Confirmar débito del E-cheq/);
  assert.match(focused, /id="echeq-92"/);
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
  assert.deepEqual(calls[2].at(-1), {
    echeqId: "91", settlementDate: "2026-11-24", allowNegativeConfirmed: false, expected: { amountCents: 27000000, accountId: "1" },
  });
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

test("obligation feedback never sends the new administration back to approvals", () => {
  const { PaymentFeedback } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/payment-feedback"));
  const html = renderToStaticMarkup(createElement(PaymentFeedback, { state: { status: "error", message: "No se pudo registrar el pago. Intentá nuevamente." } }));
  assert.match(html, /role="alert"/);
  assert.doesNotMatch(html, /href="\/admin\/approvals"/);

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

test("an authoritative salary debit denial is returned inline without revalidation", async () => {
  const revalidated = [];
  const substitutes = new Map([
    ["next/cache", { revalidatePath: (path) => revalidated.push(path) }],
    ["@/lib/route-auth", { ADMIN_TREASURY_WRITE_PERMISSION: {}, requireApiSession: async () => ({ companyId: 1, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }) }],
    ["@/lib/administration-daily-core", { payProjectedObligation: async () => {} }],
    ["@/lib/cost-obligations-core", { payCostObligation: async () => {} }],
    ["@/lib/supplier-payments-core", { writeSupplierPayment: async () => {} }],
    ["@/lib/finance", { settleOutgoingEcheq: async () => { throw Error("Sin permiso para pagar sueldos"); } }],
    ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
  ]);
  const actions = loadWebModule(resolve(webRoot, "src/app/administration/obligations/actions"), substitutes);
  const data = new FormData();
  for (const [key, value] of Object.entries({ kind: "echeq", obligationId: "91", requestId: "81111111-1111-4111-8111-111111111111", month: "2026-11", accountId: "1", date: "2026-11-24", amount: "270.000,00", expectedPaidCents: "0", reference: "" })) data.set(key, value);
  const result = await actions.payObligationAction(initialObligationPaymentState, data);
  assert.equal(result.status, "error");
  assert.match(result.message, /Sin permiso para pagar sueldos/);
  assert.deepEqual(revalidated, []);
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


const salaryProjection = {
  ...obligations.rows[0], key: "sueldo:9", id: "9", costId: null, source: "sueldo",
  concept: "Sueldo base estimado · pendiente de confirmar", original: 800000, paid: 0, balance: 800000,
  dueDate: "2026-12-01", bucket: "estimate", status: "sueldo", estimated: true,
};

test("salary estimates show the earned month and the two confirmation options", () => {
  const { ObligationsWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/obligations-workspace"));
  const props = {
    accounts: [{ id: "1", name: "Santander", currency: "ARS" }, { id: "2", name: "Dólares", currency: "USD" }],
    canWrite: true, canConfirmSalaries: true, canWriteSalaries: true,
    data: { ...obligations, rows: [salaryProjection, { ...obligations.rows[0], salaryPeriod: "2026-11" }] },
    month: "2026-11", requestIds: {}, today: "2026-11-24",
  };
  const html = renderToStaticMarkup(createElement(ObligationsWorkspace, props));

  assert.match(html, /Sueldo correspondiente a noviembre de 2026/);
  assert.match(html, />Estimado</);
  assert.match(html, /Confirmar como obligación/);
  assert.match(html, /Confirmar y pagar/);
  assert.match(html, /Período salarial/);
  assert.match(html, /name="period" value="2026-11"/);
  assert.match(html, /pago anticipado del período/);
  assert.equal([...html.matchAll(/name="earlyPaymentConfirmed"/g)].length, 2);
  assert.match(html, /Pago parcial o total/);
  assert.doesNotMatch(html, /Dólares · USD/);
  const debtsOnly = renderToStaticMarkup(createElement(ObligationsWorkspace, { ...props, filters: { due: "sevenDays" } }));
  assert.doesNotMatch(debtsOnly, /Sueldo correspondiente a noviembre de 2026/);

  const atMonthEnd = renderToStaticMarkup(createElement(ObligationsWorkspace, { ...props, today: "2026-11-30" }));
  assert.doesNotMatch(atMonthEnd, /name="earlyPaymentConfirmed"/);
  const first = { ...props, today: "2026-12-01", month: "2026-12",
    data: { ...obligations, rows: [{ ...salaryProjection, salaryPeriod: "2026-11", costId: "salary:9" }] } };
  const due = renderToStaticMarkup(createElement(ObligationsWorkspace, first));
  assert.match(due, /name="period" value="2026-11"/);
  assert.match(due, /name="workspaceMonth" value="2026-12"/);
  assert.doesNotMatch(due, /name="earlyPaymentConfirmed"/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(ObligationsWorkspace, { ...first, month: "2026-11", readOnlyReason: "historical" })), /Confirmar y pagar/);
  const confirmOnly = renderToStaticMarkup(createElement(ObligationsWorkspace, { ...props, canWrite: false }));
  assert.match(confirmOnly, /Confirmar como obligación/);
  assert.doesNotMatch(confirmOnly, /Confirmar y pagar/);
});

test("salary action checks each permission and only accepts a signed overdraft retry for the same values", async () => {
  const checked = [];
  const transactions = [];
  const updatedPaths = [];
  const permissions = { payable: {}, salary: {}, treasury: {} };
  let denied;
  function check(required) {
    checked.push(...required);
    if (required.includes(denied)) throw Error("Sin permiso");
  }
  const actions = loadWebModule(resolve(webRoot, "src/app/administration/obligations/actions"), new Map([
    ["next/cache", { revalidatePath: (path) => updatedPaths.push(path) }],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: permissions.payable,
      ADMIN_SALARIES_WRITE_PERMISSION: permissions.salary,
      ADMIN_TREASURY_WRITE_PERMISSION: permissions.treasury,
      requireApiSession: async (required) => { check(required); return { companyId: 1, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }; },
      requireSessionPermission: async (_session, required) => check(required),
    }],
    ["@/lib/finance", {}],
    ["@/lib/db", { withCompanyContext: async (_company, run) => run({}) }],
    ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
    ["@/lib/salary-obligations", { confirmSalaryObligation: async (_tx, _company, _actor, input) => {
      transactions.push(input);
      if (input.payment && !input.payment.allowNegativeConfirmed) throw Error("Saldo insuficiente. Confirmá para dejar el saldo negativo.");
      return { obligationId: "11111111-1111-4111-8111-111111111111", paidCents: input.payment?.amountCents ?? 0 };
    } }],
  ]));
  const form = new FormData();
  for (const [key, value] of Object.entries({
    intent: "confirm", salaryCostId: "salary:9", period: "2026-11", amount: "800.000,00", expectedBaseCents: "80000000",
    note: "", requestId: "22222222-2222-4222-8222-222222222222", date: "2026-11-24",
    accountId: "1", paymentAmount: "300.000,00", reference: "Pago parcial", earlyPaymentConfirmed: "on",
    allowNegativeConfirmed: "on",
  })) form.set(key, value);
  denied = permissions.treasury;
  assert.equal((await actions.confirmSalaryAction(initialObligationPaymentState, form)).status, "success");
  assert.deepEqual(checked, [permissions.payable, permissions.salary]);
  assert.equal(transactions[0].payment, undefined);
  assert.ok(updatedPaths.includes("/administration/obligations"));

  form.set("intent", "pay");
  assert.equal((await actions.confirmSalaryAction(initialObligationPaymentState, form)).status, "error");
  assert.equal(transactions.length, 1);
  denied = undefined;
  const warning = await actions.confirmSalaryAction(initialObligationPaymentState, form);
  assert.equal(warning.status, "confirm-negative");
  assert.ok(warning.confirmationToken);
  assert.equal(warning.values.paymentAmount, "300.000,00");
  const intended = { accountId: "1", date: "2026-11-24", amountCents: 30000000, reference: "Pago parcial", allowNegativeConfirmed: false };
  assert.deepEqual(transactions[1].payment, intended);

  form.set("note", "Distinto");
  const changed = await actions.confirmSalaryAction(warning, form);
  assert.equal(changed.status, "confirm-negative");
  assert.equal(transactions[2].payment.allowNegativeConfirmed, false);
  form.set("note", "");
  assert.equal((await actions.confirmSalaryAction(warning, form)).status, "success");
  assert.deepEqual(transactions[3].payment, { ...intended, allowNegativeConfirmed: true });
});


test("an overdraft retry for a confirmed salary is bound to its early payment confirmation", async () => {
  const calls = [];
  const actions = loadWebModule(resolve(webRoot, "src/app/administration/obligations/actions"), new Map([
    ["next/cache", { revalidatePath: () => {} }],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: {}, ADMIN_SALARIES_WRITE_PERMISSION: {}, ADMIN_TREASURY_WRITE_PERMISSION: {},
      requireApiSession: async () => ({ companyId: 1, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
      requireSessionPermission: async () => {},
    }],
    ["@/lib/db", { withCompanyContext: async (_company, run) => run({ query: async () => ({ rows: [{ cost_id: "salary:9" }] }) }) }],
    ["@/lib/finance", {}],
    ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
    ["@/lib/cost-obligations-core", { payCostObligation: async (_tx, _company, _actor, input) => {
      calls.push(input);
      if (!input.earlyPaymentConfirmed) throw Error("Confirmá el pago anticipado del período salarial");
      if (!input.allowNegativeConfirmed) throw Error("Saldo insuficiente. Confirmá para dejar el saldo negativo.");
    } }],
  ]));
  const form = new FormData();
  for (const [name, value] of Object.entries({
    kind: "cost", obligationId: "11111111-1111-4111-8111-111111111111", requestId: "22222222-2222-4222-8222-222222222222",
    month: "2026-11", date: "2026-11-24", amount: "300.000,00", accountId: "1", expectedPaidCents: "0",
    allowNegativeConfirmed: "on",
  })) form.set(name, value);

  const denied = await actions.payObligationAction(initialObligationPaymentState, form);
  assert.match(denied.message, /pago anticipado/);
  form.set("earlyPaymentConfirmed", "on");
  const warning = await actions.payObligationAction(initialObligationPaymentState, form);
  assert.equal(warning.status, "confirm-negative");
  assert.equal(warning.values.earlyPaymentConfirmed, true);
  form.delete("earlyPaymentConfirmed");
  assert.equal((await actions.payObligationAction(warning, form)).status, "error");
  assert.equal(calls[2].allowNegativeConfirmed, false);
  form.set("earlyPaymentConfirmed", "on");
  assert.equal((await actions.payObligationAction(warning, form)).status, "success");
  assert.equal(calls[3].allowNegativeConfirmed, true);
});


test("the audit route only requests salary receipts for a session with salary read permission", async () => {
  const salaryRead = {};
  const auditRead = {};
  const calls = [];
  const AuditPage = loadWebModule(resolve(webRoot, "src/app/admin/audit/page"), new Map([
    ["@/components/module-page", { ModulePage: "main" }],
    ["@/components/hr-navigation", { HrNavigation: "nav" }],
    ["@/components/pagination-links", { PaginationLinks: "nav" }],
    ["@/lib/auth", { requireStaffSession: async () => ({ companyId: 1 }) }],
    ["@/lib/page-auth", { requirePagePermission: async (_session, required) => assert.deepEqual(required, [auditRead]) }],
    ["@/lib/route-auth", {
      ADMIN_MOVEMENTS_READ_PERMISSION: auditRead,
      ADMIN_SALARIES_READ_PERMISSION: salaryRead, ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION: "payables",
      sessionAllows: async (_session, required) => {
        if (required[0] === "payables") return !allowSalaryRead;
        assert.deepEqual(required, [salaryRead]);
        return allowSalaryRead;
      },
      sessionCanReadEmployees: async () => false,
    }],
    ["@/lib/audit", {
      listAuditActions: async (_company, { includeSalaries, includeContracts }) => { calls.push(["actions", includeSalaries, includeContracts]); return []; },
      listAuditLog: async ({ includeSalaries, includeContracts }) => {
        calls.push(["log", includeSalaries, includeContracts]);
        return { data: [], meta: { total: 0, totalPages: 1 } };
      },
    }],
  ])).default;
  let allowSalaryRead = false;
  await AuditPage({ searchParams: Promise.resolve({}) });
  allowSalaryRead = true;
  await AuditPage({ searchParams: Promise.resolve({}) });
  assert.deepEqual(calls, [["log", false, true], ["actions", false, true], ["log", true, false], ["actions", true, false]]);
});


test("early salary E-cheq confirmation is required and bound to the overdraft challenge", async () => {
  const requests = [];
  const actions = loadWebModule(resolve(webRoot, "src/app/administration/obligations/actions"), new Map([
    ["next/cache", { revalidatePath: () => {} }],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: {}, ADMIN_SALARIES_WRITE_PERMISSION: {}, ADMIN_TREASURY_WRITE_PERMISSION: {},
      requireApiSession: async () => ({ companyId: 1, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
      requireSessionPermission: async () => {},
    }],
    ["@/lib/finance", { settleOutgoingEcheq: async (_session, input) => {
      requests.push(input);
      if (!input.earlyPaymentConfirmed) throw Error("Confirmá el pago anticipado del período salarial");
      if (!input.allowNegativeConfirmed) throw Error("Saldo insuficiente. Confirmá para dejar el saldo negativo.");
    } }],
    ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
  ]));
  const form = new FormData();
  for (const [name, value] of Object.entries({
    kind: "echeq", obligationId: "91", requestId: "81111111-1111-4111-8111-111111111112",
    month: "2026-11", date: "2026-11-24", amount: "270.000,00", accountId: "1",
    expectedPaidCents: "0", allowNegativeConfirmed: "on",
  })) form.set(name, value);

  assert.equal((await actions.payObligationAction(initialObligationPaymentState, form)).status, "error");
  form.set("earlyPaymentConfirmed", "on");
  const warning = await actions.payObligationAction(initialObligationPaymentState, form);
  assert.equal(warning.status, "confirm-negative");
  form.delete("earlyPaymentConfirmed");
  assert.equal((await actions.payObligationAction(warning, form)).status, "error");
  assert.equal(requests[2].allowNegativeConfirmed, false);
  form.set("earlyPaymentConfirmed", "on");
  assert.equal((await actions.payObligationAction(warning, form)).status, "success");
  assert.equal(requests[3].allowNegativeConfirmed, true);
});


test("movement register route independently checks salary read access", async () => {
  const calls = [];
  const salaryRead = {};
  const movementsRead = {};
  const treasuryRead = {};
  let includePayroll = false;
  const MovementsPage = loadWebModule(resolve(webRoot, "src/app/treasury/movements/page"), new Map([
    ["@/components/module-page", { ModulePage: "main" }],
    ["@/components/pagination-links", { PaginationLinks: "nav" }],
    ["@/lib/auth", { requireStaffSession: async () => ({ companyId: 1 }) }],
    ["@/lib/page-auth", { requirePagePermission: async (_session, required) => assert.deepEqual(required, [movementsRead, treasuryRead]) }],
    ["@/lib/route-auth", {
      ADMIN_MOVEMENTS_READ_PERMISSION: movementsRead, ADMIN_TREASURY_READ_PERMISSION: treasuryRead,
      ADMIN_SALARIES_READ_PERMISSION: salaryRead, ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION: "payables",
      sessionAllows: async (_session, required) => {
        if (required[0] === "payables") return !includePayroll;
        assert.deepEqual(required, [salaryRead]);
        return includePayroll;
      },
    }],
    ["@/lib/finance", { getMovementRegister: async (options) => {
      assert.equal(options.includeContracts, !includePayroll);
      calls.push(options.includeSalaries);
      return { data: [], meta: { total: 0, page: 1, totalPages: 1 } };
    } }],
  ])).default;
  await MovementsPage({ searchParams: Promise.resolve({}) });
  includePayroll = true;
  await MovementsPage({ searchParams: Promise.resolve({}) });
  assert.deepEqual(calls, [false, true]);
});

test("confirmed salary E-cheq shows the early confirmation for its earned period", () => {
  const { ObligationsWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/obligations-workspace"));
  const cheque = { ...obligations.rows[2], costId: "salary:9", salaryPeriod: "2026-11" };
  const props = {
    accounts: [{ id: "1", name: "Santander", currency: "ARS" }], canWrite: true, canWriteSalaries: true,
    data: { ...obligations, rows: [cheque] }, month: "2026-11", requestIds: {},
  };
  const early = renderToStaticMarkup(createElement(ObligationsWorkspace, { ...props, today: "2026-11-24" }));
  assert.match(early, /Confirmo el pago anticipado del período salarial 2026-11/);
  assert.match(early, /name="earlyPaymentConfirmed"/);
  const periodEnd = renderToStaticMarkup(createElement(ObligationsWorkspace, { ...props, today: "2026-11-30" }));
  assert.doesNotMatch(periodEnd, /name="earlyPaymentConfirmed"/);
});
