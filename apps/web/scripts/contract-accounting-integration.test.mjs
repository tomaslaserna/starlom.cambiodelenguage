import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { renderToStaticMarkup } from "react-dom/server";
import { instrumentObligationWithEcheq } from "../src/lib/administration-daily-core.ts";
import { cancelContract, createContract, reviseContract } from "../src/lib/administration-contracts.ts";
import { cancelCostObligation, payCostObligation, reverseCostPayment } from "../src/lib/cost-obligations-core.ts";
import { confirmSalaryObligation } from "../src/lib/salary-obligations.ts";
import { createMonthlyCost } from "../src/lib/monthly-costs.ts";
import { actor, contractFixture, month, readers, today } from "./administration-daily-fixture.mjs";

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await contractFixture(db);
  const grants = new Set(["payables.read", "payables.write"]);
  const api = readers(db, new Map([
    ["next/cache", { revalidatePath() {} }],
    ["@/lib/auth", { requireStaffSession: async () => ({ companyId: 1, userId: actor }) }],
    ["@/lib/page-auth", { requirePagePermission: async () => {} }],
    ["@/components/module-page", { ModulePage: ({ children }) => children }],
    ["@/app/treasury/accounts-payable/actions", {}],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION: "payables.read",
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: "payables.write",
      ADMIN_SALARIES_READ_PERMISSION: "salaries.read",
      PURCHASES_READ_PERMISSION: "purchases.read",
      requireApiSession: async required => {
        const aliases = { compras: "purchases.read", "admin.cuentas_por_pagar": "payables.read", "admin.tesoreria": "treasury.read" };
        assert.ok(required.some(permission => grants.has(aliases[permission.resource] ?? permission)));
        return { companyId: 1, userId: actor };
      },
      sessionAllows: async (_, [permission]) => grants.has(permission),
    }],
    ["@/lib/timezone", { localDateIso: () => today }],
  ]));
  const page = async (path, selected = month) => {
    const Page = api.app("administration/" + path).default;
    return (await Page({ searchParams: Promise.resolve({ month: selected }) })).props.data;
  };
  const add = (input) => db.transaction(tx => createContract(tx, 1, actor, {
    name: "Alquiler", kind: "rental", treatment: "expense", resultCategory: "Inmuebles",
    startDate: "2026-10-01", firstDueDate: today, nextUnpaidNumber: 1, dueDay: 24,
    installmentCount: 1, currency: "ARS", amountCents: 1201, notes: "Contrato de prueba",
    requestId: crypto.randomUUID(), ...input,
  }));
  return { db, api, grants, add, page };
}

function enableCostObligations(t) {
  const previous = process.env.COST_OBLIGATIONS_ENABLED;
  t.after(() => {
    if (previous === undefined) delete process.env.COST_OBLIGATIONS_ENABLED;
    else process.env.COST_OBLIGATIONS_ENABLED = previous;
  });
  process.env.COST_OBLIGATIONS_ENABLED = "true";
}

async function prepareCashflow(db) {
  await db.exec(`RESET ROLE;
    ALTER TABLE app_solicitudes ADD id bigint, ADD titulo text;
    ALTER TABLE sales ADD client_name text, ADD sale_number text;
    UPDATE admin_treasury_accounts SET account_type='bank' WHERE id=4 AND empresa_id=1;
    SET ROLE starlim_app;`);
}

