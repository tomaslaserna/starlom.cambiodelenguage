import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { initialTreasuryActionState } from "../src/app/administration/treasury/state.ts";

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

const data = {
  period: { kind: "month", key: "2026-11" },
  asOf: "2026-11-24",
  byCurrency: [
    { currency: "ARS", balance: 425000, recordedBalance: 425000, missingOpening: 0 },
    { currency: "USD", balance: 1500, recordedBalance: 1500, missingOpening: 0 },
  ],
  accounts: [
    { id: "1", name: "Santander", accountType: "bank", institution: "Santander", currency: "ARS", balance: 400000, recordedBalance: 400000, statementDate: "2026-11-20", inflows: 500000, outflows: 100000, lastActivity: "2026-11-22", sourceLabel: "Santander", href: "/administration/treasury?month=2026-11&account=1" },
    { id: "2", name: "Caja", accountType: "cash", institution: "", currency: "ARS", balance: 25000, recordedBalance: 25000, statementDate: "2026-11-01", inflows: 50000, outflows: 25000, lastActivity: "2026-11-21", sourceLabel: "Caja", href: "/administration/treasury?month=2026-11&account=2" },
    { id: "3", name: "Dólares", accountType: "bank", institution: "Santander", currency: "USD", balance: 1500, recordedBalance: 1500, statementDate: "2026-11-01", inflows: 1500, outflows: 0, lastActivity: "2026-11-18", sourceLabel: "Dólares", href: "/administration/treasury?month=2026-11&account=3" },
  ],
  movements: [
    { id: "91", accountId: "1", account: "Santander", currency: "ARS", date: "2026-11-22", direction: "inflow", amount: 120000, concept: "Pago La Cascada", reference: "OP-1", sourceType: "customer_payment", sourceId: "p-1", sourceLabel: "Cobro de cliente", href: "/administration/treasury?month=2026-11&movement=91" },
    { id: "92", accountId: "1", account: "Santander", currency: "ARS", date: "2026-11-23", direction: "outflow", amount: 10000, concept: "Flete", reference: "", sourceType: "manual", sourceId: "m-1", sourceLabel: "Movimiento manual", href: "/administration/treasury?month=2026-11&movement=92" },
    { id: "93", accountId: "1", account: "Santander", currency: "ARS", date: "2026-11-23", direction: "outflow", amount: 5000, concept: "Transferencia entre cuentas", reference: "", sourceType: "transfer", sourceId: "t:out", sourceLabel: "Transferencia", href: "/administration/treasury?month=2026-11&movement=93" },
  ],
  differences: [{ paymentId: "p-2", reference: "MP-2", difference: 50, sourceLabel: "Conciliación de E-cheqs", href: "/administration/treasury?month=2026-11&payment=p-2" }],
  pendingReconciliations: 2,
  sourceLabel: "Cuentas de tesorería",
  href: "/administration/treasury?month=2026-11",
  taxPosition: {
    assumptions: { sircrebRate: 2, bankCreditRate: 0.6, bankDebitRate: 0.6 },
    vat: { accrued: 141000, pendingReserve: 141000, creditBalance: 0 },
    sircreb: { base: 1000000, estimated: 20000, actual: 19522.55, pendingReserve: 477.45 },
    bankTax: { creditBase: 1000000, debitBase: 200000, estimated: 7200, actual: 6041.1, pendingReserve: 1158.9 },
    actualDeductions: 25563.65,
    totalPendingReserve: 142636.35,
  },
};

