import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PGlite } from "@electric-sql/pglite";
import { applyMonthlyCostCommand, importMonthlyCostSource } from "../src/lib/monthly-cost-erp-domain.ts";
import { clearOutgoingEcheq, instrumentObligationWithEcheq } from "../src/lib/administration-daily-core.ts";
import { cancelCostObligation, readCostObligations } from "../src/lib/cost-obligations-core.ts";
import { confirmSalaryObligation } from "../src/lib/salary-obligations.ts";
import { createContract } from "../src/lib/administration-contracts.ts";
import { readSupplierPayments } from "../src/lib/supplier-payments-core.ts";
import { actor, contractFixture, fixture, manual, month, readers, today } from "./administration-daily-fixture.mjs";

const lib = new URL("../src/lib/", import.meta.url);
const period = { kind: "month", key: month };

test("USD contract debt stays separate in both obligation readers and the payment action enforces matching accounts", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await contractFixture(db);
  const session = { companyId: 1, userId: actor };
  const grants = new Set(["payables.write", "treasury.write", "salary.read", "salary.write"]);
  const api = readers(db, new Map([
    ["next/cache", { revalidatePath() {} }],
    ["@/lib/auth", { requireStaffSession: async () => session }],
    ["@/lib/page-auth", { requirePagePermission: async (staff, required) => {
      assert.equal(staff, session);
      assert.deepEqual(required, ["payables.read"]);
    } }],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION: "payables.read",
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: "payables.write",
      ADMIN_SALARIES_READ_PERMISSION: "salary.read",
      ADMIN_SALARIES_WRITE_PERMISSION: "salary.write",
      ADMIN_TREASURY_WRITE_PERMISSION: "treasury.write",
      sessionAllows: async (_, [permission]) => grants.has(permission),
      requireApiSession: async () => session, requireSessionPermission: async () => {},
    }],
    ["@/lib/timezone", { localDateIso: () => today }],
  ]));
  const before = await api.readUnifiedObligations(1, today);
  await db.transaction(async tx => {
    await createContract(tx, 1, actor, {
      name: "Alquiler USD", requestId: crypto.randomUUID(), kind: "rental", treatment: "expense",
      startDate: "2026-11-01", firstDueDate: today, nextUnpaidNumber: 1, dueDay: 24, installmentCount: 2,
      currency: "USD", amountCents: 7000, resultCategory: "Alquileres", notes: "Alquiler en dólares",
    });
  });
  const Page = api.app("administration/obligations/page").default;
  const page = (selected = month) => Page({ searchParams: Promise.resolve({ month: selected, beneficiary: "Alquiler USD" }) });
  grants.delete("payables.write");
  assert.equal((await page()).props.data.rows.some(row => row.beneficiary.includes("Alquiler USD")), false);
  grants.add("payables.write");
  assert.equal((await page("2026-10")).props.data.rows.some(row => row.beneficiary.includes("Alquiler USD")), false);
  const after = (await page()).props.data;
  const debt = after.rows.find(row => row.beneficiary.includes("Alquiler USD"));
  assert.equal(debt?.source, "contrato");
  assert.equal(debt.currency, "USD");
  assert.equal(after.total, before.total);
  assert.equal(after.byCurrency.find(entry => entry.currency === "USD").balance, 140);
  const payable = await api.metrics.getAccountsPayable(1, today, await readCostObligations(db, 1));
  assert.equal(payable.meta.total, before.total);
  assert.equal(payable.meta.byCurrency.find(entry => entry.currency === "USD").balance, 140);
  await t.test("Obligations page passes active tenant accounts to the USD contract payment panel only with write access", async () => {
    const workspace = await page();
    assert.deepEqual(workspace.props.accounts.map(({ id, currency }) => [id, currency]), [["1", "ARS"], ["4", "USD"]]);
    const html = renderToStaticMarkup(workspace);
    assert.ok(html.includes(debt.contractId));
    assert.match(html, /Efectivo · demo · USD/);
    assert.doesNotMatch(html, /Santander · demo · ARS/);
    grants.delete("treasury.write");
    assert.deepEqual((await page()).props.accounts, []);
    grants.add("treasury.write");
  });
  const { payObligationAction } = api.app("administration/obligations/actions");
  const form = new FormData();
  for (const [key, value] of Object.entries({
    kind: "cost", month, date: today, obligationId: debt.id, requestId: crypto.randomUUID(),
    accountId: "1", amount: "20,00", expectedPaidCents: "0",
  })) form.set(key, value);
  const rejected = await payObligationAction({ status: "idle" }, form);
  assert.equal(rejected.status, "error");
  assert.match(rejected.message, /USD|moneda/i);
  form.set("accountId", "4");
  assert.equal((await payObligationAction({ status: "idle" }, form)).status, "success");
  const paid = await api.readUnifiedObligations(1, today);
  assert.equal(paid.total, before.total);
  assert.equal(paid.byCurrency.find(entry => entry.currency === "USD").balance, 120);
  await t.test("an ordinary E-cheq settles only the USD remainder and pre-clearing return reopens it once", async () => {
    await db.exec("RESET ROLE; UPDATE admin_treasury_accounts SET account_type='bank' WHERE id=4; SET ROLE starlim_app");
    const html = renderToStaticMarkup(await page());
    assert.match(html, /Pagar con E-cheq/);
    const actions = api.app("administration/obligations/actions");
    const issue = new FormData();
    for (const [key, value] of Object.entries({
      obligationId: debt.id, requestId: crypto.randomUUID(), accountId: "1", chequeNumber: "9090",
      beneficiary: "Locador", expectedPaidCents: "2000", expectedBalanceCents: "5000", dueDate: today, confirmed: "on",
    })) issue.set(key, value);
    const send = () => actions.issueObligationEcheqAction({}, issue);
    assert.equal((await send()).status, "error");
    issue.set("accountId", "4");
    assert.equal((await send()).status, "success");
    assert.equal((await send()).status, "success");
    assert.ok(!(await api.readOutgoingEcheqs(1, true)).some(e => e.number === "9090"));
    const cheque = (await page()).props.echeqs.find(e => e.number === "9090");
    assert.deepEqual([cheque.sourceObligationId, cheque.amount, cheque.currency], [debt.id, 50, "USD"]);
    const balance = async () => (await readCostObligations(db, 1)).find(o => o.id === debt.id).balanceCents;
    assert.equal(await balance(), 0);
    const refund = new FormData();
    for (const [key, value] of Object.entries({ requestId: crypto.randomUUID(), echeqId: cheque.id,
      status: "returned", source: "cost_obligation", reason: "Libro incorrecto" })) refund.set(key, value);
    assert.equal((await actions.reverseOutgoingEcheqAction({}, refund)).status, "success");
    assert.equal((await actions.reverseOutgoingEcheqAction({}, refund)).status, "success");
    assert.equal(await balance(), 5000);
    assert.equal((await db.query("SELECT 1 FROM admin_treasury_movements WHERE source_type='outgoing_echeq_clearing'")).rows.length, 0);
  });
});

test("the due-day operational page keeps prior open salary bases and pays them on the independent bank date", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await fixture(db);
  const day = "2026-12-01";
  const api = readers(db, new Map([
    ["next/cache", { revalidatePath() {} }], ["@/lib/timezone", { localDateIso: () => day }],
    ["@/lib/route-auth", { requireApiSession: async () => ({ companyId: 1, userId: actor }), requireSessionPermission: async () => {} }],
  ]));
  const { state } = await api.legacyCostLedger.readMonthlyCostLedger(1);
  const next = applyMonthlyCostCommand(state, { intent: "edit", id: "salary:9", month: "2026-12",
    amountCents: 9000, active: true, expectedRevision: state.revision }, actor);
  await db.query("UPDATE admin_monthly_cost_ledger SET state=$1 WHERE empresa_id=1", [JSON.stringify(next)]);
  const salaries = async () => (await api.readUnifiedObligations(1, day)).rows.filter(r => r.source === "sueldo");
  assert.deepEqual((await salaries()).map(r => [r.salaryPeriod, r.original, r.dueDate]),
    [[month, 50, day], ["2026-12", 90, "2027-01-01"]]);
  const form = new FormData();
  for (const [key, value] of Object.entries({ intent: "pay", workspaceMonth: "2026-12", salaryCostId: "salary:9", period: month,
    requestId: crypto.randomUUID(), amount: "50,00", paymentAmount: "50,00", date: day, accountId: "1", expectedBaseCents: "5000" })) form.set(key, value);
  const action = api.app("administration/obligations/actions").confirmSalaryAction;
  assert.equal((await action({}, form)).status, "success");
  assert.deepEqual((await salaries()).map(row => row.salaryPeriod), ["2026-12"]);
  assert.equal((await db.query("SELECT movement_date::text AS day FROM admin_treasury_movements WHERE source_id=$1", [form.get("requestId")])).rows[0].day, day);
});