test("payroll restrictions cover future flows, direct payments, reversals and estimates independently of the feature flag", async t => {
  enableCostObligations(t);
  const { api, db, grants, add, page } = await setup(t);
  await prepareCashflow(db);
  grants.add("treasury.read");
  await add({ name: "Local", amountCents: 1111 });
  await page("obligations/page");
  const read = async () => api.db.withCompanyReadSnapshot(1, async () =>
    (await api.app("api/admin/cashflow/route").GET()).json());
  assert.doesNotMatch(JSON.stringify(await read()), /Empleado|salary:9/);
  const { obligationId } = await db.transaction(tx => confirmSalaryObligation(tx, 1, actor, {
    salaryCostId: "salary:9", period: month, amountCents: 5200, expectedBaseCents: 5000, note: "Ajuste aprobado",
    requestId: crypto.randomUUID(), earlyPaymentConfirmed: true,
    payment: { date: today, accountId: "1", amountCents: 800 },
  }, today));
  const period = { kind: "month", key: month };
  for (const flag of ["true", "false"]) {
    process.env.COST_OBLIGATIONS_ENABLED = flag;
    grants.delete("salaries.read");
    const hidden = await read();
    assert.ok(!JSON.stringify(hidden).includes(obligationId));
    assert.doesNotMatch(JSON.stringify(hidden), /Empleado|salary:9/);
    grants.add("salaries.read");
    const full = await read();
    assert.equal(full.meta.outflow, hidden.meta.outflow);
    assert.equal(full.data.find(i => i.label === "Local · Cuota 1")?.amount, 11.11);
    assert.equal(full.data.find(i => i.id === "cost:" + obligationId)?.amount, 44);
    assert.ok(!full.data.some(i => i.id === "salary:9"));
  }
  const payment = (await db.query("SELECT id FROM admin_cost_obligation_payments WHERE obligation_id=$1", [obligationId])).rows[0];
  await db.transaction(tx => reverseCostPayment(tx, 1, actor, { paymentId: payment.id, date: today, reason: "Rectificación" }, today));
  const hidden = await api.readTreasuryWorkspace(1, period, today, { includeSalaries: false });
  const full = await api.readTreasuryWorkspace(1, period, today, { includeSalaries: true });
  assert.deepEqual(hidden.accounts, full.accounts);
  assert.equal(full.movements.length - hidden.movements.length, 2);
  assert.doesNotMatch(JSON.stringify(hidden), /Empleado/);
  await issueCheque(db, { id: obligationId }, "1");
  grants.delete("salaries.read");
  const forecast = await read();
  assert.doesNotMatch(JSON.stringify(forecast), /559977|Beneficiario reservado|Empleado|salary:9/);
  grants.add("salaries.read");
  assert.ok(!(await read()).data.some(i => i.id === "salary:9" || i.id === "cost:" + obligationId));
});

test("contract receipts stay out of general audit summaries, action filters and counts", async t => {
  const { api, db, add } = await setup(t);
  await db.exec("RESET ROLE; ALTER TABLE profiles ADD email text; ALTER TABLE audit_log ADD id bigserial, ADD created_at timestamptz DEFAULT now(); SET ROLE starlim_app");
  await add({ notes: "Cláusula reservada" });
  const action = "administration.daily.contract-create";
  assert.equal((await api.audit.listAuditLog({ companyId: 1, action })).meta.total, 0);
  assert.ok(!(await api.audit.listAuditActions(1)).some(i => i.value === action));
  const full = await api.audit.listAuditLog({ companyId: 1, action, includeContracts: true });
  assert.match(full.data[0].detail, /Cláusula reservada/);
  await db.exec(`RESET ROLE;
    INSERT INTO audit_log(empresa_id,actor_id,action,entity_table,entity_id,new_data)
    VALUES(1,'${actor}','administration.contract.installment-correction','admin_contract_installments','1','{"reason":"Ajuste reservado"}');
    SET ROLE starlim_app`);
  const trigger = { companyId: 1, action: "administration.contract.installment-correction" };
  assert.equal((await api.audit.listAuditLog(trigger)).meta.total, 0);
  assert.equal((await api.audit.listAuditLog({ ...trigger, includeContracts: true })).meta.total, 1);
});

test("partial contract migration omits unsupported schedule reads, materialization and controls", async t => {
  const { api, db, add, page } = await setup(t);
  await add({});
  await db.exec("RESET ROLE; ALTER TABLE admin_contract_revisions RENAME COLUMN correction_installment_id TO pending_column; SET ROLE starlim_app");
  const result = await api.app("administration/contracts/page").default({ searchParams: Promise.resolve({ new: "1" }) });
  assert.match(renderToStaticMarkup(result), /actualización/);
  assert.ok(!(await page("obligations/page")).rows.some(row => row.contractId));
  assert.equal((await db.query("SELECT 1 FROM admin_contract_installments")).rows.length, 0);
});

