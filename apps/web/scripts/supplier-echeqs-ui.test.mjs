import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import { obligationFixtureSql } from "../src/lib/cost-obligations-fixture.ts";
import { supplierFixtureSql } from "../src/lib/supplier-payments-fixture.ts";

const require = createRequire(import.meta.url);
const webRoot = fileURLToPath(new URL("../", import.meta.url));

function loadWebModule(file, substitutes, modules = new Map()) {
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

const supplierId = "81111111-1111-4111-8111-111111111111";
const purchaseId = "91111111-1111-4111-8111-111111111111";
const otherPurchaseId = "a1111111-1111-4111-8111-111111111111";
const requestId = "11111111-1111-4111-8111-111111111111";
const session = { companyId: 7, userId: "21111111-1111-4111-8111-111111111111" };
const payables = { resource: "admin.cuentas_por_pagar", action: "editar" };
const treasury = { resource: "admin.tesoreria", action: "editar" };
const allocation = { purchaseId, amountCents: 6000, expectedOpenCents: 6000 };
const otherAllocation = { purchaseId: otherPurchaseId, amountCents: 2000, expectedOpenCents: 14001 };
const today = "2026-11-24";
const fields = {
  supplierId, requestId, accountId: "5", chequeNumber: "901", dueDate: "2026-12-04", amount: "80,00",
};

function formWith(values) {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.set(name, value);
  return form;
}

function actionFixture(initialPermissions = [payables, treasury]) {
  const commands = [];
  const revalidated = [];
  const permissions = new Set(initialPermissions);
  const tx = {};
  const check = (required) => {
    if (!required.every((permission) => permissions.has(permission))) throw Error("Sin permiso");
  };
  const actions = loadWebModule(resolve(webRoot, "src/app/administration/obligations/actions"), new Map([
    ["next/cache", { revalidatePath: (...args) => revalidated.push(args) }],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: payables,
      ADMIN_TREASURY_WRITE_PERMISSION: treasury,
      requireApiSession: async (required) => { check(required); return session; },
      requireSessionPermission: async (_session, required) => check(required),
    }],
    ["@/lib/db", { withCompanyContext: async (companyId, run) => {
      assert.equal(companyId, 7);
      return run(tx);
    } }],
    ["@/lib/finance", {
      issueSupplierEcheqForSession: async (...args) => commands.push(["issue", ...args]),
      reverseSupplierEcheqForSession: async (...args) => commands.push(["reverse", ...args]),
    }],
    ["@/lib/supplier-echeqs", { proposeSupplierEcheqAllocations: async (_tx, companyId, supplier, amount, currency) => {
      assert.deepEqual([_tx, companyId, supplier, amount, currency], [tx, 7, supplierId, 8000, "ARS"]);
      return [allocation, otherAllocation];
    } }],
    ["@/lib/cost-obligations-core", {}],
    ["@/lib/administration-daily-core", {}],
    ["@/lib/salary-obligations", {}],
    ["@/lib/supplier-payments-core", {}],
    ["@/lib/timezone", { localDateIso: () => today }],
  ]));
  return { actions, commands, permissions, revalidated };
}

test("issues an edited FIFO proposal after confirmation and preserves exact expected balances", async () => {
  const { actions, commands, revalidated } = actionFixture();
  assert.equal(typeof actions.proposeSupplierEcheqAllocationsAction, "function");
  const proposal = await actions.proposeSupplierEcheqAllocationsAction({ status: "idle", message: "" }, formWith(fields));
  assert.deepEqual(proposal.allocations, [allocation, otherAllocation]);
  const edited = [{ ...allocation, amountCents: 1000 }, { ...otherAllocation, amountCents: 7000 }];
  const issueForm = formWith({ ...fields, allocations: JSON.stringify(edited) });
  const needConfirmation = await actions.issueSupplierEcheqAction({ status: "idle", message: "" }, issueForm);
  assert.equal(needConfirmation.status, "error");
  assert.match(needConfirmation.message, /Confirmá la emisión/);
  assert.deepEqual(commands, []);

  issueForm.set("confirmed", "on");
  const result = await actions.issueSupplierEcheqAction(needConfirmation, issueForm);
  assert.equal(result.status, "success");
  assert.deepEqual(commands, [["issue", session, {
    supplierId, requestId, accountId: "5", chequeNumber: "901", dueDate: "2026-12-04",
    currency: "ARS", amountCents: 8000, allocations: edited,
  }]]);
  assert.ok(revalidated.some(([path]) => path === "/administration/treasury"));
  assert.ok(revalidated.some(([path]) => path === "/administration/obligations"));
  assert.ok(revalidated.some(([path]) => path.startsWith("/suppliers/")));
  assert.doesNotMatch(JSON.stringify(result), /approvals|redirect/i);
});