test("a partial source migration keeps reads safe and allows clearing of an unlinked legacy instrument", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const id = await fixture(db);
  await db.exec("RESET ROLE; UPDATE admin_outgoing_echeqs SET source_id=NULL,source_type=NULL; ALTER TABLE admin_outgoing_echeqs DROP COLUMN source_type CASCADE; SET ROLE starlim_app");
  const api = readers(db);
  const data = await api.readUnifiedObligations(1, today, { includeSalaries: false });
  assert.equal(data.canInstrument, false);
  assert.ok(data.qualityIssues.some(i => i.kind === "instrumentLinks"));
  assert.deepEqual((await api.readOutgoingEcheqs(1, false)).map(e => e.id), [id]);
  await db.transaction(tx => clearOutgoingEcheq(tx, 1, actor, { echeqId: id, settlementDate: today }, today));
  assert.equal((await db.query("SELECT status FROM admin_outgoing_echeqs WHERE id=$1", [id])).rows[0].status, "cleared");
});

test("legacy salaries stay private after a profile rename, raise and deactivation", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await fixture(db);
  const api = readers(db);
  await db.exec(`RESET ROLE;
    UPDATE profiles SET full_name='Luz Ruiz' WHERE id='${actor}';
    INSERT INTO costos_operativos VALUES
      (910,1,'Sueldo Luz','2026-11-25',50,'servicio',true,'2026-11-01',1),
      (911,1,'Salario Luz Ruiz','2026-11-25',50,'cuenta_por_pagar',true,'2026-11-01',1),
      (912,1,'Servicio de luz','2026-11-25',50,'servicio',true,'2026-11-01',1),
      (910,2,'Internet','2026-11-25',50,'servicio',true,'2026-11-01',1);
    INSERT INTO admin_cost_obligations(id,empresa_id,cost_id,month,concept,amount_cents,due_date,source_revision) VALUES
      ('10000000-0000-4000-8000-000000000910',1,'expense:910','2026-11','Cuota reservada',5000,'2026-11-25',0),
      ('10000000-0000-4000-8000-000000000911',1,'expense:911','2026-11','Cuota instrumentada',5000,'2026-11-25',0);
    INSERT INTO admin_outgoing_echeqs(empresa_id,cheque_number,beneficiary,account_id,due_date,amount,source_type,source_id)
      VALUES (1,'34911','Luz Ruiz',1,'2026-11-25',50,'cost_obligation','10000000-0000-4000-8000-000000000911');
    SET ROLE starlim_app;`);
  const source = await api.legacyCostLedger.readMonthlyCostSource(1, month);
  const ledger = importMonthlyCostSource(source);
  assert.deepEqual(ledger.excluded.map(({ costId }) => costId), ["expense:910", "expense:911"]);
  await db.query("UPDATE admin_monthly_cost_ledger SET state=$1,source_snapshot=$2 WHERE empresa_id=1",
    [JSON.stringify(ledger), JSON.stringify(source)]);
  await db.exec(`RESET ROLE;
    UPDATE profiles SET full_name='Ana Pérez' WHERE id='${actor}';
    UPDATE admin_sueldos_config SET sueldo_mensual=75,activo=false WHERE empresa_id=1 AND id=9;
    SET ROLE starlim_app;`);

  const payroll = new Set(["expense:910", "expense:911"]);
  const supplied = await readCostObligations(db, 1);
  async function verifyReaders(expectedConcepts, { expectCanonicalSalary = true } = {}) {
    for (const includeSalaries of [false, true]) {
      const { data } = await api.metrics.getAccountsPayable(1, today, [], { includeSalaries });
      assert.equal(data.find(({ concept }) => concept === "Servicio de luz")?.total, 50);
      for (const name of expectedConcepts) {
        assert.equal(data.some(({ concept, source }) => concept === name && source !== "sueldo"), false, name);
      }
      assert.equal(data.some(({ source }) => source === "sueldo"), includeSalaries && expectCanonicalSalary);
      assert.equal(data.some(({ concept }) => concept.includes("34911")), includeSalaries);
      const instruments = await api.readOutgoingEcheqs(1, includeSalaries);
      const cheque = instruments.find(({ number }) => number === "34911");
      assert.deepEqual(cheque && { name: cheque.beneficiary, amount: cheque.amount, period: cheque.salaryPeriod },
        includeSalaries ? { name: "Luz Ruiz", amount: 50, period: month } : undefined);
      const daily = await api.metrics.getAccountsPayable(1, today, supplied, { includeSalaries });
      assert.equal(daily.data.filter(({ costId }) => payroll.has(costId)).length, includeSalaries ? 2 : 0);
      const recorded = await readCostObligations(db, 1, true, includeSalaries);
      assert.equal(recorded.filter(({ costId }) => payroll.has(costId)).length, includeSalaries ? 2 : 0);
      const costs = await api.scheduledCosts(1, month, includeSalaries);
      assert.equal(costs.filter(({ id }) => payroll.has("expense:" + id)).length, includeSalaries ? expectedConcepts.length : 0);
    }
  }
  await t.test("imported duplicates remain hidden under the original concepts", async () => {
    await verifyReaders(["Sueldo Luz", "Salario Luz Ruiz"]);
  });
  await t.test("a legacy salary obligation suppresses the canonical cash-flow estimate", async () => {
    const payroll = await api.legacyCostLedger.monthlyPayrollPayables(1, month, supplied);
    assert.equal(payroll.some(({ id }) => id === "9"), false);
  });
  await t.test("a legacy salary obligation does not reopen the canonical salary on the next month", async () => {
    const nextMonth = await api.readUnifiedObligations(1, "2026-12-01");
    assert.equal(nextMonth.rows.some(({ costId, salaryPeriod }) => costId === "salary:9" && salaryPeriod === month), false);
  });
  await t.test("salary confirmation rejects a canonical salary already instrumented through a legacy alias", async () => {
    const day = "2026-12-01";
    const actions = readers(db, new Map([
      ["next/cache", { revalidatePath() {} }],
      ["@/lib/timezone", { localDateIso: () => day }],
      ["@/lib/route-auth", {
        requireApiSession: async () => ({ companyId: 1, userId: actor }),
        requireSessionPermission: async () => {},
      }],
    ])).app("administration/obligations/actions");
    const form = new FormData();
    for (const [key, value] of Object.entries({
      intent: "pay", workspaceMonth: "2026-12", salaryCostId: "salary:9", period: month,
      requestId: crypto.randomUUID(), amount: "50,00", paymentAmount: "50,00", date: day,
      accountId: "1", expectedBaseCents: "5000", earlyPaymentConfirmed: "on",
    })) form.set(key, value);
    const result = await actions.confirmSalaryAction({}, form);
    assert.equal(result.status, "error");
    assert.match(result.message, /confirmado|instrumentado|obligación/i);
    assert.equal((await db.query("SELECT COUNT(*)::int AS count FROM admin_cost_obligations WHERE empresa_id=1 AND cost_id='salary:9' AND month=$1", [month])).rows[0].count, 0);
  });
  await t.test("the legacy creation API rejects a canonical salary backed only by its instrumented alias", async () => {
    const previousFlag = process.env.COST_OBLIGATIONS_ENABLED;
    process.env.COST_OBLIGATIONS_ENABLED = "true";
    await db.query("UPDATE admin_cost_obligations SET cancelled_at=now(),cancel_reason='Prueba aislada' WHERE empresa_id=1 AND cost_id='expense:910'");
    try {
      const { POST } = readers(db, new Map([
        ["@/lib/timezone", { localDateIso: () => "2026-12-01" }],
        ["@/lib/route-auth", {
          requireApiSession: async () => ({ companyId: 1, userId: actor }),
          requireSessionPermission: async () => {},
        }],
      ])).app("api/administration/cost-obligations/route");
      const response = await POST(new Request("https://example.test/api/administration/cost-obligations", {
        method: "POST", headers: { origin: "https://example.test", "content-type": "application/json" },
        body: JSON.stringify({ intent: "create", costId: "salary:9", month, dueDate: "2026-12-01",
          expectedRevision: ledger.revision, salaryConfirmed: true, payableCents: 5000 }),
      }));
      const payload = await response.json();
      assert.equal(response.status, 409, JSON.stringify(payload));
      assert.match(payload.error, /confirmado|instrumentado|obligación/i);
      assert.equal((await db.query("SELECT COUNT(*)::int AS count FROM admin_cost_obligations WHERE empresa_id=1 AND cost_id='salary:9' AND month=$1", [month])).rows[0].count, 0);
    } finally {
      await db.query("UPDATE admin_cost_obligations SET cancelled_at=NULL,cancel_reason=NULL WHERE empresa_id=1 AND cost_id='expense:910'");
      if (previousFlag === undefined) delete process.env.COST_OBLIGATIONS_ENABLED;
      else process.env.COST_OBLIGATIONS_ENABLED = previousFlag;
    }
  });
  await t.test("a pre-ledger database still protects explicitly named salaries", async () => {
    await db.exec("RESET ROLE; ALTER TABLE admin_monthly_cost_ledger RENAME TO unavailable; SET ROLE starlim_app");
    try {
      await verifyReaders(["Sueldo Luz", "Salario Luz Ruiz"], { expectCanonicalSalary: false });
    } finally {
      await db.exec("RESET ROLE; ALTER TABLE unavailable RENAME TO admin_monthly_cost_ledger; SET ROLE starlim_app");
    }
  });
  await t.test("recorded salary instruments stay protected after their expense source is renamed", async () => {
    await db.exec(`RESET ROLE;
      UPDATE costos_operativos SET concepto='Cuota mensual' WHERE id=910 AND empresa_id=1;
      UPDATE costos_operativos SET concepto='Cuota programada' WHERE id=911 AND empresa_id=1;
      SET ROLE starlim_app;`);
    api.db.clearReadQueryCache();
    await verifyReaders(["Cuota mensual", "Cuota programada"]);
  });
  await t.test("recorded expense IDs survive missing sources and are scoped to the tenant", async () => {
    await db.exec(`RESET ROLE;
      DELETE FROM costos_operativos WHERE id=911 AND empresa_id=1;
      SET ROLE starlim_app;`);
    api.db.clearReadQueryCache();
    await verifyReaders(["Cuota mensual"]);
    const other = await api.metrics.getAccountsPayable(2, today, [], { includeSalaries: false });
    assert.equal(other.data.find(({ concept }) => concept === "Internet")?.total, 50);
  });
  await t.test("direct legacy salary aliases require write and early confirmation, even after renaming", async () => {
    const obligationId = "10000000-0000-4000-8000-000000000910";
    const row = (await api.readUnifiedObligations(1, today)).rows.find(item => item.id === obligationId);
    assert.equal(row.salaryPeriod, month);
    const grants = new Set(["treasury"]);
    const actions = readers(db, new Map([
      ["next/cache", { revalidatePath() {} }],
      ["@/lib/timezone", { localDateIso: () => today }],
      ["@/lib/route-auth", {
        ADMIN_SALARIES_WRITE_PERMISSION: "salary", ADMIN_TREASURY_WRITE_PERMISSION: "treasury",
        requireApiSession: async () => ({ companyId: 1, userId: actor }),
        requireSessionPermission: async (_, [permission]) => { if (!grants.has(permission)) throw Error("Sin permiso"); },
      }],
    ])).app("administration/obligations/actions");
    const form = new FormData();
    for (const [key, value] of Object.entries({ kind: "cost", obligationId, date: today, month, accountId: "1",
      expectedPaidCents: "0", amount: "1,00", requestId: crypto.randomUUID() })) form.set(key, value);
    const pay = () => actions.payObligationAction({ status: "idle" }, form);
    assert.match((await pay()).message, /Sin permiso/);
    grants.add("salary");
    assert.match((await pay()).message, /anticipado/);
    form.set("earlyPaymentConfirmed", "on");
    assert.equal((await pay()).status, "success");
  });
  await t.test("the legacy API enforces salary write for creation, payment, cancellation and reversal of an expense alias", async t => {
    const previousFlag = process.env.COST_OBLIGATIONS_ENABLED;
    t.after(() => {
      if (previousFlag === undefined) delete process.env.COST_OBLIGATIONS_ENABLED;
      else process.env.COST_OBLIGATIONS_ENABLED = previousFlag;
    });
    process.env.COST_OBLIGATIONS_ENABLED = "true";
    const obligationId = "10000000-0000-4000-8000-000000000910";
    const { rows: [payment] } = await db.query("SELECT id FROM admin_cost_obligation_payments WHERE obligation_id=$1", [obligationId]);
    class Denied extends Error { status = 403; }
    const { POST } = readers(db, new Map([
      ["@/lib/api-response", { ApiError: Denied }],
      ["@/lib/timezone", { localDateIso: () => today }],
      ["@/lib/route-auth", {
        ADMIN_SALARIES_WRITE_PERMISSION: "salary", requireApiSession: async () => ({ companyId: 1, userId: actor }),
        requireSessionPermission: async (_, [permission]) => { if (permission === "salary") throw new Denied("Sin permiso"); },
      }],
    ])).app("api/administration/cost-obligations/route");
    const send = body => POST(new Request("https://example.test/api/administration/cost-obligations", {
      method: "POST", headers: { origin: "https://example.test", "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    for (const body of [
      { intent: "create", costId: "expense:910", month, expectedRevision: 1, dueDate: today },
      { intent: "pay", obligationId, accountId: "1", amountCents: 100, expectedPaidCents: 100,
        requestId: crypto.randomUUID(), earlyPaymentConfirmed: true, date: today },
      { intent: "reverse", paymentId: payment.id, date: today, reason: "No autorizado" },
      { intent: "cancel", obligationId, reason: "No autorizado" },
    ]) {
      const response = await send(body);
      assert.equal(response.status, 403);
      assert.equal((await response.json()).error, "Sin permiso");
    }
    assert.equal((await readCostObligations(db, 1)).find(o => o.id === obligationId).paidCents, 100);
  });
  await t.test("a legacy salary E-cheq with a removed cost source still requires salary write and early confirmation", async () => {
    const { rows: [cheque] } = await db.query("SELECT id::text FROM admin_outgoing_echeqs WHERE empresa_id=1 AND cheque_number='34911'");
    const session = { companyId: 1, userId: actor };
    const grants = new Set(["treasury.write"]);
    const check = (required) => {
      if (!required.every((permission) => grants.has(permission))) throw Error("Sin permiso");
    };
    const actions = readers(db, new Map([
      ["next/cache", { revalidatePath() {} }],
      ["@/lib/route-auth", {
        ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: "payables.write",
        ADMIN_SALARIES_WRITE_PERMISSION: "salary.write",
        ADMIN_TREASURY_WRITE_PERMISSION: "treasury.write",
        requireApiSession: async (required) => { check(required); return session; },
        requireSessionPermission: async (_session, required) => check(required),
        sessionAllows: async (_session, required) => required.every((permission) => grants.has(permission)),
      }],
      ["@/lib/timezone", { localDateIso: () => today }],
    ])).app("administration/obligations/actions");
    const form = new FormData();
    for (const [key, value] of Object.entries({
      kind: "echeq", obligationId: cheque.id, month, date: today, accountId: "1", amount: "50,00",
      expectedPaidCents: "0", requestId: crypto.randomUUID(),
    })) form.set(key, value);
    const idle = { status: "idle", message: "" };
    const movements = () => db.query(`SELECT amount::text FROM admin_treasury_movements WHERE empresa_id=1
      AND source_type='outgoing_echeq_clearing' AND source_id=$1`, [cheque.id]);
    const denied = await actions.payObligationAction(idle, form);
    assert.equal(denied.status, "error");
    assert.match(denied.message, /Sin permiso para pagar sueldos/);
    form.set("amount", "5,00");
    form.set("accountId", "4");
    const wrongGuess = await actions.payObligationAction(idle, form);
    assert.deepEqual([wrongGuess.status, wrongGuess.message], [denied.status, denied.message]);
    assert.deepEqual((await movements()).rows, []);

    grants.add("salary.write");
    const needsConfirmation = await actions.payObligationAction(idle, form);
    assert.equal(needsConfirmation.status, "error");
    assert.match(needsConfirmation.message, /Confirmá el pago anticipado/);
    assert.deepEqual((await movements()).rows, []);
    form.set("earlyPaymentConfirmed", "on");
    const stale = await actions.payObligationAction(idle, form);
    assert.equal(stale.status, "error");
    assert.match(stale.message, /El pendiente cambió/);
    assert.deepEqual((await movements()).rows, []);
    form.set("amount", "50,00");
    form.set("accountId", "1");
    assert.equal((await actions.payObligationAction(idle, form)).status, "success");
    assert.equal((await actions.payObligationAction(idle, form)).status, "success");
    assert.deepEqual((await movements()).rows, [{ amount: "50.00" }]);
  });
  await t.test("Treasury keeps a legacy salary debit out of restricted detail and preserves cash aggregates", async () => {
    const { rows: [{ id }] } = await db.query("SELECT id::text FROM admin_outgoing_echeqs WHERE empresa_id=1 AND cheque_number='34911'");
    await db.transaction((tx) => clearOutgoingEcheq(tx, 1, actor, {
      echeqId: id, settlementDate: today, earlyPaymentConfirmed: true,
    }, today, true));
    const restricted = await api.readTreasuryWorkspace(1, period, today, { includeSalaries: false });
    const authorized = await api.readTreasuryWorkspace(1, period, today, { includeSalaries: true });
    const known = authorized.movements.find(({ reference }) => reference === "34911");
    assert.equal(known?.amount, 50);
    assert.match(known.concept, /Luz Ruiz/);
    assert.ok(!restricted.movements.some(({ id, sourceId, reference }) => id === known.id || sourceId === known.sourceId || reference === "34911"));
    assert.doesNotMatch(JSON.stringify(restricted.movements), /34911|Luz Ruiz/);
    assert.deepEqual(restricted.accounts, authorized.accounts);
    assert.deepEqual(restricted.byCurrency, authorized.byCurrency);
  });
});

test("daily readers reconcile real payments, costs, currencies and due dates in one tenant", async (t) => {
  assert.ok(existsSync(new URL("administration-daily-read.ts", lib)), "the daily read module exists");
  const db = new PGlite();
  t.after(() => db.close());
  const cheque = await fixture(db);
  const api = readers(db);
  await t.test("company readers share a fresh, read-only repeatable snapshot", async () => {
    await api.db.withCompanyReadSnapshot(1, async () => {
      const { rows } = await api.db.queryWithCompanyContext(1, "SHOW transaction_isolation");
      assert.equal(rows[0].transaction_isolation, "repeatable read");
      assert.equal(
        (await api.db.queryWithCompanyContext(1, "SHOW transaction_read_only")).rows[0].transaction_read_only,
        "on",
      );
      await assert.rejects(api.db.queryWithCompanyContext(2, "SELECT 1"), /Empresa/);
    });
  });
  await t.test("recoverable VAT is separated once and the prior period uses the same result", async () => {
    const result = await api.readManagerialResults(1, month);
    assert.deepEqual(
      [
        result.netSales,
        result.cogs,
        result.grossMargin,
        result.recurringCosts,
        result.occasionalCosts,
        result.vatCredit,
        result.result,
      ],
      [500, 100, 400, 50, 221, 21, 129],
    );
    assert.equal(result.previousResult, 150);
    assert.ok(result.recurringItems.every((item) => item.sourceLabel && item.href.includes("month=2026-11")));
  });
  await t.test("scoped position and result SQL returns the same figures as the combined metrics", async () => {
    const complete = await api.metrics.getAdminMetrics(1, period);
    const position = await api.metrics.getAdministrationPositionMetrics(1);
    const result = await api.metrics.getManagerialResultMetrics(1, period);
    assert.deepEqual(position, { stock: complete.stock, receivables: complete.receivables });
    assert.deepEqual(result, { sales: complete.sales, margin: complete.margin });
  });
  await t.test("managerial totals use ledger aggregates without selecting raw salary-bearing documents", async () => {
    api.queries.length = 0;
    const status = await api.costLedger.readMonthlyCostStatus(1, month);
    const result = await api.metrics.getManagerialResultMetrics(1, period);
    assert.deepEqual(status, { initialized: true, totals: { total: 271, salaries: 50, expenses: 221, pending: 0 } });
    assert.equal(result.margin.operatingCosts, 271);
    assert.ok(api.queries.every((sql) => !/SELECT\s+(?:state\s*,\s*source_snapshot|source_snapshot\s*,\s*state)\s+FROM/i.test(sql)));
  });
  await t.test("ledger aggregates preserve decisions, stored months, expiry and payroll rounding", async () => {
    const { rows: [original] } = await db.query("SELECT state, source_snapshot FROM admin_monthly_cost_ledger WHERE empresa_id=1");
    const source = {
      companyId: 1, capturedAt: today, baselineMonth: month,
      salaries: [{ id: "9", name: "Empleado", active: true, bonus: true, chargesPercent: 13.25, monthly: 500000.51 }],
      expenses: [
        { id: "9", name: "Sueldo Empleado", amount: 500000.51, start: month, durationMonths: null, active: true },
        { id: "10", name: "Alquiler", amount: 80.12, start: month, durationMonths: null, active: true },
        { id: "11", name: "Servicio", amount: 33.33, start: month, durationMonths: 1, active: true },
      ],
      decisions: [{ costId: "10", month: "2027-01", included: false }],
    };
    let state = importMonthlyCostSource(source);
    state = applyMonthlyCostCommand(state, { intent: "save", month, expectedRevision: state.revision }, actor);
    state = applyMonthlyCostCommand(state, { intent: "edit", id: "salary:9", month: "2026-12", amountCents: 51000092, active: true, expectedRevision: state.revision }, actor);
    try {
      await db.query("UPDATE admin_monthly_cost_ledger SET state=$1, source_snapshot=$2 WHERE empresa_id=1", [JSON.stringify(state), JSON.stringify(source)]);
      for (const monthKey of ["2026-10", month, "2026-12", "2027-01"]) {
        const legacyTotals = await api.legacyCostLedger.monthlyCostTotals(1, monthKey);
        const scoped = await api.costLedger.readMonthlyCostStatus(1, monthKey);
        assert.deepEqual(scoped.totals && [scoped.totals.salaries, scoped.totals.expenses, scoped.totals.pending],
          legacyTotals && [legacyTotals.salaries, legacyTotals.expenses, legacyTotals.pending], monthKey);
      }
      const legacyAdjustment = await api.legacyCostLedger.monthlyCostAdjustment(1, "2026-10-01", "2027-02-01");
      const adjustment = await api.costLedger.readMonthlyCostAdjustment(1, "2026-10-01", "2027-02-01");
      for (const key of ["total", "salaries", "expenses"]) assert.ok(Math.abs(adjustment[key] - legacyAdjustment[key]) < 0.000001, key);
    } finally {
      await db.query("UPDATE admin_monthly_cost_ledger SET state=$1, source_snapshot=$2 WHERE empresa_id=1", [JSON.stringify(original.state), JSON.stringify(original.source_snapshot)]);
    }
  });
  await t.test("payables without salary rights skips the named payroll and salary-bearing ledger reads", async () => {
    api.queries.length = 0;
    const payables = await api.metrics.getAccountsPayable(1, today, undefined, { includeSalaries: false });
    assert.ok(payables.data.some(({ source }) => source === "compra"));
    assert.ok(payables.data.every(({ provider, costId, source }) => !provider.includes("Empleado") && !costId?.startsWith("salary:") && source !== "sueldo"));
    assert.ok(api.queries.every((sql) => !/admin_sueldo_movimientos|SELECT\s+state\s*,\s*source_snapshot/i.test(sql)));
  });
  await t.test("the payables API omits legacy payroll duplicates in service and manual categories", async () => {
    const previousFlag = process.env.COST_OBLIGATIONS_ENABLED;
    process.env.COST_OBLIGATIONS_ENABLED = "true";
    await db.exec(`RESET ROLE;
      INSERT INTO admin_sueldos_config(id,empresa_id,employee_name,sueldo_mensual,activo) VALUES
        (910,1,'Luz Ruiz',1234.56,true),(911,1,'Bruno Díaz',987.65,true);
      INSERT INTO costos_operativos(id,empresa_id,concepto,fecha,monto,categoria,active,start_month,duration_months) VALUES
        (910,1,'Sueldo Luz','2026-12-20',1234.56,'fijo',true,'2026-12-01',1),
        (911,1,'Salario Bruno Díaz','2026-12-20',987.65,'cuenta_por_pagar',true,'2026-12-01',1),
        (912,1,'Servicio de luz','2026-12-20',1234.56,'servicio',true,'2026-12-01',1);
      INSERT INTO admin_cost_obligations(id,empresa_id,cost_id,month,concept,amount_cents,due_date,source_revision) VALUES
        ('10000000-0000-4000-8000-000000000910',1,'expense:910','2026-12','Sueldo Luz materializado',123456,'2026-12-20',0),
        ('10000000-0000-4000-8000-000000000911',1,'expense:911','2026-12','Salario Bruno materializado',98765,'2026-12-20',0);
      INSERT INTO admin_outgoing_echeqs(empresa_id,cheque_number,beneficiary,account_id,due_date,amount,source_type,source_id)
        VALUES (1,'34911','Bruno Díaz reservado',1,'2026-12-20',987.65,'cost_obligation','10000000-0000-4000-8000-000000000911');
      SET ROLE starlim_app;`);
    try {
      for (const [paymentsEnabled, includeSalaries] of [[false, false], [false, true], [true, false], [true, true]]) {
        process.env.COST_OBLIGATIONS_ENABLED = String(paymentsEnabled);
        const client = readers(db, new Map([["@/lib/route-auth", {
          ADMIN_SALARIES_READ_PERMISSION: { resource: "admin.sueldos", action: "ver" },
          requireApiSession: async () => ({ companyId: 1 }),
          sessionAllows: async () => includeSalaries,
        }], ["@/lib/timezone", { localDateIso: () => "2026-12-13" }]]));
        const response = await client.app("api/admin/accounts-payable/route").GET();
        assert.equal(response.status, 200);
        const { data } = await response.json();
        assert.ok(data.some(({ concept }) => concept === "Servicio de luz"));
        for (const name of ["Sueldo Luz", "Salario Bruno Díaz"]) {
          assert.equal(data.some(({ concept }) => concept === name), false, `${name} must never be projected as a service`);
        }
        assert.equal(data.some(({ source }) => source === "sueldo"), includeSalaries,
          "salary-authorized users retain the canonical payroll obligation");
        assert.equal(data.some(({ provider }) => provider === "Sueldo Luz materializado"), includeSalaries && paymentsEnabled);
        assert.equal(data.some(({ concept }) => concept.includes("Bruno Díaz reservado")), includeSalaries);
      }
      const dailyCosts = [{
        id: "10000000-0000-4000-8000-000000000910",
        costId: "expense:910",
        concept: "Sueldo Luz materializado",
        month: "2026-12",
        amountCents: 123456,
        balanceCents: 123456,
        paidCents: 0,
        dueDate: "2026-12-20",
        cancelled: false,
      }];
      const { data } = await api.metrics.getAccountsPayable(1, "2026-12-13", dailyCosts, { includeSalaries: false });
      assert.ok(data.every(({ costId }) => costId !== "expense:910"));
    } finally {
      if (previousFlag === undefined) delete process.env.COST_OBLIGATIONS_ENABLED;
      else process.env.COST_OBLIGATIONS_ENABLED = previousFlag;
      await db.exec(`RESET ROLE;
        DELETE FROM admin_outgoing_echeqs WHERE empresa_id=1 AND cheque_number='34911';
        DELETE FROM admin_cost_obligations WHERE empresa_id=1 AND cost_id IN ('expense:910','expense:911');
        DELETE FROM costos_operativos WHERE empresa_id=1 AND id IN (910,911,912);
        DELETE FROM admin_sueldos_config WHERE empresa_id=1 AND id IN (910,911);
        SET ROLE starlim_app;`);
    }
  });
  await t.test("Results remains available without the removed monthly closing workflow", () => {
    const workspace = readFileSync(
      new URL("../src/app/administration/results/results-workspace.tsx", import.meta.url),
      "utf8",
    );
    const page = readFileSync(
      new URL("../src/app/administration/results/page.tsx", import.meta.url),
      "utf8",
    );
    assert.match(workspace, /Resultado gerencial del período/);
    assert.doesNotMatch(workspace, /Condiciones de cierre|closeAdministrationMonthAction/);
    assert.doesNotMatch(page, /closeAdministrationMonthAction|ADMIN_BALANCE_WRITE_PERMISSION/);
  });
  await t.test("Treasury totals match the workspace without selecting cheque or account detail rows", async () => {
    api.queries.length = 0;
    const totals = await api.finance.getTreasuryBalanceTotals(1, today);
    assert.equal(totals.available, 1008);
    assert.equal(totals.total, totals.available + totals.echecks);
    assert.ok(api.queries.every((sql) => !/received_from_cuit|beneficiary_cuit|account\.name|cheque_number/i.test(sql)));
  });
  await t.test("the payments reader falls back to a supported month before looking up costs", async () => {
    for (const invalid of ["2100-01", "2026-10"]) {
      const result = await api.costPayments.readCostPaymentWorkspace(db, 1, invalid, today);
      assert.equal(result.month, month);
      assert.equal(result.baselineMonth, month);
    }
  });
  await t.test("ARS and USD balances use posted movements through today", async () => {
    const treasury = await api.readTreasuryWorkspace(1, period, today);
    assert.deepEqual(
      treasury.byCurrency.map((g) => [g.currency, g.balance]),
      [
        ["ARS", 1008],
        ["USD", 100],
      ],
    );
    const bank = treasury.accounts.find((a) => a.id === "1");
    assert.deepEqual([bank.inflows, bank.outflows, bank.lastActivity], [200, 192, today]);
    assert.equal(treasury.movements.filter((m) => m.sourceType === "customer_payment").length, 1);
  });
  await t.test("due buckets and partial payments use an instrument only once", async () => {
    const debts = await api.readUnifiedObligations(1, today);
    assert.deepEqual([debts.total, debts.overdue, debts.dueToday, debts.dueSevenDays], [262, 100, 20, 92]);
    const expense = debts.rows.find((r) => r.kind === "occasional");
    assert.deepEqual(
      [expense.original, expense.paid, expense.balance, expense.bucket],
      [121, 21, 100, "overdue"],
    );
    const source = debts.rows.find((r) => r.kind === "manual");
    assert.deepEqual([source.balance, source.status, source.instrumentId], [0, "instrumented", cheque]);
    assert.equal(debts.rows.find((r) => r.kind === "echeq").sourceObligationId, manual);
    assert.deepEqual(
      new Set(debts.rows.map((r) => r.kind)),
      new Set(["salary", "supplier", "tax", "service", "echeq", "manual", "occasional"]),
    );
    assert.ok(debts.rows.every((r) => r.sourceLabel && r.href.startsWith("/")));
  });
  await t.test("observable patrimony reconciles to the three detail readers", async () => {
    const overview = await api.readAdministrationOverview(1, month, today);
    assert.deepEqual(
      [
        overview.available,
        overview.receivables,
        overview.stock,
        overview.obligations,
        overview.patrimony,
        overview.result,
      ],
      [1008, 300, 40, 262, 1086, 129],
    );
    assert.deepEqual(
      overview.foreignPositions.map((g) => [g.currency, g.assets, g.obligations, g.net]),
      [["USD", 100, 0, 100]],
    );
    assert.equal(overview.salaryComplete, true);
    assert.equal(overview.estimatedObligations, 62);
    assert.ok(overview.priorities.every((item) => item.href.startsWith("/") && item.sourceLabel));
    assert.equal(overview.priorities[0].kind, "overdue");
  });
  await t.test("overview keeps hidden salaries out of patrimony and reports foreign obligations", async () => {
    await db.exec(`RESET ROLE;
      INSERT INTO admin_outgoing_echeqs(empresa_id,cheque_number,beneficiary,account_id,due_date,amount)
      VALUES(1,'990011','Proveedor USD',4,'2026-11-27',30);
      SET ROLE starlim_app;`);
    try {
      const restricted = await api.readAdministrationOverview(1, "2026-10", today, { includeSalaries: false });
      assert.equal(restricted.salaryComplete, false);
      assert.equal(restricted.patrimony, null);
      assert.equal(restricted.availability.obligations, "salaries-hidden");
      assert.equal(restricted.availability.patrimony, "salaries-hidden");
      assert.deepEqual(
        restricted.foreignPositions.map((g) => [g.currency, g.assets, g.obligations, g.net]),
        [["USD", 100, 30, null]],
      );
      assert.ok(restricted.sources.obligations.includes("month=2026-11"));
      assert.ok(
        restricted.priorities
          .filter((priority) => priority.href.startsWith("/administration/obligations"))
          .every((priority) => priority.href.includes("month=2026-11")),
      );
    } finally {
      await db.exec(`RESET ROLE;
        DELETE FROM admin_outgoing_echeqs WHERE empresa_id=1 AND cheque_number='990011';
        SET ROLE starlim_app;`);
    }
  });
  await t.test(
    "cleared cheques discharge the source and cancelled or returned cheques release it",
    async () => {
      for (const [status, expected, originalBalance] of [
        ["accepted", 262, 0],
        ["cleared", 182, 0],
        ["cancelled", 262, 80],
        ["returned", 262, 80],
      ]) {
        await db.query(
          "UPDATE admin_outgoing_echeqs SET status=$1,cleared_on=CASE WHEN $1='cleared' THEN DATE '2026-11-24' END WHERE id=$2",
          [status, cheque],
        );
        const updated = await api.readUnifiedObligations(1, today);
        assert.equal(updated.total, expected, status);
        assert.equal(updated.rows.find((r) => r.kind === "manual").balance, originalBalance, status);
      }
    },
  );
  await t.test(
    "receivables agree with the customer page for independent debit and credit balances",
    async () => {
      await db.exec("RESET ROLE");
      await db.exec(`INSERT INTO current_account_movements VALUES(1,'cliente',null,0,100,'a0000000-0000-4000-8000-000000000002'),
      (1,'cliente',null,10,0,null)`);
      await db.exec("SET ROLE starlim_app");
      const customerSource = await api.customerAccounts(1);
      assert.equal(
        customerSource.accounts.reduce((sum, a) => sum + Math.max(a.balance, 0), 0),
        300,
      );
      assert.equal((await api.readAdministrationOverview(1, month, today)).receivables, 300);
    },
  );

  await t.test("a partially paid purchase keeps its recorded schedule with writes disabled", async () => {
    await db.exec("RESET ROLE");
    await db.exec(`INSERT INTO purchases VALUES('10000000-0000-4000-8000-000000000077',2,'2026-11-01','2026-11-26',null,'Compra pendiente',105.81,40.11,'pendiente',now());
      INSERT INTO admin_supplier_payment_operations (id,empresa_id,purchase_id,intent,request_payload,amount_cents,paid_cents,due_date,created_by)
      VALUES(gen_random_uuid(),2,'10000000-0000-4000-8000-000000000077','schedule','{}',6000,4011,'2026-11-25','${actor}');`);
    await db.exec("SET ROLE starlim_app");
    const previous = process.env.UNIFIED_PAYMENTS_ENABLED;
    process.env.UNIFIED_PAYMENTS_ENABLED = "false";
    try {
      const canonical = await api.db.withCompanyContext(2, (tx) => readSupplierPayments(tx, 2));
      assert.deepEqual([canonical[0].balanceCents, canonical[0].scheduledCents], [6570, 1989]);
      const debts = await api.readUnifiedObligations(2, today);
      const row = debts.rows.find((r) => r.kind === "supplier");
      assert.deepEqual(
        [row?.original, row?.paid, row?.balance, row?.scheduledAmount, row?.scheduledDate],
        [105.81, 40.11, 65.7, 19.89, "2026-11-25"],
      );
    } finally {
      if (previous === undefined) delete process.env.UNIFIED_PAYMENTS_ENABLED;
      else process.env.UNIFIED_PAYMENTS_ENABLED = previous;
    }
  });
  await t.test("the source of a returned instrument stays visible after cancellation", async () => {
    await db.transaction((tx) =>
      cancelCostObligation(tx, 1, actor, { obligationId: manual, reason: "Original anulado" }, today),
    );
    const debts = await api.readUnifiedObligations(1, today);
    const link = debts.rows.find((r) => r.kind === "echeq" && r.id === cheque);
    const original = debts.rows.find((r) => r.id === link.sourceObligationId);
    assert.deepEqual(
      [original?.status, original?.bucket, original?.balance, debts.total],
      ["cancelled", "closed", 0, 182],
    );
  });
  for (const [companyId, scenario] of [
    [1, "before ledger baseline"],
    [2, "without a ledger"],
  ]) {
    await t.test("legacy monthly decisions " + scenario, async () => {
      await db.exec("RESET ROLE");
      await db.query(
        `INSERT INTO costos_operativos VALUES(56,$1,'Suscripción','2026-08-01',25,'fijo',true,'2026-08-01',null)`,
        [companyId],
      );
      await db.exec("SET ROLE starlim_app");
      const pending = await api.readManagerialResults(companyId, "2026-09");
      const item = pending.recurringItems.find((r) => r.name === "Suscripción");
      assert.deepEqual(
        [pending.pendingCosts, pending.result, item?.status, item?.amountCents],
        [1, null, "pending", 2500],
      );
      await db.exec("RESET ROLE");
      await db.query("INSERT INTO admin_operating_cost_month_status VALUES($1,56,'2026-09-01',true)", [
        companyId,
      ]);
      await db.exec("SET ROLE starlim_app");
      const confirmed = await api.readManagerialResults(companyId, "2026-09");
      assert.equal(confirmed.pendingCosts, 0);
      assert.equal(confirmed.recurringItems.find((r) => r.name === "Suscripción").totalCents, 2500);
    });
  }
  await t.test("legacy salary charges round after numeric aggregation", async () => {
    await db.exec("RESET ROLE");
    await db.exec(
      "INSERT INTO admin_sueldos_config(id,empresa_id,sueldo_mensual,cargas_pct) VALUES(77,2,500000.50,13)",
    );
    await db.exec("SET ROLE starlim_app");
    const results = await api.readManagerialResults(2, "2026-07");
    assert.equal(results.recurringCosts, 565000.57);
    assert.equal(results.result, -565000.57);
  });
  await t.test("missing opening balances and line costs remain unavailable", async () => {
    await db.exec("RESET ROLE");
    await db.exec(`UPDATE products SET cost=null; UPDATE sales SET source_cost_amount=null WHERE sale_date='2026-11-03';
    INSERT INTO sale_items SELECT 1,id,'00000000-0000-4000-8000-000000000012',1,null FROM sales WHERE empresa_id=1 AND order_status='entregado' AND sale_date='2026-11-03';
    DELETE FROM admin_treasury_reconciliations WHERE account_id=1;`);
    await db.exec("SET ROLE starlim_app");
    const uncertain = await api.readAdministrationOverview(1, month, today);
    assert.deepEqual(
      [uncertain.available, uncertain.stock, uncertain.patrimony, uncertain.result],
      [null, null, null, null],
    );
    assert.equal(uncertain.availability.available, "missing-opening-balance");
    assert.ok(
      ["opening", "stockCost", "salesCost"].every((kind) =>
        uncertain.priorities.some((p) => p.kind === kind),
      ),
    );
  });
  await t.test("zero-filled historical costs remain explicitly uncertain", async () => {
    await db.exec("RESET ROLE");
    await db.exec("UPDATE products SET cost=0; UPDATE sale_items SET unit_cost_snapshot=0;");
    await db.exec("SET ROLE starlim_app");
    const zeroBackfill = await api.readAdministrationOverview(1, month, today);
    assert.equal(zeroBackfill.result, null);
    assert.equal(zeroBackfill.stock, null);
  });
  await t.test("fractional net revenue is rounded after PostgreSQL aggregation", async () => {
    await db.exec("RESET ROLE");
    await db.exec(`INSERT INTO sales(id,empresa_id,sale_date,order_status,total_amount,source_net_amount,source_cost_amount)
      VALUES(gen_random_uuid(),2,'2026-12-01','entregado',1.01,1.005,0)`);
    await db.exec("SET ROLE starlim_app");
    assert.equal((await api.readManagerialResults(2, "2026-12")).netSales, 1.01);
  });

  await t.test(
    "manual obligations, unknown taxes and payment discrepancies retain their source",
    async () => {
      await db.exec("RESET ROLE");
      await db.exec(`INSERT INTO purchases VALUES(gen_random_uuid(),1,'2026-10-01',null,null,'Sin vencimiento',40,0,'recibida',now());
    INSERT INTO costos_operativos VALUES(33,1,'Flete histórico','2026-11-21',13,'cuenta_por_pagar',true,'2026-11-01',1);
    INSERT INTO admin_obligaciones_fiscales(id,impuesto,periodo,vencimiento,estado) VALUES
      (22,'A determinar','2026-11-01','2026-11-24','revisar'),(23,'Otro impuesto','2026-11-01','2026-11-24','pendiente');
    INSERT INTO payments VALUES(1,'00000000-0000-4000-8000-000000000044','2026-11-03',90,'cliente','registrado','R1');
    INSERT INTO admin_echeqs(empresa_id,id,payment_id,amount) VALUES(1,34,'00000000-0000-4000-8000-000000000044',80);`);
      await db.exec("SET ROLE starlim_app");
      const unknownTax = await api.readUnifiedObligations(1, today);
      assert.deepEqual([unknownTax.total, unknownTax.dueToday], [null, null]);
      assert.equal(unknownTax.rows.find((r) => r.id === "22").balance, null);
      assert.equal(unknownTax.rows.find((r) => r.id === "23").original, null);
      assert.equal(unknownTax.rows.find((r) => r.concept === "Sin vencimiento")?.bucket, "undated");
      const legacyManual = unknownTax.rows.find((r) => r.id === "33");
      assert.deepEqual(
        [legacyManual?.kind, legacyManual?.bucket, legacyManual?.balance],
        ["manual", "overdue", 13],
      );
      const issues = await api.readAdministrationOverview(1, "2026-10", today);
      assert.ok(
        issues.priorities.some((p) => p.kind === "echeqDifference" && p.href.includes("month=2026-10")),
      );
      assert.ok(issues.sources.obligations.includes("month=2026-11"));
    },
  );

  await t.test("the legacy preview explicitly reports missing daily sources", async () => {
    await db.exec("RESET ROLE");
    await db.exec(
      "ALTER TABLE admin_occasional_expenses RENAME TO unavailable_expenses; ALTER TABLE admin_outgoing_echeqs RENAME COLUMN source_id TO unavailable_link",
    );
    await db.exec("SET ROLE starlim_app");
    const preview = await api.readAdministrationOverview(1, month, today);
    assert.equal(preview.available, null);
    assert.ok(preview.priorities.some((p) => p.kind === "expenseMetadata"));
    const legacyResults = await api.readManagerialResults(1, month);
    assert.equal(legacyResults.occasionalCosts, null);
    assert.ok(legacyResults.qualityIssues.some((i) => i.kind === "expenseMetadata"));
  });
});


test("projected salaries count as debt before confirmation and retain paid monthly rows without moving Treasury", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await fixture(db);
  const api = readers(db);

  const before = await api.readUnifiedObligations(1, today);
  const beforeOverview = await api.readAdministrationOverview(1, month, today);
  const [estimate] = before.rows.filter((row) => row.kind === "salary");
  assert.deepEqual([estimate.source, estimate.estimated, estimate.balance, estimate.bucket, estimate.dueDate], ["sueldo", true, 50, "estimate", "2026-12-01"]);
  assert.deepEqual([before.total, before.dueSevenDays, before.estimated, beforeOverview.patrimony], [262, 92, 62, 1086]);
  const treasuryMovementCount = (await db.query("SELECT COUNT(*)::int AS count FROM admin_treasury_movements")).rows[0].count;

  await db.exec(`RESET ROLE;
    INSERT INTO admin_sueldo_movimientos(empresa_id,profile_id,periodo,tipo,monto)
      VALUES (1,'${actor}','2026-11-01','pago',20);
    SET ROLE starlim_app;`);
  const partial = await api.readUnifiedObligations(1, today);
  const partialSalary = partial.rows.find((row) => row.kind === "salary");
  assert.deepEqual([partialSalary.paid, partialSalary.balance, partial.total], [20, 30, 242]);
  assert.equal((await db.query("SELECT COUNT(*)::int AS count FROM admin_treasury_movements")).rows[0].count, treasuryMovementCount);

  await db.exec(`RESET ROLE;
    INSERT INTO admin_sueldo_movimientos(empresa_id,profile_id,periodo,tipo,monto)
      VALUES (1,'${actor}','2026-11-01','pago',30);
    SET ROLE starlim_app;`);
  const reconciled = await api.readUnifiedObligations(1, today);
  const paidSalary = reconciled.rows.find((row) => row.kind === "salary");
  assert.deepEqual([paidSalary.paid, paidSalary.balance, paidSalary.bucket, reconciled.total], [50, 0, "closed", 212]);
  assert.equal((await db.query("SELECT COUNT(*)::int AS count FROM admin_treasury_movements")).rows[0].count, treasuryMovementCount);

  await db.exec(`RESET ROLE;
    DELETE FROM admin_sueldo_movimientos WHERE empresa_id=1 AND profile_id='${actor}' AND periodo='2026-11-01';
    SET ROLE starlim_app;`);

  const { obligationId } = await db.transaction((tx) => confirmSalaryObligation(tx, 1, actor, {
    salaryCostId: "salary:9", period: month, amountCents: 5500,
    expectedBaseCents: 5000, note: "Liquidación revisada", requestId: crypto.randomUUID(),
  }, today));
  const after = await api.readUnifiedObligations(1, today);
  const afterOverview = await api.readAdministrationOverview(1, month, today);
  assert.deepEqual(after.rows.filter((row) => row.kind === "salary").map((row) => [row.id, row.source, row.estimated, row.balance]), [
    [obligationId, "costo_mensual", false, 55],
  ]);
  assert.deepEqual([after.total, after.dueSevenDays, after.estimated, afterOverview.patrimony], [267, 147, 12, 1081]);

  await db.exec(`RESET ROLE;
    ALTER TABLE public.audit_log ADD COLUMN id bigint GENERATED BY DEFAULT AS IDENTITY,
      ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE public.profiles ADD COLUMN email text;
    SET ROLE starlim_app;`);
  const action = "administration.daily.salary-confirmation";
  const restricted = await api.audit.listAuditLog({ companyId: 1, action });
  assert.equal(restricted.meta.total, 0);
  assert.deepEqual(restricted.data, []);
  assert.equal((await api.audit.listAuditActions(1)).some((item) => item.value === action), false);
  const allowed = await api.audit.listAuditLog({ companyId: 1, action, includeSalaries: true });
  assert.equal(allowed.meta.total, 1);
  assert.match(allowed.data[0].detail, /Liquidación revisada/);
  assert.equal((await api.audit.listAuditActions(1, { includeSalaries: true })).some((item) => item.value === action), true);
});