async function issueCheque(db, row, accountId) {
  return db.transaction(tx => instrumentObligationWithEcheq(tx, 1, actor, {
    requestId: crypto.randomUUID(), obligationId: row.id, accountId, expectedPaidCents: 0,
    chequeNumber: "559977", beneficiary: "Beneficiario reservado", dueDate: "2026-11-26",
  }, today));
}

test("purchases-only API and legacy payables page exclude contract rows and linked instruments", async t => {
  enableCostObligations(t);
  const { api, db, grants, add, page } = await setup(t);
  const { contractId } = await add({ name: "Contrato privado", counterparty: "Locador reservado", plannedAccountId: "1" });
  const other = await add({ name: "Póliza privada" });
  const rows = (await page("obligations/page")).rows;
  const cost = rows.find(row => row.contractId === contractId);
  const instrumented = rows.find(row => row.contractId === other.contractId);
  await issueCheque(db, instrumented, "1");
  const GET = api.app("api/admin/accounts-payable/route").GET;
  const Page = api.app("treasury/accounts-payable/page").default;
  const read = async () => {
    const response = await GET();
    assert.equal(response.status, 200);
    return response.json();
  };
  const render = async () => renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
  const full = await read();
  assert.equal(full.data.find(row => row.contractId === contractId)?.installmentId, cost.installmentId);
  assert.ok(full.data.some(row => row.sourceObligationId === instrumented.id));
  assert.match(await render(), /Locador reservado/);
  grants.clear();
  grants.add("purchases.read");
  const restricted = await read();
  assert.ok(restricted.data.some(row => row.source === "compra"));
  assert.equal(restricted.data.some(row => row.source === "contrato"), false);
  assert.equal(restricted.meta.total, 212);
  const serialized = JSON.stringify(restricted) + await render();
  for (const secret of [contractId, other.contractId, cost.id, cost.installmentId, cost.costId,
    instrumented.id, "Contrato privado", "Locador reservado", "Beneficiario reservado", "559977"]) {
    assert.ok(!serialized.includes(secret), secret);
  }
});

test("Treasury retains account totals without exposing contract cheques or payment details", async t => {
  const { api, db, grants, add, page } = await setup(t);
  const paid = await add({ name: "Contrato privado" });
  const issued = await add({ name: "Póliza privada" });
  const rows = (await page("obligations/page")).rows;
  const debt = rows.find(row => row.contractId === paid.contractId);
  await db.transaction(tx => payCostObligation(tx, 1, actor, {
    obligationId: debt.id, date: today, accountId: "1", amountCents: 1201, expectedPaidCents: 0,
    requestId: crypto.randomUUID(),
  }, today));
  await issueCheque(db, rows.find(row => row.contractId === issued.contractId), "1");
  grants.add("salaries.read");
  const read = async () => (await api.app("administration/treasury/page").default({
    searchParams: Promise.resolve({ month }),
  })).props;
  const full = await read();
  grants.delete("payables.read");
  const hidden = await read();
  assert.deepEqual(hidden.data.accounts, full.data.accounts);
  assert.equal(full.data.movements.length - hidden.data.movements.length, 1);
  assert.equal(full.echeqs.length - hidden.echeqs.length, 1);
  assert.doesNotMatch(JSON.stringify(hidden), /Contrato privado|Póliza privada|Beneficiario reservado|559977/);
});

