import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const webRoot = fileURLToPath(new URL("../", import.meta.url));
const base = resolve(webRoot, "src/app/administration/contracts");
const today = "2026-12-15";
const actor = "2c4eabf1-510d-45b0-8e4f-7ee380b1f5cb";
const contractId = "286614a1-785a-4dc3-9929-a5bee8e3a57d";
const requestId = "aa4aacae-f14b-4b61-b90d-d017e150882b";
const permission = (action) => ({ resource: "admin.cuentas_por_pagar", action });

function loadModule(file, substitutions, modules = new Map()) {
  const path = [file, `${file}.ts`, `${file}.tsx`, resolve(file, "index.ts")]
    .find((candidate) => statSync(candidate, { throwIfNoEntry: false })?.isFile());
  assert.ok(path, `Expected Contracts source module at ${file}`);
  if (modules.has(path)) return modules.get(path).exports;
  const loaded = { exports: {} };
  modules.set(path, loaded);
  const compiled = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const localRequire = (specifier) => {
    if (substitutions.has(specifier)) return substitutions.get(specifier);
    if (specifier.startsWith("@/")) return loadModule(resolve(webRoot, "src", specifier.slice(2)), substitutions, modules);
    if (specifier.startsWith(".")) return loadModule(resolve(dirname(path), specifier), substitutions, modules);
    return require(specifier);
  };
  Function("module", "exports", "require", compiled)(loaded, loaded.exports, localRequire);
  return loaded.exports;
}

const loan = {
  id: contractId, name: "Préstamo Banco Norte", kind: "loan", counterparty: "Banco Norte", supplierId: null, plannedAccountId: null,
  startDate: "2026-11-01", firstDueDate: "2026-11-20", endDate: null, installmentCount: 3, dueDay: 20, nextUnpaidNumber: 2,
  amountCents: 150000, principalCents: 120000, interestCents: 30000, currency: "USD", resultCategory: "Intereses",
  treatment: "debt_amortization", status: "active", notes: "Tasa fija pactada", createdAt: "2026-11-01T00:00:00Z",
  createdBy: actor, cancelledAt: null, cancelledBy: null, cancelReason: null,
  schedule: [
    { number: 2, period: "2026-12", dueDate: "2026-12-20", amountCents: 150000, principalCents: 120000, interestCents: 30000,
      currency: "USD", contractId, status: "pending", balanceCents: 150000, paidCents: 0, revisionId: null,
      installmentId: "e75ba028-4db9-434b-9704-0a6edd8ce134", obligationId: "d4b8d695-e807-4f77-84d5-4633ada5be56" },
    { number: 3, period: "2027-01", dueDate: "2027-01-20", amountCents: 160000, principalCents: 125000, interestCents: 35000,
      currency: "USD", contractId, status: "scheduled", balanceCents: null, paidCents: 0,
      installmentId: null, revisionId: "rev-1", obligationId: null },
  ],
  revisions: [{ id: "rev-1", contractId, correctionInstallmentId: null, effectiveInstallmentNumber: 3,
    amountCents: 160000, principalCents: 125000, interestCents: 35000, currency: "USD",
    createdAt: "2026-12-11T00:00:00Z", createdBy: actor, reason: "Cambio acordado con el banco" }],
};
const rental = {
  ...loan, id: "rental", name: "Alquiler del local", kind: "rental", counterparty: "Locador", treatment: "expense",
  resultCategory: "Alquileres", currency: "ARS", amountCents: 25600000, principalCents: 25600000, interestCents: 0,
  installmentCount: 2, nextUnpaidNumber: 2, endDate: "2026-12-20", revisions: [],
  schedule: [{ ...loan.schedule[0], contractId: "rental", currency: "ARS", amountCents: 25600000, principalCents: 25600000,
    interestCents: 0, balanceCents: 25600000 }],
};
const draft = { ...rental, id: "draft", name: "Servicio en preparación", kind: "service", status: "draft",
  counterparty: "", schedule: [{ ...rental.schedule[0], contractId: "draft", installmentId: null, obligationId: null,
    status: "scheduled", balanceCents: null }] };