test("insufficient exact allocations return an inline error without issuing", async () => {
  const { actions, commands } = actionFixture();
  assert.equal(typeof actions.issueSupplierEcheqAction, "function");
  const result = await actions.issueSupplierEcheqAction({ status: "idle", message: "" }, formWith({
    ...fields, confirmed: "on", allocations: JSON.stringify([{ ...allocation, amountCents: 5999 }, otherAllocation]),
  }));
  assert.equal(result.status, "error");
  assert.match(result.message, /total imputado debe coincidir/);
  assert.deepEqual(commands, []);
});

test("issue and reversal require both financial permissions and reversal preserves its request ID", async () => {
  const { actions, commands, permissions } = actionFixture([treasury]);
  assert.equal(typeof actions.reverseOutgoingEcheqAction, "function");
  const issueForm = formWith({ ...fields, confirmed: "on", allocations: JSON.stringify([allocation, otherAllocation]) });
  const reverseForm = formWith({ requestId, echeqId: "91", status: "returned", reason: "Rechazado por el banco" });
  const state = { status: "idle", message: "" };
  for (const permission of [treasury, payables]) {
    permissions.clear();
    permissions.add(permission);
    assert.match((await actions.issueSupplierEcheqAction(state, issueForm)).message, /permiso/);
    assert.match((await actions.reverseOutgoingEcheqAction(state, reverseForm)).message, /permiso/);
  }
  assert.deepEqual(commands, []);
  permissions.add(treasury);
  const result = await actions.reverseOutgoingEcheqAction(state, reverseForm);
  assert.equal(result.status, "success");
  assert.deepEqual(commands, [["reverse", session, {
    requestId, echeqId: "91", status: "returned", reason: "Rechazado por el banco",
  }]]);
});

test("supplier 360 shows its current account and both forms to authorized staff", async () => {
  const purchase = { id: purchaseId, purchaseNumber: "OC-91111111", date: today, dueDate: today, balance: 60, paid: 40, total: 100, status: "recibida", description: "Papel" };
  const echeq = {
    id: "91", beneficiary: "AFASON", number: "901", amount: 40, currency: "ARS", accountId: "5", accountName: "Galicia",
    dueDate: "2026-12-04", clearedOn: null, status: "accepted", allocations: [{ purchaseId, amount: 40 }],
  };
  let canWriteTreasury = true;
  const { default: Page } = loadWebModule(resolve(webRoot, "src/app/suppliers/[id]/page"), new Map([
    ["@/components/module-page", { ModulePage: ({ children }) => children }],
    ["@/lib/auth", { requireStaffSession: async () => session }],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: payables, ADMIN_TREASURY_WRITE_PERMISSION: treasury,
      sessionCanReadSuppliers: async () => true,
      sessionAllows: async (_session, required) => required.every((permission) => permission === payables || (permission === treasury && canWriteTreasury)),
    }],
    ["@/lib/supplier-detail", { getSupplierDetail360: async () => ({
      supplier: { id: supplierId, name: "AFASON", paymentTermDays: 30, deliveryLeadDays: 0, minimumOrderAmount: 0 },
      summary: { totalPurchased: 100, receivedPurchaseCount: 1, outstandingBalance: 60, lastPurchaseDate: today, activeProductCount: 0 },
      products: [], purchases: [purchase], openPurchases: [purchase],
      directPayments: [{ id: "d1", purchaseId, date: today, amount: 20, method: "transferencia", reference: "TR-2026" }],
      echeqsAvailable: true, appliedEcheqs: [echeq], pendingDebitEcheqs: [echeq], reversedEcheqs: [{ ...echeq, id: "92", number: "902", status: "returned" }],
    }) }],
    ["@/lib/treasury-read", { readTreasuryAccounts: async () => [
      { account_id: "5", account: "Galicia", currency: "ARS", account_type: "bank" },
      { account_id: "6", account: "Dólares", currency: "USD", account_type: "bank" },
      { account_id: "7", account: "Caja", currency: "ARS", account_type: "cash" },
    ] }],
    ["@/lib/timezone", { localDateIso: () => today }],
  ]));
  const props = { params: Promise.resolve({ id: supplierId }), searchParams: Promise.resolve({}) };
  const html = renderToStaticMarkup(await Page(props));
  for (const label of ["Cuenta corriente", "Compras abiertas", "Pagos directos", "E-cheqs aplicados", "Pendientes de débito", "E-cheqs revertidos", "Pagar con E-cheq", "Pagar directamente", "TR-2026", "Aceptado", "Rechazado"]) {
    assert.ok(html.includes(label), `Missing supplier account control or information: ${label}`);
  }
  assert.match(html, /href="\/purchases\?q=/);
  assert.doesNotMatch(html, /href="[^"]*approvals/);
  canWriteTreasury = false;
  const readOnly = renderToStaticMarkup(await Page(props));
  assert.match(readOnly, /Pagos directos/);
  assert.doesNotMatch(readOnly, /Pagar con E-cheq|Pagar directamente/);
});