test("Treasury keeps currencies separate and exposes all daily actions inline", () => {
  const { TreasuryWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/treasury/treasury-workspace"));
  const html = renderToStaticMarkup(createElement(TreasuryWorkspace, {
    canWrite: true,
    data,
    month: "2026-11",
    requestIds: { account: "11111111-1111-4111-8111-111111111111", movement: "22222222-2222-4222-8222-222222222222", transfer: "33333333-3333-4333-8333-333333333333" },
    today: "2026-11-24",
  }));
  assert.match(html, /Tesorería/);
  assert.match(html, /ARS[^]*425[\s.]?000/);
  assert.match(html, /USD[^]*1[\s.]?500/);
  assert.doesNotMatch(html, /426[\s.]?500/);
  assert.match(html, /Santander/);
  assert.match(html, /Ingresos del período/);
  assert.match(html, /Egresos del período/);
  assert.match(html, /Última actividad/);
  assert.match(html, /Agregar cuenta/);
  assert.match(html, /Editar datos/);
  assert.doesNotMatch(html, /Editar saldo/);
  assert.match(html, /Registrar egreso/);
  assert.match(html, /Transferir fondos/);
  assert.match(html, /Cobro de cliente/);
  assert.match(html, /automático/i);
  assert.doesNotMatch(html, /name="allowNegativeConfirmed"/);
  assert.doesNotMatch(html, /Confirmo.*saldo negativo/s);
  assert.match(html, /Conciliación/);
  assert.match(html, /Posición fiscal de caja/);
  assert.match(html, /IVA devengado/);
  assert.match(html, /SIRCREB/);
  assert.match(html, /Impuesto bancario/);
  assert.match(html, /Reserva pendiente/);
  assert.match(html, /Retenido\/debitado/);
  assert.match(html, /estimación operativa/i);
  assert.match(html, /<details/);
  assert.match(html, /name="month" value="2026-11"/);
  assert.match(html, /Filtrar por fecha/);
});

test("Treasury exposes direct debit for open instruments and keeps closed instruments read-only", () => {
  const { TreasuryWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/treasury/treasury-workspace"));
  const issued = {
    id: "91", number: "98763", beneficiary: "Proveedor Papel", status: "issued",
    accountId: "1", accountName: "Santander", bankName: "Santander", dueDate: "2026-11-27", clearedOn: null,
    currency: "ARS", amount: 999, allocations: [],
  };
  const props = {
    data, month: "2026-11", today: "2026-11-24",
    echeqs: [issued, { ...issued, id: "92", number: "98764", status: "cleared", clearedOn: "2026-11-24" }],
    requestIds: { account: crypto.randomUUID(), movement: crypto.randomUUID(), transfer: crypto.randomUUID() },
    echeqRequestIds: { "91": crypto.randomUUID(), "92": crypto.randomUUID() },
  };
  const html = renderToStaticMarkup(createElement(TreasuryWorkspace, { ...props, canWrite: true }));
  assert.match(html, /98763/);
  assert.match(html, /98764/);
  assert.match(html, /Confirmar débito del E-cheq/);
  assert.equal((html.match(/name="kind" value="echeq"/g) ?? []).length, 1);
  const readOnly = renderToStaticMarkup(createElement(TreasuryWorkspace, { ...props, canWrite: false }));
  assert.doesNotMatch(readOnly, /Confirmar débito/);
});

test("direct debit checks treasury permission without requiring payables write", async () => {
  const permissions = [];
  const treasury = { resource: "admin.tesoreria", action: "editar" };
  const payables = { resource: "admin.cuentas_por_pagar", action: "editar" };
  const session = { companyId: 7, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
  const debits = [];
  const check = (required) => {
    permissions.push(...required);
    if (required.includes(payables)) throw Error("Sin permiso");
  };
  const actions = loadWebModule(resolve(webRoot, "src/app/administration/obligations/actions"), new Map([
    ["next/cache", { revalidatePath: () => {} }],
    ["@/lib/route-auth", {
      ADMIN_TREASURY_WRITE_PERMISSION: treasury, ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: payables,
      requireApiSession: async (required) => { check(required); return session; },
      requireSessionPermission: async (_session, required) => check(required),
    }],
    ["@/lib/finance", { settleOutgoingEcheq: async (...args) => debits.push(args) }],
    ["@/lib/timezone", { localDateIso: () => "2026-11-24" }],
  ]));
  const form = new FormData();
  for (const [name, value] of Object.entries({
    kind: "echeq", obligationId: "91", month: "2026-11", date: "2026-11-24", accountId: "1",
    amount: "100,00", expectedPaidCents: "0", requestId: crypto.randomUUID(),
  })) form.set(name, value);
  const result = await actions.payObligationAction({ status: "idle", message: "" }, form);
  assert.equal(result.status, "success");
  assert.deepEqual(debits, [[session, {
    echeqId: "91", settlementDate: "2026-11-24", allowNegativeConfirmed: false, expected: { amountCents: 10000, accountId: "1" },
  }]]);
  assert.ok(permissions.includes(treasury));
  assert.ok(!permissions.includes(payables));
});

test("Treasury actions use authoritative commands, preserve the selected month, and require explicit overdraft confirmation", async () => {
  const calls = [];
  const revalidated = [];
  const permission = { resource: "admin.tesoreria", action: "editar" };
  const substitutes = new Map([
    ["next/cache", { revalidatePath: (path) => revalidated.push(path) }],
    ["@/lib/route-auth", {
      ADMIN_TREASURY_WRITE_PERMISSION: permission,
      requireApiSession: async (required) => {
        assert.deepEqual(required, [permission]);
        return { companyId: 1, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
      },
    }],
    ["@/lib/db", { withCompanyContext: async (_companyId, operation) => operation({}) }],
    ["@/lib/administration-daily-core", {
      createTreasuryAccount: async (...args) => calls.push(["createAccount", ...args]),
      updateTreasuryAccount: async (...args) => calls.push(["updateAccount", ...args]),
      recordTreasuryMovement: async (...args) => {
        const input = args.at(-1);
        if (input.date > "2026-11-24") throw Error("La fecha del movimiento no puede ser futura");
        if (!input.allowNegativeConfirmed) throw Error("Saldo insuficiente. Confirmá para dejar el saldo negativo.");
        calls.push(["movement", ...args]);
      },
      transferTreasuryFunds: async (...args) => {
        const input = args.at(-1);
        if (!input.allowNegativeConfirmed) throw Error("Saldo insuficiente. Confirmá para dejar el saldo negativo.");
        calls.push(["transfer", ...args]);
      },
    }],
  ]);
  const actions = loadWebModule(resolve(webRoot, "src/app/administration/treasury/actions"), substitutes);

  const movement = new FormData();
  movement.set("month", "2026-11");
  movement.set("requestId", "22222222-2222-4222-8222-222222222222");
  movement.set("accountId", "1");
  movement.set("date", "2026-11-24");
  movement.set("amount", "20.000,00");
  movement.set("concept", "Flete");
  movement.set("notes", "Viaje especial");
  movement.set("allowNegativeConfirmed", "on");
  const warning = await actions.createManualOutflowAction(initialTreasuryActionState, movement);
  assert.equal(warning.status, "confirm-negative");
  assert.match(warning.message, /saldo negativo/i);
  assert.ok(warning.confirmationToken, "The server must issue a signed confirmation challenge");
  assert.deepEqual(warning.values, {
    operation: "outflow",
    month: "2026-11",
    requestId: "22222222-2222-4222-8222-222222222222",
    accountId: "1",
    date: "2026-11-24",
    amount: "20.000,00",
    concept: "Flete",
    notes: "Viaje especial",
  });
  assert.deepEqual(calls, []);
  assert.deepEqual(revalidated, []);

  const saved = await actions.createManualOutflowAction(warning, movement);
  assert.equal(saved.status, "success");
  assert.deepEqual(calls[0].at(-1), {
    requestId: "22222222-2222-4222-8222-222222222222",
    accountId: "1",
    date: "2026-11-24",
    direction: "outflow",
    amountCents: 2000000,
    concept: "Flete",
    notes: "Viaje especial",
    allowNegativeConfirmed: true,
  });
  assert.deepEqual(revalidated, ["/administration", "/administration/results", "/administration/treasury", "/administration/obligations", "/administration/contracts"]);

  const wrongMonth = new FormData();
  for (const [key, value] of movement.entries()) wrongMonth.set(key, value);
  wrongMonth.set("date", "2026-12-01");
  const rejected = await actions.createManualOutflowAction(initialTreasuryActionState, wrongMonth);
  assert.equal(rejected.status, "error");
  assert.match(rejected.message, /período seleccionado/i);
  assert.equal(calls.length, 1);

  const future = new FormData();
  for (const [key, value] of movement.entries()) future.set(key, value);
  future.set("date", "2026-11-25");
  const futureRejected = await actions.createManualOutflowAction(initialTreasuryActionState, future);
  assert.equal(futureRejected.status, "error");
  assert.match(futureRejected.message, /fecha del movimiento no puede ser futura/i);
  assert.equal(calls.length, 1);

  const transfer = new FormData();
  transfer.set("month", "2026-11");
  transfer.set("requestId", "33333333-3333-4333-8333-333333333333");
  transfer.set("fromAccountId", "1");
  transfer.set("toAccountId", "2");
  transfer.set("date", "2026-11-24");
  transfer.set("amount", "3.000,00");
  transfer.set("concept", "Caja chica");
  transfer.set("allowNegativeConfirmed", "on");
  const transferWarning = await actions.transferTreasuryFundsAction(initialTreasuryActionState, transfer);
  assert.equal(transferWarning.status, "confirm-negative");
  assert.equal(calls.length, 1);
  const transferSaved = await actions.transferTreasuryFundsAction(transferWarning, transfer);
  assert.equal(transferSaved.status, "success");
  assert.equal(calls[1][0], "transfer");
  assert.equal(calls[1].at(-1).allowNegativeConfirmed, true);

  const forgedState = { status: "confirm-negative", message: "forged", confirmationToken: "forged.token", values: warning.values };
  const forged = await actions.createManualOutflowAction(forgedState, movement);
  assert.equal(forged.status, "confirm-negative");
  assert.notEqual(forged.confirmationToken, "forged.token");
  assert.equal(calls.length, 2, "A forged previous state must not authorize a negative balance");

  const changed = new FormData();
  for (const [key, value] of movement.entries()) changed.set(key, value);
  changed.set("amount", "20.001,00");
  const changedWarning = await actions.createManualOutflowAction(warning, changed);
  assert.equal(changedWarning.status, "confirm-negative");
  assert.notEqual(changedWarning.confirmationToken, warning.confirmationToken);
  assert.equal(calls.length, 2, "A challenge must be bound to the submitted values");
});

test("overdraft challenge is signed, short-lived and bound to tenant, user, request and canonical values", () => {
  const previousSecret = process.env.STARLIM_SESSION_SECRET;
  process.env.STARLIM_SESSION_SECRET = "treasury-test-secret";
  try {
    const challenge = loadWebModule(resolve(webRoot, "src/lib/treasury-overdraft-challenge.server"));
    const binding = {
      companyId: 1,
      userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      requestId: "22222222-2222-4222-8222-222222222222",
      operation: "outflow",
      values: { accountId: "1", amountCents: 2000000, concept: "Flete", date: "2026-11-24", notes: "Viaje especial" },
    };
    const token = challenge.issueTreasuryOverdraftChallenge(binding, 1_700_000_000_000);
    assert.equal(challenge.verifyTreasuryOverdraftChallenge(token, binding, 1_700_000_001_000), true);
    assert.equal(challenge.verifyTreasuryOverdraftChallenge(token, { ...binding, companyId: 2 }, 1_700_000_001_000), false);
    assert.equal(challenge.verifyTreasuryOverdraftChallenge(token, { ...binding, userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }, 1_700_000_001_000), false);
    assert.equal(challenge.verifyTreasuryOverdraftChallenge(token, { ...binding, requestId: "33333333-3333-4333-8333-333333333333" }, 1_700_000_001_000), false);
    assert.equal(challenge.verifyTreasuryOverdraftChallenge(token, { ...binding, values: { ...binding.values, amountCents: 2000100 } }, 1_700_000_001_000), false);
    assert.equal(challenge.verifyTreasuryOverdraftChallenge(token, binding, 1_700_000_301_000), false);
  } finally {
    if (previousSecret === undefined) delete process.env.STARLIM_SESSION_SECRET;
    else process.env.STARLIM_SESSION_SECRET = previousSecret;
  }
});

test("account metadata action cannot accept a free balance and transfers keep one currency", async () => {
  const source = readFileSync(resolve(webRoot, "src/app/administration/treasury/actions.ts"), "utf8");
  assert.match(source, /createTreasuryAccount/);
  assert.match(source, /updateTreasuryAccount/);
  assert.match(source, /transferTreasuryFunds/);
  assert.doesNotMatch(source, /formData\.get\(["']balance["']\)/);
  assert.match(source, /No se pudo transferir/);
  assert.match(source, /La transferencia requiere cuentas de la misma moneda/);
});

test("negative-balance retry forms remount with server-preserved values", () => {
  const movementSource = readFileSync(resolve(webRoot, "src/app/administration/treasury/movement-panel.tsx"), "utf8");
  const transferSource = readFileSync(resolve(webRoot, "src/app/administration/treasury/transfer-panel.tsx"), "utf8");
  for (const source of [movementSource, transferSource]) {
    assert.match(source, /state\.values/);
    assert.match(source, /state\.confirmationToken/);
    assert.match(source, /key=\{state\.confirmationToken/);
  }
});