function setup({ canRead = true, canWrite = true, canWriteTreasury = true, materialize, contracts = [loan, rental, draft], commands = {} } = {}) {
  const events = [];
  const session = { userId: actor, companyId: 17 };
  const tx = {};
  const allowed = (required) => required.every(({ resource, action }) =>
    resource === "admin.cuentas_por_pagar"
      ? (action === "ver" ? canRead : canWrite)
      : resource === "admin.tesoreria"
        ? (action === "ver" || canWriteTreasury)
        : false);
  const substitutions = new Map([
    ["@/lib/monthly-cost-ledger", { hasContractInstallments: async () => true }],
    ["@/lib/auth", { requireStaffSession: async () => session }],
    ["@/lib/db", { withCompanyContext: async (company, callback) => {
      assert.equal(company, 17);
      events.push("transaction");
      return callback(tx);
    } }],
    ["@/lib/administration-contracts", {
      readContracts: async (conn, company) => {
        assert.equal(conn, tx);
        assert.equal(company, 17);
        events.push("read");
        return contracts;
      },
      materializeDueContractInstallments: async (conn, company, user, day) => {
        assert.deepEqual([conn, company, user, day], [tx, 17, actor, today]);
        events.push("materialize");
        return materialize ? materialize() : { created: 0, existing: 2 };
      },
      ...commands,
    }],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION: permission("ver"),
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: permission("editar"),
      ADMIN_TREASURY_READ_PERMISSION: { resource: "admin.tesoreria", action: "ver" },
      ADMIN_TREASURY_WRITE_PERMISSION: { resource: "admin.tesoreria", action: "editar" },
      SUPPLIERS_READ_PERMISSION: { resource: "proveedores", action: "ver" },
      sessionAllows: async (_session, required) => allowed(required),
      requireApiSession: async (required) => {
        assert.deepEqual(required, [permission("editar")]);
        if (!allowed(required)) throw new Error("Sin permiso");
        return session;
      },
    }],
    ["@/lib/purchases", { listPurchaseFormSuppliers: async () => [] }],
    ["@/lib/treasury-read", { readTreasuryAccounts: async () => [
      { account_id: "usd-account", account: "Santander USD", currency: "USD" },
      { account_id: "ars-account", account: "Santander ARS", currency: "ARS" },
    ] }],
    ["../obligations/actions", { payObligationAction: async () => ({ status: "success", message: "Pago registrado" }) }],
    ["@/lib/timezone", { localDateIso: () => today }],
    ["next/cache", { revalidatePath: (path) => events.push(path) }],
    ["next/navigation", { redirect: (path) => { throw new Error(`redirect ${path}`); } }],
  ]);
  const load = (module) => loadModule(resolve(base, module), substitutions);
  const page = async (params = {}) => renderToStaticMarkup(await load("page").default({ searchParams: Promise.resolve(params) }));
  return { events, load, page, tx };
}

test("requires obligations read access before reading contract data", async () => {
  const { events, page } = setup({ canRead: false });
  await assert.rejects(page(), /^Error: redirect \/$/);
  assert.deepEqual(events, []);
});

test("only a writer can confirm and activate the first unpaid installment of a draft", async () => {
  const { page, load } = setup({ commands: { activateContract: async (_tx, _company, _actor, input) => {
    assert.equal(input.nextUnpaidNumber, 2);
    return { contractId };
  } } });
  assert.match(await page({ contract: "draft" }), /Activar contrato/);
  const form = loanForm();
  form.set("contractId", contractId);
  form.set("nextUnpaidNumber", "2");
  assert.equal((await load("actions").activateContractAction({}, form)).contractId, contractId);
  const denied = setup({ canWrite: false });
  assert.doesNotMatch(await denied.page({ contract: "draft" }), /Activar contrato/);
  assert.equal((await denied.load("actions").activateContractAction({}, form)).error, "Sin permiso");
});