test("a profile-linked advance reconciles a newly created ledger salary by employee name", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await fixture(db);
  const api = readers(db);
  const ledger = await api.legacyCostLedger.readMonthlyCostLedger(1);
  const next = applyMonthlyCostCommand(ledger.state, {
    intent: "create", source: "salary", name: "Matias Ferrer", month,
    amountCents: 80000000, costType: "fijo", durationMonths: null,
    bonus: false, chargesPercent: 0, expectedRevision: ledger.state.revision,
  }, actor);
  const matias = next.costs.find((cost) => cost.name === "Matias Ferrer");
  await db.query("UPDATE admin_monthly_cost_ledger SET state=$1 WHERE empresa_id=1", [JSON.stringify(next)]);
  await db.exec(`RESET ROLE;
    INSERT INTO profiles(id,full_name) VALUES('22222222-2222-4222-8222-222222222222','Matias Ferrer');
    INSERT INTO admin_sueldo_movimientos(empresa_id,profile_id,periodo,tipo,monto)
      VALUES(1,'22222222-2222-4222-8222-222222222222','2026-11-01','pago',300000);
    SET ROLE starlim_app;`);
  const debts = await api.readUnifiedObligations(1, today);
  const row = debts.rows.find((candidate) => candidate.beneficiary === "Matias Ferrer");
  assert.deepEqual([row.beneficiary, row.original, row.paid, row.balance], ["Matias Ferrer", 800000, 300000, 500000]);
  const treasuryCount = (await db.query("SELECT COUNT(*)::int AS count FROM admin_treasury_movements")).rows[0].count;
  const { obligationId } = await db.transaction((tx) => confirmSalaryObligation(tx, 1, actor, {
    salaryCostId: matias.id, period: month, amountCents: 50000000, expectedBaseCents: 80000000,
    note: "Saldo luego del adelanto conciliado", requestId: crypto.randomUUID(),
  }, today));
  const confirmed = (await api.readUnifiedObligations(1, today)).rows.find((candidate) => candidate.id === obligationId);
  assert.deepEqual([confirmed.original, confirmed.paid, confirmed.balance], [800000, 300000, 500000]);
  assert.equal((await db.query("SELECT COUNT(*)::int AS count FROM admin_treasury_movements")).rows[0].count, treasuryCount);
});