test("issue review renders editable purchase amounts, the exact-total check and explicit confirmation", () => {
  const initialReview = {
    status: "success", amountCents: 7900, allocations: [allocation, otherAllocation], reviewId: "review1", message: "",
  };
  function renderReview() {
    const { EcheqPanel } = loadWebModule(resolve(webRoot, "src/app/administration/obligations/echeq-panel"), new Map([
      ["./actions", {
        proposeSupplierEcheqAllocationsAction: function propose() {},
        issueSupplierEcheqAction: function issue() {},
      }],
      ["react", { ...React, useActionState: (action, initial) => [action.name === "propose" ? initialReview : initial, () => {}, false] }],
    ]));
    return renderToStaticMarkup(React.createElement(EcheqPanel, {
      supplierId, supplierName: "AFASON", today, requestId,
      accounts: [{ id: "5", name: "Galicia", currency: "ARS", accountType: "bank" }, { id: "7", name: "Caja", currency: "ARS", accountType: "cash" }],
    }));
  }
  const html = renderReview();
  assert.match(html, /Imputación OC-91111111/);
  assert.match(html, /Imputación OC-A1111111/);
  assert.match(html, /value="60,00"/);
  assert.match(html, /value="20,00"/);
  assert.match(html, /El total imputado debe coincidir con el importe del E-cheq/);
  assert.match(html, /name="confirmed"/);
  assert.match(html, /name="requestId" value="11111111-1111-4111-8111-111111111111"/);
  assert.doesNotMatch(html, /Caja/);
});

test("the instrument list keeps tenant, salary and allocation boundaries across the allocation migration", async () => {
  const db = new PGlite();
  const { readOutgoingEcheqs } = loadWebModule(resolve(webRoot, "src/lib/outgoing-echeqs-read"), new Map([
    ["@/lib/db", { queryWithCompanyContext: (_company, sql, params) => db.query(sql, params) }],
  ]));
  const directory = new URL("../../../supabase/migrations/", import.meta.url);
  const migration = (suffix) => {
    const path = readdirSync(directory).find((file) => file.endsWith(`_${suffix}.sql`));
    return readFileSync(new URL(path, directory), "utf8");
  };
  try {
    await db.exec(obligationFixtureSql + supplierFixtureSql);
    for (const suffix of [
      "harden_node_runtime_tenant_isolation", "outgoing_echeqs", "monthly_cost_obligations",
      "unified_supplier_payments", "administration_payment_lifecycle", "administration_daily_workspace",
    ]) await db.exec(migration(suffix));

    await db.exec(`
      INSERT INTO admin_cost_obligations(id,empresa_id,cost_id,month,concept,amount_cents,due_date,source_revision)
      VALUES ('${supplierId}',1,'salary:9','2026-11','Sueldo',500,'2026-11-27',0);
      INSERT INTO admin_outgoing_echeqs(id,empresa_id,cheque_number,beneficiary,account_id,due_date,amount,
                                       status,cleared_on,source_type,source_id)
      VALUES (91,1,'901','Existente',1,'2026-11-27',43.67,'cleared','2026-11-24',null,null),
        (92,2,'902','Otra empresa',2,'2026-11-27',10,'issued',null,null,null),
        (93,1,'903','Empleado',1,'2026-11-27',5,'accepted',null,'cost_obligation','${supplierId}');
    `);
    const legacy = await readOutgoingEcheqs(1, false);
    assert.deepEqual(legacy.map(({ number, status, currency, allocations }) => ({ number, status, currency, allocations })), [
      { number: "901", status: "cleared", currency: "ARS", allocations: [] },
    ]);

    await db.exec(migration("administration_contracts_supplier_echeqs"));
    await db.exec(`
      INSERT INTO admin_outgoing_echeqs(id,empresa_id,cheque_number,beneficiary,account_id,due_date,amount,
                                       status,source_type,source_id,currency)
      VALUES (94,1,'904','Proveedor',1,'2026-11-27',19.71,'returned','supplier','33333333-3333-4333-8333-333333333333','ARS');
      INSERT INTO admin_outgoing_echeq_allocations(empresa_id,echeq_id,purchase_id,supplier_id,currency,amount_cents,created_by)
      VALUES(1,94,'44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','ARS',1971,
             '11111111-1111-4111-8111-111111111111');
      SELECT set_config('app.current_empresa_id','1',false);
      SET ROLE starlim_app;
    `);
    const instruments = await readOutgoingEcheqs(1, false);
    assert.deepEqual(instruments.map(({ number }) => number), ["904", "901"]);
    assert.deepEqual(instruments[0].allocations, [{ purchaseId: "44444444-4444-4444-8444-444444444444", amount: 19.71 }]);
    assert.equal(instruments[0].supplierName, "Proveedor · ejemplo");
    const salary = (await readOutgoingEcheqs(1, true)).find(({ number }) => number === "903");
    assert.equal(salary.salaryPeriod, "2026-11");
    assert.equal(salary.sourceObligationId, supplierId);
  } finally {
    await db.close();
  }
});