test("shows the active and actionable counts and keeps contract links shareable", async () => {
  const { page } = setup();
  const markup = await page({ month: "2026-12" });
  assert.match(markup, /Contratos activos<\/[^>]+>.*?>2<\//);
  assert.match(markup, /Requieren atención<\/[^>]+>.*?>2<\//);
  assert.match(markup, /Por finalizar<\/[^>]+>.*?>1<\//);
  assert.match(markup, /Incompletos<\/[^>]+>.*?>1<\//);
  assert.match(markup, /href="\/administration\/contracts\?contract=286614a1-785a-4dc3-9929-a5bee8e3a57d&amp;month=2026-12#ficha-contrato"/);
  assert.match(markup, /Compromiso de diciembre de 2026[\s\S]*?256\.000,00[\s\S]*?1\.500,00/);
});

test("applies the search, type, counterparty and status filters", async () => {
  const { page } = setup();
  assert.match(await page({ q: "prestamo", type: "loan", counterparty: "Banco Norte", status: "active" }), /Préstamo Banco Norte/);
  assert.match(await page({ q: "prestamo", type: "rental", counterparty: "Banco Norte", status: "active" }), /No hay contratos que coincidan/);
  assert.match(await page({ q: "prestamo", type: "loan", counterparty: "Locador", status: "active" }), /No hay contratos que coincidan/);
  assert.match(await page({ q: "prestamo", type: "loan", counterparty: "Banco Norte", status: "draft" }), /No hay contratos que coincidan/);
});

test("read-only access renders schedules without invoking a write or exposing controls", async () => {
  const { events, page } = setup({ canWrite: false });
  const markup = await page({ new: "1", contract: contractId });
  assert.match(markup, /Cronograma/);
  assert.match(markup, /Cambio acordado con el banco/);
  assert.doesNotMatch(markup, /Nuevo contrato|Guardar ajuste|Cancelar contrato/);
  assert.deepEqual(events, ["transaction", "read"]);
});

test("materializes operational installments before reading and surfaces the blocked installment", async () => {
  const { events, page } = setup({ materialize: () => ({ created: 0, existing: 0, blocked: [
    { contractId, number: 2, period: "2026-12", message: "Cuota 2 del mes 2026-12. El mes está cerrado. Revisá la próxima cuota impaga." },
  ] }) });
  const markup = await page();
  assert.deepEqual(events, ["transaction", "materialize", "read"]);
  assert.match(markup, /role="alert"[\s\S]*?El mes está cerrado\. Revisá la próxima cuota impaga/);
  assert.match(markup, /Requieren atención<\/[^>]+>.*?>3<\//);
});

test("creation renders the required contract fields and no automatic adjustment field", async () => {
  const { page } = setup();
  const markup = await page({ new: "1" });
  for (const field of ["name", "kind", "startDate", "firstDueDate", "dueDay", "nextUnpaidNumber", "amount", "currency", "resultCategory", "treatment"]) {
    const control = markup.match(new RegExp(`<(?:input|select)\\b[^>]*\\bname="${field}"[^>]*>`))?.[0];
    assert.ok(control, field);
    assert.match(control, /\brequired=""/, field);
  }
  assert.match(markup, /name="installmentCount"/);
  assert.match(markup, /name="endDate"/);
  assert.doesNotMatch(markup, /name="[^"]*(?:ipc|index|formula|percent)/i);
});

test("creation has no preselected first unpaid installment", async () => {
  const markup = await setup().page({ new: "1" });
  const control = markup.match(/<input\b[^>]*\bname="nextUnpaidNumber"[^>]*>/)?.[0];
  assert.ok(control);
  assert.match(control, /\brequired=""/);
  assert.equal(control.match(/\bvalue="([^"]*)"/)?.[1] ?? "", "");
});

test("creation requires the notes field", async () => {
  const markup = await setup().page({ new: "1" });
  const control = markup.match(/<textarea\b[^>]*\bname="notes"[^>]*>/)?.[0];
  assert.ok(control);
  assert.match(control, /\brequired=""/);
});

test("the loan panel shows capital and interest, the effective installment, and immutable history", async () => {
  const { page } = setup();
  const markup = await page({ contract: contractId });
  assert.match(markup, /data-data-table[^>]*>[\s\S]*?overflow-x-auto[\s\S]*?<table[^>]*aria-label="Cronograma de cuotas"/);
  assert.match(markup, /<th[^>]*scope="row"[^>]*>2<\/th>/);
  assert.match(markup, /name="principal"/);
  assert.match(markup, /name="interest"/);
  assert.match(markup, /<select[^>]+name="effectiveInstallmentNumber"[^>]*>.*?<option value="3"/);
  assert.match(markup, /name="correctionInstallmentId"/);
  assert.match(markup, /Tasa fija pactada/);
  assert.match(markup, /Cambio acordado con el banco/);
});

test("a payable contract installment can be paid from a treasury account without exposing future installments", async () => {
  const markup = await setup().page({ contract: contractId, month: "2026-12" });
  assert.equal((markup.match(/Pagar cuota/g) ?? []).length, 1);
  assert.match(markup, /<th[^>]*scope="row"[^>]*>2<\/th>[\s\S]*?Pagar cuota/);
  assert.doesNotMatch(markup, /<th[^>]*scope="row"[^>]*>3<\/th>[\s\S]*?Pagar cuota/);

  const withoutTreasuryWrite = await setup({ canWriteTreasury: false }).page({ contract: contractId, month: "2026-12" });
  assert.doesNotMatch(withoutTreasuryWrite, /Pagar cuota/);
});

function loanForm() {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    requestId, name: loan.name, kind: "loan", counterparty: loan.counterparty, startDate: loan.startDate, firstDueDate: loan.firstDueDate,
    installmentCount: "3", nextUnpaidNumber: "2", dueDay: "20", amount: "1.500,00", principal: "1.200,00", interest: "300,00",
    currency: "USD", treatment: "debt_amortization", resultCategory: "Intereses", notes: `  ${loan.notes}  `,
  })) form.set(key, value);
  return form;
}

test("create submits exact cents and trims notes under the authenticated company and request ID", async () => {
  const { events, load, tx } = setup({ commands: { createContract: async (conn, company, user, input) => {
    assert.deepEqual([conn, company, user], [tx, 17, actor]);
    assert.deepEqual([input.requestId, input.amountCents, input.principalCents, input.interestCents, input.nextUnpaidNumber],
      [requestId, 150000, 120000, 30000, 2]);
    assert.equal(input.notes, loan.notes);
    return { contractId };
  } } });
  const result = await load("actions").createContractAction({}, loanForm());
  assert.equal(result.contractId, contractId);
  assert.ok(events.includes("/administration/contracts"));
  assert.ok(events.includes("/administration/obligations"));
});

test("a backdated contract requires an explicit valid first unpaid installment", async () => {
  const submitted = [];
  const { load } = setup({ commands: { createContract: async (_tx, _company, _actor, input) => {
    submitted.push(input.nextUnpaidNumber);
    return { contractId };
  } } });
  const { createContractAction } = load("actions");
  for (const value of [undefined, "", " ", "0", "-1", "1.5"]) {
    const form = loanForm();
    if (value === undefined) form.delete("nextUnpaidNumber");
    else form.set("nextUnpaidNumber", value);
    const state = await createContractAction({}, form);
    assert.match(state.error, /próxima cuota impaga/i);
  }
  assert.deepEqual(submitted, []);
  for (const number of ["1", "2"]) {
    const form = loanForm();
    form.set("nextUnpaidNumber", number);
    assert.equal((await createContractAction({}, form)).contractId, contractId);
  }
  assert.deepEqual(submitted, [1, 2]);
});

test("create rejects missing, empty and whitespace-only notes before calling the contract command", async () => {
  let commands = 0;
  const { load } = setup({ commands: { createContract: async () => {
    commands++;
    return { contractId };
  } } });
  const { createContractAction } = load("actions");
  for (const notes of [undefined, "", " \t\n "]) {
    const form = loanForm();
    if (notes === undefined) form.delete("notes");
    else form.set("notes", notes);
    const result = await createContractAction({}, form);
    assert.match(result.error ?? "", /notas/i, `Notes value: ${JSON.stringify(notes)}`);
  }
  assert.equal(commands, 0);
});

test("rejects unauthorized writes before entering a transaction", async () => {
  const { events, load } = setup({ canWrite: false });
  const result = await load("actions").createContractAction({}, loanForm());
  assert.equal(result.error, "Sin permiso");
  assert.deepEqual(events, []);
});

test("action state hides database details and preserves the request ID for a retry", async (t) => {
  t.mock.method(console, "error", () => undefined);
  const { load } = setup({ commands: { createContract: async () => { throw new Error("relation admin_contracts missing"); } } });
  const result = await load("actions").createContractAction({}, loanForm());
  assert.match(result.error, /No se pudo/);
  assert.doesNotMatch(result.error, /admin_contracts/);
  assert.equal(result.requestId, requestId);
  assert.equal(result.fields.name, loan.name);
});

test("renders a read-only schedule and an actionable warning after a refresh failure", async (t) => {
  t.mock.method(console, "error", () => undefined);
  const { events, page } = setup({ materialize: () => { throw Error("private details"); } });
  const markup = await page({ contract: contractId });
  assert.deepEqual(events, ["transaction", "materialize", "transaction", "read"]);
  assert.match(markup, /role="alert"[\s\S]*?Recargá la página para volver a intentar/);
  assert.match(markup, /Cronograma/);
  assert.doesNotMatch(markup, /private details/);
});

test("sends a revision from the selected installment with an explicit correction link", async () => {
  const installmentId = loan.schedule[0].installmentId;
  const { load, tx } = setup({ commands: { reviseContract: async (...args) => {
    assert.deepEqual(args, [tx, 17, actor, {
      requestId, contractId, correctionInstallmentId: installmentId, effectiveInstallmentNumber: 2,
      reason: "Importe pactado", currency: "USD", amountCents: 150000, principalCents: 120000, interestCents: 30000,
    }]);
    return { revisionId: "revision" };
  } } });
  const form = loanForm();
  form.set("contractId", contractId);
  form.set("effectiveInstallmentNumber", "2");
  form.set("correctionInstallmentId", installmentId);
  form.set("reason", "Importe pactado");
  const result = await load("actions").reviseContractAction({}, form);
  assert.equal(result.contractId, contractId);
  assert.notEqual(result.requestId, requestId);
});

test("cancel sends the selected contract ID and required reason under obligations write permission", async () => {
  const { load, tx } = setup({ commands: { cancelContract: async (...args) => {
    assert.deepEqual(args, [tx, 17, actor, { requestId, contractId, reason: "Finalización anticipada" }]);
    return { contractId };
  } } });
  const form = new FormData();
  form.set("contractId", contractId);
  form.set("requestId", requestId);
  form.set("reason", "Finalización anticipada");
  assert.equal((await load("actions").cancelContractAction({}, form)).contractId, contractId);
});