test("Results warns about blocked installments without disclosing details to a writer without contract read", async t => {
  const { db, grants, add, api } = await setup(t);
  const { contractId } = await add({ name: "Reserva sensible", firstDueDate: "2026-10-24" });
  await db.exec(`RESET ROLE;
    INSERT INTO admin_finance_monthly_closures(empresa_id,month,status) VALUES (1,'2026-10-01','closed');
    SET ROLE starlim_app;`);
  grants.delete("payables.read");
  const Page = api.app("administration/results/page").default;
  const output = await Page({ searchParams: Promise.resolve({ month }) });
  const { qualityIssues } = output.props.data;
  assert.equal(qualityIssues.length, 1);
  assert.match(qualityIssues[0].label, /contrato/i);
  const detail = JSON.stringify(qualityIssues) + renderToStaticMarkup(output);
  assert.doesNotMatch(detail, /Reserva sensible|Cuota 1|2026-10|\/administration\/contracts|Revisar contrato/);
  assert.ok(!detail.includes(contractId));
});

for (const mode of ["before ledger baseline", "without a ledger"]) {
  test("break-even includes expenses and interest once " + mode, async t => {
    const { db, api, add, page } = await setup(t);
    const terms = { firstDueDate: "2026-10-24", installmentCount: 2 };
    await add(terms);
    await add({ ...terms, name: "Préstamo", kind: "loan", treatment: "debt_amortization",
      amountCents: 30000, principalCents: 29201, interestCents: 799 });
    await add({ ...terms, name: "Garantía", treatment: "financial_only", amountCents: 18000 });
    await add({ ...terms, name: "Alquiler exterior", currency: "USD", amountCents: 12000 });
    await page("obligations/page");
    assert.equal((await api.breakEven(1, month)).fixedCosts, 291);
    if (mode === "without a ledger") {
      await db.exec("RESET ROLE; ALTER TABLE admin_monthly_cost_ledger RENAME TO unavailable; SET ROLE starlim_app");
    }
    assert.equal((await api.breakEven(1, "2026-10")).fixedCosts, 70);
  });
}

test("peso cash-flow excludes USD installments, cheques and future movements from the calendar and projection", async t => {
  enableCostObligations(t);
  const { db, api, add, page } = await setup(t);
  await prepareCashflow(db);
  const read = () => api.db.withCompanyReadSnapshot(1, () => api.metrics.getCashflow(1, today));
  const before = await read();
  await add({ name: "Seguro local" });
  await add({ name: "Seguro exterior", currency: "USD", amountCents: 8000 });
  const other = await add({ name: "Alquiler exterior", currency: "USD", amountCents: 6500 });
  const debt = (await page("obligations/page")).rows.find(row => row.contractId === other.contractId);
  await issueCheque(db, debt, "4");
  await db.exec(`INSERT INTO admin_treasury_movements(empresa_id,account_id,movement_date,direction,amount,concept,source_type)
    VALUES(1,4,'2026-11-26','outflow',150,'Movimiento exterior','manual')`);
  const after = await read();
  assert.equal(after.meta.outflow, before.meta.outflow + 12.01);
  assert.equal(after.meta.horizons[0].outflow, before.meta.horizons[0].outflow + 12.01);
  assert.match(JSON.stringify(after.calendar), /Seguro local/);
  assert.doesNotMatch(JSON.stringify(after), /exterior|559977|Beneficiario reservado/);
});

test("cash-flow API and page preserve ARS totals without exposing contract or instrument identities", async t => {
  enableCostObligations(t);
  const { db, api, add, page, grants } = await setup(t);
  await prepareCashflow(db);
  const { contractId } = await add({ name: "Póliza sensible" });
  const other = await add({ name: "Contrato sensible" });
  const rows = (await page("obligations/page")).rows;
  const debt = rows.find(row => row.contractId === contractId);
  await issueCheque(db, rows.find(row => row.contractId === other.contractId), "1");
  grants.add("treasury.read");
  const GET = api.app("api/admin/cashflow/route").GET;
  const Page = api.app("treasury/cash-flow/page").default;
  const read = () => api.db.withCompanyReadSnapshot(1, async () => {
    const response = await GET();
    assert.equal(response.status, 200);
    return { payload: await response.json(), html: renderToStaticMarkup(await Page()) };
  });
  const full = await read();
  assert.match(full.html, /Póliza sensible/);
  assert.ok(full.payload.data.some(row => row.id === "cost:" + debt.id));
  assert.match(JSON.stringify(full.payload), /Beneficiario reservado/);
  grants.delete("payables.read");
  const restricted = await read();
  assert.deepEqual(restricted.payload.meta, full.payload.meta);
  assert.ok(!JSON.stringify(restricted).includes(debt.id));
  assert.doesNotMatch(JSON.stringify(restricted), /sensible|559977|Beneficiario reservado/);
});

