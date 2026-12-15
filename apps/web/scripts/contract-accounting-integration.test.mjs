import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { cancelContract, createContract, reviseContract } from "../src/lib/administration-contracts.ts";
import { cancelCostObligation, payCostObligation } from "../src/lib/cost-obligations-core.ts";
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
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION: "payables.read",
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: "payables.write",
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