test("movement register filters salary audit payloads before counting and paginating", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await fixture(db);
  await db.exec(`RESET ROLE;
    ALTER TABLE public.audit_log ADD COLUMN id bigint GENERATED BY DEFAULT AS IDENTITY,
      ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE public.payments ADD COLUMN entity_name text, ADD COLUMN concept text,
      ADD COLUMN receipt_url text, ADD COLUMN notes text, ADD COLUMN created_at timestamptz;
    CREATE TABLE public.sales_admin_audit (id bigint, empresa_id bigint, employee text, action text,
      sale_label text, created_at timestamptz, changes jsonb);
    GRANT SELECT ON public.sales_admin_audit TO starlim_app;
    DELETE FROM public.audit_log;
    INSERT INTO public.audit_log(empresa_id,action,entity_table,entity_id,new_data,created_at)
      VALUES (1,'test.public','payments','1','{"note":"Visible"}','2026-11-20'),
             (1,'administration.daily.contract-revise','admin_contract_revisions','3','{"note":"Contrato confidencial"}','2026-11-22'),
             (2,'test.other','payments','2','{"note":"Other Company"}','2026-11-21');
    SET ROLE starlim_app;`);
  await db.transaction((tx) => confirmSalaryObligation(tx, 1, actor, {
    salaryCostId: "salary:9", period: month, amountCents: 5500, expectedBaseCents: 5000,
    note: "Nota de sueldo privada", requestId: crypto.randomUUID(),
  }, today));

  const api = readers(db);
  const options = { companyId: 1, type: "auditoria", pageSize: "1" };
  const restricted = await api.finance.getMovementRegister(options);
  assert.equal(restricted.meta.total, 1);
  assert.match(restricted.data[0].concept, /test\.public/);
  assert.doesNotMatch(JSON.stringify(restricted), /Nota de sueldo privada/);
  const allowed = await api.finance.getMovementRegister({ ...options, includeSalaries: true });
  assert.equal(allowed.meta.total, 2);
  assert.match(allowed.data[0].notes, /Nota de sueldo privada/);
  const contracts = await api.finance.getMovementRegister({ ...options, includeContracts: true });
  assert.equal(contracts.meta.total, 2);
  assert.match(contracts.data[0].notes, /Contrato confidencial/);
});