test("Obligations maps the unique installment link, keeps the cost payment id and reads the reduced balance", async t => {
  const { db, api, add } = await setup(t);
  const { contractId } = await add({ counterparty: "Propietario", plannedAccountId: "1" });
  const read = () => api.readUnifiedObligations(1, today, { materializeAs: actor, includeSalaries: false });
  const first = await read();
  const rows = first.rows.filter(row => row.source === "contrato");
  assert.equal(rows.length, 1);
  const [row] = rows;
  const { rows: links } = await db.query("SELECT id,obligation_id FROM admin_contract_installments WHERE empresa_id=1");
  assert.deepEqual(links, [{ id: row.installmentId, obligation_id: row.id }]);
  assert.equal(row.contractId, contractId);
  assert.equal(row.installmentNumber, 1);
  assert.equal(row.beneficiary, "Propietario");
  assert.equal(row.accountId, "1");
  assert.match(row.href, /^\/administration\/contracts\?/);
  assert.ok(row.href.includes("contract=" + contractId));
  assert.equal(first.total, 224.01);
  assert.equal(first.rows.filter(item => item.id === row.id).length, 1);
  await db.transaction(tx => payCostObligation(tx, 1, actor, {
    requestId: crypto.randomUUID(), obligationId: row.id, accountId: "1", amountCents: 501,
    expectedPaidCents: 0, date: today,
  }, today));
  const second = await read();
  assert.equal(second.total, 219);
  assert.deepEqual(second.rows.filter(item => item.source === "contrato")
    .map(item => [item.id, item.status, item.paid, item.balance]), [[row.id, "partial", 5.01, 7]]);
  assert.equal((await api.readManagerialResults(1, month)).result, 116.99);
});

test("Results recognizes only expense and loan interest once, in their period and currency", async t => {
  const { api, grants, add, page } = await setup(t);
  await add({ installmentCount: 3 });
  await add({ name: "Préstamo", kind: "loan", treatment: "debt_amortization",
    amountCents: 30000, principalCents: 29201, interestCents: 799 });
  await add({ name: "Garantía", kind: "other", treatment: "financial_only", amountCents: 45678 });
  await add({ name: "Póliza", currency: "USD", amountCents: 15000 });
  await page("results/page", "2026-10");
  grants.clear();
  assert.equal((await page("results/page")).result, 129);
  grants.add("payables.read");
  grants.add("payables.write");
  const result = await page("results/page");
  assert.equal(result.result, 109);
  assert.equal(result.recurringCosts, 70);
  assert.equal(result.previousResult, 150);
  assert.equal(result.recurringItems.some(item => item.source === "salary"), false);
  assert.deepEqual(result.contractItems.map(item => [item.name, item.currency, item.totalCents]).sort(), [
    ["Alquiler", "ARS", 1201], ["Préstamo", "ARS", 799], ["Póliza", "USD", 15000],
  ]);
  assert.equal((await page("results/page")).result, 109);
  assert.equal((await api.metrics.getManagerialResultMetrics(1, { kind: "month", key: month })).margin.operatingCosts, 291);
  assert.equal((await api.metrics.getAccumulatedOperatingResult(1, month)).operatingResult, 259);
  assert.equal((await api.legacyCostLedger.monthlyCostTotals(1, month)).expenses, 241);
  assert.equal((await api.costLedger.readMonthlyCostStatus(1, month)).totals.total, 291);
  assert.equal((await api.legacyCostLedger.monthlyCostTotals(1, "2026-12")).expenses, 12.01);
  assert.equal((await api.legacyCostLedger.monthlyCostTotals(1, "2027-01")).expenses, 0);
  grants.clear();
  const restricted = await page("results/page");
  assert.equal(restricted.result, 109);
  assert.deepEqual(restricted.contractItems, []);
});

test("Overview materializes before its snapshot and all three destinations surface blocked installments", async t => {
  const { db, add, page } = await setup(t);
  const { contractId } = await add({ name: "Seguro pendiente", firstDueDate: "2026-10-24" });
  await add({});
  await db.exec(`RESET ROLE;
    INSERT INTO admin_finance_monthly_closures(empresa_id,month,status) VALUES (1,'2026-10-01','closed');
    SET ROLE starlim_app;`);
  const overview = await page("page");
  assert.equal(overview.obligations, 224.01);
  assert.equal(overview.result, 116.99);
  for (const issues of [overview.priorities, (await page("results/page")).qualityIssues,
    (await page("obligations/page")).qualityIssues]) {
    const blocked = issues.filter(issue => issue.href.includes(contractId));
    assert.equal(blocked.length, 1);
    assert.match(blocked[0].label, /Seguro pendiente.*cerrado/);
  }
});

test("a corrected installment survives contract cancellation until its own obligation is cancelled", async t => {
  const { db, add, page } = await setup(t);
  const { contractId } = await add({ installmentCount: 4, dueDay: 25, firstDueDate: "2026-11-25" });
  const row = (await page("obligations/page")).rows.find(item => item.contractId === contractId);
  await db.transaction(tx => reviseContract(tx, 1, actor, {
    contractId, requestId: crypto.randomUUID(), reason: "Corrección de importe",
    effectiveInstallmentNumber: 1, correctionInstallmentId: row.installmentId,
    amountCents: 3000, currency: "ARS",
  }, today));
  await db.transaction(tx => cancelContract(tx, 1, actor, {
    contractId, requestId: crypto.randomUUID(), reason: "Rescisión del contrato",
  }));
  assert.equal((await page("results/page")).result, 99);
  await db.transaction(tx => cancelCostObligation(tx, 1, actor, {
    obligationId: row.id, reason: "Anulación de la cuota",
  }, today));
  const cancelled = await page("results/page");
  assert.equal(cancelled.result, 129);
  assert.deepEqual(cancelled.contractItems, []);
});

test("contract debt does not freeze edits to unrelated monthly costs", async t => {
  const { db, api, add, page } = await setup(t);
  await add({});
  await page("obligations/page");
  // Supply the version for the pre-existing manual debt in the daily fixture.
  const { state } = await api.legacyCostLedger.readMonthlyCostLedger(1);
  const next = createMonthlyCost(state, {
    month, name: "Otra obligación", source: "expense", durationMonths: 1, costType: "unico",
    amountCents: 8000, bonus: false, chargesPercent: 0,
  }, "expense:new:ajuste");
  await db.query("UPDATE admin_monthly_cost_ledger SET state=$1 WHERE empresa_id=1", [JSON.stringify(next)]);
  for (const name of ["MONTHLY_COST_LEDGER_ENABLED", "COST_OBLIGATIONS_ENABLED"]) {
    const previous = process.env[name];
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
    process.env[name] = "true";
  }
  const edit = { intent: "edit", id: "salary:9", month, amountCents: 6000, active: true, expectedRevision: next.revision };
  const updated = await api.legacyCostLedger.mutateMonthlyCostLedger(1, actor, edit);
  assert.equal((await api.legacyCostLedger.monthlyCostTotals(1, month)).total, 373.01);
  await assert.rejects(api.legacyCostLedger.mutateMonthlyCostLedger(1, actor, {
    ...edit, id: "expense:new:ajuste", expectedRevision: updated.revision,
  }), /obligación programada/);
});