test("closure and the shared payables reader count projected or confirmed salary in peso debt exactly once", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await fixture(db);
  const flag = process.env.COST_OBLIGATIONS_ENABLED;
  process.env.COST_OBLIGATIONS_ENABLED = "false";
  t.after(() => {
    if (flag === undefined) delete process.env.COST_OBLIGATIONS_ENABLED;
    else process.env.COST_OBLIGATIONS_ENABLED = flag;
  });
  await db.exec(`RESET ROLE;
    INSERT INTO admin_outgoing_echeqs(empresa_id,cheque_number,beneficiary,account_id,due_date,amount)
      VALUES (1,'9001','USD supplier',4,'2026-11-27',30);
    SET ROLE starlim_app;`);
  const api = readers(db, new Map([
    ["@/lib/timezone", { localDateIso: () => today }],
    ["@/lib/finance", {
      getTreasuryBalances: async () => ({ meta: { total: 1008 } }),
      getBankReconciliationSummary: async () => ({ ready: true }),
    }],
    ["@/lib/profitability", {
      getBreakEvenStatus: async () => ({ complete: true }), listScheduledOperatingCosts: async () => [],
    }],
  ]));
  const before = await api.metrics.getAccountsPayable(1, today);
  const beforeClosure = (await api.closure.getAdministrationClosePreview(1, month)).snapshot.position;
  assert.ok(before.data.some((row) => row.source === "sueldo" && row.balance === 50));
  assert.deepEqual(before.meta.byCurrency, [{ currency: "ARS", balance: 262 }, { currency: "USD", balance: 30 }]);
  assert.deepEqual([beforeClosure.payables, beforeClosure.observableEquity], [262, 1086]);

  const { obligationId } = await db.transaction((tx) => confirmSalaryObligation(tx, 1, actor, {
    salaryCostId: "salary:9", period: month, amountCents: 5500, expectedBaseCents: 5000,
    note: "Liquidación revisada", requestId: crypto.randomUUID(),
  }, today));
  const after = await api.metrics.getAccountsPayable(1, today);
  const afterClosure = (await api.closure.getAdministrationClosePreview(1, month)).snapshot.position;
  assert.deepEqual(after.data.filter((row) => row.source === "sueldo" || row.costId === "salary:9").map((row) => [
    row.source, row.id, row.balance,
  ]), [["costo_mensual", obligationId, 55]]);
  assert.deepEqual(after.meta.byCurrency, [{ currency: "ARS", balance: 267 }, { currency: "USD", balance: 30 }]);
  assert.deepEqual([afterClosure.payables, afterClosure.observableEquity], [267, 1081]);
});



test("legacy Treasury E-cheq action requires salary permission and blocks early salary settlement", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await fixture(db);
  const { obligationId } = await db.transaction((tx) => confirmSalaryObligation(tx, 1, actor, {
    salaryCostId: "salary:9", period: month, amountCents: 5000, expectedBaseCents: 5000,
    note: "", requestId: crypto.randomUUID(),
  }, today));
  const { id } = await db.transaction((tx) => instrumentObligationWithEcheq(tx, 1, actor, {
    requestId: crypto.randomUUID(), obligationId, accountId: "1", expectedPaidCents: 0,
    chequeNumber: "9231", beneficiary: "Empleado", dueDate: today,
  }, today));
  const treasuryWrite = {};
  const salaryWrite = {};
  let allowed = false;
  const api = readers(db, new Map([
    ["next/cache", { revalidatePath: () => {} }],
    ["next/navigation", { redirect: () => {} }],
    ["@/lib/timezone", { localDateIso: () => "2026-11-30" }],
    ["@/lib/route-auth", {
      ADMIN_SALARIES_WRITE_PERMISSION: salaryWrite, ADMIN_TREASURY_WRITE_PERMISSION: treasuryWrite,
      requireApiSession: async (permissions) => {
        assert.deepEqual(permissions, [treasuryWrite]);
        return { companyId: 1, userId: actor };
      },
      requireSessionPermission: async (_session, permissions) => {
        assert.deepEqual(permissions, [treasuryWrite]);
      },
      sessionAllows: async (_session, permissions) => {
        assert.deepEqual(permissions, [salaryWrite]);
        return allowed;
      },
    }],
  ]));
  const action = api.app("administration/actions").settleAdministrationOutgoingEcheqAction;
  const form = new FormData();
  for (const [key, value] of Object.entries({
    id, month, settlementDate: today, earlyPaymentConfirmed: "on", allowNegativeConfirmed: "on",
  })) form.set(key, value);
  await assert.rejects(action(form), /permiso para pagar sueldos/i);
  allowed = true;
  await assert.rejects(action(form), /pago anticipado/i);
  const outflows = () => db.query("SELECT id FROM admin_treasury_movements WHERE source_type='outgoing_echeq_clearing'");
  assert.equal((await outflows()).rows.length, 0);
  form.set("settlementDate", "2026-11-30");
  await action(form);
  assert.equal((await outflows()).rows.length, 1);
});
